import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Player,
  Club,
  UnifiedMarketItem,
  MarketOfferEntry,
  Transaction,
  UserProfile,
  SquadState,
  DynamicMarketValuationReport,
} from '../../types/football';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { STORAGE_KEY } from '../types';
import { formatCurrency, formatFullCurrency } from '../../utils/scoringEngine';
import {
  auth,
  subscribeToMarketListings,
  subscribeToMyMarketBids,
  subscribeToSellerReceivedBids,
  subscribeToUserTransactions,
  type SecretMarketBidDoc,
  createMarketListingServer,
  placeMarketOfferServer,
  withdrawMarketOfferServer,
  acceptMarketOfferServer,
  refuseMarketOfferServer,
  delistMarketListingServer,
  sellPlayerInstantToLeagueServer,
  recalculateDynamicMarketValuesServer,
} from '../../lib/firebase';

interface UseMarketDomainProps {
  players: Player[];
  clubs?: Club[];
  shortlistPlayerIds?: string[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  squad: SquadState;
  setSquad: React.Dispatch<React.SetStateAction<SquadState>>;
  user: UserProfile;
  setUser: React.Dispatch<React.SetStateAction<UserProfile>>;
  isAdmin: boolean;
  squadCount: number;
  gkCount: number;
  squadTotalValue: number;
  minAllowedBalance: number;
  leagueSettings: any;
  addNotification: (notif: { title: string; message: string; type: 'transfer' | 'live_event' | 'reward' | 'injury' | 'auction' }) => void;
  addNewsArticle: (art: any) => void;
  reloadMasterDataFromFirestore?: () => Promise<void>;
  onCheckPendingRewards?: () => Promise<any>;
}

function getListingTimestampMs(item: UnifiedMarketItem): number {
  if (item.createdAt) {
    const parsed = Date.parse(item.createdAt);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const match = item.id?.match(/(\d{13})/);
  if (match) {
    return Number(match[1]);
  }
  return 0;
}

function getTransactionTimestampMs(tx: Transaction): number {
  const rawCreated = (tx as Transaction & { createdAt?: string }).createdAt;
  if (rawCreated) {
    const parsed = Date.parse(rawCreated);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const match = tx.id?.match(/(\d{13})/);
  if (match) {
    return Number(match[1]);
  }
  return 0;
}

export function useMarketDomain({
  players,
  clubs = [],
  shortlistPlayerIds = [],
  user,
  isAdmin,
  squadCount,
  gkCount,
  squadTotalValue,
  minAllowedBalance,
  leagueSettings,
  addNotification,
  addNewsArticle,
  reloadMasterDataFromFirestore,
  onCheckPendingRewards,
}: UseMarketDomainProps) {
  const [rawMarketItems, setRawMarketItems] = useState<UnifiedMarketItem[]>([]);
  const [mySecretBids, setMySecretBids] = useState<SecretMarketBidDoc[]>([]);
  const [sellerReceivedBids, setSellerReceivedBids] = useState<SecretMarketBidDoc[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  // Curățare chei vechi mock din localStorage (piața și tranzacțiile vin exclusiv din Firestore)
  useEffect(() => {
    try {
      localStorage.removeItem(`${STORAGE_KEY}_unified_market`);
      localStorage.removeItem(`${STORAGE_KEY}_transactions`);
    } catch {
      /* ignore */
    }
  }, []);

  // Sincronizare în timp real exclusiv pentru listările ligii curente (`transfer_market`),
  // ofertele secrete (`market_bids` proprii + primite ca vânzător) și tranzacțiile utilizatorului
  useEffect(() => {
    if (!user.id || !auth.currentUser) {
      setRawMarketItems([]);
      setMySecretBids([]);
      setSellerReceivedBids([]);
      setTransactions([]);
      return;
    }

    const unsubscribeMarket = subscribeToMarketListings(
      user.leagueId,
      (remoteMarket) => {
        setRawMarketItems(
          [...remoteMarket].sort(
            (a, b) => getListingTimestampMs(b) - getListingTimestampMs(a)
          )
        );
      },
      (err) => {
        console.error('[useMarketDomain] Eroare la sincronizarea transfer_market:', err);
      }
    );

    const unsubscribeMyBids = subscribeToMyMarketBids(
      user.id,
      (bids) => {
        setMySecretBids(bids);
      },
      (err) => {
        console.error('[useMarketDomain] Eroare la sincronizarea propriilor oferte:', err);
      }
    );

    const unsubscribeSellerBids = subscribeToSellerReceivedBids(
      user.id,
      (bids) => {
        setSellerReceivedBids(bids);
      },
      (err) => {
        console.error('[useMarketDomain] Eroare la sincronizarea ofertelor primite:', err);
      }
    );

    const unsubscribeTx = subscribeToUserTransactions(
      user.id,
      (remoteTxs) => {
        setTransactions(
          [...remoteTxs].sort(
            (a, b) => getTransactionTimestampMs(b) - getTransactionTimestampMs(a)
          )
        );
      },
      (err) => {
        console.error('[useMarketDomain] Eroare la sincronizarea transactions:', err);
      }
    );

    return () => {
      unsubscribeMarket();
      unsubscribeMyBids();
      unsubscribeSellerBids();
      unsubscribeTx();
    };
  }, [user.id, user.leagueId]);

  const unifiedMarketItems = useMemo(() => {
    const myBidsByItem = new Map<string, MarketOfferEntry[]>();
    for (const b of mySecretBids) {
      const list = myBidsByItem.get(b.itemId) || [];
      list.push({
        id: b.id,
        bidderId: b.bidderId,
        bidderName: b.bidderName,
        amount: b.amount,
        time: b.time || 'chiar acum',
        status: b.status || 'pending',
      });
      myBidsByItem.set(b.itemId, list);
    }

    const sellerBidsByItem = new Map<string, MarketOfferEntry[]>();
    for (const b of sellerReceivedBids) {
      const list = sellerBidsByItem.get(b.itemId) || [];
      list.push({
        id: b.id,
        bidderId: b.bidderId,
        bidderName: b.bidderName,
        amount: b.amount,
        time: b.time || 'chiar acum',
        status: b.status || 'pending',
      });
      sellerBidsByItem.set(b.itemId, list);
    }

    return rawMarketItems.map((item) => {
      if (user.id && item.sellerId === user.id) {
        const receivedForItem = [...(sellerBidsByItem.get(item.id) || [])].sort(
          (a, b) => b.amount - a.amount
        );
        const leagueGuarantees = (item.receivedOffers || []).filter(
          (o) => o.bidderId === 'superliga_lpf'
        );
        const combinedOffers = [...receivedForItem, ...leagueGuarantees];
        const maxAmount = Math.max(
          item.leagueBaseOffer || item.currentBid,
          ...combinedOffers.map((o) => o.amount)
        );
        return {
          ...item,
          currentBid: maxAmount,
          receivedOffers: combinedOffers,
        };
      }

      return {
        ...item,
        receivedOffers: myBidsByItem.get(item.id) || [],
      };
    });
  }, [rawMarketItems, mySecretBids, sellerReceivedBids, user.id]);

  // Notificare automată (deduplicată în localStorage) când un jucător din Shortlist apare pe piața ligii
  const notifiedShortlistIdsRef = useRef<Set<string>>(new Set());
  const lastShortlistStorageKeyRef = useRef<string>('');

  useEffect(() => {
    if (!user.id || !user.leagueId || rawMarketItems.length === 0 || players.length === 0 || shortlistPlayerIds.length === 0) {
      return;
    }

    const storageKey = `supermanager_shortlist_notified_${user.id}_${user.leagueId}`;
    if (lastShortlistStorageKeyRef.current !== storageKey) {
      lastShortlistStorageKeyRef.current = storageKey;
      try {
        const raw = localStorage.getItem(storageKey);
        const parsed = raw ? JSON.parse(raw) : [];
        notifiedShortlistIdsRef.current = new Set(Array.isArray(parsed) ? parsed : []);
      } catch {
        notifiedShortlistIdsRef.current = new Set();
      }
    }

    const shortlistSet = new Set(shortlistPlayerIds);
    const now = Date.now();
    let changed = false;

    for (const item of rawMarketItems) {
      const isSellerMe = item.sellerId === user.id;
      const isStillActive =
        item.expiresAt === null || (typeof item.expiresAt === 'number' && item.expiresAt > now);
      if (isSellerMe || !isStillActive || !shortlistSet.has(item.playerId)) continue;
      if (notifiedShortlistIdsRef.current.has(item.id)) continue;

      const player = players.find((p) => p.id === item.playerId);
      if (!player) continue;

      const clubName =
        clubs.find((c) => c.id === player.clubId)?.name ||
        SUPERLIGA_CLUBS.find((c) => c.id === player.clubId)?.name ||
        'Superliga';

      notifiedShortlistIdsRef.current.add(item.id);
      changed = true;

      addNotification({
        title: 'Jucător din Shortlist pe Piață! ⭐',
        message: `${player.name} (${clubName}) a apărut pe piața de transferuri.`,
        type: 'transfer',
      });
    }

    if (changed) {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify(Array.from(notifiedShortlistIdsRef.current).slice(-300))
        );
      } catch {
        /* ignore */
      }
    }
  }, [rawMarketItems, players, clubs, shortlistPlayerIds, user.id, user.leagueId, addNotification]);

  const placeMarketOffer = async (itemId: string, offerAmount: number) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Jucătorul nu a fost găsit pe piață.' };

    const player = players.find((p) => p.id === item.playerId);
    if (!player) return { success: false, message: 'Jucătorul nu există în baza de date.' };

    // Validare rapidă în UI (validarea autoritativă se face exclusiv pe server)
    if (squadCount >= 16) {
      return {
        success: false,
        message: 'Ai atins numărul maxim de 16 jucători în lot! Vinde un jucător înainte de a face o ofertă.',
      };
    }

    const minRequiredBid = item.leagueBaseOffer || item.currentBid;
    if (offerAmount < minRequiredBid) {
      return {
        success: false,
        message: `Oferta trebuie să fie cel puțin egală cu cota de pornire (${formatCurrency(minRequiredBid)})!`,
      };
    }

    const isClauseCapped =
      !item.isLeagueListing &&
      typeof item.minAskingPrice === 'number' &&
      item.minAskingPrice > 0 &&
      offerAmount >= item.minAskingPrice;
    const expectedEffectiveAmount = isClauseCapped
      ? Math.round(Number(item.minAskingPrice))
      : offerAmount;

    const resultingBudget = user.budget - expectedEffectiveAmount;
    if (resultingBudget < minAllowedBalance) {
      return {
        success: false,
        isOverdraftExceeded: true,
        requiredAmount: expectedEffectiveAmount,
        message: `Ai depășit limita maximă de overdraft! Valoarea lotului tău este de ${formatCurrency(squadTotalValue)}, deci poți intra în minus cel mult 30% (${formatCurrency(minAllowedBalance)}). Bugetul tău ar fi devenit ${formatCurrency(resultingBudget)}. Vinde jucători pentru a continua!`,
      };
    }

    if (!auth.currentUser) {
      return {
        success: false,
        message: 'Trebuie să fii autentificat pentru a plasa o ofertă pe piața de transferuri.',
      };
    }

    try {
      const res = await placeMarketOfferServer({
        itemId,
        offerAmount,
      });

      if (res.clauseTriggered) {
        const settledAmount =
          typeof res.effectiveAmount === 'number' && res.effectiveAmount > 0
            ? res.effectiveAmount
            : expectedEffectiveAmount;

        addNewsArticle({
          title: player.name,
          summary: `Transferat la ${user.teamName} (Clauză)`,
          content: '',
          tag: 'CLAUZĂ ACTIVATĂ',
          amount: settledAmount,
          playerName: player.name,
          buyerName: user.teamName,
          sellerName: item.sellerName,
          avatar: player.avatar,
        });

        addNotification({
          title: '⚡ Clauză Activată! Transfer Finalizat!',
          message: `Clauza de ${formatCurrency(settledAmount)} a fost achitată! ${player.name} s-a transferat instant în echipa ta!`,
          type: 'transfer',
        });

        void onCheckPendingRewards?.().catch(() => {});

        return {
          success: true,
          clauseTriggered: true,
          effectiveAmount: settledAmount,
          message: `Clauză activată! ${player.name} s-a transferat instant la echipa ta pentru ${formatCurrency(settledAmount)}!`,
        };
      }

      addNotification({
        title: 'Ofertă secretă înregistrată!',
        message: `Oferta ta secretă de ${formatCurrency(offerAmount)} pentru ${player.name} a fost înregistrată!`,
        type: 'auction',
      });

      return {
        success: true,
        clauseTriggered: false,
        message: `Oferta ta secretă de ${formatCurrency(offerAmount)} pentru ${player.name} a fost înregistrată!`,
      };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la plasarea ofertei prin Cloud Function:', err);
      const msg = err?.message || 'Eroare la înregistrarea ofertei pe server.';
      addNotification({
        title: 'Eroare la plasarea ofertei',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const withdrawMarketOffer = async (itemId: string, offerId?: string) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Jucătorul nu a fost găsit pe piață.' };

    const player = players.find((p) => p.id === item.playerId);
    const playerName = player ? player.name : 'Jucător';

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a retrage oferta.' };
    }

    try {
      const res = await withdrawMarketOfferServer({ itemId, offerId });

      addNotification({
        title: 'Ofertă retrasă!',
        message: `Ai retras oferta de ${formatCurrency(res.withdrawnAmount)} pentru ${playerName}.`,
        type: 'transfer',
      });

      return {
        success: true,
        message: `Ai retras oferta de ${formatCurrency(res.withdrawnAmount)} pentru ${playerName}.`,
      };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la retragerea ofertei prin Cloud Function:', err);
      const msg = err?.message || 'Oferta nu a putut fi retrasă.';
      addNotification({
        title: 'Eroare la retragerea ofertei',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const createMemberListing = async (playerId: string, minAskingPrice: number) => {
    const player = players.find((p) => p.id === playerId);
    if (!player) return { success: false, message: 'Jucătorul nu există.' };

    if (squadCount <= 11) {
      return {
        success: false,
        message: 'Lot minim atins (11 jucători)! Conform regulamentului, lotul tău nu poate scădea sub 11 jucători.',
      };
    }

    if (player.position === 'GK' && gkCount <= 1) {
      return {
        success: false,
        message: 'Nu poți vinde singurul portar din lot! Regulamentul impune cel puțin 1 portar în echipă.',
      };
    }

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a lista un jucător pe piață.' };
    }

    try {
      await createMarketListingServer({
        playerId,
        minAskingPrice,
      });

      addNewsArticle({
        title: player.name,
        summary: `Listat de ${user.teamName}`,
        content: '',
        tag: 'TRANSFER',
        amount: minAskingPrice,
        playerName: player.name,
        sellerName: user.teamName,
        avatar: player.avatar,
      });

      addNotification({
        title: 'Jucător listat pe piață!',
        message: `${player.name} este acum pe piață. Ai o ofertă garantată de la ligă de ${formatCurrency(player.marketValue)}.`,
        type: 'auction',
      });

      return { success: true, message: 'Jucătorul a fost listat cu succes pe piața de transferuri!' };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la listarea jucătorului prin Cloud Function:', err);
      const msg = err?.message || 'Jucătorul nu a putut fi listat pe piață.';
      addNotification({
        title: 'Eroare la listarea pe piață',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const acceptMemberOffer = async (itemId: string, offerId?: string) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Listarea nu a fost găsită pe piață.' };

    const player = players.find((p) => p.id === item.playerId);
    if (item.sellerId !== user.id && !isAdmin) return { success: false, message: 'Nu ești vânzătorul acestui jucător.' };
    if (!player) return { success: false, message: 'Jucătorul nu a fost găsit în baza de date.' };

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a accepta oferta.' };
    }

    try {
      const res = await acceptMarketOfferServer({
        itemId,
        offerId,
      });

      addNewsArticle({
        title: player.name,
        summary: `Vândut de ${user.teamName}`,
        content: '',
        tag: 'TRANSFER',
        amount: res.saleAmount,
        playerName: player.name,
        sellerName: user.teamName,
        avatar: player.avatar,
      });

      addNotification({
        title: '💰 Ofertă Acceptată! Jucător Vândut!',
        message: `Ai încasat ${formatCurrency(res.saleAmount)} pentru ${player.name}. Bugetul tău a fost actualizat!`,
        type: 'transfer',
      });

      void onCheckPendingRewards?.().catch(() => {});

      return {
        success: true,
        message: `Ai acceptat oferta de ${formatCurrency(res.saleAmount)}! Transferul lui ${player.name} a fost finalizat.`,
      };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la acceptarea ofertei prin Cloud Function:', err);
      const msg = err?.message || 'Oferta nu a putut fi acceptată pe server.';
      addNotification({
        title: 'Eroare la acceptarea ofertei',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const refuseMemberOffer = async (itemId: string, offerId: string) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Listarea nu a fost găsită pe piață.' };

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a refuza oferta.' };
    }

    try {
      await refuseMarketOfferServer({ itemId, offerId });

      addNotification({
        title: 'Ofertă refuzată',
        message: 'Ai refuzat oferta selectată. Jucătorul rămâne listat pe piață.',
        type: 'auction',
      });

      return { success: true, message: 'Oferta a fost refuzată.' };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la refuzarea ofertei prin Cloud Function:', err);
      const msg = err?.message || 'Oferta nu a putut fi refuzată.';
      addNotification({
        title: 'Eroare la refuzarea ofertei',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const delistPlayerFromMarket = async (itemId: string) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Listarea nu a fost găsită pe piață.' };

    const player = players.find((p) => p.id === item.playerId);
    if (item.sellerId !== user.id && !isAdmin) return { success: false, message: 'Nu ești vânzătorul acestui jucător.' };
    if (!player) return { success: false, message: 'Jucătorul nu există.' };

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a retrage jucătorul de pe piață.' };
    }

    try {
      await delistMarketListingServer({ itemId });

      addNotification({
        title: 'Jucător retras de pe piață',
        message: `${player.name} a fost scos de pe piața de transferuri.`,
        type: 'transfer',
      });

      return {
        success: true,
        message: `${player.name} a fost retras de pe piață.`,
      };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la retragerea listării prin Cloud Function:', err);
      const msg = err?.message || 'Jucătorul nu a putut fi retras de pe piață.';
      addNotification({
        title: 'Eroare la retragerea de pe piață',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const sellPlayerToMarket = async (playerId: string) => {
    const player = players.find((p) => p.id === playerId);
    if (!player) return { success: false, message: 'Jucătorul nu a fost găsit.' };

    if (squadCount <= 11) {
      return {
        success: false,
        message: 'Lot minim atins (11 jucători)! Conform regulamentului, lotul tău nu poate scădea sub 11 jucători.',
      };
    }

    if (player.position === 'GK' && gkCount <= 1) {
      return {
        success: false,
        message: 'Nu poți vinde singurul portar din lot! Regulamentul impune cel puțin 1 portar în echipă.',
      };
    }

    if (!auth.currentUser) {
      return { success: false, message: 'Trebuie să fii autentificat pentru a vinde un jucător.' };
    }

    try {
      const res = await sellPlayerInstantToLeagueServer({
        playerId: player.id,
      });

      const paidAmount = res.transaction?.amount ?? player.marketValue;
      addNewsArticle({
        title: player.name,
        summary: `${user.teamName} → Superliga`,
        content: '',
        tag: 'TRANSFER',
        amount: paidAmount,
        playerName: player.name,
        sellerName: user.teamName,
        buyerName: 'Superliga',
        avatar: player.avatar,
      });
      addNotification({
        title: 'Vânzare finalizată',
        message: `L-ai vândut pe ${player.name}. Ai încasat ${formatCurrency(paidAmount)} în buget!`,
        type: 'transfer',
      });

      void onCheckPendingRewards?.().catch(() => {});

      return { success: true, message: `Vânzare reușită! Ai primit ${formatFullCurrency(paidAmount)}.` };
    } catch (err: any) {
      console.error('[useMarketDomain] Eroare la vânzarea jucătorului prin Cloud Function:', err);
      const msg = err?.message || 'Jucătorul nu a putut fi vândut pe server.';
      addNotification({
        title: 'Eroare la vânzare',
        message: msg,
        type: 'injury',
      });
      return { success: false, message: msg };
    }
  };

  const recalculateMarketValuesFromWeeklyTrades = async (): Promise<DynamicMarketValuationReport> => {
    const report = await recalculateDynamicMarketValuesServer();
    try {
      localStorage.removeItem('supermanager_player_overrides');
      localStorage.removeItem(`${STORAGE_KEY}_players_v2`);
      localStorage.removeItem(`${STORAGE_KEY}_players_v3`);
      localStorage.removeItem(`${STORAGE_KEY}_catalog_synced_at`);
    } catch {
      /* ignore */
    }

    if (reloadMasterDataFromFirestore) {
      await reloadMasterDataFromFirestore();
    }

    addNotification({
      title: '📈 Cote Recalculate pe Server',
      message: report.message,
      type: 'reward',
    });

    return report;
  };

  return {
    unifiedMarketItems,
    setUnifiedMarketItems: setRawMarketItems,
    transactions,
    setTransactions,
    placeMarketOffer,
    withdrawMarketOffer,
    createMemberListing,
    acceptMemberOffer,
    refuseMemberOffer,
    delistPlayerFromMarket,
    sellPlayerToMarket,
    recalculateMarketValuesFromWeeklyTrades,
  };
}
