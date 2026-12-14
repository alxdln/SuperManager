import { HttpsError } from 'firebase-functions/v2/https';
import {
  SERVER_FORMATIONS,
  ServerPlayerPosition,
  ServerTacticalFormation,
} from './formations.js';
import { buildServerStartingLineup, StartingLineupSlot } from './lineup.js';
import { ownedPlayersCollection, setOwnerInTx, OwnershipSource } from './ownership.js';

export type RandomFn = () => number;

export function createSeededRandom(seed: number): RandomFn {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StarterCandidatePlayer {
  id: string;
  position: ServerPlayerPosition;
  clubId: string;
  marketValue: number;
}

export interface PreparedStarterCatalog {
  candidates: StarterCandidatePlayer[];
  allActivePlayerIds: Set<string>;
  listedPlayerIds: Set<string>;
  claimableLeagueListingIds: Set<string>;
  deletedPlayerIds: Set<string>;
  inactiveClubIds: Set<string>;
}

export interface GeneratedStarterSquadResult {
  formation: ServerTacticalFormation;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
  squadValue: number;
  startingLineup: StartingLineupSlot[];
  playerIds: string[];
}

const STARTER_SQUAD_TARGET_VALUE = 10_000_000;

const PRIMARY_STARTER_FORMATIONS: Array<{
  formation: ServerTacticalFormation;
  counts: Record<ServerPlayerPosition, number>;
}> = [
  { formation: '4-3-3', counts: { GK: 1, DEF: 4, MID: 3, FWD: 3 } },
  { formation: '4-4-2', counts: { GK: 1, DEF: 4, MID: 4, FWD: 2 } },
  { formation: '3-5-2', counts: { GK: 1, DEF: 3, MID: 5, FWD: 2 } },
  { formation: '3-4-3', counts: { GK: 1, DEF: 3, MID: 4, FWD: 3 } },
  { formation: '4-5-1', counts: { GK: 1, DEF: 4, MID: 5, FWD: 1 } },
];

const FALLBACK_STARTER_FORMATIONS: Array<{
  formation: ServerTacticalFormation;
  counts: Record<ServerPlayerPosition, number>;
}> = [
  ...PRIMARY_STARTER_FORMATIONS,
  { formation: '3-6-1', counts: { GK: 1, DEF: 3, MID: 6, FWD: 1 } },
  { formation: '5-3-2', counts: { GK: 1, DEF: 5, MID: 3, FWD: 2 } },
  { formation: '5-2-3', counts: { GK: 1, DEF: 5, MID: 2, FWD: 3 } },
];

function shuffleArray<T>(items: T[], rng: RandomFn = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizePosition(raw: unknown): ServerPlayerPosition {
  const up = String(raw || '').toUpperCase();
  if (up === 'GK' || up === 'DEF' || up === 'MID' || up === 'FWD') {
    return up;
  }
  return 'MID';
}

export async function loadHiddenCatalogSets(
  firestore: FirebaseFirestore.Firestore
): Promise<{ deletedPlayerIds: Set<string>; inactiveClubIds: Set<string> }> {
  const [deletedSnap, deletedSettingsSnap, clubsSnap] = await Promise.all([
    firestore.collection('deleted_players').get(),
    firestore.collection('app_settings').doc('deleted_players').get(),
    firestore.collection('clubs').get(),
  ]);

  const deletedPlayerIds = new Set<string>();
  deletedSnap.forEach((docSnap) => {
    if (docSnap.id) deletedPlayerIds.add(docSnap.id);
    const data = docSnap.data() || {};
    if (typeof data.id === 'string' && data.id.trim()) {
      deletedPlayerIds.add(data.id.trim());
    }
  });

  if (deletedSettingsSnap.exists) {
    const rawIds = deletedSettingsSnap.data()?.ids;
    if (Array.isArray(rawIds)) {
      rawIds.forEach((rawId) => {
        if (typeof rawId === 'string' && rawId.trim()) {
          deletedPlayerIds.add(rawId.trim());
        }
      });
    }
  }

  const inactiveClubIds = new Set<string>();
  clubsSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (data.isActive === false) {
      if (docSnap.id) inactiveClubIds.add(docSnap.id);
      if (typeof data.id === 'string' && data.id.trim()) {
        inactiveClubIds.add(data.id.trim());
      }
    }
  });

  return { deletedPlayerIds, inactiveClubIds };
}

export async function prepareStarterCatalogBeforeTx(
  firestore: FirebaseFirestore.Firestore,
  leagueId?: string
): Promise<PreparedStarterCatalog> {
  const [playersSnap, marketSnap, bidsSnap, hiddenSets] = await Promise.all([
    firestore.collection('all_players').get(),
    leagueId
      ? firestore.collection('transfer_market').where('leagueId', '==', leagueId).get()
      : Promise.resolve(null),
    leagueId
      ? firestore.collection('market_bids').where('leagueId', '==', leagueId).get()
      : Promise.resolve(null),
    loadHiddenCatalogSets(firestore),
  ]);

  const { deletedPlayerIds, inactiveClubIds } = hiddenSets;
  const candidates: StarterCandidatePlayer[] = [];
  const allActivePlayerIds = new Set<string>();

  playersSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (data.isActive === false || data.status === 'inactive') {
      return;
    }
    const id = docSnap.id;
    const clubId = String(data.clubId || '').trim();
    if (deletedPlayerIds.has(id) || (clubId.length > 0 && inactiveClubIds.has(clubId))) {
      return;
    }
    allActivePlayerIds.add(id);
    candidates.push({
      id,
      position: normalizePosition(data.position),
      clubId,
      marketValue: Math.max(0, Math.round(Number(data.marketValue) || 0)),
    });
  });

  const itemsWithSecretBids = new Set<string>();
  if (bidsSnap) {
    bidsSnap.forEach((bDoc) => {
      const bItemId = String(bDoc.data()?.itemId || '').trim();
      if (bItemId) itemsWithSecretBids.add(bItemId);
    });
  }

  const listedPlayerIds = new Set<string>();
  const claimableLeagueListingIds = new Set<string>();
  if (marketSnap) {
    marketSnap.forEach((docSnap) => {
      const mData = docSnap.data() || {};
      const pId = typeof mData.playerId === 'string' ? mData.playerId.trim() : '';
      if (!pId) return;
      listedPlayerIds.add(pId);
      const hasHumanOffer =
        itemsWithSecretBids.has(docSnap.id) ||
        (typeof mData.highestBidderId === 'string' &&
          mData.highestBidderId.length > 0 &&
          mData.highestBidderId !== 'superliga_lpf') ||
        (Array.isArray(mData.receivedOffers) &&
          mData.receivedOffers.some(
            (o: any) => o && o.bidderId && o.bidderId !== 'superliga_lpf' && o.status !== 'refused'
          ));
      if (mData.isLeagueListing === true && !hasHumanOffer) {
        claimableLeagueListingIds.add(pId);
      }
    });
  }

  return {
    candidates,
    allActivePlayerIds,
    listedPlayerIds,
    claimableLeagueListingIds,
    deletedPlayerIds,
    inactiveClubIds,
  };
}

function pickFormationForPool(
  byPos: Record<ServerPlayerPosition, StarterCandidatePlayer[]>,
  rng: RandomFn = Math.random
): (typeof FALLBACK_STARTER_FORMATIONS)[number] | null {
  const fits = (entry: (typeof FALLBACK_STARTER_FORMATIONS)[number]) =>
    byPos.GK.length >= entry.counts.GK &&
    byPos.DEF.length >= entry.counts.DEF &&
    byPos.MID.length >= entry.counts.MID &&
    byPos.FWD.length >= entry.counts.FWD;

  const primary = shuffleArray(PRIMARY_STARTER_FORMATIONS.filter(fits), rng);
  if (primary.length > 0) return primary[0];

  const fallback = shuffleArray(FALLBACK_STARTER_FORMATIONS.filter(fits), rng);
  return fallback.length > 0 ? fallback[0] : null;
}

function selectElevenCandidates(params: {
  pool: StarterCandidatePlayer[];
  preferredUnlistedPool: StarterCandidatePlayer[];
  maxSameClubPlayers: number;
  rng?: RandomFn;
}): {
  formation: ServerTacticalFormation;
  selected: StarterCandidatePlayer[];
} {
  const { pool, preferredUnlistedPool, maxSameClubPlayers } = params;
  const rng = params.rng ?? Math.random;

  const countByPos = (list: StarterCandidatePlayer[]) => {
    const map: Record<ServerPlayerPosition, StarterCandidatePlayer[]> = {
      GK: [],
      DEF: [],
      MID: [],
      FWD: [],
    };
    for (const p of list) {
      map[p.position].push(p);
    }
    return map;
  };

  const preferredByPos = countByPos(preferredUnlistedPool);
  const fullByPos = countByPos(pool);

  const chosenConfig =
    pickFormationForPool(preferredByPos, rng) || pickFormationForPool(fullByPos, rng);

  if (!chosenConfig) {
    throw new HttpsError(
      'resource-exhausted',
      'Nu mai există suficienți jucători activi liberi pe posturi în această ligă pentru a forma un lot de debut de 11 jucători.'
    );
  }

  // Combinam mai intai jucatorii nelistati; completam pe posturi din pool-ul total neocupat daca e nevoie
  const preferredIdSet = new Set(preferredUnlistedPool.map((p) => p.id));
  const mergedByPos: Record<ServerPlayerPosition, StarterCandidatePlayer[]> = {
    GK: [
      ...preferredByPos.GK,
      ...fullByPos.GK.filter((p) => !preferredIdSet.has(p.id)),
    ],
    DEF: [
      ...preferredByPos.DEF,
      ...fullByPos.DEF.filter((p) => !preferredIdSet.has(p.id)),
    ],
    MID: [
      ...preferredByPos.MID,
      ...fullByPos.MID.filter((p) => !preferredIdSet.has(p.id)),
    ],
    FWD: [
      ...preferredByPos.FWD,
      ...fullByPos.FWD.filter((p) => !preferredIdSet.has(p.id)),
    ],
  };

  const clubLimit = maxSameClubPlayers > 0 ? maxSameClubPlayers : 3;
  let bestSelected: StarterCandidatePlayer[] = [];
  let bestDiff = Number.POSITIVE_INFINITY;

  const trials = 160;
  for (let t = 0; t < trials; t++) {
    const selected: StarterCandidatePlayer[] = [];
    const usedIds = new Set<string>();
    const clubCounts: Record<string, number> = {};

    const pickPosition = (
      pos: ServerPlayerPosition,
      needed: number,
      maxValHint?: number
    ) => {
      if (needed <= 0) return;
      const source = mergedByPos[pos];
      // Pastram prioritatea jucatorilor nelistati inaintea celor de pe piata, dar amestecam intern
      const unlisted = shuffleArray(source.filter((p) => preferredIdSet.has(p.id)), rng);
      const listed = shuffleArray(source.filter((p) => !preferredIdSet.has(p.id)), rng);
      const prioritizeBudget = (arr: StarterCandidatePlayer[]) =>
        maxValHint
          ? [
              ...arr.filter((p) => p.marketValue >= 350_000 && p.marketValue <= maxValHint),
              ...arr.filter((p) => p.marketValue < 350_000 || p.marketValue > maxValHint),
            ]
          : arr;

      const ordered = [...prioritizeBudget(unlisted), ...prioritizeBudget(listed)];
      let added = 0;

      for (const p of ordered) {
        if (added >= needed) break;
        const cId = p.clubId || '_no_club_';
        if (!usedIds.has(p.id) && (clubCounts[cId] || 0) < clubLimit) {
          selected.push(p);
          usedIds.add(p.id);
          clubCounts[cId] = (clubCounts[cId] || 0) + 1;
          added++;
        }
      }

      if (added < needed) {
        for (const p of ordered) {
          if (added >= needed) break;
          if (!usedIds.has(p.id)) {
            const cId = p.clubId || '_no_club_';
            selected.push(p);
            usedIds.add(p.id);
            clubCounts[cId] = (clubCounts[cId] || 0) + 1;
            added++;
          }
        }
      }
    };

    pickPosition('GK', chosenConfig.counts.GK, 1_300_000);
    pickPosition('DEF', chosenConfig.counts.DEF, 1_300_000);
    pickPosition('MID', chosenConfig.counts.MID, 1_400_000);
    if (chosenConfig.counts.FWD > 1) {
      pickPosition('FWD', chosenConfig.counts.FWD - 1, 1_400_000);
    }

    // Ultimul atacant se alege pentru a aduce valoarea lotului cat mai aproape de ~10M EUR
    const partialSum = selected.reduce((sum, p) => sum + p.marketValue, 0);
    const remainingTarget = STARTER_SQUAD_TARGET_VALUE - partialSum;
    const availFwds = mergedByPos.FWD.filter((p) => !usedIds.has(p.id));
    const clubValidFwds = availFwds.filter(
      (p) => (clubCounts[p.clubId || '_no_club_'] || 0) < clubLimit
    );
    const lastCandidates = clubValidFwds.length > 0 ? clubValidFwds : availFwds;

    if (lastCandidates.length > 0) {
      const sorted = shuffleArray(lastCandidates, rng).sort(
        (a, b) =>
          Math.abs(a.marketValue - remainingTarget) -
          Math.abs(b.marketValue - remainingTarget)
      );
      const chosen = sorted[0];
      selected.push(chosen);
      usedIds.add(chosen.id);
    }

    if (selected.length === 11) {
      const totalVal = selected.reduce((s, p) => s + p.marketValue, 0);
      const diff = Math.abs(totalVal - STARTER_SQUAD_TARGET_VALUE);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSelected = selected;
        if (diff <= 500_000) break;
      }
    }
  }

  if (bestSelected.length !== 11) {
    throw new HttpsError(
      'resource-exhausted',
      'Nu s-a putut selecta un lot valid de 11 jucători liberi în această ligă.'
    );
  }

  return {
    formation: chosenConfig.formation,
    selected: bestSelected,
  };
}

/**
 * Pregătește și execută toate CITIRILE în tranzacție pentru alocarea unui lot de start de 11 jucători
 * din `all_players`, fără suprapunere cu `leagues/{leagueId}/owned_players`.
 * Returnează un callback `commitWrites(...)` care scrie `squads/{uid}`, `owned_players`
 * și șterge eventualele listări `isLeagueListing` preluate.
 */
export async function generateStarterSquadForLeagueInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  params: {
    leagueId: string;
    uid: string;
    maxSameClubPlayers?: number;
    source: OwnershipSource;
    catalog?: PreparedStarterCatalog;
    nowIso?: string;
    rng?: RandomFn;
  }
): Promise<{
  result: GeneratedStarterSquadResult;
  commitWrites: () => void;
}> {
  const { leagueId, uid, source } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const rng = params.rng ?? Math.random;
  const maxSameClubPlayers =
    typeof params.maxSameClubPlayers === 'number' && params.maxSameClubPlayers > 0
      ? params.maxSameClubPlayers
      : 3;

  const catalog = params.catalog || (await prepareStarterCatalogBeforeTx(firestore, leagueId));

  // Citim subcolectia `owned_players` in tranzactie pentru izolare serializabila intre cereri concurente
  const ownedSnap = await tx.get(ownedPlayersCollection(firestore, leagueId));
  const ownedIds = new Set<string>();
  ownedSnap.forEach((docSnap) => {
    ownedIds.add(docSnap.id);
  });

  // Excludem jucatorii detinuti, listarile de membru si listarile ligii care au deja oferte umane active
  const blockedListedIds = new Set<string>();
  for (const listedId of catalog.listedPlayerIds) {
    if (!catalog.claimableLeagueListingIds.has(listedId)) {
      blockedListedIds.add(listedId);
    }
  }

  const unownedPool = catalog.candidates.filter(
    (p) => !ownedIds.has(p.id) && !blockedListedIds.has(p.id)
  );
  const preferredUnlistedPool = unownedPool.filter(
    (p) => !catalog.claimableLeagueListingIds.has(p.id)
  );

  const { formation, selected } = selectElevenCandidates({
    pool: unownedPool,
    preferredUnlistedPool,
    maxSameClubPlayers,
    rng,
  });

  const selectedIds = selected.map((p) => p.id);

  // Recitim in tranzactie cele 11 documente din `all_players` + eventualele listari din `transfer_market`
  const playerRefs = selectedIds.map((id) => firestore.collection('all_players').doc(id));
  const marketRefs = selectedIds.map((id) =>
    firestore.collection('transfer_market').doc(`${leagueId}_${id}`)
  );

  const [freshPlayerSnaps, freshMarketSnaps, freshBidsSnap] = await Promise.all([
    tx.getAll(...playerRefs),
    tx.getAll(...marketRefs),
    tx.get(firestore.collection('market_bids').where('leagueId', '==', leagueId)),
  ]);

  const txItemsWithSecretBids = new Set<string>();
  freshBidsSnap.forEach((bDoc) => {
    const bItemId = String(bDoc.data()?.itemId || '').trim();
    if (bItemId) txItemsWithSecretBids.add(bItemId);
  });

  const byPosition: Record<ServerPlayerPosition, StarterCandidatePlayer[]> = {
    GK: [],
    DEF: [],
    MID: [],
    FWD: [],
  };
  const marketValueById = new Map<string, number>();
  const leagueListingsToDelete: FirebaseFirestore.DocumentReference[] = [];
  let squadValue = 0;

  selected.forEach((fallbackPlayer, idx) => {
    const pSnap = freshPlayerSnaps[idx];
    const mSnap = freshMarketSnaps[idx];

    if (!pSnap.exists) {
      throw new HttpsError(
        'aborted',
        `Jucătorul ${fallbackPlayer.id} nu mai este disponibil; reîncearcă.`
      );
    }

    const pData = pSnap.data() || {};
    const freshClubId = String(pData.clubId ?? fallbackPlayer.clubId ?? '').trim();
    if (
      pData.isActive === false ||
      pData.status === 'inactive' ||
      catalog.deletedPlayerIds.has(fallbackPlayer.id) ||
      (freshClubId.length > 0 && catalog.inactiveClubIds.has(freshClubId))
    ) {
      throw new HttpsError(
        'aborted',
        `Jucătorul ${fallbackPlayer.id} a fost dezactivat; reîncearcă.`
      );
    }

    if (mSnap.exists) {
      const mData = mSnap.data() || {};
      const hasHumanOffer =
        txItemsWithSecretBids.has(mSnap.id) ||
        (typeof mData.highestBidderId === 'string' &&
          mData.highestBidderId.length > 0 &&
          mData.highestBidderId !== 'superliga_lpf') ||
        (Array.isArray(mData.receivedOffers) &&
          mData.receivedOffers.some(
            (o: any) => o && o.bidderId && o.bidderId !== 'superliga_lpf' && o.status !== 'refused'
          ));
      if (mData.isLeagueListing === true && !hasHumanOffer) {
        leagueListingsToDelete.push(mSnap.ref);
      } else {
        throw new HttpsError(
          'aborted',
          `Jucătorul ${fallbackPlayer.id} tocmai a primit o ofertă sau a fost listat; reîncearcă.`
        );
      }
    }

    const mv = Math.max(0, Math.round(Number(pData.marketValue ?? fallbackPlayer.marketValue) || 0));
    squadValue += mv;
    marketValueById.set(fallbackPlayer.id, mv);
    const pos = normalizePosition(pData.position ?? fallbackPlayer.position);
    byPosition[pos].push({
      id: fallbackPlayer.id,
      position: pos,
      clubId: String(pData.clubId ?? fallbackPlayer.clubId ?? '').trim(),
      marketValue: mv,
    });
  });

  const startingSlots: Record<string, string | null> = {};
  const formationSlots = SERVER_FORMATIONS[formation].slots;
  for (const slot of formationSlots) {
    const candidate = byPosition[slot.position].shift();
    if (!candidate) {
      throw new HttpsError(
        'internal',
        `Inconsistență la maparea slotului ${slot.slotId} (${slot.position}) pentru formația ${formation}.`
      );
    }
    startingSlots[slot.slotId] = candidate.id;
  }

  const captainPlayerId =
    startingSlots[formationSlots[formationSlots.length - 1]?.slotId] ||
    Object.values(startingSlots).find((v): v is string => typeof v === 'string' && v.length > 0) ||
    null;

  const startingLineup = buildServerStartingLineup(formation, startingSlots, captainPlayerId);

  const result: GeneratedStarterSquadResult = {
    formation,
    startingSlots,
    benchPlayerIds: [],
    captainPlayerId,
    squadValue,
    startingLineup,
    playerIds: selectedIds,
  };

  const squadRef = firestore.collection('squads').doc(uid);

  const commitWrites = () => {
    tx.set(squadRef, {
      userId: uid,
      leagueId,
      formation,
      startingSlots,
      benchPlayerIds: [],
      captainPlayerId,
      squadValue,
      updatedAt: nowIso,
    });

    for (const pId of selectedIds) {
      setOwnerInTx(
        tx,
        firestore,
        leagueId,
        pId,
        uid,
        source,
        nowIso,
        marketValueById.get(pId)
      );
    }

    for (const listingRef of leagueListingsToDelete) {
      tx.delete(listingRef);
    }
  };

  return { result, commitWrites };
}
