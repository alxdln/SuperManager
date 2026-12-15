import { HttpsError, onCall } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { getFirestore } from 'firebase-admin/firestore';
import {
  filterInWindowRoundFixtures,
  getRoundCloseTimestampMs,
  type RoundWindowFilterOptions,
} from './sportmonksScoring.js';

const db = () => getFirestore();

export type UserRewardType =
  | 'gw_winner'
  | 'gw_mvp'
  | 'daily_streak'
  | 'transfer_milestone'
  | 'sale_profit';

export interface StoredUserReward {
  id: string;
  userId: string;
  leagueId?: string | null;
  type: UserRewardType;
  title: string;
  subtitle: string;
  amount: number;
  meta?: Record<string, any>;
  status: 'pending' | 'claimed';
  createdAt: string;
  claimedAt?: string | null;
}

export const TRANSFER_MILESTONES: ReadonlyArray<{ threshold: number; amount: number }> = [
  { threshold: 25, amount: 100_000 },
  { threshold: 50, amount: 250_000 },
  { threshold: 100, amount: 500_000 },
];

export const PROFIT_MILESTONES: ReadonlyArray<{ threshold: number; amount: number }> = [
  { threshold: 100, amount: 50_000 },
  { threshold: 200, amount: 100_000 },
  { threshold: 300, amount: 150_000 },
  { threshold: 500, amount: 250_000 },
  { threshold: 1000, amount: 500_000 },
];

export const GAMEWEEK_WINNER_REWARD_AMOUNT = 100_000;
export const GAMEWEEK_MVP_REWARD_AMOUNT = 25_000;

export function formatBucharestDate(nowMs: number = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Bucharest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

export function getPreviousCalendarDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const prevUtc = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) - 1));
  const yy = prevUtc.getUTCFullYear();
  const mm = String(prevUtc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(prevUtc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export async function fetchPendingRewardsForUser(
  uid: string,
  firestore: FirebaseFirestore.Firestore = db()
): Promise<StoredUserReward[]> {
  const snap = await firestore
    .collection('user_rewards')
    .where('userId', '==', uid)
    .where('status', '==', 'pending')
    .get();

  const items: StoredUserReward[] = [];
  snap.forEach((docSnap) => {
    const d = docSnap.data() || {};
    items.push({
      id: String(d.id || docSnap.id),
      userId: String(d.userId || uid),
      leagueId: d.leagueId ?? null,
      type: (d.type as UserRewardType) || 'daily_streak',
      title: String(d.title || 'Bonus SuperManager'),
      subtitle: String(d.subtitle || ''),
      amount: Math.max(0, Math.round(Number(d.amount) || 0)),
      ...(d.meta && typeof d.meta === 'object' ? { meta: d.meta } : {}),
      status: d.status === 'claimed' ? 'claimed' : 'pending',
      createdAt: String(d.createdAt || ''),
      claimedAt: d.claimedAt ?? null,
    });
  });

  items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return items;
}

export async function runCheckDailyLoginReward(
  uid: string,
  options?: {
    nowMs?: number;
    firestore?: FirebaseFirestore.Firestore;
  }
): Promise<{
  success: true;
  dailyStreakCount: number;
  pendingRewards: StoredUserReward[];
}> {
  const firestore = options?.firestore ?? db();
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const todayRo = formatBucharestDate(nowMs);
  const yesterdayRo = getPreviousCalendarDate(todayRo);

  const userRef = firestore.collection('users').doc(uid);
  const dailyRewardId = `daily_${uid}_${todayRo}`;
  const dailyRewardRef = firestore.collection('user_rewards').doc(dailyRewardId);

  const dailyStreakCount = await firestore.runTransaction(async (tx) => {
    const [userSnap, dailyRewardSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(dailyRewardRef),
    ]);

    if (!userSnap.exists) {
      throw new HttpsError('failed-precondition', 'Profilul utilizatorului nu există.');
    }

    const userData = userSnap.data() || {};
    const prevDate =
      typeof userData.lastDailyRewardDate === 'string' ? userData.lastDailyRewardDate.trim() : '';
    const prevStreak =
      typeof userData.dailyStreakCount === 'number' && Number.isFinite(userData.dailyStreakCount)
        ? Math.max(0, Math.round(userData.dailyStreakCount))
        : 0;

    if (prevDate === todayRo) {
      return prevStreak > 0 ? prevStreak : 1;
    }

    const nextStreak = prevDate === yesterdayRo ? prevStreak + 1 : 1;
    const amount = Math.min(10, nextStreak) * 1000;

    if (!dailyRewardSnap.exists) {
      const rewardDoc: StoredUserReward = {
        id: dailyRewardId,
        userId: uid,
        leagueId: typeof userData.leagueId === 'string' ? userData.leagueId : null,
        type: 'daily_streak',
        title: `Bonus Zilnic · Ziua ${nextStreak}`,
        subtitle:
          nextStreak === 1
            ? 'Revino zilnic pentru bonus crescător până la 10.000 €'
            : `Streak activ: ${nextStreak} zile consecutive`,
        amount,
        meta: {
          streak: nextStreak,
          dateRo: todayRo,
        },
        status: 'pending',
        createdAt: nowIso,
        claimedAt: null,
      };
      tx.set(dailyRewardRef, rewardDoc);
    }

    tx.set(
      userRef,
      {
        dailyStreakCount: nextStreak,
        lastDailyRewardDate: todayRo,
      },
      { merge: true }
    );

    return nextStreak;
  });

  const pendingRewards = await fetchPendingRewardsForUser(uid, firestore);
  return {
    success: true,
    dailyStreakCount,
    pendingRewards,
  };
}

/**
 * Verifică și acordă o dată pe zi (fus orar Europe/Bucharest) bonusul de login zilnic (streak),
 * apoi întoarce într-un singur apel one-shot toate reward-urile `pending` ale utilizatorului.
 */
export const checkDailyLoginReward = onCall<
  Record<string, never> | undefined,
  Promise<{
    success: true;
    dailyStreakCount: number;
    pendingRewards: StoredUserReward[];
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru verificarea bonusurilor.');
  }
  return runCheckDailyLoginReward(uid);
});

/**
 * Întoarce one-shot reward-urile `pending` ale utilizatorului (apelat după transferuri).
 */
export const getPendingUserRewards = onCall<
  Record<string, never> | undefined,
  Promise<{
    success: true;
    pendingRewards: StoredUserReward[];
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }
  const pendingRewards = await fetchPendingRewardsForUser(uid);
  return {
    success: true,
    pendingRewards,
  };
});

/**
 * Revendică atomic un reward (`user_rewards/{rewardId}`), creditează bugetul utilizatorului
 * și înregistrează tranzacția o singură dată (idempotent).
 */
export const claimUserReward = onCall<
  { rewardId: string },
  Promise<{
    success: true;
    alreadyClaimed: boolean;
    amount: number;
    newBudget: number;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a revendica premiul.');
  }

  const rewardId = typeof request.data?.rewardId === 'string' ? request.data.rewardId.trim() : '';
  if (!rewardId) {
    throw new HttpsError('invalid-argument', 'ID-ul reward-ului este obligatoriu.');
  }

  const firestore = db();
  const rewardRef = firestore.collection('user_rewards').doc(rewardId);
  const userRef = firestore.collection('users').doc(uid);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [rewardSnap, userSnap] = await Promise.all([tx.get(rewardRef), tx.get(userRef)]);

    if (!rewardSnap.exists) {
      throw new HttpsError('not-found', 'Recompensa solicitată nu există.');
    }

    const rewardData = (rewardSnap.data() || {}) as Partial<StoredUserReward>;
    if (rewardData.userId !== uid) {
      throw new HttpsError('permission-denied', 'Nu poți revendica recompensa altui manager.');
    }

    const userData = userSnap.exists ? userSnap.data() || {} : {};
    const currentBudget =
      typeof userData.budget === 'number' && Number.isFinite(userData.budget)
        ? userData.budget
        : 5_000_000;

    if (rewardData.status === 'claimed') {
      return {
        success: true,
        alreadyClaimed: true,
        amount: 0,
        newBudget: currentBudget,
      };
    }

    const amount = Math.max(0, Math.round(Number(rewardData.amount) || 0));
    const newBudget = currentBudget + amount;

    tx.set(
      userRef,
      {
        id: uid,
        budget: newBudget,
      },
      { merge: true }
    );

    tx.set(
      rewardRef,
      {
        status: 'claimed',
        claimedAt: nowIso,
      },
      { merge: true }
    );

    const txId = `tx_reward_${rewardId}`;
    tx.set(firestore.collection('transactions').doc(txId), {
      id: txId,
      userId: uid,
      ...(rewardData.leagueId ? { leagueId: rewardData.leagueId } : {}),
      type: 'reward',
      amount,
      date: 'Azi',
      description: String(rewardData.title || 'Recompensă SuperManager'),
      createdAt: nowIso,
    });

    return {
      success: true,
      alreadyClaimed: false,
      amount,
      newBudget,
    };
  });
});

export interface PreparedMarketRewards {
  nextBuyerTransfersCount?: number;
  nextSellerTransfersCount?: number;
  applyRewards: (nowIso: string) => void;
}

/**
 * Pregătește într-o tranzacție Firestore citirile și scrierile idempotente pentru:
 * - Milestone-uri număr de transferuri (25 -> 100k, 50 -> 250k, 100 -> 500k)
 * - Milestone-uri profit la vânzare (100% -> 50k, 200% -> 100k, 300% -> 150k, 500% -> 250k, 1000% -> 500k)
 * Trebuie apelat ÎNAINTE de orice `tx.set` / `tx.delete` în tranzacție!
 */
export async function prepareMarketTransferRewardsInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  params: {
    buyer?: {
      uid: string;
      leagueId?: string | null;
      prevCompletedTransfers?: unknown;
      playerName: string;
    };
    seller?: {
      uid: string;
      leagueId?: string | null;
      prevCompletedTransfers?: unknown;
      salePrice: number;
      purchasePrice?: number | null;
      playerId: string;
      playerName: string;
    };
  }
): Promise<PreparedMarketRewards> {
  const candidates: Array<{
    ref: FirebaseFirestore.DocumentReference;
    payload: Omit<StoredUserReward, 'status' | 'createdAt' | 'claimedAt'>;
  }> = [];

  const queueTransferMilestones = (
    uid: string,
    leagueId: string | null | undefined,
    prevRaw: unknown
  ): number => {
    const prev =
      typeof prevRaw === 'number' && Number.isFinite(prevRaw) ? Math.max(0, Math.round(prevRaw)) : 0;
    const next = prev + 1;
    for (const m of TRANSFER_MILESTONES) {
      if (next >= m.threshold) {
        const rewardId = `milestone_transfers_${uid}_${m.threshold}`;
        candidates.push({
          ref: firestore.collection('user_rewards').doc(rewardId),
          payload: {
            id: rewardId,
            userId: uid,
            leagueId: leagueId || null,
            type: 'transfer_milestone',
            title: `${m.threshold} Transferuri Efectuate`,
            subtitle: `Ai atins ${m.threshold} transferuri finalizate`,
            amount: m.amount,
            meta: {
              threshold: m.threshold,
              completedTransfersCount: next,
            },
          },
        });
      }
    }
    return next;
  };

  const nextBuyerTransfersCount = params.buyer
    ? queueTransferMilestones(
        params.buyer.uid,
        params.buyer.leagueId,
        params.buyer.prevCompletedTransfers
      )
    : undefined;

  const nextSellerTransfersCount = params.seller
    ? queueTransferMilestones(
        params.seller.uid,
        params.seller.leagueId,
        params.seller.prevCompletedTransfers
      )
    : undefined;

  if (params.seller) {
    const purchasePrice = Number(params.seller.purchasePrice || 0);
    const salePrice = Number(params.seller.salePrice || 0);
    if (purchasePrice > 0 && salePrice > purchasePrice) {
      const profitPct = ((salePrice - purchasePrice) / purchasePrice) * 100;
      const roundedProfitPct = Math.round(profitPct);
      for (const m of PROFIT_MILESTONES) {
        if (profitPct + 1e-9 >= m.threshold) {
          const rewardId = `milestone_profit_${params.seller.uid}_${m.threshold}`;
          candidates.push({
            ref: firestore.collection('user_rewards').doc(rewardId),
            payload: {
              id: rewardId,
              userId: params.seller.uid,
              leagueId: params.seller.leagueId || null,
              type: 'sale_profit',
              title: `Profit +${m.threshold}% la Vânzare`,
              subtitle: `Profit +${roundedProfitPct}% la vânzarea lui ${params.seller.playerName}`,
              amount: m.amount,
              meta: {
                threshold: m.threshold,
                profitPct: roundedProfitPct,
                salePrice,
                purchasePrice,
                playerId: params.seller.playerId,
                playerName: params.seller.playerName,
              },
            },
          });
        }
      }
    }
  }

  if (candidates.length === 0) {
    return {
      nextBuyerTransfersCount,
      nextSellerTransfersCount,
      applyRewards: () => {},
    };
  }

  const existingSnaps = await tx.getAll(...candidates.map((c) => c.ref));

  return {
    nextBuyerTransfersCount,
    nextSellerTransfersCount,
    applyRewards: (nowIso: string) => {
      existingSnaps.forEach((snap, idx) => {
        if (!snap.exists) {
          const item = candidates[idx];
          tx.set(item.ref, {
            ...item.payload,
            status: 'pending',
            createdAt: nowIso,
            claimedAt: null,
          } satisfies StoredUserReward);
        }
      });
    },
  };
}

/**
 * Verifică dacă toate meciurile ne-amânate ale etapei `gameweek` sunt `FINALIZED` și dacă a sosit
 * ora `05:00 Europe/Bucharest` din ziua următoare ultimului meci.
 * Dacă etapa e completă, fereastra `05:00` este atinsă și `gameweek_rewards_awarded/gw_{gameweek}`
 * nu există, acordă atomic reward-urile de Câștigător Etapă (+100.000€) și Jucătorul Etapei (+25.000€).
 */
export async function awardGameweekRewardsIfComplete(params: {
  gameweek: number;
  firestore?: FirebaseFirestore.Firestore;
  roundFixtures?: any[];
  nowMs?: number;
  skipTimeWindowCheck?: boolean;
  roundEndMs?: number | null;
  nextRoundFirstKickoffMs?: number | null;
}): Promise<{
  awarded: boolean;
  alreadyAwarded?: boolean;
  createdCount: number;
  reason?: string;
}> {
  const firestore = params.firestore ?? db();
  const gameweek = Math.round(Number(params.gameweek) || 0);
  if (gameweek <= 0) {
    return { awarded: false, createdCount: 0, reason: 'invalid-gameweek' };
  }

  const lockRef = firestore.collection('gameweek_rewards_awarded').doc(`gw_${gameweek}`);
  const preLockSnap = await lockRef.get();
  if (preLockSnap.exists) {
    return { awarded: false, alreadyAwarded: true, createdCount: 0 };
  }

  let roundFixtures: any[] = [];
  if (Array.isArray(params.roundFixtures) && params.roundFixtures.length > 0) {
    roundFixtures = params.roundFixtures.filter((f) => {
      if (!f) return false;
      const fRound = Number(f.round);
      if (Number.isFinite(fRound) && fRound > 0) {
        return fRound === gameweek;
      }
      return true;
    });
  } else {
    const overviewSnap = await firestore.collection('live_matches').doc('superliga_overview').get();
    if (!overviewSnap.exists) {
      return { awarded: false, createdCount: 0, reason: 'no-overview' };
    }

    const overview = overviewSnap.data() || {};
    const overviewRound = Number(overview.currentRound) || 0;
    const allFixtures: any[] = Array.isArray(overview.fixtures) ? overview.fixtures : [];

    roundFixtures = allFixtures.filter((f) => {
      if (!f) return false;
      const fRound = Number(f.round);
      if (Number.isFinite(fRound) && fRound > 0) {
        return fRound === gameweek;
      }
      return overviewRound === gameweek;
    });
  }

  const filterOptions: RoundWindowFilterOptions = {
    roundEndMs: params.roundEndMs,
    nextRoundFirstKickoffMs: params.nextRoundFirstKickoffMs,
  };
  const activeFixtures = filterInWindowRoundFixtures(roundFixtures, filterOptions);
  if (activeFixtures.length === 0) {
    return { awarded: false, createdCount: 0, reason: 'no-active-fixtures' };
  }

  // Verificăm ca absolut toate meciurile ne-amânate ale etapei să fie FINALIZED
  const fixtureFinalChecks = await Promise.all(
    activeFixtures.map(async (f) => {
      const fixtureKey = String(f.id || '').trim();
      const rawId = fixtureKey.replace(/^fix_/, '');
      if (!fixtureKey) return false;
      const snaps = await Promise.all(
        [fixtureKey, ...(rawId && rawId !== fixtureKey ? [rawId] : [])].map((id) =>
          firestore.collection('finalized_matches').doc(id).get()
        )
      );
      return snaps.some((s) => s.exists && s.data()?.status === 'FINALIZED');
    })
  );

  if (fixtureFinalChecks.some((ok) => !ok)) {
    return { awarded: false, createdCount: 0, reason: 'round-incomplete' };
  }

  const nowMs = params.nowMs ?? Date.now();
  const closeAtMs = getRoundCloseTimestampMs(activeFixtures, filterOptions);
  if (!params.skipTimeWindowCheck && closeAtMs !== null && nowMs < closeAtMs) {
    return { awarded: false, createdCount: 0, reason: 'waiting_for_0500_ro' };
  }

  const [scoresSnap, playerScoresSnap, lineupsSnap] = await Promise.all([
    firestore.collection('gameweek_results').doc(`gw_${gameweek}`).collection('scores').get(),
    firestore.collection('gameweek_results').doc(`gw_${gameweek}`).collection('player_scores').get(),
    firestore.collection('gameweek_lineups').doc(`gw_${gameweek}`).collection('lineups').get(),
  ]);

  const plannedRewards: Array<{
    ref: FirebaseFirestore.DocumentReference;
    payload: Omit<StoredUserReward, 'status' | 'createdAt' | 'claimedAt'>;
  }> = [];

  // 1. Câștigător Etapă per ligă (+100.000 €)
  const scoreByUid = new Map<
    string,
    { userId: string; leagueId: string; pointsMatchday: number; isOverdraftPenalized: boolean }
  >();
  const scoresByLeague = new Map<
    string,
    Array<{ userId: string; leagueId: string; pointsMatchday: number }>
  >();

  scoresSnap.forEach((docSnap) => {
    const d = docSnap.data() || {};
    const uid = String(d.userId || docSnap.id).trim();
    const leagueId = String(d.leagueId || '').trim();
    const pointsMatchday = Number(d.pointsMatchday) || 0;
    const isOverdraftPenalized = Boolean(d.isOverdraftPenalized);
    if (!uid || !leagueId) return;

    scoreByUid.set(uid, { userId: uid, leagueId, pointsMatchday, isOverdraftPenalized });
    if (!isOverdraftPenalized && pointsMatchday > 0) {
      const arr = scoresByLeague.get(leagueId) || [];
      arr.push({ userId: uid, leagueId, pointsMatchday });
      scoresByLeague.set(leagueId, arr);
    }
  });

  for (const [leagueId, entries] of scoresByLeague.entries()) {
    const maxPts = Math.max(...entries.map((e) => e.pointsMatchday));
    if (maxPts <= 0) continue;
    const winners = entries.filter((e) => e.pointsMatchday === maxPts);
    for (const w of winners) {
      const rewardId = `gw_winner_${leagueId}_gw_${gameweek}_${w.userId}`;
      plannedRewards.push({
        ref: firestore.collection('user_rewards').doc(rewardId),
        payload: {
          id: rewardId,
          userId: w.userId,
          leagueId,
          type: 'gw_winner',
          title: `Câștigător Etapa ${gameweek}`,
          subtitle: `${maxPts} pts · Locul 1 în ligă`,
          amount: GAMEWEEK_WINNER_REWARD_AMOUNT,
          meta: {
            gameweek,
            points: maxPts,
          },
        },
      });
    }
  }

  // 2. Jucătorul Etapei din toată SuperLiga (+25.000 € dacă e titular într-o ligă)
  interface GwPlayerScoreInfo {
    playerId: string;
    playerName: string;
    points: number;
  }
  const allPlayerScores: GwPlayerScoreInfo[] = [];
  playerScoresSnap.forEach((docSnap) => {
    const d = docSnap.data() || {};
    const playerId = String(d.playerId || docSnap.id).trim();
    const points = Number(d.points) || 0;
    if (!playerId) return;
    allPlayerScores.push({
      playerId,
      playerName: String(d.playerName || playerId),
      points,
    });
  });

  const maxPlayerPts =
    allPlayerScores.length > 0 ? Math.max(...allPlayerScores.map((p) => p.points)) : 0;

  if (maxPlayerPts > 0) {
    const mvpMap = new Map<string, GwPlayerScoreInfo>();
    allPlayerScores
      .filter((p) => p.points === maxPlayerPts)
      .forEach((p) => mvpMap.set(p.playerId, p));

    const mvpCandidates: Array<{
      uid: string;
      leagueId: string;
      mvp: GwPlayerScoreInfo;
    }> = [];

    lineupsSnap.forEach((docSnap) => {
      const l = docSnap.data() || {};
      const uid = String(l.userId || docSnap.id).trim();
      const leagueId = String(l.leagueId || scoreByUid.get(uid)?.leagueId || '').trim();
      if (!uid || !leagueId) return;

      const scoreInfo = scoreByUid.get(uid);
      if (scoreInfo?.isOverdraftPenalized) return;

      const slots =
        l.startingSlots && typeof l.startingSlots === 'object'
          ? (l.startingSlots as Record<string, unknown>)
          : {};
      for (const rawPid of Object.values(slots)) {
        if (typeof rawPid === 'string') {
          const mvp = mvpMap.get(rawPid.trim());
          if (mvp) {
            mvpCandidates.push({ uid, leagueId, mvp });
            break;
          }
        }
      }
    });

    // Verificăm bugetul curent din users pentru candidații MVP fără scoreInfo (ex. siguranță overdraft)
    const uidsToCheckBudget = Array.from(
      new Set(
        mvpCandidates.filter((c) => !scoreByUid.has(c.uid)).map((c) => c.uid)
      )
    );
    const overdraftBlockedUids = new Set<string>();
    if (uidsToCheckBudget.length > 0) {
      const userSnaps = await firestore.getAll(
        ...uidsToCheckBudget.map((u) => firestore.collection('users').doc(u))
      );
      userSnaps.forEach((s) => {
        const b = s.exists ? s.data()?.budget : undefined;
        if (typeof b === 'number' && b < 0) {
          overdraftBlockedUids.add(s.id);
        }
      });
    }

    for (const c of mvpCandidates) {
      if (overdraftBlockedUids.has(c.uid)) continue;
      const rewardId = `gw_mvp_${c.leagueId}_gw_${gameweek}_${c.uid}`;
      plannedRewards.push({
        ref: firestore.collection('user_rewards').doc(rewardId),
        payload: {
          id: rewardId,
          userId: c.uid,
          leagueId: c.leagueId,
          type: 'gw_mvp',
          title: `Jucătorul Etapei ${gameweek}`,
          subtitle: `${c.mvp.playerName} (+${c.mvp.points}p) titular`,
          amount: GAMEWEEK_MVP_REWARD_AMOUNT,
          meta: {
            gameweek,
            playerId: c.mvp.playerId,
            playerName: c.mvp.playerName,
            points: c.mvp.points,
          },
        },
      });
    }
  }

  const nowIso = new Date().toISOString();
  const txRes = await firestore.runTransaction(async (tx) => {
    const lockSnap = await tx.get(lockRef);
    if (lockSnap.exists) {
      return { awarded: false, alreadyAwarded: true, createdCount: 0 };
    }

    const existingRewardSnaps =
      plannedRewards.length > 0
        ? await tx.getAll(...plannedRewards.map((r) => r.ref))
        : [];

    let createdCount = 0;
    existingRewardSnaps.forEach((snap, idx) => {
      if (!snap.exists) {
        const item = plannedRewards[idx];
        tx.set(item.ref, {
          ...item.payload,
          status: 'pending',
          createdAt: nowIso,
          claimedAt: null,
        } satisfies StoredUserReward);
        createdCount++;
      }
    });

    tx.set(lockRef, {
      gameweek,
      awardedAt: nowIso,
      rewardsCount: createdCount,
      activeFixturesCount: activeFixtures.length,
    });

    return { awarded: true, alreadyAwarded: false, createdCount };
  });

  if (txRes.awarded) {
    logger.info('Reward-uri final de etapă acordate', {
      gameweek,
      createdCount: txRes.createdCount,
    });
  }

  return txRes;
}
