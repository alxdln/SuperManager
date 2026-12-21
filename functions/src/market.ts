import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as logger from 'firebase-functions/logger';
import { getFirestore } from 'firebase-admin/firestore';
import type { StoredUserRecord } from './leagues.js';
import { isValidServerFormation, ServerTacticalFormation } from './formations.js';
import {
  buildServerStartingLineup,
  loadPlayersInTx,
  prepareLockedLineupSnapshotsInTx,
} from './lineup.js';
import {
  assertBuyerCanAffordAndFit,
  assertOwnsPlayer,
  computeSquadValueFromMap,
  countGoalkeepersFromMap,
  getOwnedSquadIds,
  ownedPlayersCollection,
  readOwnershipInTx,
  releaseInTx,
  setOwnerInTx,
  validateBuyerEligibility,
  validateSellerCanRelease,
} from './ownership.js';
import { createSeededRandom, loadHiddenCatalogSets, type RandomFn } from './starterSquad.js';
import { prepareMarketTransferRewardsInTx } from './rewards.js';

export { createSeededRandom, type RandomFn };

const db = () => getFirestore();

const DEFAULT_MAX_SQUAD_SIZE = 16;

export const FREE_AGENT_TARGETS_BY_POSITION: Record<'GK' | 'DEF' | 'MID' | 'FWD', number> = {
  GK: 2,
  DEF: 4,
  MID: 4,
  FWD: 4,
};

const TOTAL_FREE_AGENT_TARGET =
  FREE_AGENT_TARGETS_BY_POSITION.GK +
  FREE_AGENT_TARGETS_BY_POSITION.DEF +
  FREE_AGENT_TARGETS_BY_POSITION.MID +
  FREE_AGENT_TARGETS_BY_POSITION.FWD;

export interface MarketBidHistoryEntry {
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
}

export interface MarketOfferRecord {
  id: string;
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
  status: 'pending' | 'accepted' | 'refused';
}

export interface StoredMarketBid {
  id: string;
  itemId: string;
  leagueId: string;
  playerId: string;
  sellerId: string;
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
  status: 'pending';
  createdAt: string;
  updatedAt: string;
}

export interface StoredMarketListing {
  id: string;
  leagueId: string;
  playerId: string;
  isLeagueListing: boolean;
  sellerId: string;
  sellerName: string;
  currentBid: number;
  highestBidderId: string | null;
  highestBidderName: string | null;
  minAskingPrice: number | null;
  leagueBaseOffer: number;
  expiresAt: number | null;
  bidHistory: MarketBidHistoryEntry[];
  receivedOffers: MarketOfferRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredTransactionRecord {
  id: string;
  userId: string;
  leagueId?: string;
  type: 'buy' | 'sell' | 'reward' | 'clause_triggered' | 'prediction_win';
  playerId?: string;
  playerName?: string;
  amount: number;
  date: string;
  description: string;
  soldToLeague?: boolean;
  valuationProcessedAt?: string;
  createdAt: string;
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

function cleanLeagueNewsParty(name?: string | null): string {
  return String(name || '')
    .replace(/^Superliga României$/i, 'Superliga')
    .trim();
}

interface StoredSquadRecord {
  userId: string;
  leagueId?: string;
  formation: string;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
  squadValue?: number;
  boosterActive?: boolean;
  updatedAt: string;
}

function removePlayerFromSquadRecord(
  squad: Partial<StoredSquadRecord>,
  playerId: string
): {
  formation: ServerTacticalFormation;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
} {
  const formation: ServerTacticalFormation = isValidServerFormation(squad.formation)
    ? squad.formation
    : '4-4-2';
  const newSlots: Record<string, string | null> = { ...(squad.startingSlots || {}) };
  for (const key of Object.keys(newSlots)) {
    if (newSlots[key] === playerId) {
      newSlots[key] = null;
    }
  }
  const newBench = Array.isArray(squad.benchPlayerIds)
    ? squad.benchPlayerIds.filter((id) => id !== playerId)
    : [];
  const newCaptain = squad.captainPlayerId === playerId ? null : squad.captainPlayerId ?? null;
  return {
    formation,
    startingSlots: newSlots,
    benchPlayerIds: newBench,
    captainPlayerId: newCaptain,
  };
}

function addPlayerToSquadBenchRecord(
  squad: Partial<StoredSquadRecord>,
  playerId: string
): {
  formation: ServerTacticalFormation;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
} {
  const formation: ServerTacticalFormation = isValidServerFormation(squad.formation)
    ? squad.formation
    : '4-4-2';
  const startingSlots: Record<string, string | null> = { ...(squad.startingSlots || {}) };
  const isStarter = Object.values(startingSlots).includes(playerId);
  const currentBench = Array.isArray(squad.benchPlayerIds) ? squad.benchPlayerIds : [];
  const benchPlayerIds = isStarter
    ? currentBench.filter((id) => id !== playerId)
    : Array.from(new Set([...currentBench, playerId]));
  return {
    formation,
    startingSlots,
    benchPlayerIds,
    captainPlayerId: squad.captainPlayerId ?? null,
  };
}

function resolveMemberMaxSquadSize(leagueData: FirebaseFirestore.DocumentData | undefined): number {
  const raw = Number(leagueData?.maxSquadSize);
  return Number.isFinite(raw) && raw >= 11 && raw <= 30 ? Math.round(raw) : DEFAULT_MAX_SQUAD_SIZE;
}

function shuffleArray<T>(items: T[], rng: RandomFn = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeMarketPosition(raw: unknown): 'GK' | 'DEF' | 'MID' | 'FWD' {
  const up = String(raw || '').toUpperCase();
  if (up === 'GK' || up === 'DEF' || up === 'MID' || up === 'FWD') {
    return up;
  }
  return 'MID';
}

/**
 * Asigură că liga `leagueId` are cel puțin numărul țintă de listări active ale ligii
 * (`isLeagueListing: true`, ID `transfer_market/{leagueId}_{playerId}`) pentru fiecare poziție
 * (`GK: 2, DEF: 4, MID: 4, FWD: 4`), selectate din `all_players` activi care nu sunt în `owned_players`
 * și nu sunt deja listați în acea ligă.
 */
export async function ensureFreeAgentListings(
  leagueId: string,
  firestore: FirebaseFirestore.Firestore = db(),
  options?: { rng?: RandomFn; nowMs?: number }
): Promise<{ createdCount: number; createdPlayerIds: string[] }> {
  const cleanLeagueId = typeof leagueId === 'string' ? leagueId.trim() : '';
  if (!cleanLeagueId) return { createdCount: 0, createdPlayerIds: [] };

  const rng = options?.rng ?? Math.random;

  const leagueSnap = await firestore.collection('leagues').doc(cleanLeagueId).get();
  if (!leagueSnap.exists) return { createdCount: 0, createdPlayerIds: [] };

  const [playersSnap, ownedSnap, leagueMarketSnap, hiddenSets] = await Promise.all([
    firestore.collection('all_players').get(),
    ownedPlayersCollection(firestore, cleanLeagueId).get(),
    firestore.collection('transfer_market').where('leagueId', '==', cleanLeagueId).get(),
    loadHiddenCatalogSets(firestore),
  ]);

  if (playersSnap.empty) {
    return { createdCount: 0, createdPlayerIds: [] };
  }

  const { deletedPlayerIds, inactiveClubIds } = hiddenSets;
  const ownedIds = new Set<string>();
  ownedSnap.forEach((d) => ownedIds.add(d.id));

  const nowMs = typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();
  const activeCountByPos: Record<'GK' | 'DEF' | 'MID' | 'FWD', number> = {
    GK: 0,
    DEF: 0,
    MID: 0,
    FWD: 0,
  };
  const listedPlayerIds = new Set<string>();
  const playerDataById = new Map<
    string,
    { id: string; position: 'GK' | 'DEF' | 'MID' | 'FWD'; marketValue: number }
  >();

  playersSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    if (data.isActive === false || data.status === 'inactive') return;
    const clubId = String(data.clubId || '').trim();
    if (deletedPlayerIds.has(docSnap.id) || (clubId.length > 0 && inactiveClubIds.has(clubId))) {
      return;
    }
    const mv = Math.round(Number(data.marketValue) || 0);
    if (mv <= 0) return;
    playerDataById.set(docSnap.id, {
      id: docSnap.id,
      position: normalizeMarketPosition(data.position),
      marketValue: mv,
    });
  });

  leagueMarketSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    const pId = typeof data.playerId === 'string' ? data.playerId.trim() : '';
    if (!pId) return;
    listedPlayerIds.add(pId);

    const isUnexpired =
      data.expiresAt === null || (typeof data.expiresAt === 'number' && data.expiresAt > nowMs);
    if (data.isLeagueListing === true && isUnexpired) {
      const pMeta = playerDataById.get(pId);
      if (pMeta) {
        activeCountByPos[pMeta.position] += 1;
      }
    }
  });

  const candidatesByPos: Record<
    'GK' | 'DEF' | 'MID' | 'FWD',
    Array<{ id: string; position: 'GK' | 'DEF' | 'MID' | 'FWD'; marketValue: number }>
  > = {
    GK: [],
    DEF: [],
    MID: [],
    FWD: [],
  };

  for (const p of playerDataById.values()) {
    if (!ownedIds.has(p.id) && !listedPlayerIds.has(p.id)) {
      candidatesByPos[p.position].push(p);
    }
  }

  let createdCount = 0;
  const createdPlayerIds: string[] = [];

  for (const pos of ['GK', 'DEF', 'MID', 'FWD'] as const) {
    const needed = Math.max(0, FREE_AGENT_TARGETS_BY_POSITION[pos] - activeCountByPos[pos]);
    if (needed === 0) continue;

    // Sortam determinist inainte de shuffle astfel incat cu RNG determinist ordinea sa fie 100% reproductibila
    const sortedPool = [...candidatesByPos[pos]].sort((a, b) => a.id.localeCompare(b.id));
    const chosenList = shuffleArray(sortedPool, rng).slice(0, needed);
    for (const chosen of chosenList) {
      const created = await firestore.runTransaction(async (tx) => {
        const ownedRef = ownedPlayersCollection(firestore, cleanLeagueId).doc(chosen.id);
        const itemId = `${cleanLeagueId}_${chosen.id}`;
        const listingRef = firestore.collection('transfer_market').doc(itemId);
        const playerRef = firestore.collection('all_players').doc(chosen.id);

        const [ownedDoc, listingDoc, playerDoc] = await Promise.all([
          tx.get(ownedRef),
          tx.get(listingRef),
          tx.get(playerRef),
        ]);

        if (ownedDoc.exists || listingDoc.exists || !playerDoc.exists) {
          return false;
        }
        const pData = playerDoc.data() || {};
        if (pData.isActive === false || pData.status === 'inactive') {
          return false;
        }

        const mv = Math.max(25_000, Math.round(Number(pData.marketValue ?? chosen.marketValue) || 50_000));
        const txNowMs =
          typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
            ? options.nowMs
            : Date.now();
        const ttlMs = Math.round((24 + rng() * 48) * 3600 * 1000);
        const nowIso = new Date(txNowMs).toISOString();

        const listing: StoredMarketListing = {
          id: itemId,
          leagueId: cleanLeagueId,
          playerId: chosen.id,
          isLeagueListing: true,
          sellerId: 'superliga_lpf',
          sellerName: 'Superliga României',
          currentBid: mv,
          highestBidderId: null,
          highestBidderName: null,
          minAskingPrice: null,
          leagueBaseOffer: mv,
          expiresAt: txNowMs + ttlMs,
          bidHistory: [],
          receivedOffers: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.set(listingRef, listing);
        return true;
      });

      if (created) {
        createdCount += 1;
        createdPlayerIds.push(chosen.id);
      }
    }
  }

  return { createdCount, createdPlayerIds };
}

/**
 * Listeaza un jucator din lotul utilizatorului pe piata de transferuri (`transfer_market/{leagueId}_{playerId}`).
 * Verifica exclusiv pe server: apartenenta la liga, proprietatea in `squads` + `owned_players`,
 * minimum 11 jucatori in lot si cel putin 1 GK ramas. Ignora valorile numerice trimise de client.
 */
export const createMarketListing = onCall<
  {
    playerId: string;
    minAskingPrice: number;
  },
  Promise<{ ok: boolean; listing: StoredMarketListing }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a lista un jucător pe piață.');
  }

  const playerId = typeof request.data?.playerId === 'string' ? request.data.playerId.trim() : '';
  if (!playerId) {
    throw new HttpsError('invalid-argument', 'ID-ul jucătorului este obligatoriu.');
  }

  const minAskingPrice =
    typeof request.data?.minAskingPrice === 'number' && Number.isFinite(request.data.minAskingPrice)
      ? Math.round(request.data.minAskingPrice)
      : 0;

  if (minAskingPrice <= 0) {
    throw new HttpsError('invalid-argument', 'Prețul minim cerut (clauza) trebuie să fie pozitiv.');
  }

  const firestore = db();
  const userRef = firestore.collection('users').doc(uid);
  const squadRef = firestore.collection('squads').doc(uid);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [userSnap, squadSnap] = await Promise.all([tx.get(userRef), tx.get(squadRef)]);
    if (!userSnap.exists) {
      throw new HttpsError('failed-precondition', 'Profilul utilizatorului nu există.');
    }

    const userData = userSnap.data() as Partial<StoredUserRecord>;
    const leagueId = typeof userData.leagueId === 'string' ? userData.leagueId.trim() : '';
    if (!leagueId || userData.leagueStatus === 'pending_approval') {
      throw new HttpsError(
        'failed-precondition',
        'Trebuie să faci parte dintr-o ligă activă pentru a lista jucători pe piață.'
      );
    }

    const squadData = squadSnap.exists ? squadSnap.data() : null;
    const ownedIds = getOwnedSquadIds(squadData);

    const itemId = `${leagueId}_${playerId}`;
    const itemRef = firestore.collection('transfer_market').doc(itemId);
    const leagueRef = firestore.collection('leagues').doc(leagueId);

    const [leagueSnap, itemSnap, ownershipMap, playersMap] = await Promise.all([
      tx.get(leagueRef),
      tx.get(itemRef),
      readOwnershipInTx(tx, firestore, leagueId, [playerId]),
      loadPlayersInTx(tx, firestore, Array.from(new Set([...ownedIds, playerId]))),
    ]);

    if (!leagueSnap.exists) {
      throw new HttpsError('failed-precondition', 'Liga asociată utilizatorului nu există.');
    }

    // Verifica proprietatea in squads/{uid} si in leagues/{leagueId}/owned_players/{playerId}
    assertOwnsPlayer(squadData, playerId, ownershipMap.get(playerId) || null, uid);

    if (ownedIds.length <= 11) {
      throw new HttpsError(
        'failed-precondition',
        'Lot minim atins (11 jucători)! Conform regulamentului, lotul tău nu poate scădea sub 11 jucători.'
      );
    }

    const playerDoc = playersMap.get(playerId);
    if (!playerDoc) {
      throw new HttpsError('not-found', `Jucătorul ${playerId} nu a fost găsit în baza de date.`);
    }

    if (String(playerDoc.position || '').toUpperCase() === 'GK') {
      const serverGkCount = countGoalkeepersFromMap(ownedIds, playersMap);
      if (serverGkCount <= 1) {
        throw new HttpsError(
          'failed-precondition',
          'Nu poți lista singurul portar din lot! Regulamentul impune cel puțin 1 portar în echipă.'
        );
      }
    }

    const marketValue = Math.round(Number(playerDoc.marketValue) || 0);
    if (marketValue < 25_000) {
      throw new HttpsError('failed-precondition', 'Cota oficială de piață a jucătorului este invalidă.');
    }

    if (minAskingPrice < marketValue) {
      throw new HttpsError(
        'invalid-argument',
        `Prețul minim cerut (${minAskingPrice}) trebuie să fie cel puțin egal cu cota de piață a jucătorului (${marketValue}).`
      );
    }

    if (itemSnap.exists) {
      throw new HttpsError(
        'already-exists',
        'Acest jucător este deja listat pe piața de transferuri în această ligă!'
      );
    }

    const sellerName = userData.teamName || userData.name || 'Manager SuperLiga';
    const initialOffer: MarketOfferRecord = {
      id: `off_league_${Date.now()}`,
      bidderId: 'superliga_lpf',
      bidderName: 'Superliga României (Garanție Ligă)',
      amount: marketValue,
      time: 'Chiar acum',
      status: 'pending',
    };

    const listing: StoredMarketListing = {
      id: itemId,
      leagueId,
      playerId,
      isLeagueListing: false,
      sellerId: uid,
      sellerName,
      currentBid: marketValue,
      highestBidderId: 'superliga_lpf',
      highestBidderName: 'Superliga României (Ofertă Automată)',
      minAskingPrice,
      leagueBaseOffer: marketValue,
      expiresAt: null,
      bidHistory: [],
      receivedOffers: [initialOffer],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    tx.set(itemRef, listing);
    return { ok: true, listing };
  });
});

interface SecretOrLegacyHumanOffer {
  id: string;
  docRef?: FirebaseFirestore.DocumentReference;
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
  createdAt?: string;
  updatedAt?: string;
  isSecretBid: boolean;
}

function parseOfferSortTimestampMs(rawIso: unknown): number {
  if (typeof rawIso === 'string' && rawIso.length > 0) {
    const parsed = Date.parse(rawIso);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

function listingHasHumanLegacyOffers(listing: Partial<StoredMarketListing>): boolean {
  if (
    typeof listing.highestBidderId === 'string' &&
    listing.highestBidderId.length > 0 &&
    listing.highestBidderId !== 'superliga_lpf'
  ) {
    return true;
  }
  if (
    Array.isArray(listing.receivedOffers) &&
    listing.receivedOffers.some(
      (o) => Boolean(o && o.bidderId && o.bidderId !== 'superliga_lpf')
    )
  ) {
    return true;
  }
  if (
    Array.isArray(listing.bidHistory) &&
    listing.bidHistory.some((b) => Boolean(b && b.bidderId && b.bidderId !== 'superliga_lpf'))
  ) {
    return true;
  }
  return false;
}

function buildCleanedPublicListing(
  listing: StoredMarketListing,
  nowIso: string,
  excludeBidderId?: string
): StoredMarketListing {
  const baseOffer = Math.max(
    1,
    Math.round(Number(listing.leagueBaseOffer || listing.currentBid) || 0)
  );
  const leagueGuaranteeOffers = listing.isLeagueListing
    ? []
    : (Array.isArray(listing.receivedOffers) ? listing.receivedOffers : []).filter(
        (o) =>
          o &&
          o.bidderId === 'superliga_lpf' &&
          (!excludeBidderId || o.bidderId !== excludeBidderId)
      );

  return {
    ...listing,
    currentBid: baseOffer,
    highestBidderId: listing.isLeagueListing ? null : 'superliga_lpf',
    highestBidderName: listing.isLeagueListing
      ? null
      : 'Superliga României (Ofertă Automată)',
    receivedOffers: leagueGuaranteeOffers,
    bidHistory: [],
    updatedAt: nowIso,
  };
}

function collectCombinedHumanOffers(
  bidsDocs: FirebaseFirestore.QueryDocumentSnapshot[],
  listing: Partial<StoredMarketListing>
): SecretOrLegacyHumanOffer[] {
  const byBidder = new Map<string, SecretOrLegacyHumanOffer>();

  for (const docSnap of bidsDocs) {
    const d = docSnap.data() as Partial<StoredMarketBid>;
    const bidderId = typeof d.bidderId === 'string' ? d.bidderId.trim() : '';
    if (!bidderId || bidderId === 'superliga_lpf') continue;
    const amount = Math.round(Number(d.amount) || 0);
    if (amount <= 0) continue;

    byBidder.set(bidderId, {
      id: typeof d.id === 'string' && d.id ? d.id : docSnap.id,
      docRef: docSnap.ref,
      bidderId,
      bidderName: typeof d.bidderName === 'string' ? d.bidderName : bidderId,
      amount,
      time: typeof d.time === 'string' ? d.time : '',
      createdAt: typeof d.createdAt === 'string' ? d.createdAt : undefined,
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : undefined,
      isSecretBid: true,
    });
  }

  const rawOffers = Array.isArray(listing.receivedOffers) ? listing.receivedOffers : [];
  for (const o of rawOffers) {
    if (!o || !o.bidderId || o.bidderId === 'superliga_lpf' || o.status === 'refused') continue;
    if (byBidder.has(o.bidderId)) continue;
    const amount = Math.round(Number(o.amount) || 0);
    if (amount <= 0) continue;
    byBidder.set(o.bidderId, {
      id: o.id || `legacy_${o.bidderId}`,
      bidderId: o.bidderId,
      bidderName: o.bidderName || o.bidderId,
      amount,
      time: o.time || '',
      isSecretBid: false,
    });
  }

  if (
    listing.highestBidderId &&
    listing.highestBidderId !== 'superliga_lpf' &&
    !byBidder.has(listing.highestBidderId)
  ) {
    const fallbackAmount = Math.round(Number(listing.currentBid) || 0);
    if (fallbackAmount > 0) {
      byBidder.set(listing.highestBidderId, {
        id: `legacy_${listing.highestBidderId}`,
        bidderId: listing.highestBidderId,
        bidderName: listing.highestBidderName || listing.highestBidderId,
        amount: fallbackAmount,
        time: '',
        isSecretBid: false,
      });
    }
  }

  return Array.from(byBidder.values()).sort((a, b) => {
    const amountDiff = b.amount - a.amount;
    if (amountDiff !== 0) return amountDiff;
    return (
      parseOfferSortTimestampMs(a.updatedAt || a.createdAt) -
      parseOfferSortTimestampMs(b.updatedAt || b.createdAt)
    );
  });
}

/**
 * Plaseaza o oferta secreta (sealed-bid) in `market_bids/{itemId}_{uid}` sau declanseaza clauza de reziliere.
 * Nu mai stocheaza oferte umane pe documentul public `transfer_market/{itemId}` si nu divulga ofertele altor manageri.
 */
export const placeMarketOffer = onCall<
  {
    itemId: string;
    offerAmount: number;
  },
  Promise<{
    ok: boolean;
    clauseTriggered: boolean;
    newBudget: number;
    listing?: StoredMarketListing;
    offer?: MarketOfferRecord;
    transaction?: StoredTransactionRecord;
    playerId: string;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a face o ofertă.');
  }

  const itemId = typeof request.data?.itemId === 'string' ? request.data.itemId.trim() : '';
  const offerAmount =
    typeof request.data?.offerAmount === 'number' && Number.isFinite(request.data.offerAmount)
      ? Math.round(request.data.offerAmount)
      : 0;

  if (!itemId || offerAmount <= 0) {
    throw new HttpsError('invalid-argument', 'ID-ul listării și suma ofertată sunt obligatorii.');
  }

  const firestore = db();
  const itemRef = firestore.collection('transfer_market').doc(itemId);
  const buyerUserRef = firestore.collection('users').doc(uid);
  const buyerSquadRef = firestore.collection('squads').doc(uid);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  return firestore.runTransaction(async (tx) => {
    const [itemSnap, buyerUserSnap, buyerSquadSnap] = await Promise.all([
      tx.get(itemRef),
      tx.get(buyerUserRef),
      tx.get(buyerSquadRef),
    ]);

    if (!itemSnap.exists) {
      throw new HttpsError('not-found', 'Jucătorul nu a fost găsit pe piața de transferuri.');
    }

    const listing = itemSnap.data() as StoredMarketListing;
    const listingLeagueId = typeof listing.leagueId === 'string' ? listing.leagueId.trim() : '';
    if (!listingLeagueId) {
      throw new HttpsError('failed-precondition', 'Listarea nu este asociată unei ligi valide.');
    }

    if (listing.sellerId === uid) {
      throw new HttpsError('failed-precondition', 'Nu poți plasa o ofertă pentru propriul tău jucător.');
    }

    if (typeof listing.expiresAt === 'number' && listing.expiresAt > 0 && listing.expiresAt <= nowMs) {
      throw new HttpsError('failed-precondition', 'Licitația pentru acest jucător a expirat deja.');
    }

    const hasRealSeller = Boolean(!listing.isLeagueListing && listing.sellerId && listing.sellerId !== 'superliga_lpf');
    const sellerUserRef = hasRealSeller ? firestore.collection('users').doc(listing.sellerId) : null;
    const sellerSquadRef = hasRealSeller ? firestore.collection('squads').doc(listing.sellerId) : null;
    const sellerMemberRef = hasRealSeller
      ? firestore.collection('league_members').doc(`${listingLeagueId}_${listing.sellerId}`)
      : null;
    const buyerMemberRef = firestore.collection('league_members').doc(`${listingLeagueId}_${uid}`);
    const leagueRef = firestore.collection('leagues').doc(listingLeagueId);

    const [
      leagueSnap,
      buyerMemberSnap,
      sellerUserSnap,
      sellerSquadSnap,
      sellerMemberSnap,
      ownershipMap,
    ] = await Promise.all([
      tx.get(leagueRef),
      tx.get(buyerMemberRef),
      sellerUserRef ? tx.get(sellerUserRef) : Promise.resolve(null),
      sellerSquadRef ? tx.get(sellerSquadRef) : Promise.resolve(null),
      sellerMemberRef ? tx.get(sellerMemberRef) : Promise.resolve(null),
      readOwnershipInTx(tx, firestore, listingLeagueId, [listing.playerId]),
    ]);

    const buyerData = (buyerUserSnap.exists ? buyerUserSnap.data() : {}) as Partial<StoredUserRecord>;
    const buyerSquad = (buyerSquadSnap.exists ? buyerSquadSnap.data() : {}) as Partial<StoredSquadRecord>;
    const buyerOwnedIds = getOwnedSquadIds(buyerSquad);
    const sellerOwnedIds = sellerSquadSnap && sellerSquadSnap.exists ? getOwnedSquadIds(sellerSquadSnap.data()) : [];

    const allRelevantPlayerIds = Array.from(
      new Set([...buyerOwnedIds, ...sellerOwnedIds, listing.playerId])
    );
    const playersMap = await loadPlayersInTx(tx, firestore, allRelevantPlayerIds);

    const maxSquadSize = resolveMemberMaxSquadSize(leagueSnap.exists ? leagueSnap.data() : undefined);
    const { buyerBudget, minAllowedBalance } = assertBuyerCanAffordAndFit({
      buyerData,
      buyerOwnedIds,
      playersMap,
      listingLeagueId,
      maxSquadSize,
      amount: offerAmount,
    });

    if (buyerOwnedIds.includes(listing.playerId)) {
      throw new HttpsError('already-exists', 'Deții deja acest jucător în lotul tău.');
    }

    const currentOwned = ownershipMap.get(listing.playerId) || null;
    if (listing.isLeagueListing) {
      if (currentOwned) {
        throw new HttpsError(
          'failed-precondition',
          'Acest jucător nu mai este disponibil ca jucător liber în această ligă.'
        );
      }
    } else if (hasRealSeller) {
      const sellerCheck = validateSellerCanRelease({
        sellerUid: listing.sellerId,
        sellerSquadData: sellerSquadSnap?.exists ? sellerSquadSnap.data() : null,
        ownedRecord: currentOwned,
        playerId: listing.playerId,
        playersMap,
      });
      if (!sellerCheck.ok) {
        throw new HttpsError(sellerCheck.code, sellerCheck.message);
      }
    }

    const buyerName = buyerData.name || 'Manager';
    const buyerTeamName = buyerData.teamName || `${buyerName} FC`;
    const playerDoc = playersMap.get(listing.playerId);
    const playerName = String(playerDoc?.name || listing.playerId);

    const minBaseOffer = Math.max(
      1,
      Math.round(Number(listing.leagueBaseOffer || listing.currentBid) || 0)
    );
    if (offerAmount < minBaseOffer) {
      throw new HttpsError(
        'invalid-argument',
        `Oferta trebuie să fie cel puțin egală cu cota de pornire (${minBaseOffer} €)!`
      );
    }

    const isClauseMet = Boolean(
      !listing.isLeagueListing &&
        typeof listing.minAskingPrice === 'number' &&
        listing.minAskingPrice > 0 &&
        offerAmount >= listing.minAskingPrice
    );

    if (isClauseMet) {
      // Suma efectivă a transferului la clauză este strict clauza cerută, chiar dacă oferta depășește clauza
      const effectiveClauseAmount = Math.round(Number(listing.minAskingPrice));
      const resultingBudget = buyerBudget - effectiveClauseAmount;
      if (resultingBudget < minAllowedBalance) {
        throw new HttpsError(
          'failed-precondition',
          'Ai depășit limita maximă de overdraft (30% din valoarea reală a lotului)!'
        );
      }

      const sellerPrevData = (
        hasRealSeller && sellerUserSnap?.exists ? sellerUserSnap.data() : {}
      ) as Record<string, any>;
      const [itemBidsSnap, applyFrozenSnapshots, preparedRewards] = await Promise.all([
        tx.get(firestore.collection('market_bids').where('itemId', '==', itemId)),
        prepareLockedLineupSnapshotsInTx(
          tx,
          firestore,
          [
            { uid, squadSnap: buyerSquadSnap, userSnap: buyerUserSnap },
            ...(hasRealSeller
              ? [{ uid: listing.sellerId, squadSnap: sellerSquadSnap, userSnap: sellerUserSnap }]
              : []),
          ],
          'market_clause'
        ),
        prepareMarketTransferRewardsInTx(tx, firestore, {
          buyer: {
            uid,
            leagueId: listingLeagueId,
            prevCompletedTransfers: (buyerData as Record<string, any>).completedTransfersCount,
            playerName,
          },
          ...(hasRealSeller
            ? {
                seller: {
                  uid: listing.sellerId,
                  leagueId: listingLeagueId,
                  prevCompletedTransfers: sellerPrevData.completedTransfersCount,
                  salePrice: effectiveClauseAmount,
                  purchasePrice: currentOwned?.purchasePrice ?? 0,
                  playerId: listing.playerId,
                  playerName,
                },
              }
            : {}),
        }),
      ]);

      applyFrozenSnapshots(nowIso);

      // 1. Scadem bugetul cumparatorului si adaugam jucatorul pe banca sa + recalculam squadValue
      tx.set(
        buyerUserRef,
        {
          id: uid,
          budget: resultingBudget,
          ...(typeof preparedRewards.nextBuyerTransfersCount === 'number'
            ? { completedTransfersCount: preparedRewards.nextBuyerTransfersCount }
            : {}),
        },
        { merge: true }
      );

      const updatedBuyerSquad = addPlayerToSquadBenchRecord(buyerSquad, listing.playerId);
      const nextBuyerIds = getOwnedSquadIds(updatedBuyerSquad);
      const newBuyerSquadValue = computeSquadValueFromMap(nextBuyerIds, playersMap);

      tx.set(
        buyerSquadRef,
        {
          userId: uid,
          leagueId: listingLeagueId,
          formation: updatedBuyerSquad.formation,
          startingSlots: updatedBuyerSquad.startingSlots,
          benchPlayerIds: updatedBuyerSquad.benchPlayerIds,
          captainPlayerId: updatedBuyerSquad.captainPlayerId,
          squadValue: newBuyerSquadValue,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      if (buyerMemberSnap.exists) {
        tx.set(
          buyerMemberRef,
          {
            squadValue: newBuyerSquadValue,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      // 2. Creditam vanzatorul real si scoatem jucatorul din lotul sau + recalculam squadValue
      if (hasRealSeller && sellerUserRef && sellerSquadRef && sellerUserSnap) {
        const sellerData = (sellerUserSnap.exists ? sellerUserSnap.data() : {}) as Partial<StoredUserRecord>;
        const sellerBudget = typeof sellerData.budget === 'number' ? sellerData.budget : 5_000_000;

        tx.set(
          sellerUserRef,
          {
            id: listing.sellerId,
            budget: sellerBudget + effectiveClauseAmount,
            ...(typeof preparedRewards.nextSellerTransfersCount === 'number'
              ? { completedTransfersCount: preparedRewards.nextSellerTransfersCount }
              : {}),
          },
          { merge: true }
        );

        if (sellerSquadSnap && sellerSquadSnap.exists) {
          const sellerSquad = sellerSquadSnap.data() as Partial<StoredSquadRecord>;
          const cleanedSellerSquad = removePlayerFromSquadRecord(sellerSquad, listing.playerId);
          const nextSellerIds = getOwnedSquadIds(cleanedSellerSquad);
          const newSellerSquadValue = computeSquadValueFromMap(nextSellerIds, playersMap);
          const newSellerLineup = buildServerStartingLineup(
            cleanedSellerSquad.formation,
            cleanedSellerSquad.startingSlots,
            cleanedSellerSquad.captainPlayerId
          );

          tx.set(
            sellerSquadRef,
            {
              ...cleanedSellerSquad,
              squadValue: newSellerSquadValue,
              updatedAt: nowIso,
            },
            { merge: true }
          );

          if (sellerMemberRef && sellerMemberSnap?.exists) {
            tx.set(
              sellerMemberRef,
              {
                squadValue: newSellerSquadValue,
                startingLineup: newSellerLineup,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        }

        const sellerTxId = `tx_sell_${Date.now()}_${listing.sellerId.slice(0, 5)}`;
        tx.set(firestore.collection('transactions').doc(sellerTxId), {
          id: sellerTxId,
          userId: listing.sellerId,
          leagueId: listingLeagueId,
          type: 'sell',
          playerId: listing.playerId,
          playerName,
          amount: effectiveClauseAmount,
          date: 'Azi',
          description: `Clauză achitată de ${buyerTeamName} pentru ${playerName}`,
          createdAt: nowIso,
        });
      }

      // 3. Actualizam registrul de proprietate al ligii, stergem listarea, toate ofertele secrete asociate si cream tranzactia cumparatorului
      setOwnerInTx(
        tx,
        firestore,
        listingLeagueId,
        listing.playerId,
        uid,
        'market_clause',
        nowIso,
        effectiveClauseAmount
      );
      preparedRewards.applyRewards(nowIso);
      tx.delete(itemRef);
      itemBidsSnap.docs.forEach((bDoc) => {
        tx.delete(bDoc.ref);
      });

      const buyerTxId = `tx_buy_${Date.now()}_${uid.slice(0, 5)}`;
      const buyerTxRef = firestore.collection('transactions').doc(buyerTxId);
      const buyerTx: StoredTransactionRecord = {
        id: buyerTxId,
        userId: uid,
        leagueId: listingLeagueId,
        type: 'buy',
        playerId: listing.playerId,
        playerName,
        amount: effectiveClauseAmount,
        date: 'Azi',
        description: `Clauză activată (${effectiveClauseAmount.toLocaleString('ro-RO')} €) de la ${listing.sellerName}`,
        createdAt: nowIso,
      };
      tx.set(buyerTxRef, buyerTx);

      const clauseSellerClean = cleanLeagueNewsParty(listing.sellerName) || 'Superliga';
      const clauseNewsId = `news_clause_${Date.now()}_${uid.slice(0, 5)}`;
      tx.set(firestore.collection('league_news').doc(clauseNewsId), {
        id: clauseNewsId,
        leagueId: listingLeagueId,
        timestamp: Date.now(),
        date: formatShortRoDateServer(),
        tag: 'CLAUZĂ ACTIVATĂ',
        title: playerName,
        summary: `${clauseSellerClean} → ${buyerTeamName} (Clauză)`,
        content: '',
        amount: effectiveClauseAmount,
        playerName,
        sellerName: clauseSellerClean,
        buyerName: buyerTeamName,
      });

      return {
        ok: true,
        clauseTriggered: true,
        newBudget: resultingBudget,
        effectiveAmount: effectiveClauseAmount,
        transaction: buyerTx,
        playerId: listing.playerId,
      };
    }

    // Oferta secreta obisnuita (fara declansarea clauzei) -> scriere atomica in `market_bids/{itemId}_{uid}`
    const bidId = `${itemId}_${uid}`;
    const bidRef = firestore.collection('market_bids').doc(bidId);
    const existingBidSnap = await tx.get(bidRef);
    const prevCreatedAt =
      existingBidSnap.exists && typeof existingBidSnap.data()?.createdAt === 'string'
        ? existingBidSnap.data()!.createdAt
        : nowIso;

    const bidRecord: StoredMarketBid = {
      id: bidId,
      itemId,
      leagueId: listingLeagueId,
      playerId: listing.playerId,
      sellerId: listing.isLeagueListing ? 'superliga_lpf' : listing.sellerId,
      bidderId: uid,
      bidderName: buyerTeamName,
      amount: offerAmount,
      time: 'chiar acum',
      status: 'pending',
      createdAt: prevCreatedAt,
      updatedAt: nowIso,
    };

    tx.set(bidRef, bidRecord);

    const offerEntry: MarketOfferRecord = {
      id: bidId,
      bidderId: uid,
      bidderName: buyerTeamName,
      amount: offerAmount,
      time: 'chiar acum',
      status: 'pending',
    };

    return {
      ok: true,
      clauseTriggered: false,
      newBudget: buyerBudget,
      listing,
      offer: offerEntry,
      playerId: listing.playerId,
    };
  });
});

/**
 * Retrage oferta secreta activa a utilizatorului curent din `market_bids/{itemId}_{uid}`.
 */
export const withdrawMarketOffer = onCall<
  {
    itemId: string;
    offerId?: string;
  },
  Promise<{
    ok: boolean;
    withdrawnAmount: number;
    listing: StoredMarketListing;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a retrage oferta.');
  }

  const itemId = typeof request.data?.itemId === 'string' ? request.data.itemId.trim() : '';
  if (!itemId) {
    throw new HttpsError('invalid-argument', 'ID-ul listării este obligatoriu.');
  }

  const firestore = db();
  const itemRef = firestore.collection('transfer_market').doc(itemId);
  const userRef = firestore.collection('users').doc(uid);
  const bidId = `${itemId}_${uid}`;
  const bidRef = firestore.collection('market_bids').doc(bidId);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [itemSnap, userSnap, bidSnap] = await Promise.all([
      tx.get(itemRef),
      tx.get(userRef),
      tx.get(bidRef),
    ]);
    if (!itemSnap.exists) {
      throw new HttpsError('not-found', 'Listarea nu a fost găsită pe piața de transferuri.');
    }

    const listing = itemSnap.data() as StoredMarketListing;
    const userLeagueId = typeof userSnap.data()?.leagueId === 'string' ? userSnap.data()!.leagueId.trim() : '';
    if (listing.leagueId && userLeagueId !== listing.leagueId) {
      throw new HttpsError('permission-denied', 'Listarea nu aparține ligii tale.');
    }

    const offerId = typeof request.data?.offerId === 'string' ? request.data.offerId.trim() : '';

    if (bidSnap.exists) {
      const bidData = bidSnap.data() as Partial<StoredMarketBid>;
      const storedBidId = typeof bidData.id === 'string' && bidData.id ? bidData.id : bidSnap.id;
      if (offerId && offerId !== bidSnap.id && offerId !== storedBidId) {
        throw new HttpsError('failed-precondition', 'Nu ai o ofertă activă cu acest ID.');
      }

      const withdrawnAmount = Math.round(Number(bidData.amount) || 0);
      tx.delete(bidRef);

      let resultListing = listing;
      if (listingHasHumanLegacyOffers(listing)) {
        resultListing = buildCleanedPublicListing(listing, nowIso);
        tx.set(itemRef, resultListing);
      }

      return {
        ok: true,
        withdrawnAmount,
        listing: resultListing,
      };
    }

    // Fallback doar pentru eventuale oferte legacy inca necuratate pe listing
    const receivedOffers = Array.isArray(listing.receivedOffers) ? listing.receivedOffers : [];
    const targetLegacy = receivedOffers.find((o) =>
      offerId ? o.id === offerId && o.bidderId === uid : o.bidderId === uid
    );

    if (!targetLegacy) {
      throw new HttpsError('failed-precondition', 'Nu ai o ofertă activă pentru acest jucător.');
    }

    const withdrawnAmount = Math.round(Number(targetLegacy.amount) || 0);
    const cleanedListing = buildCleanedPublicListing(listing, nowIso);
    tx.set(itemRef, cleanedListing);

    return {
      ok: true,
      withdrawnAmount,
      listing: cleanedListing,
    };
  });
});

/**
 * Accepta o oferta secreta din `market_bids` (sau garanția ligii) pentru un jucator listat.
 * Poate fi apelata doar de vanzatorul jucatorului (`listing.sellerId === uid`) sau de un admin.
 * Reverifica vanzatorul (proprietate, >11 jucatori, regula GK) si cumparatorul (liga, loc in lot, overdraft pe server).
 * Daca cumparatorul nu mai trece validarea, sterge oferta lui din `market_bids` si raspunde cu `failed-precondition`.
 */
export const acceptMarketOffer = onCall<
  {
    itemId: string;
    offerId?: string;
  },
  Promise<{
    ok: boolean;
    saleAmount: number;
    newBudget: number;
    transaction: StoredTransactionRecord;
    buyerId: string;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const itemId = typeof request.data?.itemId === 'string' ? request.data.itemId.trim() : '';
  if (!itemId) {
    throw new HttpsError('invalid-argument', 'ID-ul listării este obligatoriu.');
  }

  const firestore = db();
  const itemRef = firestore.collection('transfer_market').doc(itemId);
  const adminRef = firestore.collection('admins').doc(uid);
  const nowIso = new Date().toISOString();

  const txOutcome = await firestore.runTransaction(async (tx) => {
    const [itemSnap, adminSnap, bidsSnap] = await Promise.all([
      tx.get(itemRef),
      tx.get(adminRef),
      tx.get(firestore.collection('market_bids').where('itemId', '==', itemId)),
    ]);
    if (!itemSnap.exists) {
      throw new HttpsError('not-found', 'Listarea nu a fost găsită pe piața de transferuri.');
    }

    const listing = itemSnap.data() as StoredMarketListing;
    const isAdmin = adminSnap.exists;
    if (listing.isLeagueListing && !isAdmin) {
      throw new HttpsError('permission-denied', 'Listările ligii se finalizează automat la expirare.');
    }
    if (listing.sellerId !== uid && !isAdmin) {
      throw new HttpsError('permission-denied', 'Nu ești vânzătorul acestui jucător.');
    }

    const listingLeagueId = typeof listing.leagueId === 'string' ? listing.leagueId.trim() : '';
    if (!listingLeagueId) {
      throw new HttpsError('failed-precondition', 'Listarea nu aparține unei ligi valide.');
    }

    const offerId = typeof request.data?.offerId === 'string' ? request.data.offerId.trim() : '';
    const humanCandidates = collectCombinedHumanOffers(bidsSnap.docs, listing);
    const rawOffers = Array.isArray(listing.receivedOffers) ? listing.receivedOffers : [];

    const matchedHuman = offerId
      ? humanCandidates.find(
          (o) =>
            o.id === offerId ||
            o.docRef?.id === offerId ||
            o.bidderId === offerId
        )
      : humanCandidates[0];

    const matchedLeagueGuarantee =
      !matchedHuman &&
      (offerId === 'superliga_lpf' ||
        (offerId
          ? rawOffers.find((o) => o && o.id === offerId && o.bidderId === 'superliga_lpf')
          : undefined));

    if (offerId && !matchedHuman && !matchedLeagueGuarantee) {
      throw new HttpsError('not-found', 'Oferta selectată nu mai există.');
    }

    const effectiveOffer = matchedHuman || {
      id:
        (matchedLeagueGuarantee && typeof matchedLeagueGuarantee !== 'boolean'
          ? matchedLeagueGuarantee.id
          : undefined) || 'off_league_guarantee',
      bidderId: 'superliga_lpf',
      bidderName:
        (matchedLeagueGuarantee && typeof matchedLeagueGuarantee !== 'boolean'
          ? matchedLeagueGuarantee.bidderName
          : undefined) || 'Superliga României (Garanție Ligă)',
      amount: Math.round(Number(listing.leagueBaseOffer || listing.currentBid) || 0),
    };

    const buyerId = effectiveOffer.bidderId || 'superliga_lpf';
    const isRealBuyer = Boolean(buyerId && buyerId !== 'superliga_lpf');

    const sellerUserRef = firestore.collection('users').doc(listing.sellerId);
    const sellerSquadRef = firestore.collection('squads').doc(listing.sellerId);
    const sellerMemberRef = firestore.collection('league_members').doc(`${listingLeagueId}_${listing.sellerId}`);
    const leagueRef = firestore.collection('leagues').doc(listingLeagueId);
    const buyerUserRef = isRealBuyer ? firestore.collection('users').doc(buyerId) : null;
    const buyerSquadRef = isRealBuyer ? firestore.collection('squads').doc(buyerId) : null;
    const buyerMemberRef = isRealBuyer
      ? firestore.collection('league_members').doc(`${listingLeagueId}_${buyerId}`)
      : null;

    const [
      leagueSnap,
      sellerUserSnap,
      sellerSquadSnap,
      sellerMemberSnap,
      buyerUserSnap,
      buyerSquadSnap,
      buyerMemberSnap,
      ownershipMap,
    ] = await Promise.all([
      tx.get(leagueRef),
      tx.get(sellerUserRef),
      tx.get(sellerSquadRef),
      tx.get(sellerMemberRef),
      buyerUserRef ? tx.get(buyerUserRef) : Promise.resolve(null),
      buyerSquadRef ? tx.get(buyerSquadRef) : Promise.resolve(null),
      buyerMemberRef ? tx.get(buyerMemberRef) : Promise.resolve(null),
      readOwnershipInTx(tx, firestore, listingLeagueId, [listing.playerId]),
    ]);

    const sellerSquadData = sellerSquadSnap.exists ? sellerSquadSnap.data() || {} : null;
    const sellerOwnedIds = getOwnedSquadIds(sellerSquadData);
    const buyerSquadData = buyerSquadSnap && buyerSquadSnap.exists ? buyerSquadSnap.data() || {} : {};
    const buyerOwnedIds = isRealBuyer ? getOwnedSquadIds(buyerSquadData) : [];

    const allRelevantPlayerIds = Array.from(
      new Set([...sellerOwnedIds, ...buyerOwnedIds, listing.playerId])
    );
    const playersMap = await loadPlayersInTx(tx, firestore, allRelevantPlayerIds);

    const applyFrozenSnapshots = await prepareLockedLineupSnapshotsInTx(
      tx,
      firestore,
      [
        { uid: listing.sellerId, squadSnap: sellerSquadSnap, userSnap: sellerUserSnap },
        ...(isRealBuyer
          ? [{ uid: buyerId, squadSnap: buyerSquadSnap, userSnap: buyerUserSnap }]
          : []),
      ],
      'market_accept'
    );

    const sellerValidation = validateSellerCanRelease({
      sellerUid: listing.sellerId,
      sellerSquadData,
      ownedRecord: ownershipMap.get(listing.playerId) || null,
      playerId: listing.playerId,
      playersMap,
    });
    if (!sellerValidation.ok) {
      throw new HttpsError(sellerValidation.code, sellerValidation.message);
    }

    const playerDoc = playersMap.get(listing.playerId);
    if (!playerDoc) {
      throw new HttpsError('not-found', `Jucătorul ${listing.playerId} nu mai există în baza de date.`);
    }

    const saleAmount = isRealBuyer
      ? Math.round(Number(effectiveOffer.amount) || 0)
      : Math.round(Number(listing.leagueBaseOffer || playerDoc.marketValue || effectiveOffer.amount) || 0);

    if (isRealBuyer) {
      const maxSquadSize = resolveMemberMaxSquadSize(leagueSnap.exists ? leagueSnap.data() : undefined);
      const buyerData = buyerUserSnap && buyerUserSnap.exists ? buyerUserSnap.data() || {} : {};
      const buyerCheck = validateBuyerEligibility({
        buyerData,
        buyerOwnedIds,
        playersMap,
        listingLeagueId,
        maxSquadSize,
        amount: saleAmount,
      });

      const alreadyOwnedByBuyer = buyerOwnedIds.includes(listing.playerId);

      if (!buyerCheck.ok || alreadyOwnedByBuyer) {
        // Stergem oferta invalida din `market_bids` (si eventuala urma legacy din listing) si dam commit tranzactiei, apoi aruncam eroarea afara
        bidsSnap.docs.forEach((bDoc) => {
          const d = bDoc.data() as Partial<StoredMarketBid>;
          if (bDoc.id === `${itemId}_${buyerId}` || d.bidderId === buyerId) {
            tx.delete(bDoc.ref);
          }
        });

        if (listingHasHumanLegacyOffers(listing)) {
          tx.set(itemRef, buildCleanedPublicListing(listing, nowIso, buyerId));
        }

        return {
          ok: false as const,
          reason: alreadyOwnedByBuyer
            ? 'Cumpărătorul deține deja acest jucător.'
            : 'Cumpărătorul nu mai are buget / loc în lot.',
        };
      }
    }

    const sellerUserData = (
      sellerUserSnap.exists ? sellerUserSnap.data() : {}
    ) as Partial<StoredUserRecord> & Record<string, any>;
    const currentSellerBudget =
      typeof sellerUserData.budget === 'number' ? sellerUserData.budget : 5_000_000;
    const newSellerBudget = currentSellerBudget + saleAmount;
    const playerName = String(playerDoc.name || listing.playerId);
    const acceptBuyerData = (
      isRealBuyer && buyerUserSnap?.exists ? buyerUserSnap.data() : {}
    ) as Record<string, any>;
    const sellerPurchasePrice = ownershipMap.get(listing.playerId)?.purchasePrice ?? 0;

    const preparedRewards = await prepareMarketTransferRewardsInTx(tx, firestore, {
      seller: {
        uid: listing.sellerId,
        leagueId: listingLeagueId,
        prevCompletedTransfers: sellerUserData.completedTransfersCount,
        salePrice: saleAmount,
        purchasePrice: sellerPurchasePrice,
        playerId: listing.playerId,
        playerName,
      },
      ...(isRealBuyer
        ? {
            buyer: {
              uid: buyerId,
              leagueId: listingLeagueId,
              prevCompletedTransfers: acceptBuyerData.completedTransfersCount,
              playerName,
            },
          }
        : {}),
    });

    // Înghețăm primele 11 înainte de modificarea loturilor dacă etapa e blocată
    applyFrozenSnapshots(nowIso);

    // 1. Actualizam bugetul si lotul vanzatorului + recalculam squadValue
    tx.set(
      sellerUserRef,
      {
        id: listing.sellerId,
        budget: newSellerBudget,
        ...(typeof preparedRewards.nextSellerTransfersCount === 'number'
          ? { completedTransfersCount: preparedRewards.nextSellerTransfersCount }
          : {}),
      },
      { merge: true }
    );

    const cleanedSellerSquad = removePlayerFromSquadRecord(
      (sellerSquadData || {}) as Partial<StoredSquadRecord>,
      listing.playerId
    );
    const nextSellerIds = getOwnedSquadIds(cleanedSellerSquad);
    const newSellerSquadValue = computeSquadValueFromMap(nextSellerIds, playersMap);
    const newSellerLineup = buildServerStartingLineup(
      cleanedSellerSquad.formation,
      cleanedSellerSquad.startingSlots,
      cleanedSellerSquad.captainPlayerId
    );

    tx.set(
      sellerSquadRef,
      {
        ...cleanedSellerSquad,
        squadValue: newSellerSquadValue,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    if (sellerMemberSnap.exists) {
      tx.set(
        sellerMemberRef,
        {
          squadValue: newSellerSquadValue,
          startingLineup: newSellerLineup,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    // 2. Daca cumparatorul este un manager real, actualizam bugetul, lotul si proprietatea
    if (isRealBuyer && buyerUserRef && buyerSquadRef && buyerUserSnap) {
      const buyerData = (buyerUserSnap.exists ? buyerUserSnap.data() : {}) as Partial<StoredUserRecord>;
      const buyerSquad = buyerSquadData as Partial<StoredSquadRecord>;
      const currentBuyerBudget = typeof buyerData.budget === 'number' ? buyerData.budget : 5_000_000;

      tx.set(
        buyerUserRef,
        {
          id: buyerId,
          budget: currentBuyerBudget - saleAmount,
          ...(typeof preparedRewards.nextBuyerTransfersCount === 'number'
            ? { completedTransfersCount: preparedRewards.nextBuyerTransfersCount }
            : {}),
        },
        { merge: true }
      );

      const updatedBuyerSquad = addPlayerToSquadBenchRecord(buyerSquad, listing.playerId);
      const nextBuyerIds = getOwnedSquadIds(updatedBuyerSquad);
      const newBuyerSquadValue = computeSquadValueFromMap(nextBuyerIds, playersMap);

      tx.set(
        buyerSquadRef,
        {
          userId: buyerId,
          leagueId: listingLeagueId,
          formation: updatedBuyerSquad.formation,
          startingSlots: updatedBuyerSquad.startingSlots,
          benchPlayerIds: updatedBuyerSquad.benchPlayerIds,
          captainPlayerId: updatedBuyerSquad.captainPlayerId,
          squadValue: newBuyerSquadValue,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      if (buyerMemberRef && buyerMemberSnap?.exists) {
        tx.set(
          buyerMemberRef,
          {
            squadValue: newBuyerSquadValue,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      setOwnerInTx(
        tx,
        firestore,
        listingLeagueId,
        listing.playerId,
        buyerId,
        'market_accept',
        nowIso,
        saleAmount
      );

      const buyerTxId = `tx_buy_${Date.now()}_${buyerId.slice(0, 5)}`;
      tx.set(firestore.collection('transactions').doc(buyerTxId), {
        id: buyerTxId,
        userId: buyerId,
        leagueId: listingLeagueId,
        type: 'buy',
        playerId: listing.playerId,
        playerName,
        amount: saleAmount,
        date: 'Azi',
        description: `Ofertă acceptată de ${listing.sellerName} pentru ${playerName}`,
        createdAt: nowIso,
      });
    } else {
      // Vanzare catre liga -> eliberam jucatorul din registrul de proprietate
      releaseInTx(tx, firestore, listingLeagueId, listing.playerId);
    }

    // 3. Stergem listarea, toate ofertele secrete asociate si cream tranzactia vanzatorului
    preparedRewards.applyRewards(nowIso);
    tx.delete(itemRef);
    bidsSnap.docs.forEach((bDoc) => {
      tx.delete(bDoc.ref);
    });

    const sellerTxId = `tx_sell_${Date.now()}_${listing.sellerId.slice(0, 5)}`;
    const sellerTxRef = firestore.collection('transactions').doc(sellerTxId);
    const sellerTx: StoredTransactionRecord = {
      id: sellerTxId,
      userId: listing.sellerId,
      leagueId: listingLeagueId,
      type: 'sell',
      playerId: listing.playerId,
      playerName,
      amount: saleAmount,
      date: 'Azi',
      description: `Vânzare ${playerName} către ${effectiveOffer.bidderName} pentru ${saleAmount.toLocaleString('ro-RO')} €`,
      soldToLeague: !isRealBuyer,
      createdAt: nowIso,
    };
    tx.set(sellerTxRef, sellerTx);

    const accSellerClean = cleanLeagueNewsParty(listing.sellerName) || 'Manager';
    const accBuyerClean = isRealBuyer ? cleanLeagueNewsParty(effectiveOffer.bidderName) || 'Manager' : 'Superliga';
    const accNewsId = `news_acc_${Date.now()}_${listing.sellerId.slice(0, 5)}`;
    tx.set(firestore.collection('league_news').doc(accNewsId), {
      id: accNewsId,
      leagueId: listingLeagueId,
      timestamp: Date.now(),
      date: formatShortRoDateServer(),
      tag: 'TRANSFER',
      title: playerName,
      summary: `${accSellerClean} → ${accBuyerClean}`,
      content: '',
      amount: saleAmount,
      playerName,
      sellerName: accSellerClean,
      buyerName: accBuyerClean,
    });

    return {
      ok: true as const,
      saleAmount,
      newBudget: newSellerBudget,
      transaction: sellerTx,
      buyerId,
    };
  });

  if (!txOutcome.ok) {
    throw new HttpsError('failed-precondition', txOutcome.reason);
  }

  return txOutcome;
});

/**
 * Refuza o oferta secreta primita pe piata de transferuri (`market_bids`).
 */
export const refuseMarketOffer = onCall<
  {
    itemId: string;
    offerId: string;
  },
  Promise<{ ok: boolean; listing: StoredMarketListing }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const itemId = typeof request.data?.itemId === 'string' ? request.data.itemId.trim() : '';
  const offerId = typeof request.data?.offerId === 'string' ? request.data.offerId.trim() : '';
  if (!itemId || !offerId) {
    throw new HttpsError('invalid-argument', 'ID-ul listării și ID-ul ofertei sunt obligatorii.');
  }

  const firestore = db();
  const itemRef = firestore.collection('transfer_market').doc(itemId);
  const adminRef = firestore.collection('admins').doc(uid);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [itemSnap, adminSnap, bidsSnap] = await Promise.all([
      tx.get(itemRef),
      tx.get(adminRef),
      tx.get(firestore.collection('market_bids').where('itemId', '==', itemId)),
    ]);
    if (!itemSnap.exists) {
      throw new HttpsError('not-found', 'Listarea nu a fost găsită pe piața de transferuri.');
    }

    const listing = itemSnap.data() as StoredMarketListing;
    if (listing.sellerId !== uid && !adminSnap.exists) {
      throw new HttpsError('permission-denied', 'Nu ești vânzătorul acestui jucător.');
    }

    const rawOffers = Array.isArray(listing.receivedOffers) ? listing.receivedOffers : [];
    const isLeagueGuaranteeOffer =
      offerId === 'superliga_lpf' ||
      rawOffers.some((o) => o && o.id === offerId && o.bidderId === 'superliga_lpf');
    if (isLeagueGuaranteeOffer) {
      throw new HttpsError('failed-precondition', 'Oferta garantată a ligii nu poate fi refuzată.');
    }

    const matchedBidDoc = bidsSnap.docs.find((docSnap) => {
      const d = docSnap.data() as Partial<StoredMarketBid>;
      return docSnap.id === offerId || d.id === offerId || d.bidderId === offerId;
    });

    if (matchedBidDoc) {
      tx.delete(matchedBidDoc.ref);
      let resultListing = listing;
      if (listingHasHumanLegacyOffers(listing)) {
        resultListing = buildCleanedPublicListing(listing, nowIso);
        tx.set(itemRef, resultListing);
      }
      return { ok: true, listing: resultListing };
    }

    const hasLegacyMatch = rawOffers.some(
      (o) => o && o.id === offerId && o.bidderId && o.bidderId !== 'superliga_lpf'
    );
    if (hasLegacyMatch) {
      const cleanedListing = buildCleanedPublicListing(listing, nowIso);
      tx.set(itemRef, cleanedListing);
      return { ok: true, listing: cleanedListing };
    }

    throw new HttpsError('not-found', 'Oferta selectată nu mai există.');
  });
});

/**
 * Retrage (delisteaza) un jucator de pe piata de transferuri (`transfer_market/{itemId}`).
 * Listarea nu scoate jucatorul din lot, deci delistarea sterge documentul din `transfer_market` si ofertele din `market_bids`.
 */
export const delistMarketListing = onCall<
  {
    itemId: string;
  },
  Promise<{ ok: boolean; playerId: string }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const itemId = typeof request.data?.itemId === 'string' ? request.data.itemId.trim() : '';
  if (!itemId) {
    throw new HttpsError('invalid-argument', 'ID-ul listării este obligatoriu.');
  }

  const firestore = db();
  const itemRef = firestore.collection('transfer_market').doc(itemId);
  const adminRef = firestore.collection('admins').doc(uid);

  return firestore.runTransaction(async (tx) => {
    const [itemSnap, adminSnap, bidsSnap] = await Promise.all([
      tx.get(itemRef),
      tx.get(adminRef),
      tx.get(firestore.collection('market_bids').where('itemId', '==', itemId)),
    ]);
    if (!itemSnap.exists) {
      throw new HttpsError('not-found', 'Listarea nu a fost găsită pe piața de transferuri.');
    }

    const listing = itemSnap.data() as StoredMarketListing;
    const isAdmin = adminSnap.exists;
    if (listing.isLeagueListing && !isAdmin) {
      throw new HttpsError('permission-denied', 'Nu poți retrage o listare a ligii.');
    }
    if (listing.sellerId !== uid && !isAdmin) {
      throw new HttpsError('permission-denied', 'Nu ești vânzătorul acestui jucător.');
    }

    tx.delete(itemRef);
    bidsSnap.docs.forEach((bDoc) => {
      tx.delete(bDoc.ref);
    });
    return { ok: true, playerId: listing.playerId };
  });
});

/**
 * Vinde instantaneu un jucator direct catre Liga la cota oficiala de piata din `all_players`.
 * Ignora `marketValue`, `squadCount`, `gkCount` si `position` trimise de client.
 * Verifica proprietatea, >11 jucatori si regula de GK, elibereaza `owned_players` si sterge listarea activa.
 */
export const sellPlayerInstantToLeague = onCall<
  {
    playerId: string;
  },
  Promise<{
    ok: boolean;
    newBudget: number;
    transaction: StoredTransactionRecord;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a vinde un jucător.');
  }

  const playerId = typeof request.data?.playerId === 'string' ? request.data.playerId.trim() : '';
  if (!playerId) {
    throw new HttpsError('invalid-argument', 'ID-ul jucătorului este obligatoriu.');
  }

  const firestore = db();
  const userRef = firestore.collection('users').doc(uid);
  const squadRef = firestore.collection('squads').doc(uid);
  const nowIso = new Date().toISOString();

  return firestore.runTransaction(async (tx) => {
    const [userSnap, squadSnap] = await Promise.all([tx.get(userRef), tx.get(squadRef)]);
    if (!userSnap.exists) {
      throw new HttpsError('failed-precondition', 'Profilul utilizatorului nu există.');
    }

    const userData = userSnap.data() as Partial<StoredUserRecord>;
    const leagueId = typeof userData.leagueId === 'string' ? userData.leagueId.trim() : '';
    if (!leagueId || userData.leagueStatus === 'pending_approval') {
      throw new HttpsError('failed-precondition', 'Trebuie să faci parte dintr-o ligă activă.');
    }

    const squadData = squadSnap.exists ? squadSnap.data() || {} : null;
    const ownedIds = getOwnedSquadIds(squadData);
    const memberRef = firestore.collection('league_members').doc(`${leagueId}_${uid}`);
    const itemId = `${leagueId}_${playerId}`;
    const listingRef = firestore.collection('transfer_market').doc(itemId);

    const [memberSnap, listingSnap, itemBidsSnap, ownershipMap, playersMap, applyFrozenSnapshots] =
      await Promise.all([
        tx.get(memberRef),
        tx.get(listingRef),
        tx.get(firestore.collection('market_bids').where('itemId', '==', itemId)),
        readOwnershipInTx(tx, firestore, leagueId, [playerId]),
        loadPlayersInTx(tx, firestore, Array.from(new Set([...ownedIds, playerId]))),
        prepareLockedLineupSnapshotsInTx(
          tx,
          firestore,
          [{ uid, squadSnap, userSnap }],
          'market_instant_sell'
        ),
      ]);

    const sellerCheck = validateSellerCanRelease({
      sellerUid: uid,
      sellerSquadData: squadData,
      ownedRecord: ownershipMap.get(playerId) || null,
      playerId,
      playersMap,
    });
    if (!sellerCheck.ok) {
      throw new HttpsError(sellerCheck.code, sellerCheck.message);
    }

    const playerDoc = playersMap.get(playerId);
    if (!playerDoc) {
      throw new HttpsError('not-found', `Jucătorul ${playerId} nu a fost găsit în baza de date.`);
    }

    const officialMarketValue = Math.round(Number(playerDoc.marketValue) || 0);
    if (officialMarketValue <= 0) {
      throw new HttpsError('failed-precondition', 'Cota oficială de piață a jucătorului este invalidă.');
    }

    const currentBudget = typeof userData.budget === 'number' ? userData.budget : 5_000_000;
    const newBudget = currentBudget + officialMarketValue;
    const playerName = String(playerDoc.name || playerId);
    const sellerPurchasePrice = ownershipMap.get(playerId)?.purchasePrice ?? 0;

    const preparedRewards = await prepareMarketTransferRewardsInTx(tx, firestore, {
      seller: {
        uid,
        leagueId,
        prevCompletedTransfers: (userData as Record<string, any>).completedTransfersCount,
        salePrice: officialMarketValue,
        purchasePrice: sellerPurchasePrice,
        playerId,
        playerName,
      },
    });

    applyFrozenSnapshots(nowIso);

    tx.set(
      userRef,
      {
        id: uid,
        budget: newBudget,
        ...(typeof preparedRewards.nextSellerTransfersCount === 'number'
          ? { completedTransfersCount: preparedRewards.nextSellerTransfersCount }
          : {}),
      },
      { merge: true }
    );

    const cleaned = removePlayerFromSquadRecord(
      (squadData || {}) as Partial<StoredSquadRecord>,
      playerId
    );
    const nextOwnedIds = getOwnedSquadIds(cleaned);
    const newSquadValue = computeSquadValueFromMap(nextOwnedIds, playersMap);
    const newLineup = buildServerStartingLineup(
      cleaned.formation,
      cleaned.startingSlots,
      cleaned.captainPlayerId
    );

    tx.set(
      squadRef,
      {
        ...cleaned,
        squadValue: newSquadValue,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    if (memberSnap.exists) {
      tx.set(
        memberRef,
        {
          squadValue: newSquadValue,
          startingLineup: newLineup,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    releaseInTx(tx, firestore, leagueId, playerId);
    preparedRewards.applyRewards(nowIso);

    if (listingSnap.exists && listingSnap.data()?.sellerId === uid) {
      tx.delete(listingRef);
    }
    if (!listingSnap.exists || listingSnap.data()?.sellerId === uid) {
      itemBidsSnap.docs.forEach((bDoc) => {
        tx.delete(bDoc.ref);
      });
    }

    const txId = `tx_sell_${Date.now()}_${uid.slice(0, 5)}`;
    const txRef = firestore.collection('transactions').doc(txId);
    const txRecord: StoredTransactionRecord = {
      id: txId,
      userId: uid,
      leagueId,
      type: 'sell',
      playerId,
      playerName,
      amount: officialMarketValue,
      date: 'Azi',
      description: 'Vândut direct către ligă la cota garantată',
      soldToLeague: true,
      createdAt: nowIso,
    };

    tx.set(txRef, txRecord);

    const sellerTeamName = cleanLeagueNewsParty(
      String(userData.teamName || userData.name || 'Manager')
    );
    const sellNewsId = `news_sell_${Date.now()}_${uid.slice(0, 5)}`;
    tx.set(firestore.collection('league_news').doc(sellNewsId), {
      id: sellNewsId,
      leagueId,
      timestamp: Date.now(),
      date: formatShortRoDateServer(),
      tag: 'TRANSFER',
      title: playerName,
      summary: `${sellerTeamName} → Superliga`,
      content: '',
      amount: officialMarketValue,
      playerName,
      sellerName: sellerTeamName,
      buyerName: 'Superliga',
    });

    return {
      ok: true,
      newBudget,
      transaction: txRecord,
    };
  });
});

/**
 * SuperPredictor și LPF Fan Check-in sunt dezactivate în versiunea Beta.
 * Validează autentificarea și tipul recompensei, apoi respinge imediat apelul
 * fără a modifica `users`, `squads` sau `transactions`.
 */
export const claimBudgetReward = onCall<
  {
    rewardType: 'prediction_win' | 'fan_checkin_tv' | 'fan_checkin_stadium';
    fixtureId?: string;
  },
  Promise<{
    ok: boolean;
    rewardAmount: number;
    newBudget: number;
    fanCoins: number;
    checkinsCount: number;
    transaction: StoredTransactionRecord;
  }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat pentru a revendica recompensa.');
  }

  const rewardType = request.data?.rewardType;
  if (
    rewardType !== 'prediction_win' &&
    rewardType !== 'fan_checkin_tv' &&
    rewardType !== 'fan_checkin_stadium'
  ) {
    throw new HttpsError('invalid-argument', 'Tipul recompensei este invalid.');
  }

  throw new HttpsError(
    'failed-precondition',
    'SuperPredictor și Fan Check-in sunt dezactivate în versiunea Beta.'
  );
});

export interface MarketValuationMoverServer {
  playerId: string;
  playerName: string;
  clubId: string;
  position: 'GK' | 'DEF' | 'MID' | 'FWD';
  previousValue: number;
  newValue: number;
  delta: number;
  deltaPercent: number;
  buysCount: number;
  leagueSellsCount: number;
  reason: string;
}

export interface DynamicMarketValuationReportServer {
  ok: boolean;
  totalActivePlayers: number;
  updatedCount: number;
  increasedCount: number;
  decreasedCount: number;
  unchangedCount: number;
  processedBuysCount: number;
  processedLeagueSellsCount: number;
  settledAuctionsCount: number;
  updatedSquadsCount: number;
  topMovers: MarketValuationMoverServer[];
  evaluatedAt: string;
  message: string;
}

/**
 * Închide atomic pe server toate licitațiile expirate din `transfer_market`:
 * - Evaluează ofertele umane în ordine descrescătoare a sumei, validând liga, limita de lot și overdraft-ul (-30% din `squadValue` recalculat);
 * - Dacă niciun ofertant uman nu este eligibil (sau nu există oferte):
 *   - la listare de membru, șterge doar listarea (jucătorul rămâne la vânzător);
 *   - la listare a ligii, șterge listarea (jucătorul rămâne liber) și reumple locurile eliberate cu `ensureFreeAgentListings`.
 */
export async function settleExpiredMarketAuctions(
  firestore: FirebaseFirestore.Firestore
): Promise<number> {
  const nowMs = Date.now();
  const sanitizeIso = new Date(nowMs).toISOString();
  const marketSnap = await firestore.collection('transfer_market').get();

  const expiredDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  const legacyUnexpiredDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];

  for (const docSnap of marketSnap.docs) {
    const d = docSnap.data() as Partial<StoredMarketListing>;
    const isExpired =
      typeof d.expiresAt === 'number' && d.expiresAt > 0 && d.expiresAt <= nowMs;
    if (isExpired) {
      expiredDocs.push(docSnap);
    } else if (listingHasHumanLegacyOffers(d)) {
      legacyUnexpiredDocs.push(docSnap);
    }
  }

  // Migrăm ofertele umane legacy rămase pe documente neexpirate `transfer_market` către `market_bids`
  // și curățăm documentul public, ca nicio ofertă să nu rămână expusă în producție.
  for (const legacyDoc of legacyUnexpiredDocs) {
    await firestore.runTransaction(async (tx) => {
      const [freshSnap, existingBidsSnap] = await Promise.all([
        tx.get(legacyDoc.ref),
        tx.get(firestore.collection('market_bids').where('itemId', '==', legacyDoc.id)),
      ]);
      if (!freshSnap.exists) return;

      const listing = freshSnap.data() as StoredMarketListing;
      const listingLeagueId = typeof listing.leagueId === 'string' ? listing.leagueId.trim() : '';
      const existingBidders = new Set<string>();
      existingBidsSnap.forEach((bDoc) => {
        const bId = String(bDoc.data()?.bidderId || '').trim();
        if (bId) existingBidders.add(bId);
      });

      const legacyHumanOffers = collectCombinedHumanOffers([], listing);
      for (const legacyOffer of legacyHumanOffers) {
        if (!listingLeagueId || existingBidders.has(legacyOffer.bidderId)) continue;
        const bidId = `${listing.id}_${legacyOffer.bidderId}`;
        const bidRef = firestore.collection('market_bids').doc(bidId);
        const bidRecord: StoredMarketBid = {
          id: bidId,
          itemId: listing.id,
          leagueId: listingLeagueId,
          playerId: listing.playerId,
          sellerId: listing.isLeagueListing ? 'superliga_lpf' : listing.sellerId,
          bidderId: legacyOffer.bidderId,
          bidderName: legacyOffer.bidderName,
          amount: legacyOffer.amount,
          time: legacyOffer.time || 'migrată',
          status: 'pending',
          createdAt: sanitizeIso,
          updatedAt: sanitizeIso,
        };
        tx.set(bidRef, bidRecord);
      }

      tx.set(legacyDoc.ref, buildCleanedPublicListing(listing, sanitizeIso));
    });
  }

  let settledHumanCount = 0;
  const affectedLeagues = new Set<string>();

  for (const docSnap of expiredDocs) {
    const outcome = await firestore.runTransaction(async (tx) => {
      const itemRef = docSnap.ref;
      const [freshSnap, bidsSnap] = await Promise.all([
        tx.get(itemRef),
        tx.get(firestore.collection('market_bids').where('itemId', '==', docSnap.id)),
      ]);
      if (!freshSnap.exists) {
        return { wonByHuman: false, replenishLeagueId: null as string | null };
      }

      const deleteAllItemBids = () => {
        bidsSnap.docs.forEach((bDoc) => {
          tx.delete(bDoc.ref);
        });
      };

      const listing = freshSnap.data() as StoredMarketListing;
      const checkNowMs = Date.now();
      if (typeof listing.expiresAt !== 'number' || listing.expiresAt <= 0 || listing.expiresAt > checkNowMs) {
        return { wonByHuman: false, replenishLeagueId: null as string | null };
      }

      const listingLeagueId = typeof listing.leagueId === 'string' ? listing.leagueId.trim() : '';
      if (!listingLeagueId) {
        tx.delete(itemRef);
        deleteAllItemBids();
        return { wonByHuman: false, replenishLeagueId: null as string | null };
      }

      // Construim lista ofertelor umane din `market_bids` (+ fallback legacy), sortată descrescător după sumă și crescător după timestamp
      const sortedHumanOffers = collectCombinedHumanOffers(bidsSnap.docs, listing);

      if (sortedHumanOffers.length === 0) {
        tx.delete(itemRef);
        deleteAllItemBids();
        return {
          wonByHuman: false,
          replenishLeagueId: listing.isLeagueListing ? listingLeagueId : null,
        };
      }

      const hasRealSeller = Boolean(
        !listing.isLeagueListing && listing.sellerId && listing.sellerId !== 'superliga_lpf'
      );

      const candidateUids = sortedHumanOffers.map((o) => o.bidderId);
      const leagueRef = firestore.collection('leagues').doc(listingLeagueId);
      const sellerUserRef = hasRealSeller ? firestore.collection('users').doc(listing.sellerId) : null;
      const sellerSquadRef = hasRealSeller ? firestore.collection('squads').doc(listing.sellerId) : null;
      const sellerMemberRef = hasRealSeller
        ? firestore.collection('league_members').doc(`${listingLeagueId}_${listing.sellerId}`)
        : null;

      const candidateUserRefs = candidateUids.map((bId) => firestore.collection('users').doc(bId));
      const candidateSquadRefs = candidateUids.map((bId) => firestore.collection('squads').doc(bId));
      const candidateMemberRefs = candidateUids.map((bId) =>
        firestore.collection('league_members').doc(`${listingLeagueId}_${bId}`)
      );

      const [
        leagueSnap,
        ownershipMap,
        sellerUserSnap,
        sellerSquadSnap,
        sellerMemberSnap,
        candidateUserSnaps,
        candidateSquadSnaps,
        candidateMemberSnaps,
      ] = await Promise.all([
        tx.get(leagueRef),
        readOwnershipInTx(tx, firestore, listingLeagueId, [listing.playerId]),
        sellerUserRef ? tx.get(sellerUserRef) : Promise.resolve(null),
        sellerSquadRef ? tx.get(sellerSquadRef) : Promise.resolve(null),
        sellerMemberRef ? tx.get(sellerMemberRef) : Promise.resolve(null),
        tx.getAll(...candidateUserRefs),
        tx.getAll(...candidateSquadRefs),
        tx.getAll(...candidateMemberRefs),
      ]);

      const sellerSquadData = sellerSquadSnap && sellerSquadSnap.exists ? sellerSquadSnap.data() || {} : null;
      const sellerOwnedIds = getOwnedSquadIds(sellerSquadData);

      const allPlayerIdsSet = new Set<string>([listing.playerId, ...sellerOwnedIds]);
      const candidateSquadIdsByUid = new Map<string, string[]>();
      candidateUids.forEach((bId, idx) => {
        const sSnap = candidateSquadSnaps[idx];
        const ids = sSnap.exists ? getOwnedSquadIds(sSnap.data()) : [];
        candidateSquadIdsByUid.set(bId, ids);
        ids.forEach((id) => allPlayerIdsSet.add(id));
      });

      const playersMap = await loadPlayersInTx(tx, firestore, Array.from(allPlayerIdsSet));

      const snapshotEntries: Array<{
        uid: string;
        squadSnap: FirebaseFirestore.DocumentSnapshot | null;
        userSnap?: FirebaseFirestore.DocumentSnapshot | null;
      }> = candidateUids.map((bId, idx) => ({
        uid: bId,
        squadSnap: candidateSquadSnaps[idx],
        userSnap: candidateUserSnaps[idx],
      }));
      if (hasRealSeller) {
        snapshotEntries.push({
          uid: listing.sellerId,
          squadSnap: sellerSquadSnap,
          userSnap: sellerUserSnap,
        });
      }

      const applyFrozenSnapshots = await prepareLockedLineupSnapshotsInTx(
        tx,
        firestore,
        snapshotEntries,
        'market_auction_settle'
      );

      const currentOwned = ownershipMap.get(listing.playerId) || null;

      // Verificam mai intai ca vanzatorul sau liga mai poate ceda jucatorul
      if (listing.isLeagueListing) {
        if (currentOwned) {
          tx.delete(itemRef);
          deleteAllItemBids();
          return { wonByHuman: false, replenishLeagueId: listingLeagueId };
        }
      } else if (hasRealSeller) {
        const sellerCheck = validateSellerCanRelease({
          sellerUid: listing.sellerId,
          sellerSquadData,
          ownedRecord: currentOwned,
          playerId: listing.playerId,
          playersMap,
        });
        if (!sellerCheck.ok) {
          // Vanzatorul nu mai indeplineste conditiile -> stergem listarea si ofertele asociate, jucatorul ramane la el
          tx.delete(itemRef);
          deleteAllItemBids();
          return { wonByHuman: false, replenishLeagueId: null as string | null };
        }
      }

      const maxSquadSize = resolveMemberMaxSquadSize(leagueSnap.exists ? leagueSnap.data() : undefined);

      // Alegem prima oferta valida in ordine descrescatoare
      let winningOffer: SecretOrLegacyHumanOffer | null = null;
      let winnerIdx = -1;

      for (let idx = 0; idx < sortedHumanOffers.length; idx++) {
        const offer = sortedHumanOffers[idx];
        if (offer.bidderId === listing.sellerId) continue;

        const uSnap = candidateUserSnaps[idx];
        const buyerData = uSnap.exists ? uSnap.data() || {} : {};
        const buyerOwnedIds = candidateSquadIdsByUid.get(offer.bidderId) || [];
        if (buyerOwnedIds.includes(listing.playerId)) continue;

        const bidAmount = Math.round(Number(offer.amount) || 0);
        if (bidAmount <= 0) continue;

        const check = validateBuyerEligibility({
          buyerData,
          buyerOwnedIds,
          playersMap,
          listingLeagueId,
          maxSquadSize,
          amount: bidAmount,
        });

        if (check.ok) {
          winningOffer = offer;
          winnerIdx = idx;
          break;
        }
      }

      if (!winningOffer || winnerIdx < 0) {
        tx.delete(itemRef);
        deleteAllItemBids();
        return {
          wonByHuman: false,
          replenishLeagueId: listing.isLeagueListing ? listingLeagueId : null,
        };
      }

      const winnerId = winningOffer.bidderId;
      const bidAmount = Math.round(Number(winningOffer.amount) || 0);
      const nowIso = new Date().toISOString();

      const playerDoc = playersMap.get(listing.playerId);
      const playerName = String(playerDoc?.name || listing.playerId);

      const buyerUserSnap = candidateUserSnaps[winnerIdx];
      const buyerSquadSnap = candidateSquadSnaps[winnerIdx];
      const buyerMemberSnap = candidateMemberSnaps[winnerIdx];
      const buyerUserRef = candidateUserRefs[winnerIdx];
      const buyerSquadRef = candidateSquadRefs[winnerIdx];
      const buyerMemberRef = candidateMemberRefs[winnerIdx];

      const buyerData = (
        buyerUserSnap.exists ? buyerUserSnap.data() : {}
      ) as Partial<StoredUserRecord> & Record<string, any>;
      const sellerPrevData = (
        hasRealSeller && sellerUserSnap?.exists ? sellerUserSnap.data() : {}
      ) as Partial<StoredUserRecord> & Record<string, any>;

      const preparedRewards = await prepareMarketTransferRewardsInTx(tx, firestore, {
        buyer: {
          uid: winnerId,
          leagueId: listingLeagueId,
          prevCompletedTransfers: buyerData.completedTransfersCount,
          playerName,
        },
        ...(hasRealSeller
          ? {
              seller: {
                uid: listing.sellerId,
                leagueId: listingLeagueId,
                prevCompletedTransfers: sellerPrevData.completedTransfersCount,
                salePrice: bidAmount,
                purchasePrice: currentOwned?.purchasePrice ?? 0,
                playerId: listing.playerId,
                playerName,
              },
            }
          : {}),
      });

      applyFrozenSnapshots(
        nowIso,
        new Set(hasRealSeller ? [winnerId, listing.sellerId] : [winnerId])
      );

      const buyerSquad = (buyerSquadSnap.exists ? buyerSquadSnap.data() : {}) as Partial<StoredSquadRecord>;
      const buyerBudget = typeof buyerData.budget === 'number' ? buyerData.budget : 5_000_000;

      tx.set(
        buyerUserRef,
        {
          id: winnerId,
          budget: buyerBudget - bidAmount,
          ...(typeof preparedRewards.nextBuyerTransfersCount === 'number'
            ? { completedTransfersCount: preparedRewards.nextBuyerTransfersCount }
            : {}),
        },
        { merge: true }
      );

      const updatedBuyerSquad = addPlayerToSquadBenchRecord(buyerSquad, listing.playerId);
      const nextBuyerIds = getOwnedSquadIds(updatedBuyerSquad);
      const newBuyerSquadValue = computeSquadValueFromMap(nextBuyerIds, playersMap);

      tx.set(
        buyerSquadRef,
        {
          userId: winnerId,
          leagueId: listingLeagueId,
          formation: updatedBuyerSquad.formation,
          startingSlots: updatedBuyerSquad.startingSlots,
          benchPlayerIds: updatedBuyerSquad.benchPlayerIds,
          captainPlayerId: updatedBuyerSquad.captainPlayerId,
          squadValue: newBuyerSquadValue,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      if (buyerMemberSnap.exists) {
        tx.set(
          buyerMemberRef,
          {
            squadValue: newBuyerSquadValue,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      setOwnerInTx(
        tx,
        firestore,
        listingLeagueId,
        listing.playerId,
        winnerId,
        'market_auction_settle',
        nowIso,
        bidAmount
      );
      preparedRewards.applyRewards(nowIso);

      const buyerTxId = `tx_auc_${Date.now()}_${winnerId.slice(0, 5)}_${docSnap.id.slice(-4)}`;
      tx.set(firestore.collection('transactions').doc(buyerTxId), {
        id: buyerTxId,
        userId: winnerId,
        leagueId: listingLeagueId,
        type: 'buy',
        playerId: listing.playerId,
        playerName,
        amount: bidAmount,
        date: 'Azi',
        description: `Licitație câștigată la expirare (${bidAmount.toLocaleString('ro-RO')} €)`,
        createdAt: nowIso,
      } satisfies StoredTransactionRecord);

      if (hasRealSeller && sellerUserRef && sellerSquadRef) {
        const sellerData = (
          sellerUserSnap?.exists ? sellerUserSnap.data() : {}
        ) as Partial<StoredUserRecord>;
        const sellerBudget =
          typeof sellerData.budget === 'number' ? sellerData.budget : 5_000_000;

        tx.set(
          sellerUserRef,
          {
            id: listing.sellerId,
            budget: sellerBudget + bidAmount,
            ...(typeof preparedRewards.nextSellerTransfersCount === 'number'
              ? { completedTransfersCount: preparedRewards.nextSellerTransfersCount }
              : {}),
          },
          { merge: true }
        );

        if (sellerSquadSnap?.exists) {
          const cleanedSeller = removePlayerFromSquadRecord(
            sellerSquadSnap.data() as Partial<StoredSquadRecord>,
            listing.playerId
          );
          const nextSellerIds = getOwnedSquadIds(cleanedSeller);
          const newSellerSquadValue = computeSquadValueFromMap(nextSellerIds, playersMap);
          const newSellerLineup = buildServerStartingLineup(
            cleanedSeller.formation,
            cleanedSeller.startingSlots,
            cleanedSeller.captainPlayerId
          );

          tx.set(
            sellerSquadRef,
            {
              ...cleanedSeller,
              squadValue: newSellerSquadValue,
              updatedAt: nowIso,
            },
            { merge: true }
          );

          if (sellerMemberRef && sellerMemberSnap?.exists) {
            tx.set(
              sellerMemberRef,
              {
                squadValue: newSellerSquadValue,
                startingLineup: newSellerLineup,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        }

        const sellerTxId = `tx_aucsell_${Date.now()}_${listing.sellerId.slice(0, 5)}_${docSnap.id.slice(-4)}`;
        tx.set(firestore.collection('transactions').doc(sellerTxId), {
          id: sellerTxId,
          userId: listing.sellerId,
          leagueId: listingLeagueId,
          type: 'sell',
          playerId: listing.playerId,
          playerName,
          amount: bidAmount,
          date: 'Azi',
          description: `Licitație câștigată de ${winningOffer.bidderName || 'un manager'}`,
          soldToLeague: false,
          createdAt: nowIso,
        } satisfies StoredTransactionRecord);
      }

      tx.delete(itemRef);
      deleteAllItemBids();

      const aucSellerClean = cleanLeagueNewsParty(listing.sellerName) || 'Superliga';
      const aucBuyerClean = cleanLeagueNewsParty(winningOffer.bidderName) || 'Manager';
      const aucNewsId = `news_auc_${Date.now()}_${winnerId.slice(0, 5)}_${docSnap.id.slice(-4)}`;
      tx.set(firestore.collection('league_news').doc(aucNewsId), {
        id: aucNewsId,
        leagueId: listingLeagueId,
        timestamp: Date.now(),
        date: formatShortRoDateServer(),
        tag: 'LICITAȚIE',
        title: playerName,
        summary: `${aucSellerClean} → ${aucBuyerClean} (Licitație)`,
        content: '',
        amount: bidAmount,
        playerName,
        sellerName: aucSellerClean,
        buyerName: aucBuyerClean,
      });

      return {
        wonByHuman: true,
        replenishLeagueId: listing.isLeagueListing ? listingLeagueId : null,
      };
    });

    if (outcome.wonByHuman) {
      settledHumanCount++;
    }
    if (outcome.replenishLeagueId) {
      affectedLeagues.add(outcome.replenishLeagueId);
    }
  }

  const [allLeaguesSnap, activeLeagueListingsSnap] = await Promise.all([
    firestore.collection('leagues').select().get(),
    firestore.collection('transfer_market').where('isLeagueListing', '==', true).get(),
  ]);

  const activeCountByLeague = new Map<string, number>();
  const legacyClauseRefs: FirebaseFirestore.DocumentReference[] = [];

  activeLeagueListingsSnap.forEach((lDoc) => {
    const lData = lDoc.data() || {};
    const lgId = typeof lData.leagueId === 'string' ? lData.leagueId.trim() : '';
    const isUnexpired =
      lData.expiresAt === null || (typeof lData.expiresAt === 'number' && lData.expiresAt > nowMs);
    if (lgId && isUnexpired) {
      activeCountByLeague.set(lgId, (activeCountByLeague.get(lgId) || 0) + 1);
    }
    if (lData.minAskingPrice !== null && lData.minAskingPrice !== undefined) {
      legacyClauseRefs.push(lDoc.ref);
    }
  });

  if (legacyClauseRefs.length > 0) {
    for (let i = 0; i < legacyClauseRefs.length; i += 400) {
      const batch = firestore.batch();
      for (const ref of legacyClauseRefs.slice(i, i + 400)) {
        batch.set(ref, { minAskingPrice: null, updatedAt: sanitizeIso }, { merge: true });
      }
      await batch.commit();
    }
  }

  allLeaguesSnap.forEach((lgDoc) => {
    const count = activeCountByLeague.get(lgDoc.id) || 0;
    if (count < TOTAL_FREE_AGENT_TARGET) {
      affectedLeagues.add(lgDoc.id);
    }
  });

  for (const lgId of affectedLeagues) {
    await ensureFreeAgentListings(lgId, firestore);
  }

  return settledHumanCount;
}

/**
 * Închide manual licitațiile expirate — permis DOAR administratorilor (`admins/{uid}`).
 * În producție închiderea se face automat prin jobul programat `scheduledSettleExpiredListings`.
 */
export const settleExpiredMarketListings = onCall<
  Record<string, never>,
  Promise<{ ok: boolean; settledCount: number }>
>({ cors: true }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const firestore = db();
  const adminSnap = await firestore.collection('admins').doc(uid).get();
  if (!adminSnap.exists) {
    throw new HttpsError(
      'permission-denied',
      'Doar administratorii pot declanșa manual închiderea licitațiilor expirate.'
    );
  }

  const settledCount = await settleExpiredMarketAuctions(firestore);
  return { ok: true, settledCount };
});

/**
 * Rulează automat la fiecare 10 minute (Europe/Bucharest) pentru a închide licitațiile expirate
 * și a reumple listările de jucători liberi în ligile afectate.
 */
export const scheduledSettleExpiredListings = onSchedule(
  {
    schedule: 'every 10 minutes',
    timeZone: 'Europe/Bucharest',
    region: 'europe-west1',
  },
  async () => {
    try {
      const settledCount = await settleExpiredMarketAuctions(db());
      if (settledCount > 0) {
        logger.info('scheduledSettleExpiredListings finalizat:', { settledCount });
      }
    } catch (err) {
      logger.error('Eroare în scheduledSettleExpiredListings:', err);
    }
  }
);

/**
 * Formulă deterministă (server-side, fără valori random) de ajustare a cotei de piață
 * bazată pe tranzacțiile reale din ligi și evoluția recentă finalizată din teren.
 */
export function computeNextDynamicPlayerValue(params: {
  currentValue: number;
  buyAmounts: number[];
  leagueSellsCount: number;
  newFinalizedMatchPoints?: number | null;
  newFinalizedMatchMinutes?: number | null;
}): {
  newValue: number;
  delta: number;
  deltaPercent: number;
  reasonParts: string[];
} {
  const V = Math.max(25_000, Math.round(params.currentValue || 50_000));
  let rawDelta = 0;
  const reasonParts: string[] = [];

  if (params.buyAmounts.length > 0) {
    const buysCount = params.buyAmounts.length;
    const avgBuy = params.buyAmounts.reduce((sum, a) => sum + a, 0) / buysCount;
    const priceGap = avgBuy - V;
    const convergenceWeight = Math.min(0.5, 0.2 + 0.1 * (buysCount - 1));
    const demandMomentum = 0.02 * V * Math.min(buysCount, 5);
    const buyDelta = priceGap * convergenceWeight + demandMomentum;
    rawDelta += buyDelta;
    reasonParts.push(`${buysCount} achiziții (medie €${Math.round(avgBuy).toLocaleString('ro-RO')})`);
  }

  if (params.leagueSellsCount > 0) {
    const sellDelta = -0.03 * V * Math.min(params.leagueSellsCount, 4);
    rawDelta += sellDelta;
    reasonParts.push(`${params.leagueSellsCount} vânzări către ligă`);
  }

  if (
    typeof params.newFinalizedMatchPoints === 'number' &&
    Number.isFinite(params.newFinalizedMatchPoints) &&
    (params.newFinalizedMatchMinutes ?? 0) > 0
  ) {
    const pts = params.newFinalizedMatchPoints;
    const perfPct = Math.max(-0.06, Math.min(0.1, (pts - 20) * 0.0015));
    const perfDelta = V * perfPct;
    if (Math.abs(perfDelta) >= 1000) {
      rawDelta += perfDelta;
      reasonParts.push(`evoluție etapă (${pts} pct)`);
    }
  }

  if (reasonParts.length === 0 || Math.abs(rawDelta) < 1) {
    return { newValue: V, delta: 0, deltaPercent: 0, reasonParts: [] };
  }

  const clampedDelta = Math.max(-0.15 * V, Math.min(0.25 * V, rawDelta));
  const unrounded = Math.max(25_000, V + clampedDelta);
  const step = unrounded < 200_000 ? 5_000 : unrounded <= 1_000_000 ? 10_000 : 25_000;
  const newValue = Math.max(25_000, Math.round(unrounded / step) * step);
  const delta = newValue - V;
  const deltaPercent = Number(((delta / V) * 100).toFixed(1));

  return { newValue, delta, deltaPercent, reasonParts };
}

type ValuationBatchOp = {
  ref: FirebaseFirestore.DocumentReference;
  data: Record<string, any>;
};

async function commitMergeBatchOpsInChunks(
  firestore: FirebaseFirestore.Firestore,
  ops: ValuationBatchOp[]
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = firestore.batch();
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }
}

export async function runDynamicMarketValuationEngine(
  firestore: FirebaseFirestore.Firestore,
  triggeredBy: string
): Promise<DynamicMarketValuationReportServer> {
  const settledAuctionsCount = await settleExpiredMarketAuctions(firestore);
  const nowIso = new Date().toISOString();

  const [tmStatusSnap, masterStatusSnap, playersSnap, txSnap] = await Promise.all([
    firestore.collection('live_matches').doc('transfermarkt_sync_status').get(),
    firestore.collection('live_matches').doc('master_db_status').get(),
    firestore.collection('all_players').get(),
    firestore.collection('transactions').get(),
  ]);

  const tmSyncedMs = tmStatusSnap.exists
    ? Date.parse(String(tmStatusSnap.data()?.syncedAt || '')) || 0
    : 0;
  const masterImportedMs = masterStatusSnap.exists
    ? Date.parse(String(masterStatusSnap.data()?.importedAt || '')) || 0
    : 0;
  const baselineMs = Math.max(tmSyncedMs, masterImportedMs);

  const buysByPlayer = new Map<string, number[]>();
  const leagueSellsByPlayer = new Map<string, number>();
  const txToStampOps: ValuationBatchOp[] = [];
  let processedBuysCount = 0;
  let processedLeagueSellsCount = 0;

  txSnap.forEach((docSnap) => {
    const tx = docSnap.data() as Partial<StoredTransactionRecord>;
    if (!tx || tx.valuationProcessedAt || !tx.playerId) return;

    const txCreatedMs = Date.parse(String(tx.createdAt || '')) || 0;
    const isPreBaseline = baselineMs > 0 && txCreatedMs > 0 && txCreatedMs <= baselineMs;

    if (!isPreBaseline) {
      const pid = String(tx.playerId);
      const txType = String(tx.type || '');
      if (txType === 'buy' || txType === 'clause_triggered' || txType === 'auction_win') {
        const amt = Number(tx.amount);
        if (Number.isFinite(amt) && amt > 0) {
          const list = buysByPlayer.get(pid) || [];
          list.push(amt);
          buysByPlayer.set(pid, list);
          processedBuysCount++;
        }
      } else if (
        txType === 'sell' &&
        (tx.soldToLeague === true ||
          /către ligă|catre liga|superliga româniei/i.test(String(tx.description || '')))
      ) {
        leagueSellsByPlayer.set(pid, (leagueSellsByPlayer.get(pid) || 0) + 1);
        processedLeagueSellsCount++;
      }
    }

    txToStampOps.push({
      ref: docSnap.ref,
      data: { valuationProcessedAt: nowIso },
    });
  });

  let totalActivePlayers = 0;
  let updatedCount = 0;
  let increasedCount = 0;
  let decreasedCount = 0;
  let unchangedCount = 0;
  const updatedValueById = new Map<string, number>();
  const playerUpdateOps: ValuationBatchOp[] = [];
  const movers: MarketValuationMoverServer[] = [];

  playersSnap.forEach((docSnap) => {
    const p = docSnap.data() || {};
    const playerId = String(p.id || docSnap.id);
    const currentValue = Math.max(25_000, Math.round(Number(p.marketValue) || 50_000));
    updatedValueById.set(playerId, currentValue);
    if (p.isActive === false) return;

    totalActivePlayers++;

    const buyAmounts = buysByPlayer.get(playerId) || [];
    const leagueSellsCount = leagueSellsByPlayer.get(playerId) || 0;

    const finalizedFixtureId =
      p.lastMatchDetails?.finalizedAt && p.lastMatchDetails?.fixtureId
        ? String(p.lastMatchDetails.fixtureId)
        : null;
    const isNewFixture = Boolean(finalizedFixtureId && finalizedFixtureId !== p.lastValuedFixtureId);

    const calc = computeNextDynamicPlayerValue({
      currentValue,
      buyAmounts,
      leagueSellsCount,
      newFinalizedMatchPoints: isNewFixture ? Number(p.lastMatchDetails?.points) : null,
      newFinalizedMatchMinutes: isNewFixture ? Number(p.lastMatchDetails?.minutesPlayed) : null,
    });

    updatedValueById.set(playerId, calc.newValue);

    if (calc.delta !== 0) {
      updatedCount++;
      if (calc.delta > 0) increasedCount++;
      else decreasedCount++;

      const prevTrend = Array.isArray(p.valueTrend) ? p.valueTrend.slice(-4) : [currentValue];
      playerUpdateOps.push({
        ref: docSnap.ref,
        data: {
          previousMarketValue: currentValue,
          marketValue: calc.newValue,
          valueTrend: [...prevTrend, calc.newValue],
          lastValuationDelta: calc.delta,
          lastValuationReason: calc.reasonParts.join(' + '),
          marketValueSource: 'dynamic_market',
          ...(isNewFixture ? { lastValuedFixtureId: finalizedFixtureId } : {}),
          updatedAt: nowIso,
        },
      });

      movers.push({
        playerId,
        playerName: String(p.name || playerId),
        clubId: String(p.clubId || ''),
        position: (p.position as 'GK' | 'DEF' | 'MID' | 'FWD') || 'MID',
        previousValue: currentValue,
        newValue: calc.newValue,
        delta: calc.delta,
        deltaPercent: calc.deltaPercent,
        buysCount: buyAmounts.length,
        leagueSellsCount,
        reason: calc.reasonParts.join(' + '),
      });
    } else {
      unchangedCount++;
      if (isNewFixture) {
        playerUpdateOps.push({
          ref: docSnap.ref,
          data: {
            lastValuedFixtureId: finalizedFixtureId,
          },
        });
      }
    }
  });

  if (playerUpdateOps.length > 0 || txToStampOps.length > 0) {
    await commitMergeBatchOpsInChunks(firestore, [...playerUpdateOps, ...txToStampOps]);
  }

  let updatedSquadsCount = 0;
  if (updatedCount > 0) {
    const [marketSnap, activeBidsSnap] = await Promise.all([
      firestore.collection('transfer_market').get(),
      firestore.collection('market_bids').select('itemId').get(),
    ]);
    const itemsWithBids = new Set<string>();
    activeBidsSnap.forEach((bDoc) => {
      const bItemId = String(bDoc.data()?.itemId || '').trim();
      if (bItemId) itemsWithBids.add(bItemId);
    });
    const marketOps: ValuationBatchOp[] = [];
    marketSnap.forEach((docSnap) => {
      const m = docSnap.data();
      const nextVal = updatedValueById.get(String(m.playerId || ''));
      if (nextVal && m.isLeagueListing === true && !m.highestBidderId && !itemsWithBids.has(docSnap.id)) {
        marketOps.push({
          ref: docSnap.ref,
          data: {
            currentBid: nextVal,
            leagueBaseOffer: nextVal,
            minAskingPrice: null,
            updatedAt: nowIso,
          },
        });
      } else if (m.isLeagueListing === true && m.minAskingPrice !== null && m.minAskingPrice !== undefined) {
        marketOps.push({
          ref: docSnap.ref,
          data: {
            minAskingPrice: null,
            updatedAt: nowIso,
          },
        });
      }
    });
    if (marketOps.length > 0) {
      await commitMergeBatchOpsInChunks(firestore, marketOps);
    }

    const squadsSnap = await firestore.collection('squads').get();
    const squadOps: ValuationBatchOp[] = [];
    squadsSnap.forEach((docSnap) => {
      const s = docSnap.data() || {};
      const slotIds = Object.values(
        s.startingSlots && typeof s.startingSlots === 'object' ? s.startingSlots : {}
      ).filter((v): v is string => typeof v === 'string' && v.length > 0);
      const benchIds = Array.isArray(s.benchPlayerIds)
        ? s.benchPlayerIds.filter((v): v is string => typeof v === 'string' && v.length > 0)
        : [];
      const uniqueIds = Array.from(new Set([...slotIds, ...benchIds]));
      if (uniqueIds.length === 0) return;

      const newSquadValue = uniqueIds.reduce(
        (sum, id) => sum + (updatedValueById.get(id) ?? 0),
        0
      );
      const uid = String(s.userId || docSnap.id);

      squadOps.push({
        ref: docSnap.ref,
        data: { squadValue: newSquadValue, updatedAt: nowIso },
      });
      if (s.leagueId) {
        squadOps.push({
          ref: firestore.collection('league_members').doc(`${s.leagueId}_${uid}`),
          data: { squadValue: newSquadValue, updatedAt: nowIso },
        });
      }
      updatedSquadsCount++;
    });

    if (squadOps.length > 0) {
      await commitMergeBatchOpsInChunks(firestore, squadOps);
    }
  }

  movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const topMovers = movers.slice(0, 15);

  if (updatedCount > 0) {
    try {
      const leaguesSnap = await firestore.collection('leagues').get();
      const topSummary = topMovers
        .slice(0, 3)
        .map(
          (m) =>
            `${m.playerName} (${m.delta > 0 ? '+' : ''}${m.deltaPercent}% → €${m.newValue.toLocaleString('ro-RO')})`
        )
        .join(', ');
      const newsOps: ValuationBatchOp[] = [];
      const dateStr = new Date().toLocaleDateString('ro-RO', {
        day: '2-digit',
        month: 'short',
      });

      leaguesSnap.forEach((leagueDoc) => {
        const newsId = `news_val_${Date.now()}_${leagueDoc.id.slice(0, 6)}`;
        newsOps.push({
          ref: firestore.collection('league_news').doc(newsId),
          data: {
            id: newsId,
            leagueId: leagueDoc.id,
            timestamp: Date.now(),
            title: `Cote actualizate (${updatedCount} jucători)`,
            summary: `${increasedCount} creșteri · ${decreasedCount} scăderi`,
            content: `${topSummary || 'Ajustări săptămânale de cotă'}`,
            date: dateStr,
            tag: 'COTE PIAȚĂ',
          },
        });
      });

      if (newsOps.length > 0) {
        await commitMergeBatchOpsInChunks(firestore, newsOps);
      }
    } catch (newsErr) {
      logger.warn('Nu s-a putut publica știrea COTE PIAȚĂ în league_news:', newsErr);
    }
  }

  const report: DynamicMarketValuationReportServer = {
    ok: true,
    totalActivePlayers,
    updatedCount,
    increasedCount,
    decreasedCount,
    unchangedCount,
    processedBuysCount,
    processedLeagueSellsCount,
    settledAuctionsCount,
    updatedSquadsCount,
    topMovers,
    evaluatedAt: nowIso,
    message:
      updatedCount > 0
        ? `Cote actualizate pe server: ${updatedCount} jucători modificați (${increasedCount} crescuți, ${decreasedCount} scăzuți) din ${processedBuysCount} achiziții și ${processedLeagueSellsCount} vânzări către ligă.`
        : `Nicio tranzacție nouă sau etapă finalizată neevaluată; toate cele ${totalActivePlayers} cote active din Firestore au rămas neschimbate.`,
  };

  await firestore
    .collection('app_settings')
    .doc('market_valuation_status')
    .set({ ...report, triggeredBy });

  return report;
}

/**
 * Recalculează cotele de piață (`marketValue`) pe server din tranzacțiile reale ale tuturor ligilor
 * și evoluția nou finalizată a jucătorilor (doar administratori Creator OS).
 */
export const recalculateDynamicMarketValues = onCall<
  Record<string, never>,
  Promise<DynamicMarketValuationReportServer>
>({ cors: true, timeoutSeconds: 180, memory: '512MiB' }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Trebuie să fii autentificat.');
  }

  const firestore = db();
  const [adminSnap, userSnap] = await Promise.all([
    firestore.collection('admins').doc(uid).get(),
    firestore.collection('users').doc(uid).get(),
  ]);
  const isAdmin = adminSnap.exists || userSnap.data()?.role === 'admin';
  if (!isAdmin) {
    throw new HttpsError(
      'permission-denied',
      'Doar administratorii Creator OS pot declanșa recalcularea cotelor de piață.'
    );
  }

  return await runDynamicMarketValuationEngine(firestore, uid);
});

/**
 * Rulează automat zilnic la ora 00:00 (Europe/Bucharest)
 * pentru a recalcula cotele jucătorilor în Firestore pe baza tranzacțiilor reale
 * și pentru a reumple listările de jucători liberi ale fiecărei ligi.
 */
export const scheduledDailyMarketValuesSync = onSchedule(
  {
    schedule: 'every day 00:00',
    timeZone: 'Europe/Bucharest',
    region: 'europe-west1',
  },
  async () => {
    try {
      const firestore = db();
      const report = await runDynamicMarketValuationEngine(
        firestore,
        'scheduled_daily_00_00_cron'
      );
      const leaguesSnap = await firestore.collection('leagues').get();
      for (const leagueDoc of leaguesSnap.docs) {
        await ensureFreeAgentListings(leagueDoc.id, firestore);
      }
      logger.info('scheduledDailyMarketValuesSync finalizat:', {
        updatedCount: report.updatedCount,
        processedBuysCount: report.processedBuysCount,
        processedLeagueSellsCount: report.processedLeagueSellsCount,
        leaguesReplenished: leaguesSnap.size,
      });
    } catch (err) {
      logger.error('Eroare în scheduledDailyMarketValuesSync:', err);
    }
  }
);
