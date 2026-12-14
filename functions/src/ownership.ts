import { HttpsError } from 'firebase-functions/v2/https';

export type OwnershipSource =
  | 'starter_squad'
  | 'league_approval'
  | 'market_clause'
  | 'market_accept'
  | 'market_auction_settle';

export interface OwnedPlayerRecord {
  playerId: string;
  ownerId: string;
  acquiredAt: string;
  source: OwnershipSource | string;
  purchasePrice?: number;
}

export function ownedPlayersCollection(
  firestore: FirebaseFirestore.Firestore,
  leagueId: string
): FirebaseFirestore.CollectionReference {
  return firestore.collection('leagues').doc(leagueId).collection('owned_players');
}

export function getOwnedSquadIds(
  squadData: FirebaseFirestore.DocumentData | null | undefined
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const rawSlots =
    squadData?.startingSlots &&
    typeof squadData.startingSlots === 'object' &&
    !Array.isArray(squadData.startingSlots)
      ? (squadData.startingSlots as Record<string, unknown>)
      : {};

  for (const val of Object.values(rawSlots)) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        ordered.push(trimmed);
      }
    }
  }

  const rawBench = Array.isArray(squadData?.benchPlayerIds) ? squadData.benchPlayerIds : [];
  for (const val of rawBench) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        ordered.push(trimmed);
      }
    }
  }

  return ordered;
}

export function assertOwnsPlayer(
  squadData: FirebaseFirestore.DocumentData | null | undefined,
  playerId: string,
  ownedRecord?: OwnedPlayerRecord | null,
  expectedUid?: string
): void {
  const ownedIds = getOwnedSquadIds(squadData);
  const inSquad = ownedIds.includes(playerId);
  if (!inSquad) {
    throw new HttpsError('permission-denied', 'Nu deții acest jucător în lotul tău.');
  }
  if (ownedRecord !== undefined && expectedUid) {
    if (!ownedRecord || ownedRecord.ownerId !== expectedUid) {
      throw new HttpsError(
        'permission-denied',
        'Registrul de proprietate al ligii nu confirmă dreptul tău asupra acestui jucător.'
      );
    }
  }
}

export async function readOwnershipInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  leagueId: string,
  playerIds: string[]
): Promise<Map<string, OwnedPlayerRecord>> {
  const result = new Map<string, OwnedPlayerRecord>();
  if (!leagueId) return result;

  const uniqueIds = Array.from(
    new Set(playerIds.map((id) => id.trim()).filter((id) => id.length > 0))
  );
  if (uniqueIds.length === 0) return result;

  const col = ownedPlayersCollection(firestore, leagueId);
  const refs = uniqueIds.map((id) => col.doc(id));
  const snaps = await tx.getAll(...refs);

  snaps.forEach((snap, idx) => {
    const id = uniqueIds[idx];
    if (snap.exists) {
      const data = snap.data() || {};
      result.set(id, {
        playerId: String(data.playerId || id),
        ownerId: String(data.ownerId || ''),
        acquiredAt: String(data.acquiredAt || ''),
        source: String(data.source || ''),
        ...(typeof data.purchasePrice === 'number' && data.purchasePrice > 0
          ? { purchasePrice: Math.round(data.purchasePrice) }
          : {}),
      });
    }
  });

  return result;
}

export function setOwnerInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  leagueId: string,
  playerId: string,
  ownerId: string,
  source: OwnershipSource | string,
  nowIso = new Date().toISOString(),
  purchasePrice?: number
): void {
  const ref = ownedPlayersCollection(firestore, leagueId).doc(playerId);
  const payload: Record<string, unknown> = {
    playerId,
    ownerId,
    acquiredAt: nowIso,
    source,
  };
  if (typeof purchasePrice === 'number' && Number.isFinite(purchasePrice) && purchasePrice > 0) {
    payload.purchasePrice = Math.round(purchasePrice);
  }
  tx.set(ref, payload);
}

export function releaseInTx(
  tx: FirebaseFirestore.Transaction,
  firestore: FirebaseFirestore.Firestore,
  leagueId: string,
  playerId: string
): void {
  const ref = ownedPlayersCollection(firestore, leagueId).doc(playerId);
  tx.delete(ref);
}

export function computeSquadValueFromMap(
  playerIds: Iterable<string>,
  playersMap: Map<string, FirebaseFirestore.DocumentData>
): number {
  let total = 0;
  const seen = new Set<string>();
  for (const id of playerIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const p = playersMap.get(id);
    if (p) {
      total += Math.max(0, Math.round(Number(p.marketValue) || 0));
    }
  }
  return total;
}

export function countGoalkeepersFromMap(
  playerIds: Iterable<string>,
  playersMap: Map<string, FirebaseFirestore.DocumentData>
): number {
  let count = 0;
  const seen = new Set<string>();
  for (const id of playerIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const p = playersMap.get(id);
    if (String(p?.position || '').toUpperCase() === 'GK') {
      count += 1;
    }
  }
  return count;
}

export type EligibilityResult =
  | {
      ok: true;
      buyerBudget: number;
      buyerSquadValue: number;
      maxOverdraft: number;
      minAllowedBalance: number;
    }
  | {
      ok: false;
      code: 'permission-denied' | 'failed-precondition';
      message: string;
    };

export function validateBuyerEligibility(params: {
  buyerData: FirebaseFirestore.DocumentData | null | undefined;
  buyerOwnedIds: string[];
  playersMap: Map<string, FirebaseFirestore.DocumentData>;
  listingLeagueId: string;
  maxSquadSize: number;
  amount: number;
}): EligibilityResult {
  const { buyerData, buyerOwnedIds, playersMap, listingLeagueId, maxSquadSize, amount } = params;

  const buyerLeagueId = typeof buyerData?.leagueId === 'string' ? buyerData.leagueId.trim() : '';
  if (!buyerLeagueId || buyerLeagueId !== listingLeagueId) {
    return {
      ok: false,
      code: 'permission-denied',
      message: 'Nu poți licita sau cumpăra jucători dintr-o altă ligă.',
    };
  }

  if (buyerOwnedIds.length >= maxSquadSize) {
    return {
      ok: false,
      code: 'failed-precondition',
      message: `Ai atins limita maximă de ${maxSquadSize} jucători în lot.`,
    };
  }

  const buyerSquadValue = computeSquadValueFromMap(buyerOwnedIds, playersMap);
  const maxOverdraft = Math.round(buyerSquadValue * 0.3);
  const minAllowedBalance = -maxOverdraft;
  const buyerBudget =
    typeof buyerData?.budget === 'number' && Number.isFinite(buyerData.budget)
      ? buyerData.budget
      : 0;

  if (buyerBudget - amount < minAllowedBalance) {
    return {
      ok: false,
      code: 'failed-precondition',
      message: `Fonduri insuficiente: bugetul rezultat (${buyerBudget - amount}) scade sub limita de descoperire de cont (${minAllowedBalance}, -30% din valoarea reală a lotului ${buyerSquadValue}).`,
    };
  }

  return {
    ok: true,
    buyerBudget,
    buyerSquadValue,
    maxOverdraft,
    minAllowedBalance,
  };
}

export function assertBuyerCanAffordAndFit(params: {
  buyerData: FirebaseFirestore.DocumentData | null | undefined;
  buyerOwnedIds: string[];
  playersMap: Map<string, FirebaseFirestore.DocumentData>;
  listingLeagueId: string;
  maxSquadSize: number;
  amount: number;
}): {
  buyerBudget: number;
  buyerSquadValue: number;
  maxOverdraft: number;
  minAllowedBalance: number;
} {
  const res = validateBuyerEligibility(params);
  if (!res.ok) {
    throw new HttpsError(res.code, res.message);
  }
  return res;
}

export function validateSellerCanRelease(params: {
  sellerUid: string;
  sellerSquadData: FirebaseFirestore.DocumentData | null | undefined;
  ownedRecord: OwnedPlayerRecord | null | undefined;
  playerId: string;
  playersMap: Map<string, FirebaseFirestore.DocumentData>;
}): { ok: true; sellerOwnedIds: string[] } | { ok: false; code: 'permission-denied' | 'failed-precondition'; message: string } {
  const { sellerUid, sellerSquadData, ownedRecord, playerId, playersMap } = params;
  const sellerOwnedIds = getOwnedSquadIds(sellerSquadData);

  if (!sellerOwnedIds.includes(playerId)) {
    return {
      ok: false,
      code: 'permission-denied',
      message: 'Jucătorul nu mai face parte din lotul vânzătorului.',
    };
  }

  if (!ownedRecord || ownedRecord.ownerId !== sellerUid) {
    return {
      ok: false,
      code: 'permission-denied',
      message: 'Registrul de proprietate nu confirmă că vânzătorul deține acest jucător.',
    };
  }

  if (sellerOwnedIds.length <= 11) {
    return {
      ok: false,
      code: 'failed-precondition',
      message: 'Lotul trebuie să păstreze minimum 11 jucători.',
    };
  }

  const playerPos = String(playersMap.get(playerId)?.position || '').toUpperCase();
  if (playerPos === 'GK') {
    const gkCount = countGoalkeepersFromMap(sellerOwnedIds, playersMap);
    if (gkCount <= 1) {
      return {
        ok: false,
        code: 'failed-precondition',
        message: 'Trebuie să păstrezi cel puțin un portar (GK) în lot.',
      };
    }
  }

  return { ok: true, sellerOwnedIds };
}
