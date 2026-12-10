import { useState, useEffect, useMemo } from 'react';
import {
  Player,
  UnifiedMarketItem,
  MarketOfferEntry,
  Transaction,
  UserProfile,
  SquadState,
  DynamicMarketValuationReport,
} from '../../types/football';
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

    const resultingBudget = user.budget - offerAmount;
    if (resultingBudget < minAllowedBalance) {
      return {
        success: false,
        isOverdraftExceeded: true,
        requiredAmount: offerAmount,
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
        addNewsArticle({
          title: `CLAUZĂ ACTIVATĂ: ${player.name} semnează cu ${user.teamName}!`,
          summary: `${user.teamName} a atins suma minimă cerută de ${formatCurrency(offerAmount)} și a încheiat transferul instant.`,
          content: `Un nou transfer spectaculos în ${leagueSettings.leagueName}! ${user.teamName} a declanșat clauza minimă de transfer pentru ${player.name}, în valoare de ${formatFullCurrency(offerAmount)}.`,
          tag: 'CLAUZĂ ACTIVATĂ',
          amount: offerAmount,
          playerName: player.name,
          buyerName: user.teamName,
          sellerName: item.sellerName,
          avatar: player.avatar,
        });

        addNotification({
          title: '⚡ Clauză Activată! Transfer Finalizat!',
          message: `Ai oferit ${formatCurrency(offerAmount)} și ai atins suma minimă cerută! ${player.name} s-a transferat instant în echipa ta!`,
          type: 'transfer',
        });

        return {
          success: true,
          clauseTriggered: true,
          message: `Clauză activată! ${player.name} s-a transferat instant la echipa ta pentru ${formatCurrency(offerAmount)}!`,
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
        title: `${player.name} a fost scos pe piața de transferuri!`,
        summary: `${user.teamName} este dispusă să se despartă de fotbalist pentru minim ${formatCurrency(minAskingPrice)}.`,
        content: `Managerul ${user.teamName} l-a listat pe ${player.name} pe piața transferurilor. Liga a oferit automat cota de referință de ${formatCurrency(player.marketValue)}, iar fotbalistul se va transfera instant dacă un rival oferă clauza de ${formatCurrency(minAskingPrice)}.`,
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
        title: `TRANSFER FINALIZAT: ${player.name} vândut pentru ${formatCurrency(res.saleAmount)}!`,
        summary: `${user.teamName} a acceptat oferta de ${formatCurrency(res.saleAmount)} pentru ${player.name}.`,
        content: `Tranzacție confirmată în ${leagueSettings.leagueName}! Managerul ${user.teamName} a acceptat oferta în valoare de ${formatFullCurrency(res.saleAmount)} pentru ${player.name}.`,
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
      addNotification({
        title: 'Vânzare finalizată',
        message: `L-ai vândut pe ${player.name}. Ai încasat ${formatCurrency(paidAmount)} în buget!`,
        type: 'transfer',
      });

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
