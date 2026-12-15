import {
  collection,
  getDocs,
  query,
  where,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './app';
import { UnifiedMarketItem, Transaction, DynamicMarketValuationReport } from '../../types/football';

/**
 * Listeaza un fotbalist pe piata de transferuri prin Cloud Function `createMarketListing`.
 */
export async function createMarketListingServer(params: {
  playerId: string;
  minAskingPrice: number;
}): Promise<{ ok: boolean; listing: UnifiedMarketItem }> {
  const callable = httpsCallable<typeof params, { ok: boolean; listing: UnifiedMarketItem }>(
    functions,
    'createMarketListing'
  );
  const res = await callable(params);
  return res.data;
}

/**
 * Plaseaza o oferta pe piata de transferuri (sau declanseaza clauza de reziliere)
 * prin Cloud Function `placeMarketOffer`.
 */
export async function placeMarketOfferServer(params: {
  itemId: string;
  offerAmount: number;
}): Promise<{
  ok: boolean;
  clauseTriggered: boolean;
  newBudget: number;
  effectiveAmount?: number;
  listing?: UnifiedMarketItem;
  transaction?: Transaction;
  playerId: string;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      clauseTriggered: boolean;
      newBudget: number;
      effectiveAmount?: number;
      listing?: UnifiedMarketItem;
      transaction?: Transaction;
      playerId: string;
    }
  >(functions, 'placeMarketOffer');
  const res = await callable(params);
  return res.data;
}

/**
 * Retrage oferta utilizatorului curent prin Cloud Function `withdrawMarketOffer`.
 */
export async function withdrawMarketOfferServer(params: {
  itemId: string;
  offerId?: string;
}): Promise<{
  ok: boolean;
  withdrawnAmount: number;
  listing: UnifiedMarketItem;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      withdrawnAmount: number;
      listing: UnifiedMarketItem;
    }
  >(functions, 'withdrawMarketOffer');
  const res = await callable(params);
  return res.data;
}

/**
 * Accepta o oferta primita pe piata de transferuri prin Cloud Function `acceptMarketOffer`.
 */
export async function acceptMarketOfferServer(params: {
  itemId: string;
  offerId?: string;
}): Promise<{
  ok: boolean;
  saleAmount: number;
  newBudget: number;
  transaction: Transaction;
  buyerId: string;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      saleAmount: number;
      newBudget: number;
      transaction: Transaction;
      buyerId: string;
    }
  >(functions, 'acceptMarketOffer');
  const res = await callable(params);
  return res.data;
}

/**
 * Refuza o oferta primita pe piata de transferuri prin Cloud Function `refuseMarketOffer`.
 */
export async function refuseMarketOfferServer(params: {
  itemId: string;
  offerId: string;
}): Promise<{ ok: boolean; listing: UnifiedMarketItem }> {
  const callable = httpsCallable<typeof params, { ok: boolean; listing: UnifiedMarketItem }>(
    functions,
    'refuseMarketOffer'
  );
  const res = await callable(params);
  return res.data;
}

/**
 * Retrage (delisteaza) un jucator de pe piata de transferuri prin Cloud Function `delistMarketListing`.
 */
export async function delistMarketListingServer(params: {
  itemId: string;
}): Promise<{ ok: boolean; playerId: string }> {
  const callable = httpsCallable<typeof params, { ok: boolean; playerId: string }>(
    functions,
    'delistMarketListing'
  );
  const res = await callable(params);
  return res.data;
}

/**
 * Vinde instantaneu un jucator catre Liga la cota oficiala de piata prin Cloud Function `sellPlayerInstantToLeague`.
 */
export async function sellPlayerInstantToLeagueServer(params: {
  playerId: string;
}): Promise<{
  ok: boolean;
  newBudget: number;
  transaction: Transaction;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      newBudget: number;
      transaction: Transaction;
    }
  >(functions, 'sellPlayerInstantToLeague');
  const res = await callable(params);
  return res.data;
}

/**
 * Revendica o recompensa de buget validata pe server prin Cloud Function `claimBudgetReward`.
 */
export async function claimBudgetRewardServer(params: {
  rewardType: 'prediction_win' | 'fan_checkin_tv' | 'fan_checkin_stadium';
  fixtureId?: string;
}): Promise<{
  ok: boolean;
  rewardAmount: number;
  newBudget: number;
  fanCoins: number;
  checkinsCount: number;
  transaction: Transaction;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      rewardAmount: number;
      newBudget: number;
      fanCoins: number;
      checkinsCount: number;
      transaction: Transaction;
    }
  >(functions, 'claimBudgetReward');
  const res = await callable(params);
  return res.data;
}

/**
 * Închide atomic pe server licitațiile expirate din `transfer_market`.
 */
export async function settleExpiredMarketListingsServer(): Promise<{
  ok: boolean;
  settledCount: number;
}> {
  const callable = httpsCallable<Record<string, never>, { ok: boolean; settledCount: number }>(
    functions,
    'settleExpiredMarketListings'
  );
  const res = await callable({});
  return res.data;
}

/**
 * Declanșează pe server recalcularea dinamică a cotelor de piață din tranzacțiile reale ale tuturor ligilor.
 */
export async function recalculateDynamicMarketValuesServer(): Promise<DynamicMarketValuationReport> {
  const callable = httpsCallable<Record<string, never>, DynamicMarketValuationReport>(
    functions,
    'recalculateDynamicMarketValues',
    { timeout: 180_000 }
  );
  const res = await callable({});
  return res.data;
}

/**
 * Preluare listări active de pe piața de transferuri din Firestore filtrate pe ligă.
 */
export async function getFirestoreMarketListings(leagueId?: string | null): Promise<UnifiedMarketItem[]> {
  if (!leagueId || !auth.currentUser) return [];
  try {
    const q = query(collection(db, 'transfer_market'), where('leagueId', '==', leagueId));
    const snap = await getDocs(q);
    const items: UnifiedMarketItem[] = [];
    snap.forEach((d) => {
      const data = d.data() as UnifiedMarketItem;
      if (data && data.playerId) {
        items.push({ ...data, id: d.id });
      }
    });
    return items;
  } catch (err: any) {
    console.error('[MarketService] Eroare la preluarea listărilor din piața Firestore:', err);
    return [];
  }
}

/**
 * Abonează aplicația la listările active din `transfer_market` filtrate exclusiv pentru liga utilizatorului.
 * Fără `leagueId`, întoarce listă goală.
 */
export function subscribeToMarketListings(
  leagueId: string | undefined | null,
  onUpdate: (items: UnifiedMarketItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!leagueId || !auth.currentUser) {
    onUpdate([]);
    return () => {};
  }
  const q = query(collection(db, 'transfer_market'), where('leagueId', '==', leagueId));
  return onSnapshot(
    q,
    (snap) => {
      const items: UnifiedMarketItem[] = [];
      snap.forEach((d) => {
        const data = d.data() as UnifiedMarketItem;
        if (data && data.playerId) {
          items.push({ ...data, id: d.id });
        }
      });
      onUpdate(items);
    },
    (err) => {
      console.error('[MarketService] Eroare la abonarea la transfer_market:', err);
      if (onError) onError(err);
    }
  );
}

export interface SecretMarketBidDoc {
  id: string;
  itemId: string;
  leagueId: string;
  playerId: string;
  sellerId: string;
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
  status: 'pending' | 'accepted' | 'refused';
  createdAt?: string;
  updatedAt?: string;
}

function subscribeToMarketBidsByField(
  fieldName: 'bidderId' | 'sellerId',
  uid: string | undefined | null,
  onUpdate: (bids: SecretMarketBidDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!uid || !auth.currentUser) {
    onUpdate([]);
    return () => {};
  }
  const q = query(collection(db, 'market_bids'), where(fieldName, '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const bids: SecretMarketBidDoc[] = [];
      snap.forEach((d) => {
        const data = d.data() as Partial<SecretMarketBidDoc> | undefined;
        if (data && data.itemId && data.bidderId) {
          bids.push({
            id: data.id || d.id,
            itemId: data.itemId,
            leagueId: data.leagueId || '',
            playerId: data.playerId || '',
            sellerId: data.sellerId || '',
            bidderId: data.bidderId,
            bidderName: data.bidderName || '',
            amount: Number(data.amount) || 0,
            time: data.time || '',
            status: data.status || 'pending',
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          });
        }
      });
      onUpdate(bids);
    },
    (err) => {
      console.error(`[MarketService] Eroare la abonarea la market_bids (${fieldName}):`, err);
      if (onError) onError(err);
    }
  );
}

/**
 * Abonează aplicația la propriile oferte secrete plasate de utilizator (`market_bids` unde `bidderId == uid`).
 */
export function subscribeToMyMarketBids(
  uid: string | undefined | null,
  onUpdate: (bids: SecretMarketBidDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return subscribeToMarketBidsByField('bidderId', uid, onUpdate, onError);
}

/**
 * Abonează aplicația la ofertele secrete primite pentru jucătorii listați de utilizator (`market_bids` unde `sellerId == uid`).
 */
export function subscribeToSellerReceivedBids(
  uid: string | undefined | null,
  onUpdate: (bids: SecretMarketBidDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return subscribeToMarketBidsByField('sellerId', uid, onUpdate, onError);
}

/**
 * Abonează aplicația în timp real la tranzacțiile utilizatorului curent (`transactions` unde `userId == uid`).
 */
export function subscribeToUserTransactions(
  uid: string | undefined | null,
  onUpdate: (transactions: Transaction[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!uid || !auth.currentUser) {
    onUpdate([]);
    return () => {};
  }
  const q = query(collection(db, 'transactions'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list: Transaction[] = [];
      snap.forEach((d) => {
        const data = d.data() as Transaction;
        if (data) {
          list.push({ ...data, id: data.id || d.id });
        }
      });
      onUpdate(list);
    },
    (err) => {
      console.error('[MarketService] Eroare la abonarea la transactions:', err);
      if (onError) onError(err);
    }
  );
}

/**
 * Citeste tranzactiile utilizatorului curent din colectia `transactions` din Firestore.
 */
export async function getUserTransactionsFirestore(uid: string): Promise<Transaction[]> {
  if (!uid || !auth.currentUser) return [];
  try {
    const q = query(collection(db, 'transactions'), where('userId', '==', uid));
    const snap = await getDocs(q);
    const list: Transaction[] = [];
    snap.forEach((d) => {
      const data = d.data() as Transaction;
      if (data) {
        list.push({ ...data, id: data.id || d.id });
      }
    });
    return list;
  } catch (err) {
    console.error('[MarketService] Eroare la citirea tranzacțiilor din Firestore:', err);
    return [];
  }
}

// Alias-uri compatibile dar redirectionate prin Cloud Functions (fara scrieri directe din client)
export async function saveFirestoreMarketListing(item: UnifiedMarketItem): Promise<boolean> {
  try {
    await createMarketListingServer({
      playerId: item.playerId,
      minAskingPrice: item.minAskingPrice || item.currentBid,
    });
    return true;
  } catch (err) {
    console.error('[MarketService] Eroare la listarea pe piață prin Cloud Function:', err);
    return false;
  }
}

export async function deleteFirestoreMarketListing(itemId: string): Promise<boolean> {
  try {
    await delistMarketListingServer({ itemId });
    return true;
  } catch (err) {
    console.error('[MarketService] Eroare la retragerea listării prin Cloud Function:', err);
    return false;
  }
}
