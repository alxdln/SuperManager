import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { StartingLineupSlot } from './lineup.js';
import { getOwnedSquadIds, ownedPlayersCollection } from './ownership.js';
import {
  prepareStarterCatalogBeforeTx,
  generateStarterSquadForLeagueInTx,
} from './starterSquad.js';
import { ensureFreeAgentListings } from './market.js';

const db = () => getFirestore();

const DEFAULT_STARTING_BUDGET = 5_000_000;
const DEFAULT_MAX_SAME_CLUB = 3;
const DEFAULT_MAX_SQUAD_SIZE = 16;

export interface StoredUserRecord {
  id: string;
  email: string;
  name: string;
  teamName: string;
  avatar: string;
  favoriteClubId: string;
  budget: number;
  membership: 'gratuit' | 'pro' | 'admin' | 'creator';
  starterPackClaimed: boolean;
  leagueId: string;
  leagueName: string;
  leagueCode: string;
  leagueStatus: 'none' | 'pending_approval' | 'active';
  fanCoins?: number;
  checkinsCount?: number;
  createdAt: string;
}

export interface StoredLeagueRecord {
  id: string;
  name: string;
  code: string;
  budget: number;
  maxSameClubPlayers: number;
  maxSquadSize: number;
  allowMemberAuctions: boolean;
  transferWindowOpen: boolean;
  requireApproval?: boolean;
  creatorId: string;
  creatorName: string;
  createdAt: string;
}

export interface StoredLeagueMemberRecord {
  id: string;
  leagueId: string;
  leagueCode: string;
  userId: string;
  name: string;
  teamName: string;
  avatar: string;
  role: 'creator' | 'member';
  totalPoints: number;
  matchdayPoints: number;
  matchdayGameweek?: number;
  squadValue: number;
  rank: number;
  formation: string;
  startingLineup: StartingLineupSlot[];
  joinedAt: string;
  updatedAt: string;
}

export type { StartingLineupSlot };

function buildDefaultAvatar(name: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Manager')}&background=05df72&color=0b0e14&bold=true`;
}

function extractLeagueCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('code=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://dummy.local/?${trimmed.split('?').pop()}`);
      const paramCode = url.searchParams.get('code');
      if (paramCode) return paramCode.trim().toUpperCase();
    }
  } catch {
    // continuam cu parsarea directa
  }
  return trimmed.toUpperCase();
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `SUP-${suffix}`;
}

function formatShortRoDateServer(date = new Date()): string {
  return date.toLocaleString('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Initializeaza campurile protejate de server pentru un cont de utilizator nou sau existent
 * (budget, membership, starterPackClaimed, leagueStatus). Operatie idempotenta.
 */
export const initializeUserAccount = onCall<
  {
    name?: string;
    teamName?: string;
    avatar?: string;
    favoriteClubId?: string;
    email?: string;
  },
  Promise<{ ok: boolean; alreadyInitialized: boolean; user: StoredUserRecord }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru inițializarea contului.');
  }

  const firestore = db();
  const userRef = firestore.collection('users').doc(uid);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const existing = (snap.exists ? snap.data() : {}) as Partial<StoredUserRecord>;

    const alreadyInitialized = typeof existing.budget === 'number' && Boolean(existing.membership);

    const resolvedName =
      (typeof request.data?.name === 'string' && request.data.name.trim()) ||
      existing.name ||
      (typeof request.auth?.token?.name === 'string' ? request.auth.token.name : '') ||
      'Manager SuperLiga';

    const resolvedTeamName =
      (typeof request.data?.teamName === 'string' && request.data.teamName.trim()) ||
      existing.teamName ||
      `${resolvedName} FC`;

    const resolvedEmail =
      (existing.email ||
        (typeof request.auth?.token?.email === 'string' ? request.auth.token.email : '') ||
        (typeof request.data?.email === 'string' ? request.data.email : '')
      )
        .trim()
        .toLowerCase();

    const resolvedAvatar =
      (typeof request.data?.avatar === 'string' && request.data.avatar.trim()) ||
      existing.avatar ||
      buildDefaultAvatar(resolvedName);

    const userRecord: StoredUserRecord = {
      id: uid,
      email: resolvedEmail,
      name: resolvedName,
      teamName: resolvedTeamName,
      avatar: resolvedAvatar,
      favoriteClubId:
        (typeof request.data?.favoriteClubId === 'string' && request.data.favoriteClubId.trim()) ||
        existing.favoriteClubId ||
        'c_fcsb',
      budget: typeof existing.budget === 'number' ? existing.budget : DEFAULT_STARTING_BUDGET,
      membership: existing.membership || 'gratuit',
      starterPackClaimed: typeof existing.starterPackClaimed === 'boolean' ? existing.starterPackClaimed : false,
      leagueId: existing.leagueId ?? '',
      leagueName: existing.leagueName ?? '',
      leagueCode: existing.leagueCode ?? '',
      leagueStatus: existing.leagueStatus ?? 'none',
      fanCoins: typeof existing.fanCoins === 'number' ? existing.fanCoins : 0,
      checkinsCount: typeof existing.checkinsCount === 'number' ? existing.checkinsCount : 0,
      createdAt: existing.createdAt || nowIso,
    };

    tx.set(userRef, userRecord, { merge: true });
    return {
      ok: true,
      alreadyInitialized,
      user: userRecord,
    };
  });
});

/**
 * Creeaza o liga noua in Firestore (`leagues/{leagueId}`), inscrie creatorul in `league_members/{leagueId}_{uid}`
 * si actualizeaza documentul `users/{uid}` cu bugetul ligii si starea activa.
 */
export const createLeague = onCall<
  {
    name: string;
    startingBudget?: number;
    maxSameClubPlayers?: number;
    maxSquadSize?: number;
    requireApproval?: boolean;
    claimStarterPack?: boolean;
  },
  Promise<{
    ok: boolean;
    league: StoredLeagueRecord;
    member: StoredLeagueMemberRecord;
    user: StoredUserRecord;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a crea o ligă.');
  }

  const rawName = typeof request.data?.name === 'string' ? request.data.name.trim() : '';
  if (rawName.length < 2 || rawName.length > 60) {
    throw new HttpsError(
      'invalid-argument',
      'Numele ligii trebuie să conțină între 2 și 60 de caractere.'
    );
  }

  // In toate ligile si la toate echipele create se acorda bugetul initial fix de 5.000.000 EUR
  const startingBudget = DEFAULT_STARTING_BUDGET;

  const maxSameClubPlayers =
    typeof request.data?.maxSameClubPlayers === 'number' && Number.isFinite(request.data.maxSameClubPlayers)
      ? Math.round(request.data.maxSameClubPlayers)
      : DEFAULT_MAX_SAME_CLUB;

  if (maxSameClubPlayers < 1 || maxSameClubPlayers > 11) {
    throw new HttpsError(
      'invalid-argument',
      'Numărul maxim de jucători de la același club trebuie să fie între 1 și 11.'
    );
  }

  const maxSquadSize =
    typeof request.data?.maxSquadSize === 'number' && Number.isFinite(request.data.maxSquadSize)
      ? Math.round(request.data.maxSquadSize)
      : DEFAULT_MAX_SQUAD_SIZE;

  const firestore = db();

  // Generam un cod unic de invitatie
  let code = generateInviteCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const existingCodeSnap = await firestore
      .collection('leagues')
      .where('code', '==', code)
      .limit(1)
      .get();
    if (existingCodeSnap.empty) break;
    code = generateInviteCode();
  }

  const leagueId = `lg_${Date.now()}_${uid.slice(0, 6)}`;
  const memberDocId = `${leagueId}_${uid}`;
  const nowIso = new Date().toISOString();

  const userRef = firestore.collection('users').doc(uid);
  const leagueRef = firestore.collection('leagues').doc(leagueId);
  const memberRef = firestore.collection('league_members').doc(memberDocId);

  const result = await firestore.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    const existingUser = (userSnap.exists ? userSnap.data() : {}) as Partial<StoredUserRecord>;

    const existingLeagueId =
      typeof existingUser.leagueId === 'string' ? existingUser.leagueId.trim() : '';
    if (existingLeagueId && existingLeagueId !== leagueId && existingUser.leagueStatus === 'active') {
      throw new HttpsError('failed-precondition', 'Faci deja parte dintr-o ligă activă.');
    }

    const userName =
      existingUser.name ||
      (typeof request.auth?.token?.name === 'string' ? request.auth.token.name : '') ||
      'Manager SuperLiga';
    const userTeamName = existingUser.teamName || `${userName} FC`;
    const userAvatar = existingUser.avatar || buildDefaultAvatar(userName);
    const userEmail = (
      existingUser.email ||
      (typeof request.auth?.token?.email === 'string' ? request.auth.token.email : '')
    )
      .trim()
      .toLowerCase();

    const leagueRecord: StoredLeagueRecord = {
      id: leagueId,
      name: rawName,
      code,
      budget: startingBudget,
      maxSameClubPlayers,
      maxSquadSize,
      allowMemberAuctions: true,
      transferWindowOpen: true,
      requireApproval: Boolean(request.data?.requireApproval),
      creatorId: uid,
      creatorName: userName,
      createdAt: nowIso,
    };

    const memberRecord: StoredLeagueMemberRecord = {
      id: memberDocId,
      leagueId,
      leagueCode: code,
      userId: uid,
      name: userName,
      teamName: userTeamName,
      avatar: userAvatar,
      role: 'creator',
      totalPoints: 0,
      matchdayPoints: 0,
      matchdayGameweek: 0,
      squadValue: 0,
      rank: 1,
      formation: '4-4-2',
      startingLineup: [],
      joinedAt: nowIso,
      updatedAt: nowIso,
    };

    const claimStarterPack =
      typeof request.data?.claimStarterPack === 'boolean'
        ? request.data.claimStarterPack
        : Boolean(existingUser.starterPackClaimed);

    const updatedUser: StoredUserRecord = {
      id: uid,
      email: userEmail,
      name: userName,
      teamName: userTeamName,
      avatar: userAvatar,
      favoriteClubId: existingUser.favoriteClubId || 'c_fcsb',
      budget: startingBudget,
      membership: existingUser.membership || 'gratuit',
      starterPackClaimed: claimStarterPack,
      leagueId,
      leagueName: rawName,
      leagueCode: code,
      leagueStatus: 'active',
      fanCoins: typeof existingUser.fanCoins === 'number' ? existingUser.fanCoins : 0,
      checkinsCount: typeof existingUser.checkinsCount === 'number' ? existingUser.checkinsCount : 0,
      createdAt: existingUser.createdAt || nowIso,
    };

    tx.set(leagueRef, leagueRecord);
    tx.set(memberRef, memberRecord);
    tx.set(userRef, updatedUser, { merge: true });

    return {
      ok: true,
      league: leagueRecord,
      member: memberRecord,
      user: updatedUser,
    };
  });

  // Populam imediat piata ligii noi cu jucatori liberi per pozitie
  await ensureFreeAgentListings(leagueId, firestore);

  return result;
});

/**
 * Alatura utilizatorul curent unei ligi dupa codul de invitatie (`code`).
 * - Setarea `requireApproval` provine EXCLUSIV din documentul ligii (`league.requireApproval`).
 * - Un utilizator deja activ nu isi poate reseta bugetul si nu poate schimba liga activa.
 */
export const joinLeagueByCode = onCall<
  {
    code: string;
    claimStarterPack?: boolean;
  },
  Promise<{
    ok: boolean;
    isPending: boolean;
    status: 'active' | 'pending_approval';
    league: StoredLeagueRecord;
    member?: StoredLeagueMemberRecord;
    requestId?: string;
    user: StoredUserRecord;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a intra într-o ligă.');
  }

  const rawCode = typeof request.data?.code === 'string' ? request.data.code : '';
  const cleanCode = extractLeagueCode(rawCode);
  if (!cleanCode) {
    throw new HttpsError('invalid-argument', 'Te rugăm să introduci un cod de ligă valid.');
  }

  const firestore = db();
  const nowIso = new Date().toISOString();

  // Cautam liga dupa cod (fara auto-creare de ligi hardcodate)
  const leagueSnap = await firestore
    .collection('leagues')
    .where('code', '==', cleanCode)
    .limit(1)
    .get();

  if (leagueSnap.empty) {
    throw new HttpsError(
      'not-found',
      `Nu am găsit nicio ligă cu codul "${cleanCode}". Verifică codul primit de la prietenul tău.`
    );
  }

  const leagueDoc = leagueSnap.docs[0];
  const league = {
    ...(leagueDoc.data() as StoredLeagueRecord),
    id: leagueDoc.id,
  };

  const isCreator = league.creatorId === uid;
  const needsApproval = !isCreator && Boolean(league.requireApproval);

  const userRef = firestore.collection('users').doc(uid);
  const memberDocId = `${league.id}_${uid}`;
  const memberRef = firestore.collection('league_members').doc(memberDocId);

  return firestore.runTransaction(async (tx) => {
    const [userSnap, existingMemberSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(memberRef),
    ]);

    const existingUser = (userSnap.exists ? userSnap.data() : {}) as Partial<StoredUserRecord>;
    const existingMember = (
      existingMemberSnap.exists ? existingMemberSnap.data() : null
    ) as Partial<StoredLeagueMemberRecord> | null;

    const existingLeagueId =
      typeof existingUser.leagueId === 'string' ? existingUser.leagueId.trim() : '';

    if (existingLeagueId && existingLeagueId !== league.id && existingUser.leagueStatus === 'active') {
      throw new HttpsError('failed-precondition', 'Faci deja parte dintr-o altă ligă activă.');
    }

    const userName =
      existingUser.name ||
      (typeof request.auth?.token?.name === 'string' ? request.auth.token.name : '') ||
      'Manager SuperLiga';
    const userTeamName = existingUser.teamName || `${userName} FC`;
    const userAvatar = existingUser.avatar || buildDefaultAvatar(userName);
    const userEmail = (
      existingUser.email ||
      (typeof request.auth?.token?.email === 'string' ? request.auth.token.email : '')
    )
      .trim()
      .toLowerCase();

    // Daca utilizatorul este deja membru activ in ACEEASI liga: retur idempotent fara reset buget
    if (existingLeagueId === league.id && existingUser.leagueStatus === 'active') {
      const preservedMember: StoredLeagueMemberRecord = {
        id: memberDocId,
        leagueId: league.id,
        leagueCode: league.code,
        userId: uid,
        name: existingMember?.name || userName,
        teamName: existingMember?.teamName || userTeamName,
        avatar: existingMember?.avatar || userAvatar,
        role: existingMember?.role || (isCreator ? 'creator' : 'member'),
        totalPoints: typeof existingMember?.totalPoints === 'number' ? existingMember.totalPoints : 0,
        matchdayPoints: typeof existingMember?.matchdayPoints === 'number' ? existingMember.matchdayPoints : 0,
        matchdayGameweek: typeof existingMember?.matchdayGameweek === 'number' ? existingMember.matchdayGameweek : 0,
        squadValue: typeof existingMember?.squadValue === 'number' ? existingMember.squadValue : 0,
        rank: typeof existingMember?.rank === 'number' ? existingMember.rank : 1,
        formation: existingMember?.formation || '4-4-2',
        startingLineup: Array.isArray(existingMember?.startingLineup) ? existingMember.startingLineup : [],
        joinedAt: existingMember?.joinedAt || nowIso,
        updatedAt: existingMember?.updatedAt || nowIso,
      };

      const preservedUser: StoredUserRecord = {
        id: uid,
        email: userEmail,
        name: userName,
        teamName: userTeamName,
        avatar: userAvatar,
        favoriteClubId: existingUser.favoriteClubId || 'c_fcsb',
        budget:
          typeof existingUser.budget === 'number'
            ? existingUser.budget
            : league.budget || DEFAULT_STARTING_BUDGET,
        membership: existingUser.membership || 'gratuit',
        starterPackClaimed: Boolean(existingUser.starterPackClaimed),
        leagueId: league.id,
        leagueName: league.name,
        leagueCode: league.code,
        leagueStatus: 'active',
        fanCoins: typeof existingUser.fanCoins === 'number' ? existingUser.fanCoins : 0,
        checkinsCount: typeof existingUser.checkinsCount === 'number' ? existingUser.checkinsCount : 0,
        createdAt: existingUser.createdAt || nowIso,
      };

      return {
        ok: true,
        isPending: false,
        status: 'active' as const,
        league,
        member: preservedMember,
        user: preservedUser,
      };
    }

    if (needsApproval) {
      const requestId = `req_${league.id}_${uid}`;
      const reqRef = firestore.collection('league_requests').doc(requestId);

      tx.set(
        reqRef,
        {
          id: requestId,
          leagueId: league.id,
          leagueCode: league.code,
          leagueName: league.name,
          userId: uid,
          userName,
          userEmail,
          teamName: userTeamName,
          status: 'pending',
          createdAt: nowIso,
        },
        { merge: true }
      );

      const updatedUser: StoredUserRecord = {
        id: uid,
        email: userEmail,
        name: userName,
        teamName: userTeamName,
        avatar: userAvatar,
        favoriteClubId: existingUser.favoriteClubId || 'c_fcsb',
        budget:
          typeof existingUser.budget === 'number'
            ? existingUser.budget
            : league.budget || DEFAULT_STARTING_BUDGET,
        membership: existingUser.membership || 'gratuit',
        starterPackClaimed: false,
        leagueId: league.id,
        leagueName: league.name,
        leagueCode: league.code,
        leagueStatus: 'pending_approval',
        fanCoins: typeof existingUser.fanCoins === 'number' ? existingUser.fanCoins : 0,
        checkinsCount: typeof existingUser.checkinsCount === 'number' ? existingUser.checkinsCount : 0,
        createdAt: existingUser.createdAt || nowIso,
      };

      tx.set(userRef, updatedUser, { merge: true });

      return {
        ok: true,
        isPending: true,
        status: 'pending_approval' as const,
        league,
        requestId,
        user: updatedUser,
      };
    }

    const memberRecord: StoredLeagueMemberRecord = {
      id: memberDocId,
      leagueId: league.id,
      leagueCode: league.code,
      userId: uid,
      name: userName,
      teamName: userTeamName,
      avatar: userAvatar,
      role: isCreator ? 'creator' : 'member',
      totalPoints: typeof existingMember?.totalPoints === 'number' ? existingMember.totalPoints : 0,
      matchdayPoints: typeof existingMember?.matchdayPoints === 'number' ? existingMember.matchdayPoints : 0,
      matchdayGameweek: typeof existingMember?.matchdayGameweek === 'number' ? existingMember.matchdayGameweek : 0,
      squadValue: typeof existingMember?.squadValue === 'number' ? existingMember.squadValue : 0,
      rank: typeof existingMember?.rank === 'number' ? existingMember.rank : 1,
      formation: existingMember?.formation || '4-4-2',
      startingLineup: Array.isArray(existingMember?.startingLineup) ? existingMember.startingLineup : [],
      joinedAt: existingMember?.joinedAt || nowIso,
      updatedAt: nowIso,
    };

    const claimStarterPack =
      typeof request.data?.claimStarterPack === 'boolean'
        ? request.data.claimStarterPack
        : Boolean(existingUser.starterPackClaimed);

    const updatedUser: StoredUserRecord = {
      id: uid,
      email: userEmail,
      name: userName,
      teamName: userTeamName,
      avatar: userAvatar,
      favoriteClubId: existingUser.favoriteClubId || 'c_fcsb',
      budget: league.budget || DEFAULT_STARTING_BUDGET,
      membership: existingUser.membership || 'gratuit',
      starterPackClaimed: claimStarterPack,
      leagueId: league.id,
      leagueName: league.name,
      leagueCode: league.code,
      leagueStatus: 'active',
      fanCoins: typeof existingUser.fanCoins === 'number' ? existingUser.fanCoins : 0,
      checkinsCount: typeof existingUser.checkinsCount === 'number' ? existingUser.checkinsCount : 0,
      createdAt: existingUser.createdAt || nowIso,
    };

    tx.set(memberRef, memberRecord, { merge: true });
    tx.set(userRef, updatedUser, { merge: true });

    if (!isCreator && !existingMember) {
      const joinNewsId = `news_join_${league.id}_${uid.slice(0, 6)}`;
      tx.set(firestore.collection('league_news').doc(joinNewsId), {
        id: joinNewsId,
        leagueId: league.id,
        userId: uid,
        timestamp: Date.now(),
        date: formatShortRoDateServer(),
        tag: 'ETAPĂ',
        title: userTeamName,
        summary: `${userName} a intrat în ligă`,
        content: '',
      });
    }

    return {
      ok: true,
      isPending: false,
      status: 'active' as const,
      league,
      member: memberRecord,
      user: updatedUser,
    };
  });
});

/**
 * Aproba sau respinge o cerere de aderare la liga (`league_requests/{requestId}`).
 * Poate fi apelata doar de creatorul ligii sau de un administrator (`admins/{uid}`).
 * La aprobare, scrie membrul in `league_members/{leagueId}_{userId}` si actualizeaza `users/{userId}`.
 */
export const respondLeagueJoinRequest = onCall<
  {
    requestId: string;
    decision: 'accepted' | 'rejected';
    starterSquad?: unknown;
  },
  Promise<{
    ok: boolean;
    status: 'accepted' | 'rejected';
    member?: StoredLeagueMemberRecord;
  }>
>({ cors: true }, async (request) => {
  const callerUid = request.auth?.uid;
  if (!callerUid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const requestId = typeof request.data?.requestId === 'string' ? request.data.requestId.trim() : '';
  const decision = request.data?.decision;

  if (!requestId || (decision !== 'accepted' && decision !== 'rejected')) {
    throw new HttpsError('invalid-argument', 'ID-ul cererii și decizia (accepted / rejected) sunt obligatorii.');
  }

  const firestore = db();
  const reqRef = firestore.collection('league_requests').doc(requestId);
  const adminRef = firestore.collection('admins').doc(callerUid);

  const [reqSnap, adminSnap] = await Promise.all([reqRef.get(), adminRef.get()]);
  if (!reqSnap.exists) {
    throw new HttpsError('not-found', 'Cererea de aderare nu a fost găsită.');
  }

  const reqData = reqSnap.data() as {
    id: string;
    leagueId: string;
    leagueCode: string;
    leagueName: string;
    userId: string;
    userName: string;
    userEmail: string;
    teamName: string;
    status: 'pending' | 'accepted' | 'rejected';
  };

  if (reqData.status !== 'pending') {
    throw new HttpsError(
      'failed-precondition',
      `Cererea de aderare a fost deja procesată (status: ${reqData.status}).`
    );
  }

  const leagueRef = firestore.collection('leagues').doc(reqData.leagueId);
  const leagueSnap = await leagueRef.get();
  if (!leagueSnap.exists) {
    throw new HttpsError('not-found', 'Liga asociată cererii nu există.');
  }
  const leagueData = leagueSnap.data() as StoredLeagueRecord;

  const isCallerAdmin = adminSnap.exists;
  const isCallerLeagueCreator = leagueData.creatorId === callerUid;

  if (!isCallerAdmin && !isCallerLeagueCreator) {
    throw new HttpsError(
      'permission-denied',
      'Doar creatorul ligii sau un administrator poate aproba sau respinge cererile de aderare.'
    );
  }

  const targetUserRef = firestore.collection('users').doc(reqData.userId);
  const nowIso = new Date().toISOString();

  if (decision === 'rejected') {
    await firestore.runTransaction(async (tx) => {
      const freshReqSnap = await tx.get(reqRef);
      if (!freshReqSnap.exists) {
        throw new HttpsError('not-found', 'Cererea de aderare nu a fost găsită.');
      }
      if (freshReqSnap.data()?.status !== 'pending') {
        throw new HttpsError('failed-precondition', 'Cererea de aderare a fost deja procesată.');
      }
      tx.set(reqRef, { status: 'rejected', updatedAt: nowIso }, { merge: true });
      tx.set(
        targetUserRef,
        {
          id: reqData.userId,
          leagueStatus: 'none',
          leagueId: '',
          leagueName: '',
          leagueCode: '',
        },
        { merge: true }
      );
    });
    return { ok: true, status: 'rejected' };
  }

  const memberDocId = `${reqData.leagueId}_${reqData.userId}`;
  const memberRef = firestore.collection('league_members').doc(memberDocId);
  const squadRef = firestore.collection('squads').doc(reqData.userId);
  const starterCatalog = await prepareStarterCatalogBeforeTx(firestore, reqData.leagueId);

  return firestore.runTransaction(async (tx) => {
    const [freshReqSnap, freshLeagueSnap, targetUserSnap, existingMemberSnap, existingSquadSnap] =
      await Promise.all([
        tx.get(reqRef),
        tx.get(leagueRef),
        tx.get(targetUserRef),
        tx.get(memberRef),
        tx.get(squadRef),
      ]);

    if (!freshReqSnap.exists) {
      throw new HttpsError('not-found', 'Cererea de aderare nu a fost găsită.');
    }
    if (freshReqSnap.data()?.status !== 'pending') {
      throw new HttpsError(
        'failed-precondition',
        'Această cerere de aderare a fost deja procesată.'
      );
    }

    const freshLeagueData = freshLeagueSnap.exists
      ? (freshLeagueSnap.data() as StoredLeagueRecord)
      : leagueData;

    const existingTargetUser = (
      targetUserSnap.exists ? targetUserSnap.data() : {}
    ) as Partial<StoredUserRecord>;
    const existingTargetLeagueId =
      typeof existingTargetUser.leagueId === 'string' ? existingTargetUser.leagueId.trim() : '';
    if (
      existingTargetLeagueId &&
      existingTargetLeagueId !== reqData.leagueId &&
      existingTargetUser.leagueStatus === 'active'
    ) {
      throw new HttpsError(
        'failed-precondition',
        'Managerul face deja parte dintr-o altă ligă activă.'
      );
    }
    const existingMember = existingMemberSnap.exists
      ? (existingMemberSnap.data() as Partial<StoredLeagueMemberRecord>)
      : null;
    const existingSquad = existingSquadSnap.exists ? existingSquadSnap.data() || {} : null;
    const alreadyHasSquad =
      Boolean(existingSquad) &&
      existingSquad?.leagueId === reqData.leagueId &&
      getOwnedSquadIds(existingSquad).length > 0;

    // Ignoram complet `request.data.starterSquad` — generam lotul de debut exclusiv pe server
    const generatedPlan = alreadyHasSquad
      ? null
      : await generateStarterSquadForLeagueInTx(tx, firestore, {
          leagueId: reqData.leagueId,
          uid: reqData.userId,
          maxSameClubPlayers: freshLeagueData.maxSameClubPlayers || DEFAULT_MAX_SAME_CLUB,
          source: 'league_approval',
          catalog: starterCatalog,
          nowIso,
        });

    const userName = existingTargetUser.name || reqData.userName || 'Manager SuperLiga';
    const teamName = existingTargetUser.teamName || reqData.teamName || `${userName} FC`;
    const avatar = existingTargetUser.avatar || buildDefaultAvatar(userName);

    const memberRecord: StoredLeagueMemberRecord = {
      id: memberDocId,
      leagueId: reqData.leagueId,
      leagueCode: freshLeagueData.code || reqData.leagueCode,
      userId: reqData.userId,
      name: userName,
      teamName,
      avatar,
      role: 'member',
      totalPoints: typeof existingMember?.totalPoints === 'number' ? existingMember.totalPoints : 0,
      matchdayPoints:
        typeof existingMember?.matchdayPoints === 'number' ? existingMember.matchdayPoints : 0,
      matchdayGameweek:
        typeof existingMember?.matchdayGameweek === 'number' ? existingMember.matchdayGameweek : 0,
      squadValue: generatedPlan
        ? generatedPlan.result.squadValue
        : Number(existingSquad?.squadValue) || 0,
      rank: typeof existingMember?.rank === 'number' ? existingMember.rank : 1,
      formation: generatedPlan
        ? generatedPlan.result.formation
        : String(existingSquad?.formation || '4-4-2'),
      startingLineup: generatedPlan
        ? generatedPlan.result.startingLineup
        : Array.isArray(existingMember?.startingLineup)
          ? existingMember.startingLineup
          : [],
      joinedAt: existingMember?.joinedAt || nowIso,
      updatedAt: nowIso,
    };

    if (generatedPlan) {
      generatedPlan.commitWrites();
    }

    tx.set(reqRef, { status: 'accepted', updatedAt: nowIso }, { merge: true });
    tx.set(memberRef, memberRecord, { merge: true });
    tx.set(
      targetUserRef,
      {
        id: reqData.userId,
        leagueId: reqData.leagueId,
        leagueName: freshLeagueData.name || reqData.leagueName,
        leagueCode: freshLeagueData.code || reqData.leagueCode,
        leagueStatus: 'active',
        budget: freshLeagueData.budget || existingTargetUser.budget || DEFAULT_STARTING_BUDGET,
        starterPackClaimed: true,
      },
      { merge: true }
    );

    const approveNewsId = `news_join_${reqData.leagueId}_${reqData.userId.slice(0, 6)}`;
    tx.set(firestore.collection('league_news').doc(approveNewsId), {
      id: approveNewsId,
      leagueId: reqData.leagueId,
      userId: reqData.userId,
      timestamp: Date.now(),
      date: formatShortRoDateServer(),
      tag: 'ETAPĂ',
      title: teamName,
      summary: `${userName} a intrat în ligă`,
      content: '',
    });

    return {
      ok: true,
      status: 'accepted' as const,
      member: memberRecord,
    };
  });
});

/**
 * Aloca lotul de debut generat pe server in `squads/{uid}` si `leagues/{leagueId}/owned_players/{playerId}`
 * (doar daca lotul curent este gol), marcheaza `starterPackClaimed: true` in `users/{uid}`
 * si sincronizeaza primul 11 si valoarea calculata pe server in `league_members/{leagueId}_{uid}`.
 * Ignora orice jucatori sau valori trimise de client.
 */
export const saveStarterSquad = onCall<
  Record<string, unknown> | undefined,
  Promise<{
    ok: boolean;
    leagueId: string;
    formation: string;
    startingSlots: Record<string, string | null>;
    benchPlayerIds: string[];
    captainPlayerId: string | null;
    squadValue: number;
    startingLineup: StartingLineupSlot[];
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a primi lotul de debut.');
  }

  const firestore = db();
  const userRef = firestore.collection('users').doc(uid);
  const squadRef = firestore.collection('squads').doc(uid);

  const preUserSnap = await userRef.get();
  const preUser = (preUserSnap.exists ? preUserSnap.data() : {}) as Partial<StoredUserRecord>;
  const preLeagueId = typeof preUser.leagueId === 'string' ? preUser.leagueId.trim() : '';
  if (!preLeagueId || preUser.leagueStatus === 'pending_approval') {
    throw new HttpsError(
      'failed-precondition',
      'Trebuie să faci parte dintr-o ligă activă înainte de alocarea lotului de debut.'
    );
  }

  const starterCatalog = await prepareStarterCatalogBeforeTx(firestore, preLeagueId);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [userSnap, squadSnap] = await Promise.all([tx.get(userRef), tx.get(squadRef)]);
    const existingUser = (userSnap.exists ? userSnap.data() : {}) as Partial<StoredUserRecord>;
    const leagueId = typeof existingUser.leagueId === 'string' ? existingUser.leagueId.trim() : '';

    if (!leagueId || existingUser.leagueStatus === 'pending_approval') {
      throw new HttpsError(
        'failed-precondition',
        'Trebuie să faci parte dintr-o ligă activă înainte de alocarea lotului de debut.'
      );
    }

    const leagueRef = firestore.collection('leagues').doc(leagueId);
    const memberDocId = `${leagueId}_${uid}`;
    const memberRef = firestore.collection('league_members').doc(memberDocId);

    const [leagueSnap, memberSnap] = await Promise.all([tx.get(leagueRef), tx.get(memberRef)]);
    if (!leagueSnap.exists) {
      throw new HttpsError('failed-precondition', 'Liga asociată nu există.');
    }

    if (squadSnap.exists) {
      const existingIds = getOwnedSquadIds(squadSnap.data());
      if (existingIds.length > 0) {
        throw new HttpsError(
          'failed-precondition',
          'Lotul există deja; folosește saveLineup.'
        );
      }
    }

    const leagueData = leagueSnap.data() as StoredLeagueRecord;
    const generatedPlan = await generateStarterSquadForLeagueInTx(tx, firestore, {
      leagueId,
      uid,
      maxSameClubPlayers: leagueData.maxSameClubPlayers || DEFAULT_MAX_SAME_CLUB,
      source: 'starter_squad',
      catalog: starterCatalog,
      nowIso,
    });

    generatedPlan.commitWrites();

    tx.set(
      userRef,
      {
        id: uid,
        starterPackClaimed: true,
      },
      { merge: true }
    );

    const existingMember = memberSnap.exists ? memberSnap.data() || {} : {};
    const userName = existingUser.name || existingMember.name || 'Manager SuperLiga';
    const userTeamName = existingUser.teamName || existingMember.teamName || `${userName} FC`;
    const userAvatar = existingUser.avatar || existingMember.avatar || buildDefaultAvatar(userName);

    tx.set(
      memberRef,
      {
        id: memberDocId,
        leagueId,
        leagueCode: leagueData.code || existingUser.leagueCode || '',
        userId: uid,
        name: userName,
        teamName: userTeamName,
        avatar: userAvatar,
        formation: generatedPlan.result.formation,
        squadValue: generatedPlan.result.squadValue,
        startingLineup: generatedPlan.result.startingLineup,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    return {
      ok: true,
      leagueId,
      formation: generatedPlan.result.formation,
      startingSlots: generatedPlan.result.startingSlots,
      benchPlayerIds: generatedPlan.result.benchPlayerIds,
      captainPlayerId: generatedPlan.result.captainPlayerId,
      squadValue: generatedPlan.result.squadValue,
      startingLineup: generatedPlan.result.startingLineup,
    };
  });
});

/**
 * Actualizeaza setarile unei ligi (`leagues/{leagueId}`).
 * Poate fi apelata doar de creatorul ligii sau de un administrator (`admins/{uid}`).
 */
export const updateLeagueSettingsServer = onCall<
  {
    leagueId: string;
    name?: string;
    startingBudget?: number;
    maxSquadSize?: number;
    maxSameClubPlayers?: number;
    allowMemberAuctions?: boolean;
    transferWindowOpen?: boolean;
    requireApproval?: boolean;
  },
  Promise<{ ok: boolean; league: StoredLeagueRecord }>
>({ cors: true }, async (request) => {
  const callerUid = request.auth?.uid;
  if (!callerUid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const leagueId = typeof request.data?.leagueId === 'string' ? request.data.leagueId.trim() : '';
  if (!leagueId) {
    throw new HttpsError('invalid-argument', 'ID-ul ligii este obligatoriu.');
  }

  const firestore = db();
  const leagueRef = firestore.collection('leagues').doc(leagueId);
  const adminRef = firestore.collection('admins').doc(callerUid);

  const [leagueSnap, adminSnap] = await Promise.all([leagueRef.get(), adminRef.get()]);
  if (!leagueSnap.exists) {
    throw new HttpsError('not-found', 'Liga specificată nu există.');
  }

  const existing = leagueSnap.data() as StoredLeagueRecord;
  if (existing.creatorId !== callerUid && !adminSnap.exists) {
    throw new HttpsError('permission-denied', 'Doar creatorul ligii sau un administrator poate modifica setările ligii.');
  }

  const updated: StoredLeagueRecord = {
    ...existing,
    name: typeof request.data?.name === 'string' && request.data.name.trim() ? request.data.name.trim() : existing.name,
    budget:
      typeof request.data?.startingBudget === 'number' && Number.isFinite(request.data.startingBudget)
        ? Math.round(request.data.startingBudget)
        : existing.budget,
    maxSquadSize:
      typeof request.data?.maxSquadSize === 'number' && Number.isFinite(request.data.maxSquadSize)
        ? Math.round(request.data.maxSquadSize)
        : existing.maxSquadSize,
    maxSameClubPlayers:
      typeof request.data?.maxSameClubPlayers === 'number' && Number.isFinite(request.data.maxSameClubPlayers)
        ? Math.round(request.data.maxSameClubPlayers)
        : existing.maxSameClubPlayers,
    allowMemberAuctions:
      typeof request.data?.allowMemberAuctions === 'boolean'
        ? request.data.allowMemberAuctions
        : existing.allowMemberAuctions ?? true,
    transferWindowOpen:
      typeof request.data?.transferWindowOpen === 'boolean'
        ? request.data.transferWindowOpen
        : existing.transferWindowOpen ?? true,
    requireApproval:
      typeof request.data?.requireApproval === 'boolean'
        ? request.data.requireApproval
        : Boolean(existing.requireApproval),
  };

  await leagueRef.set(updated, { merge: true });
  return { ok: true, league: updated };
});

const MAX_AVATAR_LENGTH = 350_000;

/**
 * Actualizeaza poza de profil (`avatar`), numele managerului (`name`) si/sau numele echipei (`teamName`) in `users/{uid}`
 * si sincronizeaza automat modificarile in `league_members/{leagueId}_{uid}`.
 */
export const updateUserProfileServer = onCall<
  {
    avatar?: string;
    name?: string;
    teamName?: string;
  },
  Promise<{ ok: boolean; avatar: string; name: string; teamName: string }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  let cleanAvatar: string | undefined;
  if (request.data?.avatar !== undefined) {
    const rawAvatar = typeof request.data.avatar === 'string' ? request.data.avatar.trim() : '';
    const isValidScheme =
      rawAvatar.startsWith('data:image/') ||
      rawAvatar.startsWith('https://') ||
      rawAvatar.startsWith('http://');
    if (!rawAvatar || !isValidScheme || rawAvatar.length > MAX_AVATAR_LENGTH) {
      throw new HttpsError(
        'invalid-argument',
        'Formatul pozei de profil este invalid sau fișierul este prea mare.'
      );
    }
    cleanAvatar = rawAvatar;
  }

  let cleanName: string | undefined;
  if (request.data?.name !== undefined) {
    const rawName = typeof request.data.name === 'string' ? request.data.name.trim() : '';
    if (rawName.length < 2 || rawName.length > 50) {
      throw new HttpsError(
        'invalid-argument',
        'Numele managerului trebuie să aibă între 2 și 50 de caractere.'
      );
    }
    cleanName = rawName;
  }

  let cleanTeamName: string | undefined;
  if (request.data?.teamName !== undefined) {
    const rawTeamName = typeof request.data.teamName === 'string' ? request.data.teamName.trim() : '';
    if (rawTeamName.length < 2 || rawTeamName.length > 50) {
      throw new HttpsError(
        'invalid-argument',
        'Numele echipei trebuie să aibă între 2 și 50 de caractere.'
      );
    }
    cleanTeamName = rawTeamName;
  }

  if (cleanAvatar === undefined && cleanName === undefined && cleanTeamName === undefined) {
    throw new HttpsError('invalid-argument', 'Nu au fost furnizate date pentru actualizare.');
  }

  const firestore = db();
  const userRef = firestore.collection('users').doc(uid);

  return firestore.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'Profilul utilizatorului nu a fost găsit.');
    }

    const existingUser = userSnap.data() as StoredUserRecord;
    const leagueId = typeof existingUser.leagueId === 'string' ? existingUser.leagueId.trim() : '';
    const memberRef = leagueId ? firestore.collection('league_members').doc(`${leagueId}_${uid}`) : null;
    const memberSnap = memberRef ? await tx.get(memberRef) : null;

    const nextAvatar = cleanAvatar ?? existingUser.avatar;
    const nextName = cleanName ?? existingUser.name;
    const nextTeamName = cleanTeamName ?? existingUser.teamName;

    tx.update(userRef, {
      avatar: nextAvatar,
      name: nextName,
      teamName: nextTeamName,
    });

    if (memberRef && memberSnap?.exists) {
      tx.update(memberRef, {
        avatar: nextAvatar,
        name: nextName,
        teamName: nextTeamName,
      });
    }

    return {
      ok: true,
      avatar: nextAvatar,
      name: nextName,
      teamName: nextTeamName,
    };
  });
});

/**
 * Șterge complet un cont de manager (exclusiv admini `admins/{uid}`):
 * - curăță `users/{targetUserId}`, `squads/{targetUserId}`, `league_members`, `owned_players`,
 *   listările din `transfer_market`, ofertele din `market_bids` și cererile din `league_requests`;
 * - șterge contul din Firebase Auth (tratând `auth/user-not-found` ca succes).
 */
export const deleteUserAccountAdmin = onCall<
  { targetUserId: string },
  Promise<{ success: boolean; deletedUserId: string }>
>({ region: 'europe-west1', cors: true }, async (request) => {
  const callerUid = request.auth?.uid;
  if (!callerUid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const firestore = db();
  const adminSnap = await firestore.collection('admins').doc(callerUid).get();
  if (!adminSnap.exists) {
    throw new HttpsError(
      'permission-denied',
      'Doar administratorii autorizați pot șterge conturi de manager.'
    );
  }

  const targetUserId =
    typeof request.data?.targetUserId === 'string' ? request.data.targetUserId.trim() : '';
  if (!targetUserId) {
    throw new HttpsError('invalid-argument', 'targetUserId este obligatoriu.');
  }

  if (targetUserId === callerUid) {
    throw new HttpsError(
      'failed-precondition',
      'Nu îți poți șterge propriul cont de administrator.'
    );
  }

  const userRef = firestore.collection('users').doc(targetUserId);
  const squadRef = firestore.collection('squads').doc(targetUserId);
  const [userSnap, squadSnap] = await Promise.all([userRef.get(), squadRef.get()]);

  const userData = userSnap.exists ? (userSnap.data() as Partial<StoredUserRecord>) : null;
  const squadData = squadSnap.exists ? squadSnap.data() : null;
  const leagueId = String(userData?.leagueId || squadData?.leagueId || '').trim();

  const refsToDelete = new Map<string, FirebaseFirestore.DocumentReference>();
  const addRef = (ref: FirebaseFirestore.DocumentReference) => {
    refsToDelete.set(ref.path, ref);
  };

  if (leagueId) {
    addRef(firestore.collection('league_members').doc(`${leagueId}_${targetUserId}`));
    const ownedSnap = await ownedPlayersCollection(firestore, leagueId)
      .where('ownerId', '==', targetUserId)
      .get();
    ownedSnap.forEach((docSnap) => addRef(docSnap.ref));
  }

  const [
    memberByUserSnap,
    listingsSnap,
    bidsByBidderSnap,
    bidsBySellerSnap,
    joinRequestsSnap,
  ] = await Promise.all([
    firestore.collection('league_members').where('userId', '==', targetUserId).get(),
    firestore.collection('transfer_market').where('sellerId', '==', targetUserId).get(),
    firestore.collection('market_bids').where('bidderId', '==', targetUserId).get(),
    firestore.collection('market_bids').where('sellerId', '==', targetUserId).get(),
    firestore.collection('league_requests').where('userId', '==', targetUserId).get(),
  ]);

  memberByUserSnap.forEach((docSnap) => addRef(docSnap.ref));
  listingsSnap.forEach((docSnap) => addRef(docSnap.ref));
  bidsByBidderSnap.forEach((docSnap) => addRef(docSnap.ref));
  bidsBySellerSnap.forEach((docSnap) => addRef(docSnap.ref));
  joinRequestsSnap.forEach((docSnap) => addRef(docSnap.ref));

  addRef(squadRef);
  addRef(userRef);

  const allRefs = Array.from(refsToDelete.values());
  const BATCH_CHUNK = 450;
  for (let i = 0; i < allRefs.length; i += BATCH_CHUNK) {
    const batch = firestore.batch();
    for (const ref of allRefs.slice(i, i + BATCH_CHUNK)) {
      batch.delete(ref);
    }
    await batch.commit();
  }

  try {
    await getAuth().deleteUser(targetUserId);
  } catch (authErr: any) {
    if (authErr?.code !== 'auth/user-not-found') {
      throw new HttpsError(
        'internal',
        authErr?.message || 'Datele din Firestore au fost curățate, dar ștergerea din Firebase Auth a eșuat.'
      );
    }
  }

  return {
    success: true,
    deletedUserId: targetUserId,
  };
});

/**
 * Elimină un manager dintr-o ligă (exclusiv creatorul ligii sau un admin global `admins/{uid}`):
 * - șterge membrul din `league_members` și cererile lui `league_requests` din această ligă;
 * - eliberează jucătorii deținuți din `leagues/{leagueId}/owned_players`;
 * - curăță listările din `transfer_market` și ofertele din `market_bids` din această ligă;
 * - șterge `squads/{targetUserId}` și resetează câmpurile de ligă de pe `users/{targetUserId}` (contul rămâne activ);
 * - scrie o știre în `league_news`.
 */
export const removeLeagueMember = onCall<
  { leagueId: string; targetUserId: string },
  Promise<{ success: boolean; removedUserId: string; releasedPlayersCount: number }>
>({ region: 'europe-west1', cors: true }, async (request) => {
  const callerUid = request.auth?.uid;
  if (!callerUid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const leagueId = typeof request.data?.leagueId === 'string' ? request.data.leagueId.trim() : '';
  const targetUserId =
    typeof request.data?.targetUserId === 'string' ? request.data.targetUserId.trim() : '';

  if (!leagueId || !targetUserId) {
    throw new HttpsError('invalid-argument', 'leagueId și targetUserId sunt obligatorii.');
  }

  const firestore = db();
  const leagueRef = firestore.collection('leagues').doc(leagueId);
  const adminRef = firestore.collection('admins').doc(callerUid);
  const [leagueSnap, adminSnap] = await Promise.all([leagueRef.get(), adminRef.get()]);

  if (!leagueSnap.exists) {
    throw new HttpsError('not-found', 'Liga nu a fost găsită.');
  }

  const leagueData = (leagueSnap.data() || {}) as Partial<StoredLeagueRecord>;
  const leagueCreatorId = String(leagueData.creatorId || '').trim();
  const isCreator = leagueCreatorId === callerUid;
  const isGlobalAdmin = adminSnap.exists;

  if (!isCreator && !isGlobalAdmin) {
    throw new HttpsError(
      'permission-denied',
      'Doar creatorul ligii sau un administrator global poate elimina manageri din ligă.'
    );
  }

  if (targetUserId === callerUid || (leagueCreatorId && targetUserId === leagueCreatorId)) {
    throw new HttpsError('failed-precondition', 'Creatorul ligii nu poate fi eliminat.');
  }

  const memberRef = firestore.collection('league_members').doc(`${leagueId}_${targetUserId}`);
  const userRef = firestore.collection('users').doc(targetUserId);
  const squadRef = firestore.collection('squads').doc(targetUserId);

  const [memberSnap, userSnap, squadSnap] = await Promise.all([
    memberRef.get(),
    userRef.get(),
    squadRef.get(),
  ]);

  const userData = userSnap.exists ? (userSnap.data() as Partial<StoredUserRecord>) : null;
  const memberData = memberSnap.exists
    ? (memberSnap.data() as Partial<StoredLeagueMemberRecord>)
    : null;
  const belongsToLeague =
    memberSnap.exists || String(userData?.leagueId || '').trim() === leagueId;

  if (!belongsToLeague) {
    throw new HttpsError('not-found', 'Managerul nu face parte din această ligă.');
  }

  const [
    ownedSnap,
    listingsSnap,
    bidsByBidderSnap,
    bidsBySellerSnap,
    joinRequestsSnap,
  ] = await Promise.all([
    ownedPlayersCollection(firestore, leagueId).where('ownerId', '==', targetUserId).get(),
    firestore.collection('transfer_market').where('sellerId', '==', targetUserId).get(),
    firestore.collection('market_bids').where('bidderId', '==', targetUserId).get(),
    firestore.collection('market_bids').where('sellerId', '==', targetUserId).get(),
    firestore.collection('league_requests').where('userId', '==', targetUserId).get(),
  ]);

  const refsToDelete = new Map<string, FirebaseFirestore.DocumentReference>();
  const addDeleteRef = (ref: FirebaseFirestore.DocumentReference) => {
    refsToDelete.set(ref.path, ref);
  };

  if (memberSnap.exists) {
    addDeleteRef(memberRef);
  }
  ownedSnap.forEach((docSnap) => addDeleteRef(docSnap.ref));

  const deletedListingIds = new Set<string>();
  listingsSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (String(data.leagueId || '').trim() === leagueId) {
      addDeleteRef(docSnap.ref);
      deletedListingIds.add(docSnap.id);
    }
  });

  bidsByBidderSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (String(data.leagueId || '').trim() === leagueId) {
      addDeleteRef(docSnap.ref);
    }
  });

  bidsBySellerSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (
      String(data.leagueId || '').trim() === leagueId ||
      deletedListingIds.has(String(data.itemId || '').trim())
    ) {
      addDeleteRef(docSnap.ref);
    }
  });

  joinRequestsSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (String(data.leagueId || '').trim() === leagueId) {
      addDeleteRef(docSnap.ref);
    }
  });

  if (squadSnap.exists) {
    addDeleteRef(squadRef);
  }

  const nowIso = new Date().toISOString();
  const targetName = String(memberData?.name || userData?.name || 'Manager').trim() || 'Manager';
  const targetTeamName =
    String(memberData?.teamName || userData?.teamName || targetName).trim() || targetName;
  const newsId = `news_kick_${Date.now()}_${targetUserId.slice(0, 6)}`;
  const newsRef = firestore.collection('league_news').doc(newsId);
  const newsPayload = {
    id: newsId,
    leagueId,
    userId: targetUserId,
    title: targetTeamName,
    summary: `${targetName} a fost eliminat din ligă`,
    content: '',
    tag: 'ETAPĂ',
    timestamp: Date.now(),
    date: 'azi',
  };

  const userUpdatePayload = {
    leagueId: '',
    leagueCode: '',
    leagueName: '',
    leagueStatus: 'none' as const,
    starterPackClaimed: false,
    updatedAt: nowIso,
  };

  const allDeleteRefs = Array.from(refsToDelete.values());
  const BATCH_CHUNK = 440;

  if (allDeleteRefs.length <= BATCH_CHUNK) {
    const batch = firestore.batch();
    for (const ref of allDeleteRefs) {
      batch.delete(ref);
    }
    if (userSnap.exists) {
      batch.set(userRef, userUpdatePayload, { merge: true });
    }
    batch.set(newsRef, newsPayload);
    await batch.commit();
  } else {
    for (let i = 0; i < allDeleteRefs.length; i += BATCH_CHUNK) {
      const batch = firestore.batch();
      for (const ref of allDeleteRefs.slice(i, i + BATCH_CHUNK)) {
        batch.delete(ref);
      }
      if (i === 0) {
        if (userSnap.exists) {
          batch.set(userRef, userUpdatePayload, { merge: true });
        }
        batch.set(newsRef, newsPayload);
      }
      await batch.commit();
    }
  }

  return {
    success: true,
    removedUserId: targetUserId,
    releasedPlayersCount: ownedSnap.size,
  };
});
