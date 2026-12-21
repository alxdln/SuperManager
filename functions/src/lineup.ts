import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as logger from 'firebase-functions/logger';
import { getFirestore } from 'firebase-admin/firestore';
import {
  getFormationSlotMap,
  isValidServerFormation,
  SERVER_FORMATIONS,
  ServerTacticalFormation,
} from './formations.js';

const db = () => getFirestore();
const REGION = 'europe-west1';

export interface StartingLineupSlot {
  slotLabel: string;
  playerId: string;
  isCaptain?: boolean;
}

export interface FrozenGameweekLineup {
  userId: string;
  leagueId: string;
  gameweek: number;
  formation: string;
  startingSlots: Record<string, string | null>;
  captainPlayerId: string | null;
  lockedBudget: number;
  isOverdraftAtLock: boolean;
  frozenAt: string;
  source: string;
}

export function positiveInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
    return val;
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const parsed = Number(val.trim());
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

export function parseLockTimestampMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val;
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    const ms = Date.parse(val.trim());
    if (Number.isFinite(ms) && ms > 0) {
      return ms;
    }
  }
  return null;
}

export function evaluateLineupLock(
  seasonData: FirebaseFirestore.DocumentData | undefined | null,
  nowMs = Date.now()
): {
  isLocked: boolean;
  lockAtMs: number | null;
  lockAtIso: string | null;
  gameweek: number | null;
} {
  const lockAtMs = parseLockTimestampMs(seasonData?.lineupLockAt);
  const gameweek =
    positiveInt(seasonData?.lineupLockGameweek) ??
    positiveInt(seasonData?.currentGameweek);
  const currentGw =
    positiveInt(seasonData?.currentGameweek) ??
    positiveInt(seasonData?.lineupLockGameweek);
  const isLocked = Boolean(lockAtMs !== null && nowMs >= lockAtMs);

  return {
    isLocked,
    lockAtMs,
    lockAtIso: lockAtMs !== null ? new Date(lockAtMs).toISOString() : null,
    gameweek: currentGw ?? gameweek,
  };
}

export async function loadPlayersInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  playerIds: string[]
): Promise<Map<string, FirebaseFirestore.DocumentData>> {
  const uniqueIds = Array.from(
    new Set(playerIds.map((id) => id.trim()).filter((id) => id.length > 0))
  );
  const result = new Map<string, FirebaseFirestore.DocumentData>();
  if (uniqueIds.length === 0) {
    return result;
  }

  const allRefs = uniqueIds.map((id) => firestore.collection('all_players').doc(id));
  const allSnaps = await tx.getAll(...allRefs);
  const missingIds: string[] = [];

  allSnaps.forEach((snap, idx) => {
    const id = uniqueIds[idx];
    if (snap.exists) {
      result.set(id, snap.data() || {});
    } else {
      missingIds.push(id);
    }
  });

  if (missingIds.length > 0) {
    const customRefs = missingIds.map((id) => firestore.collection('custom_players').doc(id));
    const customSnaps = await tx.getAll(...customRefs);
    customSnaps.forEach((snap, idx) => {
      const id = missingIds[idx];
      if (snap.exists) {
        result.set(id, snap.data() || {});
      }
    });
  }

  return result;
}

export function buildServerStartingLineup(
  formation: ServerTacticalFormation,
  startingSlots: Record<string, string | null>,
  captainPlayerId: string | null
): StartingLineupSlot[] {
  const lineup: StartingLineupSlot[] = [];
  for (const slot of SERVER_FORMATIONS[formation].slots) {
    const playerId = startingSlots[slot.slotId];
    if (typeof playerId === 'string' && playerId.length > 0) {
      lineup.push({
        slotLabel: slot.slotId.toUpperCase(),
        playerId,
        ...(captainPlayerId === playerId ? { isCaptain: true } : {}),
      });
    }
  }
  return lineup;
}

export function getGameweekLineupRef(
  firestore: FirebaseFirestore.Firestore,
  gameweek: number,
  uid: string
): FirebaseFirestore.DocumentReference {
  return firestore
    .collection('gameweek_lineups')
    .doc(`gw_${gameweek}`)
    .collection('lineups')
    .doc(uid);
}

function buildSnapshotPayloadFromSquad(
  uid: string,
  gameweek: number,
  squadData: FirebaseFirestore.DocumentData,
  frozenAt: string,
  source: string,
  lockedBudget = 0
): FrozenGameweekLineup {
  const rawSlots =
    squadData?.startingSlots &&
    typeof squadData.startingSlots === 'object' &&
    !Array.isArray(squadData.startingSlots)
      ? (squadData.startingSlots as Record<string, unknown>)
      : {};
  const startingSlots: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(rawSlots)) {
    startingSlots[k] = typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
  }

  const normalizedLockedBudget =
    typeof lockedBudget === 'number' && Number.isFinite(lockedBudget) ? lockedBudget : 0;

  return {
    userId: uid,
    leagueId: typeof squadData?.leagueId === 'string' ? squadData.leagueId : '',
    gameweek,
    formation: typeof squadData?.formation === 'string' ? squadData.formation : '4-4-2',
    startingSlots,
    captainPlayerId:
      typeof squadData?.captainPlayerId === 'string' && squadData.captainPlayerId.trim().length > 0
        ? squadData.captainPlayerId.trim()
        : null,
    lockedBudget: normalizedLockedBudget,
    isOverdraftAtLock: normalizedLockedBudget < 0,
    frozenAt,
    source,
  };
}

function isFirestoreInstance(
  dbOrTx: FirebaseFirestore.Firestore | FirebaseFirestore.Transaction
): dbOrTx is FirebaseFirestore.Firestore {
  return typeof (dbOrTx as FirebaseFirestore.Firestore).collection === 'function';
}

/**
 * Creează copia înghețată a primului 11 în `gameweek_lineups/gw_{N}/lineups/{uid}`
 * din `squads/{uid}` curent. Este strict idempotent: nu suprascrie niciodată un snapshot existent.
 */
export async function ensureLineupSnapshot(
  dbOrTx: FirebaseFirestore.Firestore | FirebaseFirestore.Transaction,
  uid: string,
  gameweek: number,
  options?: {
    source?: string;
    firestore?: FirebaseFirestore.Firestore;
    preReadSquadSnap?: FirebaseFirestore.DocumentSnapshot | null;
    preReadSnapshotSnap?: FirebaseFirestore.DocumentSnapshot | null;
    preReadUserSnap?: FirebaseFirestore.DocumentSnapshot | null;
    nowIso?: string;
  }
): Promise<FrozenGameweekLineup | null> {
  if (!uid || !Number.isInteger(gameweek) || gameweek <= 0) {
    return null;
  }

  const source = options?.source || 'server_snapshot';
  const nowIso = options?.nowIso || new Date().toISOString();

  if (isFirestoreInstance(dbOrTx)) {
    const firestore = dbOrTx;
    const lineupRef = getGameweekLineupRef(firestore, gameweek, uid);
    const squadRef = firestore.collection('squads').doc(uid);
    const userRef = firestore.collection('users').doc(uid);

    return firestore.runTransaction(async (tx) => {
      const [lineupSnap, squadSnap, userSnap] = await Promise.all([
        tx.get(lineupRef),
        tx.get(squadRef),
        options?.preReadUserSnap !== undefined
          ? Promise.resolve(options.preReadUserSnap)
          : tx.get(userRef),
      ]);
      if (lineupSnap.exists) {
        return lineupSnap.data() as FrozenGameweekLineup;
      }
      if (!squadSnap.exists) {
        return null;
      }
      const userData = userSnap && userSnap.exists ? userSnap.data() || {} : {};
      const lockedBudget = typeof userData.budget === 'number' ? userData.budget : 0;
      const payload = buildSnapshotPayloadFromSquad(
        uid,
        gameweek,
        squadSnap.data() || {},
        nowIso,
        source,
        lockedBudget
      );
      tx.set(lineupRef, payload);
      return payload;
    });
  }

  const tx = dbOrTx;
  const firestore = options?.firestore || db();
  const lineupRef = getGameweekLineupRef(firestore, gameweek, uid);
  const squadRef = firestore.collection('squads').doc(uid);
  const userRef = firestore.collection('users').doc(uid);

  const snapshotSnap =
    options?.preReadSnapshotSnap !== undefined
      ? options.preReadSnapshotSnap
      : await tx.get(lineupRef);

  if (snapshotSnap && snapshotSnap.exists) {
    return snapshotSnap.data() as FrozenGameweekLineup;
  }

  const [squadSnap, userSnap] = await Promise.all([
    options?.preReadSquadSnap !== undefined
      ? Promise.resolve(options.preReadSquadSnap)
      : tx.get(squadRef),
    options?.preReadUserSnap !== undefined
      ? Promise.resolve(options.preReadUserSnap)
      : tx.get(userRef),
  ]);

  if (!squadSnap || !squadSnap.exists) {
    return null;
  }

  const userData = userSnap && userSnap.exists ? userSnap.data() || {} : {};
  const lockedBudget = typeof userData.budget === 'number' ? userData.budget : 0;

  const payload = buildSnapshotPayloadFromSquad(
    uid,
    gameweek,
    squadSnap.data() || {},
    nowIso,
    source,
    lockedBudget
  );
  tx.set(lineupRef, payload);
  return payload;
}

/**
 * Helper pentru tranzacțiile din `market.ts`:
 * Citește starea blocării și snapshot-urile existente ÎN FAZA DE CITIRE (înainte de scrieri),
 * și returnează o funcție `commitSnapshots(nowIso)` care scrie snapshot-urile lipsă din `squads/{uid}`
 * ÎNAINTE ca loturile să fie modificate de transfer.
 */
export async function prepareLockedLineupSnapshotsInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  entries: Array<{
    uid: string;
    squadSnap: FirebaseFirestore.DocumentSnapshot | null;
    userSnap?: FirebaseFirestore.DocumentSnapshot | null;
  }>,
  source = 'market_transfer',
  nowMs = Date.now()
): Promise<(nowIso: string, onlyUids?: Set<string>) => void> {
  const uniqueByUid = new Map<
    string,
    {
      squadSnap: FirebaseFirestore.DocumentSnapshot;
      userSnap?: FirebaseFirestore.DocumentSnapshot | null;
    }
  >();
  for (const entry of entries) {
    if (entry.uid && entry.squadSnap && entry.squadSnap.exists) {
      const existing = uniqueByUid.get(entry.uid);
      if (!existing) {
        uniqueByUid.set(entry.uid, {
          squadSnap: entry.squadSnap,
          ...(entry.userSnap !== undefined ? { userSnap: entry.userSnap } : {}),
        });
      } else if (existing.userSnap === undefined && entry.userSnap !== undefined) {
        existing.userSnap = entry.userSnap;
      }
    }
  }

  if (uniqueByUid.size === 0) {
    return () => {};
  }

  const seasonRef = firestore.collection('app_settings').doc('season');
  const seasonSnap = await tx.get(seasonRef);
  const lockState = evaluateLineupLock(seasonSnap.data(), nowMs);

  if (!lockState.isLocked || !lockState.gameweek) {
    return () => {};
  }

  const gw = lockState.gameweek;
  const uids = Array.from(uniqueByUid.keys());
  const lineupRefs = uids.map((uid) => getGameweekLineupRef(firestore, gw, uid));
  const existingLineupSnaps = await tx.getAll(...lineupRefs);

  const pendingToCreate: Array<{
    uid: string;
    squadSnap: FirebaseFirestore.DocumentSnapshot;
    userSnap?: FirebaseFirestore.DocumentSnapshot | null;
    lineupSnap: FirebaseFirestore.DocumentSnapshot;
  }> = [];

  uids.forEach((uid, idx) => {
    const lineupSnap = existingLineupSnaps[idx];
    const entry = uniqueByUid.get(uid)!;
    if (!lineupSnap.exists) {
      pendingToCreate.push({
        uid,
        squadSnap: entry.squadSnap,
        ...(entry.userSnap !== undefined ? { userSnap: entry.userSnap } : {}),
        lineupSnap,
      });
    }
  });

  if (pendingToCreate.length === 0) {
    return () => {};
  }

  const missingUserItems = pendingToCreate.filter((item) => item.userSnap === undefined);
  if (missingUserItems.length > 0) {
    const userRefs = missingUserItems.map((item) => firestore.collection('users').doc(item.uid));
    const fetchedUserSnaps = await tx.getAll(...userRefs);
    missingUserItems.forEach((item, idx) => {
      item.userSnap = fetchedUserSnaps[idx];
    });
  }

  return (nowIso: string, onlyUids?: Set<string>) => {
    for (const item of pendingToCreate) {
      if (onlyUids && !onlyUids.has(item.uid)) {
        continue;
      }
      const userData = item.userSnap && item.userSnap.exists ? item.userSnap.data() || {} : {};
      const lockedBudget = typeof userData.budget === 'number' ? userData.budget : 0;
      const payload = buildSnapshotPayloadFromSquad(
        item.uid,
        gw,
        item.squadSnap.data() || {},
        nowIso,
        source,
        lockedBudget
      );
      tx.set(getGameweekLineupRef(firestore, gw, item.uid), payload);
    }
  };
}

/**
 * Salvează modificările tactice ale primului 11 (`formation`, `startingSlots`, `captainPlayerId`)
 * pe server, într-o tranzacție atomică:
 * - verifică blocarea etapei (`app_settings/season.lineupLockAt`)
 * - validează formația și sloturile din `formations.ts`
 * - verifică apartenența jucătorilor din `squads/{uid}` de pe server (ignoră orice bancă/valoare din client)
 * - verifică poziția fiecărui titular din `all_players` / `custom_players`
 * - derivă `benchPlayerIds` și `league_members.startingLineup` pe server fără a modifica `squadValue`
 */
export const saveLineup = onCall<
  {
    formation: string;
    startingSlots: Record<string, string | null>;
    captainPlayerId?: string | null;
  },
  Promise<{
    ok: boolean;
    formation: string;
    startingSlots: Record<string, string | null>;
    benchPlayerIds: string[];
    captainPlayerId: string | null;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a salva echipa.');
  }

  const rawFormation = request.data?.formation;
  if (!isValidServerFormation(rawFormation)) {
    throw new HttpsError(
      'invalid-argument',
      `Formația '${String(rawFormation ?? '')}' nu este validă.`
    );
  }
  const formation = rawFormation;
  const slotMap = getFormationSlotMap(formation);

  const rawSlots = request.data?.startingSlots;
  if (typeof rawSlots !== 'object' || rawSlots === null || Array.isArray(rawSlots)) {
    throw new HttpsError(
      'invalid-argument',
      'Câmpul startingSlots trebuie să fie un obiect valid slotId -> playerId | null.'
    );
  }

  for (const key of Object.keys(rawSlots)) {
    if (!slotMap.has(key)) {
      throw new HttpsError(
        'invalid-argument',
        `Slot necunoscut '${key}' pentru formația ${formation}.`
      );
    }
  }

  const normalizedSlots: Record<string, string | null> = {};
  const starterIdsList: string[] = [];
  const starterIdsSet = new Set<string>();

  for (const slot of SERVER_FORMATIONS[formation].slots) {
    const rawVal = (rawSlots as Record<string, unknown>)[slot.slotId];
    if (rawVal === undefined || rawVal === null) {
      normalizedSlots[slot.slotId] = null;
      continue;
    }
    if (typeof rawVal !== 'string') {
      throw new HttpsError(
        'invalid-argument',
        `Valoare invalidă pentru slotul '${slot.slotId}'.`
      );
    }
    const cleanId = rawVal.trim();
    if (!cleanId) {
      normalizedSlots[slot.slotId] = null;
      continue;
    }
    if (starterIdsSet.has(cleanId)) {
      throw new HttpsError(
        'invalid-argument',
        `Jucătorul ${cleanId} apare în mai multe sloturi ale primului 11.`
      );
    }
    starterIdsSet.add(cleanId);
    starterIdsList.push(cleanId);
    normalizedSlots[slot.slotId] = cleanId;
  }

  const rawCaptain = request.data?.captainPlayerId;
  let captainPlayerId: string | null = null;
  if (rawCaptain !== undefined && rawCaptain !== null) {
    if (typeof rawCaptain !== 'string') {
      throw new HttpsError('invalid-argument', 'captainPlayerId trebuie să fie string sau null.');
    }
    const cleanCap = rawCaptain.trim();
    if (cleanCap.length > 0) {
      if (!starterIdsSet.has(cleanCap)) {
        throw new HttpsError(
          'invalid-argument',
          `Căpitanul (${cleanCap}) trebuie să fie unul dintre titularii din primul 11.`
        );
      }
      captainPlayerId = cleanCap;
    }
  }

  const firestore = db();
  const squadRef = firestore.collection('squads').doc(uid);
  const userRef = firestore.collection('users').doc(uid);
  const seasonRef = firestore.collection('app_settings').doc('season');
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return firestore.runTransaction(async (tx) => {
    const [squadSnap, userSnap, seasonSnap] = await Promise.all([
      tx.get(squadRef),
      tx.get(userRef),
      tx.get(seasonRef),
    ]);

    if (!squadSnap.exists) {
      throw new HttpsError(
        'failed-precondition',
        'Nu ai încă un lot de jucători salvat pe server.'
      );
    }

    const lockState = evaluateLineupLock(seasonSnap.data(), nowMs);
    if (lockState.isLocked) {
      const etapaLabel = lockState.gameweek ? String(lockState.gameweek) : 'curentă';
      throw new HttpsError(
        'failed-precondition',
        `Echipa este blocată pentru etapa ${etapaLabel}. Modificările se pot face după finalul etapei.`
      );
    }

    const serverSquad = squadSnap.data() || {};
    const serverOwnedSet = new Set<string>();
    const serverSlots =
      serverSquad.startingSlots && typeof serverSquad.startingSlots === 'object'
        ? (serverSquad.startingSlots as Record<string, unknown>)
        : {};

    for (const val of Object.values(serverSlots)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        serverOwnedSet.add(val.trim());
      }
    }

    const existingBenchOrder: string[] = [];
    if (Array.isArray(serverSquad.benchPlayerIds)) {
      for (const val of serverSquad.benchPlayerIds) {
        if (typeof val === 'string' && val.trim().length > 0) {
          const clean = val.trim();
          serverOwnedSet.add(clean);
          if (!existingBenchOrder.includes(clean)) {
            existingBenchOrder.push(clean);
          }
        }
      }
    }

    for (const starterId of starterIdsList) {
      if (!serverOwnedSet.has(starterId)) {
        throw new HttpsError(
          'invalid-argument',
          `Jucătorul ${starterId} nu face parte din lotul tău curent.`
        );
      }
    }

    const playersMap = await loadPlayersInTx(tx, firestore, starterIdsList);

    for (const slot of SERVER_FORMATIONS[formation].slots) {
      const pId = normalizedSlots[slot.slotId];
      if (!pId) continue;

      const pDoc = playersMap.get(pId);
      if (!pDoc) {
        throw new HttpsError(
          'invalid-argument',
          `Jucătorul ${pId} nu a fost găsit în baza de date.`
        );
      }
      const playerPos = String(pDoc.position || '').toUpperCase();
      if (playerPos !== slot.position) {
        throw new HttpsError(
          'invalid-argument',
          `Jucătorul ${pId} (${playerPos || 'necunoscut'}) nu poate juca pe postul ${slot.slotId} (${slot.position}).`
        );
      }
    }

    // Derivam banca pe server pastrand ordinea existenta, apoi fostii titulari scosi pe banca
    const derivedBenchSet = new Set<string>();
    const derivedBenchPlayerIds: string[] = [];

    for (const bId of existingBenchOrder) {
      if (serverOwnedSet.has(bId) && !starterIdsSet.has(bId) && !derivedBenchSet.has(bId)) {
        derivedBenchSet.add(bId);
        derivedBenchPlayerIds.push(bId);
      }
    }
    for (const ownedId of serverOwnedSet) {
      if (!starterIdsSet.has(ownedId) && !derivedBenchSet.has(ownedId)) {
        derivedBenchSet.add(ownedId);
        derivedBenchPlayerIds.push(ownedId);
      }
    }

    const startingLineup = buildServerStartingLineup(formation, normalizedSlots, captainPlayerId);

    // Actualizam strict campurile tactice; NU atingem squadValue
    tx.update(squadRef, {
      formation,
      startingSlots: normalizedSlots,
      benchPlayerIds: derivedBenchPlayerIds,
      captainPlayerId,
      updatedAt: nowIso,
    });

    const userData = userSnap.exists ? userSnap.data() || {} : {};
    const leagueId =
      (typeof serverSquad.leagueId === 'string' && serverSquad.leagueId) ||
      (typeof userData.leagueId === 'string' && userData.leagueId) ||
      '';

    if (leagueId) {
      const memberRef = firestore.collection('league_members').doc(`${leagueId}_${uid}`);
      tx.set(
        memberRef,
        {
          formation,
          startingLineup,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    return {
      ok: true,
      formation,
      startingSlots: normalizedSlots,
      benchPlayerIds: derivedBenchPlayerIds,
      captainPlayerId,
    };
  });
});

/**
 * Logică reutilizabilă (exportată pentru teste) de înghețare a tuturor primelor 11
 * la intrarea etapei în starea blocată (`now >= lineupLockAt`).
 */
export async function runScheduledLineupLockSnapshot(
  nowMs = Date.now(),
  firestore = db()
): Promise<{
  skipped: boolean;
  frozenCount: number;
  gameweek: number | null;
}> {
  const seasonRef = firestore.collection('app_settings').doc('season');
  const seasonSnap = await seasonRef.get();
  const seasonData = seasonSnap.data();
  const lockState = evaluateLineupLock(seasonData, nowMs);
  const gw = positiveInt(seasonData?.currentGameweek) ?? lockState.gameweek;

  if (!lockState.isLocked || !gw) {
    return { skipped: true, frozenCount: 0, gameweek: gw };
  }

  if (positiveInt(seasonData?.lineupsFrozenForGameweek) === gw) {
    return { skipped: true, frozenCount: 0, gameweek: gw };
  }

  const lineupsCol = firestore
    .collection('gameweek_lineups')
    .doc(`gw_${gw}`)
    .collection('lineups');

  const [squadsSnap, existingLineupsSnap] = await Promise.all([
    firestore.collection('squads').get(),
    lineupsCol.get(),
  ]);

  const existingIds = new Set<string>(existingLineupsSnap.docs.map((d) => d.id));
  const nowIso = new Date(nowMs).toISOString();

  const missingDocs = squadsSnap.docs.filter((docSnap) => !existingIds.has(docSnap.id));
  let frozenCount = 0;

  const CHUNK_SIZE = 400;
  for (let i = 0; i < missingDocs.length; i += CHUNK_SIZE) {
    const chunk = missingDocs.slice(i, i + CHUNK_SIZE);
    const userRefs = chunk.map((squadDoc) => firestore.collection('users').doc(squadDoc.id));
    const userSnaps = userRefs.length > 0 ? await firestore.getAll(...userRefs) : [];
    const batch = firestore.batch();
    chunk.forEach((squadDoc, idx) => {
      const userSnap = userSnaps[idx];
      const userData = userSnap && userSnap.exists ? userSnap.data() || {} : {};
      const lockedBudget = typeof userData.budget === 'number' ? userData.budget : 0;
      const payload = buildSnapshotPayloadFromSquad(
        squadDoc.id,
        gw,
        squadDoc.data() || {},
        nowIso,
        'scheduled_lock',
        lockedBudget
      );
      batch.create(lineupsCol.doc(squadDoc.id), payload);
    });

    try {
      await batch.commit();
      frozenCount += chunk.length;
    } catch (err: any) {
      // Dacă un transfer concurent a creat între timp unul dintre documente (ALREADY_EXISTS),
      // recurgem per-manager la ensureLineupSnapshot fără a suprascrie nimic existent.
      logger.warn(
        `Conflict concurent la înghețarea loturilor pentru gw_${gw}; se continuă idempotent per manager.`,
        err?.message || err
      );
      for (const squadDoc of chunk) {
        const res = await ensureLineupSnapshot(firestore, squadDoc.id, gw, {
          source: 'scheduled_lock',
          nowIso,
        });
        if (res && res.frozenAt === nowIso) {
          frozenCount++;
        }
      }
    }
  }

  await seasonRef.set(
    {
      lineupsFrozenForGameweek: gw,
      lineupsFrozenAt: nowIso,
    },
    { merge: true }
  );

  return { skipped: false, frozenCount, gameweek: gw };
}

/**
 * Job programat la fiecare 5 minute (Europe/Bucharest) care îngheață primele 11
 * imediat după trecerea `lineupLockAt`.
 */
export const scheduledLineupLockSnapshot = onSchedule(
  {
    schedule: 'every 5 minutes',
    timeZone: 'Europe/Bucharest',
    region: REGION,
  },
  async () => {
    try {
      const result = await runScheduledLineupLockSnapshot();
      if (!result.skipped) {
        logger.info('scheduledLineupLockSnapshot: loturi înghețate pentru etapă', result);
      }
    } catch (err) {
      logger.error('Eroare în scheduledLineupLockSnapshot:', err);
    }
  }
);
