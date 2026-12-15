import React, { useState, useEffect } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { Player, PlayerPosition, UnifiedMarketItem } from '../../types/football';
import { formatCurrency, formatFullCurrency, getPositionBadge } from '../../utils/scoringEngine';
import { PlayerDetailModal } from '../player/PlayerDetailModal';
import { getPlayerDisplayAvatar } from '../../utils/playerAvatar';
import {
  Search,
  Store,
  Clock,
  UserCheck,
  CheckCircle2,
  AlertCircle,
  Tag,
  Zap,
  Check,
  X,
  History,
  TrendingUp,
  Shield,
  ShieldCheck,
  ChevronRight,
  Plus,
  Users,
  RefreshCw,
  Star,
} from 'lucide-react';
import confetti from 'canvas-confetti';

export const TransferMarketView: React.FC = () => {
  const {
    user,
    players,
    clubs,
    activeClubs,
    squad,
    leagueMembers,
    unifiedMarketItems,
    shortlistPlayerIds,
    toggleShortlistPlayer,
    placeMarketOffer,
    withdrawMarketOffer,
    createMemberListing,
    delistPlayerFromMarket,
    acceptMemberOffer,
    refuseMemberOffer,
    transactions,
    squadCount,
    gkCount,
    squadTotalValue,
    minAllowedBalance,
    maxOverdraftLimit,
    isBudgetNegative,
  } = useFantasy();

  // Top Tabs: Cumpără vs Vinde vs Shortlist
  const [activeMainTab, setActiveMainTab] = useState<'buy' | 'sell' | 'shortlist'>('buy');

  // Search & Filter state for Cumpără tab
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPosition, setSelectedPosition] = useState<PlayerPosition | 'ALL'>('ALL');
  const [selectedClub, setSelectedClub] = useState<string>('ALL');
  const [listingTypeFilter, setListingTypeFilter] = useState<'ALL' | 'LEAGUE' | 'MEMBERS'>('ALL');

  // Input states per card in Cumpără: map of itemId -> custom bid amount
  const [customBidInputs, setCustomBidInputs] = useState<Record<string, number>>({});

  // Modals & Selling Form
  const [selectedPlayerForDetail, setSelectedPlayerForDetail] = useState<Player | null>(null);
  const [showCreateListingModal, setShowCreateListingModal] = useState(false);
  const [sellingPlayerId, setSellingPlayerId] = useState<string>('');
  const [minAskingPrice, setMinAskingPrice] = useState<number>(1000000);
  const [isSubmittingListing, setIsSubmittingListing] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, []);

  // Overdraft Warning Confirmation Modal State
  const [overdraftPrompt, setOverdraftPrompt] = useState<{
    itemId: string;
    playerName: string;
    offerAmount: number;
    currentBudget: number;
    resultingBudget: number;
    maxLimit: number;
  } | null>(null);

  // Overdraft Limit Block Modal State
  const [overdraftBlockMessage, setOverdraftBlockMessage] = useState<string | null>(null);

  // Squad Full (16/16) Info Pop-up Modal State
  const [showSquadFullModal, setShowSquadFullModal] = useState<boolean>(false);

  // User's players (all starters + all bench players without omission)
  const myPlayerIds = Array.from(
    new Set([
      ...(Object.values(squad.startingSlots).filter(Boolean) as string[]),
      ...(Array.isArray(squad.benchPlayerIds) ? squad.benchPlayerIds : []),
    ])
  );
  const myPlayers = players.filter((p) => myPlayerIds.includes(p.id));

  // Sortare descrescătoare după momentul listării (cel mai recent pus pe piață apare primul)
  const getListingTimestamp = (item: UnifiedMarketItem): number => {
    if (item.createdAt) {
      const parsed = Date.parse(item.createdAt);
      if (!Number.isNaN(parsed)) return parsed;
    }
    if (!item.id?.startsWith('mkt_league_')) {
      const match = item.id?.match(/(\d{13})/);
      if (match) return Number(match[1]);
    }
    return 0;
  };

  const sortedMarketItems = [...unifiedMarketItems].sort(
    (a, b) => getListingTimestamp(b) - getListingTimestamp(a)
  );

  // User's listings on the market (newest first)
  const myListings = sortedMarketItems.filter((item) => item.sellerId === user.id);

  // Listings available to buy (excluding players listed by current user's club, newest first)
  const buyableMarketItems = sortedMarketItems.filter((item) => item.sellerId !== user.id);

  // Shortlisted players (preserving shortlist order)
  const shortlistPlayers = shortlistPlayerIds
    .map((id) => players.find((p) => p.id === id))
    .filter((p): p is Player => Boolean(p));

  // Initialize bid inputs when items change (starting from user's active bid or leagueBaseOffer)
  useEffect(() => {
    setCustomBidInputs((prev) => {
      const updated = { ...prev };
      unifiedMarketItems.forEach((item) => {
        if (updated[item.id] === undefined) {
          const myActiveBid = (item.receivedOffers || []).find((o) => o.bidderId === user.id);
          const baseFloor = item.leagueBaseOffer || item.currentBid;
          updated[item.id] = myActiveBid ? myActiveBid.amount : baseFloor;
        }
      });
      return updated;
    });
  }, [unifiedMarketItems, user.id]);

  const resolveClub = (clubId: string) =>
    clubs.find((c) => c.id === clubId) || SUPERLIGA_CLUBS.find((c) => c.id === clubId);

  // Filter listings for Cumpără tab (exclude own listings)
  const filteredBuyItems = buyableMarketItems.filter((item) => {
    const player = players.find((p) => p.id === item.playerId);
    if (!player) return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchName = player.name.toLowerCase().includes(q);
      const club = resolveClub(player.clubId);
      const matchClub = club?.name.toLowerCase().includes(q) || club?.shortName.toLowerCase().includes(q);
      const matchSeller = item.sellerName.toLowerCase().includes(q);
      if (!matchName && !matchClub && !matchSeller) return false;
    }

    if (selectedPosition !== 'ALL' && player.position !== selectedPosition) return false;
    if (selectedClub !== 'ALL' && player.clubId !== selectedClub) return false;

    if (listingTypeFilter === 'LEAGUE' && !item.isLeagueListing) return false;
    if (listingTypeFilter === 'MEMBERS' && item.isLeagueListing) return false;

    return true;
  }).sort((a, b) => {
    const aHasExp = typeof a.expiresAt === 'number' && a.expiresAt > 0;
    const bHasExp = typeof b.expiresAt === 'number' && b.expiresAt > 0;
    if (aHasExp && bHasExp) return (a.expiresAt as number) - (b.expiresAt as number);
    if (aHasExp && !bHasExp) return -1;
    if (!aHasExp && bHasExp) return 1;
    return 0;
  });

  // Calculate expiration display (minutes in red for the last hour; hidden if no expiresAt)
  const getExpiryDisplay = (
    expiresAt: number | null,
    currentNowMs: number
  ): { text: string; isLastHour: boolean } | null => {
    if (!expiresAt) return null;
    const remainingMs = expiresAt - currentNowMs;
    if (remainingMs <= 0) return { text: 'Expiră în curând', isLastHour: true };
    if (remainingMs < 60 * 60 * 1000) {
      const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
      return { text: `${mins} min rămase`, isLastHour: true };
    }
    const totalHours = Math.ceil(remainingMs / (1000 * 60 * 60));
    if (totalHours >= 24) {
      const days = Math.floor(totalHours / 24);
      const remHours = totalHours % 24;
      return { text: `${totalHours}h rămase (${days}z ${remHours}h)`, isLastHour: false };
    }
    return { text: `${totalHours}h rămase`, isLastHour: false };
  };

  const handleBidSubmit = async (itemId: string, skipOverdraftConfirm = false) => {
    const item = unifiedMarketItems.find((i) => i.id === itemId);
    if (!item) return;

    if (squadCount >= 16) {
      setShowSquadFullModal(true);
      return;
    }

    const myActiveBid = (item.receivedOffers || []).find((o) => o.bidderId === user.id);
    const minBidFloor = item.leagueBaseOffer || item.currentBid;
    const offerAmount =
      customBidInputs[itemId] !== undefined
        ? customBidInputs[itemId]
        : (myActiveBid?.amount ?? minBidFloor);
    const isClauseCapped =
      !item.isLeagueListing &&
      typeof item.minAskingPrice === 'number' &&
      item.minAskingPrice > 0 &&
      offerAmount > item.minAskingPrice;
    const effectiveOfferAmount = isClauseCapped
      ? Math.round(Number(item.minAskingPrice))
      : offerAmount;
    const player = players.find((p) => p.id === item.playerId);
    const resultingBudget = user.budget - effectiveOfferAmount;

    // 1. Check max 30% overdraft limit:
    if (resultingBudget < minAllowedBalance) {
      setOverdraftBlockMessage(
        `Nu poți plasa această ofertă de ${formatCurrency(effectiveOfferAmount)}!\n\nValoarea lotului tău este de ${formatCurrency(squadTotalValue)}, ceea ce îți permite un sold negativ de maximum 30% (${formatCurrency(minAllowedBalance)}).\n\nCu această ofertă, soldul tău ar ajunge la ${formatCurrency(resultingBudget)}.\n\nVinde fotbaliști din lot pentru a-ți spori bugetul!`
      );
      return;
    }

    // 2. If entering negative balance (or already negative) and not confirmed yet:
    if (resultingBudget < 0 && !skipOverdraftConfirm) {
      setOverdraftPrompt({
        itemId,
        playerName: player?.name || 'Jucător',
        offerAmount: effectiveOfferAmount,
        currentBudget: user.budget,
        resultingBudget,
        maxLimit: minAllowedBalance,
      });
      return;
    }

    const res = await placeMarketOffer(itemId, offerAmount);

    if (res.success) {
      setActionMessage({ text: res.message, type: 'success' });
      confetti({
        particleCount: res.clauseTriggered ? 60 : 25,
        spread: res.clauseTriggered ? 75 : 45,
        origin: { y: 0.6 },
      });
    } else {
      if (res.message && res.message.includes('16')) {
        setShowSquadFullModal(true);
      } else {
        setActionMessage({ text: res.message, type: 'error' });
      }
    }
  };

  const handleWithdrawOffer = async (itemId: string, offerId?: string) => {
    const res = await withdrawMarketOffer(itemId, offerId);
    if (res.success) {
      setActionMessage({ text: res.message, type: 'success' });
    } else {
      setActionMessage({ text: res.message, type: 'error' });
    }
  };

  const handleLaunchMemberListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sellingPlayerId) {
      setActionMessage({ text: 'Alege un jucător din lot!', type: 'error' });
      return;
    }

    if (squadCount <= 11) {
      setActionMessage({
        text: 'Lot minim atins! Lotul tău nu poate scădea sub 11 jucători conform regulamentului.',
        type: 'error',
      });
      return;
    }

    const playerToSell = players.find((p) => p.id === sellingPlayerId);
    if (playerToSell && playerToSell.position === 'GK' && gkCount <= 1) {
      setActionMessage({
        text: 'Nu poți vinde singurul portar din lot! Regulamentul impune cel puțin 1 portar în echipă.',
        type: 'error',
      });
      return;
    }

    // No listing duration: stays permanently until manager cancels
    setIsSubmittingListing(true);
    try {
      const res = await createMemberListing(sellingPlayerId, minAskingPrice);
      if (res.success) {
        setShowCreateListingModal(false);
        setActionMessage({ text: res.message, type: 'success' });
        confetti({ particleCount: 40, spread: 60 });
        setActiveMainTab('sell');
      } else {
        setActionMessage({ text: res.message, type: 'error' });
      }
    } finally {
      setIsSubmittingListing(false);
    }
  };

  const handleAcceptOffer = async (itemId: string, offerId?: string) => {
    const res = await acceptMemberOffer(itemId, offerId);
    if (res.success) {
      setActionMessage({ text: res.message, type: 'success' });
      confetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });
    } else {
      setActionMessage({ text: res.message, type: 'error' });
    }
  };

  const handleRefuseOffer = async (itemId: string, offerId: string) => {
    const res = await refuseMemberOffer(itemId, offerId);
    if (res.success) {
      setActionMessage({ text: res.message, type: 'success' });
    } else {
      setActionMessage({ text: res.message, type: 'error' });
    }
  };

  const handleDelistPlayer = async (itemId: string) => {
    const res = await delistPlayerFromMarket(itemId);
    if (res.success) {
      setActionMessage({ text: res.message, type: 'success' });
    } else {
      setActionMessage({ text: res.message, type: 'error' });
    }
  };

  // Auto clear message
  useEffect(() => {
    if (actionMessage) {
      const timer = setTimeout(() => setActionMessage(null), 4500);
      return () => clearTimeout(timer);
    }
  }, [actionMessage]);

  return (
    <div className="flex flex-col gap-4 pb-20">
      {/* Top Budget Header Card (full-width, fără buton Scoate la Vânzare) */}
      <div className="w-full p-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 border border-slate-700/80 rounded-3xl shadow-xl">
        <span className="text-[11px] text-slate-400 font-semibold uppercase tracking-wider block">
          Buget Disponibil
        </span>
        <span className="text-2xl font-black font-mono text-emerald-400 mt-0.5 block tracking-tight">
          {formatFullCurrency(user.budget)}
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-[11px] text-slate-400">
          <span>
            Lot: <b className="text-white font-mono">{squadCount}/16</b> jucători
          </span>
          <span>·</span>
          <span className={gkCount >= 1 ? 'text-emerald-400' : 'text-rose-400 font-bold'}>
            {gkCount} {gkCount === 1 ? 'portar' : 'portari'}
          </span>
          <span>·</span>
          <span className="text-emerald-300 font-medium">Fereastră Non-Stop</span>
        </div>
      </div>

      {/* Main Top Navigation Tabs: Cumpără vs Vinde vs Shortlist */}
      <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-2xl shadow-md">
        <button
          onClick={() => setActiveMainTab('buy')}
          className={`flex-1 py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
            activeMainTab === 'buy'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Store className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>Cumpără ({buyableMarketItems.length})</span>
        </button>

        <button
          onClick={() => setActiveMainTab('sell')}
          className={`flex-1 py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 relative whitespace-nowrap cursor-pointer ${
            activeMainTab === 'sell'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Tag className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span>Vinde ({myListings.length})</span>
          {myListings.length > 0 && (
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping absolute top-1.5 right-2" />
          )}
        </button>

        <button
          onClick={() => setActiveMainTab('shortlist')}
          className={`flex-1 py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
            activeMainTab === 'shortlist'
              ? 'bg-amber-400 text-slate-950 shadow-md shadow-amber-400/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Star className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${activeMainTab === 'shortlist' ? 'fill-slate-950' : ''}`} />
          <span>Shortlist ({shortlistPlayers.length})</span>
        </button>
      </div>

      {/* Action Notification Alert */}
      {actionMessage && (
        <div
          className={`p-3 rounded-2xl text-xs flex items-center gap-2 border animate-in fade-in duration-150 ${
            actionMessage.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
              : 'bg-rose-950/60 border-rose-500/50 text-rose-300'
          }`}
        >
          {actionMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{actionMessage.text}</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: CUMPĂRĂ (Marketplace with anonymous bidders and no quick bids)     */}
      {/* ========================================================================= */}
      {activeMainTab === 'buy' && (
        <div className="space-y-3">
          {/* Search & Position Filters */}
          <div className="p-3 bg-slate-900 border border-slate-800 rounded-2xl space-y-2.5 shadow-sm">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Caută jucător sau club din Superliga..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-800/80 border border-slate-700/80 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(['ALL', 'LEAGUE', 'MEMBERS'] as const).map((type) => {
                const labelMap = {
                  ALL: 'Toate Ofertele',
                  LEAGUE: '🏛️ De la Ligă (Liberi)',
                  MEMBERS: '👤 De la Manageri',
                };
                return (
                  <button
                    key={type}
                    onClick={() => setListingTypeFilter(type)}
                    className={`py-1 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors ${
                      listingTypeFilter === type
                        ? 'bg-slate-200 text-slate-950'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {labelMap[type]}
                  </button>
                );
              })}
            </div>

            {/* Position Pills with Full Names */}
            <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-slate-800">
              {(
                [
                  { key: 'ALL', label: 'TOATE POSTURILE' },
                  { key: 'GK', label: 'PORTARI' },
                  { key: 'DEF', label: 'FUNDAȘI' },
                  { key: 'MID', label: 'MIJLOCAȘI' },
                  { key: 'FWD', label: 'ATACANȚI' },
                ] as const
              ).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setSelectedPosition(key as PlayerPosition | 'ALL')}
                  className={`py-1.5 px-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-all whitespace-nowrap ${
                    selectedPosition === key
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}

              <div className="ml-auto shrink-0">
                <select
                  value={selectedClub}
                  onChange={(e) => setSelectedClub(e.target.value)}
                  className="py-1 px-2 bg-slate-800 border border-slate-700 rounded-lg text-[11px] text-slate-200 focus:outline-none"
                >
                  <option value="ALL">Toate Cluburile</option>
                  {(activeClubs.length > 0 ? activeClubs : SUPERLIGA_CLUBS).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Listings List (Full-Width Cards) */}
          {filteredBuyItems.length === 0 ? (
            <div className="p-8 text-center bg-slate-900 border border-slate-800 rounded-3xl text-slate-400 text-xs">
              Niciun fotbalist nu corespunde criteriilor de căutare selectate.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredBuyItems.map((item) => {
                const player = players.find((p) => p.id === item.playerId);
                if (!player) return null;

                const club = resolveClub(player.clubId);
                const badge = getPositionBadge(player.position);
                const isSellerMe = item.sellerId === user.id;
                const sellerMember = !item.isLeagueListing
                  ? leagueMembers.find((m) => m.id === item.sellerId)
                  : undefined;
                const expiry = getExpiryDisplay(item.expiresAt, nowMs);
                const minBidFloor = item.leagueBaseOffer || item.currentBid;
                const myOffersForThisItem = (item.receivedOffers || []).filter((o) => o.bidderId === user.id);
                const defaultBidVal = myOffersForThisItem[0]?.amount ?? minBidFloor;
                const currentBidVal =
                  customBidInputs[item.id] !== undefined ? customBidInputs[item.id] : defaultBidVal;
                const matchesCount =
                  typeof player.matchesPlayed === 'number'
                    ? player.matchesPlayed
                    : player.stats?.matches ?? 0;
                const totalPoints = typeof player.pointsTotal === 'number' ? player.pointsTotal : 0;
                const avgPoints = matchesCount > 0 ? (totalPoints / matchesCount).toFixed(1) : '0.0';

                return (
                  <div
                    key={item.id}
                    className={`p-4 rounded-3xl border transition-all shadow-md space-y-3 ${
                      isSellerMe
                        ? 'bg-indigo-950/20 border-indigo-700/60'
                        : item.isLeagueListing
                        ? 'bg-slate-900 border-slate-800 hover:border-slate-700'
                        : 'bg-slate-900 border-amber-500/30 hover:border-amber-500/50'
                    }`}
                  >
                    {/* Header: Seller & Expiration (fără pill/border pe cine a listat; fără text pe permanent) */}
                    <div className="flex items-center justify-between gap-2 text-xs pb-1.5 border-b border-slate-800/80">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.isLeagueListing ? (
                          <>
                            <div className="w-5 h-5 rounded-md bg-gradient-to-tr from-emerald-600 via-teal-500 to-emerald-400 p-[1px] shrink-0 shadow-sm">
                              <div className="w-full h-full bg-slate-950/90 rounded-[5px] flex items-center justify-center">
                                <Shield className="w-3 h-3 text-emerald-400 stroke-[2.4]" />
                              </div>
                            </div>
                            <span className="text-xs font-bold text-slate-200 truncate">
                              Superliga
                            </span>
                          </>
                        ) : (
                          <>
                            <img
                              src={
                                sellerMember?.avatar ||
                                `https://ui-avatars.com/api/?name=${encodeURIComponent(
                                  sellerMember?.teamName || item.sellerName
                                )}&background=0f172a&color=f59e0b&bold=true`
                              }
                              alt={sellerMember?.teamName || item.sellerName}
                              className="w-5 h-5 rounded-full object-cover shrink-0"
                              onError={(e) => {
                                (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(
                                  sellerMember?.teamName || item.sellerName
                                )}&background=0f172a&color=f59e0b&bold=true`;
                              }}
                            />
                            <span className="text-xs font-bold text-amber-200 truncate">
                              {sellerMember?.teamName || item.sellerName}
                            </span>
                          </>
                        )}
                      </div>

                      {expiry && (
                        <div
                          className={`flex items-center gap-1 text-[11px] font-mono shrink-0 ${
                            expiry.isLastHour ? 'text-rose-400 font-bold' : 'text-slate-400 font-medium'
                          }`}
                        >
                          <Clock
                            className={`w-3.5 h-3.5 ${
                              expiry.isLastHour ? 'text-rose-400' : 'text-slate-500'
                            }`}
                          />
                          <span>{expiry.text}</span>
                        </div>
                      )}
                    </div>

                    {/* Player Preview Showcase: Poza 30% stânga + detalii fotbalist dreapta */}
                    <div
                      onClick={() => setSelectedPlayerForDetail(player)}
                      className="flex items-center gap-3.5 text-left p-3 rounded-2xl bg-slate-950/40 border border-slate-800/80 cursor-pointer group hover:border-emerald-500/40 transition-all"
                    >
                      {/* 30% Width Square Photo (fără pill de poziție suprapus) */}
                      <div className="w-[30%] max-w-[120px] shrink-0 aspect-square rounded-2xl overflow-hidden border-2 border-slate-700 shadow-md bg-slate-950 group-hover:scale-[1.03] transition-transform">
                        <img
                          src={getPlayerDisplayAvatar(player, user.membership)}
                          alt={player.name}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(player.name)}&background=0f172a&color=05df72&bold=true`;
                          }}
                        />
                      </div>

                      {/* Details */}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div>
                          <h4 className="text-base font-extrabold uppercase tracking-tight text-white truncate group-hover:text-emerald-400 transition-colors">
                            {player.name}
                          </h4>
                          <div className="flex items-center gap-2 flex-wrap mt-1">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md font-black uppercase tracking-wider text-[10px] border shrink-0 ${badge.bg} ${badge.text}`}
                            >
                              {badge.label}
                            </span>
                            <span className="text-xs text-slate-300 font-semibold truncate">
                              {club?.name}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col gap-1 items-start text-xs sm:text-[13px] font-mono font-bold pt-0.5">
                          <span className="text-emerald-400">
                            Cotă: {formatCurrency(player.marketValue)}
                          </span>
                          <span className="text-sky-300">
                            Medie: {avgPoints} pts
                          </span>
                          <span className="text-amber-400">
                            Puncte: {totalPoints} pts
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Clauză Transfer Instant (€) exclusiv pentru listările managerilor */}
                    {!item.isLeagueListing && item.minAskingPrice !== null && (
                      <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-950/60 rounded-2xl border border-slate-800">
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                            Clauză Transfer Instant (€)
                          </span>
                          <span className="text-[10px] text-emerald-300 truncate mt-0.5 flex items-center gap-1 font-medium">
                            <Zap className="w-3 h-3 text-emerald-400 shrink-0" />
                            <span>Transfer instant la această sumă</span>
                          </span>
                        </div>
                        <span className="text-base font-black font-mono text-emerald-400 shrink-0">
                          {formatFullCurrency(item.minAskingPrice)}
                        </span>
                      </div>
                    )}

                    {/* Oferta Făcută de Manager cu buton "Retrage oferta" */}
                    {myOffersForThisItem.length > 0 && (
                      <div className="p-3 bg-slate-950/80 rounded-2xl border border-emerald-500/50 space-y-2 shadow-sm">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Oferta Ta Înregistrată</span>
                          </span>
                          <span className="text-[10px] text-emerald-400/80 font-mono font-medium">
                            {myOffersForThisItem.length} ofertă activă
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          {myOffersForThisItem.map((myOff) => (
                            <div
                              key={myOff.id}
                              className="flex items-center justify-between p-2.5 bg-slate-900 border border-slate-800 rounded-xl"
                            >
                              <div>
                                <span className="font-mono text-base font-black text-amber-400 block">
                                  {formatFullCurrency(myOff.amount)}
                                </span>
                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                  Trimisă {myOff.time} ·{' '}
                                  {!item.isLeagueListing &&
                                  item.minAskingPrice !== null &&
                                  myOff.amount >= item.minAskingPrice
                                    ? 'Clauză atinsă'
                                    : 'În așteptare'}
                                </span>
                              </div>

                              <button
                                onClick={() => handleWithdrawOffer(item.id, myOff.id)}
                                className="py-1.5 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/40 text-rose-300 hover:text-white font-bold text-xs transition-all flex items-center gap-1.5 active:scale-95 shadow-sm"
                                title="Retrage oferta"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Retrage oferta</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Custom Bid Input & Offer Action: Input full-width -> -50k/+50k full-width -> FĂ O OFERTĂ full-width */}
                    {!isSellerMe ? (
                      <div className="pt-2 border-t border-slate-800/80 flex flex-col gap-2">
                        <div className="relative w-full">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs font-bold">
                            €
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={currentBidVal ? currentBidVal.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''}
                            onChange={(e) => {
                              const digitsOnly = e.target.value.replace(/\D/g, '');
                              setCustomBidInputs((prev) => ({
                                ...prev,
                                [item.id]: digitsOnly ? parseInt(digitsOnly, 10) : 0,
                              }));
                            }}
                            placeholder="Introdu suma dorită..."
                            className="w-full pl-7 pr-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-emerald-500 tracking-wide"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2 w-full">
                          <button
                            type="button"
                            onClick={() => {
                              setCustomBidInputs((prev) => ({
                                ...prev,
                                [item.id]: Math.max(minBidFloor, (currentBidVal || minBidFloor) - 50000),
                              }));
                            }}
                            className="w-full py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono font-bold text-xs border border-slate-700 active:scale-95 transition-all text-center"
                            title="Scade 50.000€"
                          >
                            -50k
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCustomBidInputs((prev) => ({
                                ...prev,
                                [item.id]: (currentBidVal || minBidFloor) + 50000,
                              }));
                            }}
                            className="w-full py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono font-bold text-xs border border-slate-700 active:scale-95 transition-all text-center"
                            title="Adaugă 50.000€"
                          >
                            +50k
                          </button>
                        </div>

                        <button
                          onClick={() => handleBidSubmit(item.id)}
                          className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold uppercase tracking-wider text-xs shadow-md shadow-emerald-500/20 transition-all inline-flex items-center justify-center gap-1.5 active:scale-95 text-center leading-tight"
                        >
                          <UserCheck className="w-4 h-4 shrink-0 inline-block" />
                          <span className="inline-block">FĂ O OFERTĂ</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between p-2.5 bg-indigo-950/40 rounded-xl border border-indigo-900/60 text-xs text-indigo-300">
                        <span>Aceasta este listarea ta. Gestionează ofertele în tab-ul „Vinde”.</span>
                        <button
                          onClick={() => setActiveMainTab('sell')}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold text-[11px] hover:bg-indigo-500 transition-colors shrink-0"
                        >
                          Mergi la Vinde →
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: VINDE (Jucători puși pe piață cu oferte primite și lot de vânzare) */}
      {/* ========================================================================= */}
      {activeMainTab === 'sell' && (
        <div className="space-y-4">
          {/* Section 1: Jucătorii tăi listați pe piață */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Store className="w-4 h-4 text-emerald-400" />
                <span>Jucătorii Tăi Listați pe Piață ({myListings.length})</span>
              </h3>
              <span className="text-[11px] text-slate-400 font-mono">
                {myListings.length === 0 ? 'Niciun jucător activ' : 'Listări active'}
              </span>
            </div>

            {myListings.length === 0 ? (
              <div className="p-6 text-center bg-slate-900/60 border border-dashed border-slate-800 rounded-3xl space-y-2">
                <p className="text-xs text-slate-400">
                  Nu ai niciun fotbalist scos pe piața de transferuri în acest moment.
                </p>
                <button
                  onClick={() => {
                    if (squadCount <= 11) {
                      setActionMessage({
                        text: 'Lot minim atins! Lotul tău nu poate scădea sub 11 jucători.',
                        type: 'error',
                      });
                      return;
                    }
                    if (myPlayers.length > 0) {
                      setSellingPlayerId(myPlayers[0].id);
                      setMinAskingPrice(Math.round(myPlayers[0].marketValue * 1.25));
                      setShowCreateListingModal(true);
                    }
                  }}
                  className="py-2 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md transition-all inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Scoate Primul Jucător la Vânzare</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {myListings.map((item) => {
                  const player = players.find((p) => p.id === item.playerId);
                  if (!player) return null;

                  const club = resolveClub(player.clubId);
                  const badge = getPositionBadge(player.position);
                  const offers = item.receivedOffers || [];
                  const matchesCount =
                    typeof player.matchesPlayed === 'number'
                      ? player.matchesPlayed
                      : player.stats?.matches ?? 0;
                  const totalPoints = typeof player.pointsTotal === 'number' ? player.pointsTotal : 0;
                  const avgPoints = matchesCount > 0 ? (totalPoints / matchesCount).toFixed(1) : '0.0';

                  return (
                    <div
                      key={item.id}
                      className="p-4 bg-slate-900 border-2 border-indigo-700/60 rounded-3xl space-y-3 shadow-xl"
                    >
                      {/* Top Header Bar cu buton compact X Scoate de pe piață în colțul dreapta sus */}
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800/80">
                        <span className="text-xs font-bold text-indigo-300 truncate">
                          Listat de tine
                        </span>

                        <button
                          type="button"
                          onClick={() => handleDelistPlayer(item.id)}
                          className="w-8 h-8 rounded-full bg-slate-800/90 hover:bg-rose-500/20 hover:text-rose-400 text-slate-300 border border-slate-700 flex items-center justify-center transition-colors shrink-0 active:scale-95"
                          title="Scoate de pe piață"
                          aria-label="Scoate de pe piață"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Player Preview Showcase: același design ca în tab-ul Cumpără */}
                      <div
                        onClick={() => setSelectedPlayerForDetail(player)}
                        className="flex items-center gap-3.5 text-left p-3 rounded-2xl bg-slate-950/40 border border-slate-800/80 cursor-pointer group hover:border-emerald-500/40 transition-all"
                      >
                        {/* 30% Width Square Photo */}
                        <div className="w-[30%] max-w-[120px] shrink-0 aspect-square rounded-2xl overflow-hidden border-2 border-slate-700 shadow-md bg-slate-950 group-hover:scale-[1.03] transition-transform">
                          <img
                            src={getPlayerDisplayAvatar(player, user.membership)}
                            alt={player.name}
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(player.name)}&background=0f172a&color=05df72&bold=true`;
                            }}
                          />
                        </div>

                        {/* Details */}
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div>
                            <h4 className="text-base font-extrabold uppercase tracking-tight text-white truncate group-hover:text-emerald-400 transition-colors">
                              {player.name}
                            </h4>
                            <div className="flex items-center gap-2 flex-wrap mt-1">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md font-black uppercase tracking-wider text-[10px] border shrink-0 ${badge.bg} ${badge.text}`}
                              >
                                {badge.label}
                              </span>
                              <span className="text-xs text-slate-300 font-semibold truncate">
                                {club?.name}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-col gap-1 items-start text-xs sm:text-[13px] font-mono font-bold pt-0.5">
                            <span className="text-emerald-400">
                              Cotă: {formatCurrency(player.marketValue)}
                            </span>
                            <span className="text-sky-300">
                              Medie: {avgPoints} pts
                            </span>
                            <span className="text-amber-400">
                              Puncte: {totalPoints} pts
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Main Dual KPI: Oferta Curentă & Clauză Minimă Cerută */}
                      <div className="grid grid-cols-2 gap-2.5 p-3 bg-slate-950/80 rounded-2xl border border-slate-800">
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                            Oferta Curentă
                          </span>
                          <span className="text-base font-black font-mono text-amber-400 block mt-0.5">
                            {formatFullCurrency(item.currentBid)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                            Clauză Transfer Instant (€)
                          </span>
                          <span className="text-base font-black font-mono text-emerald-400 block mt-0.5">
                            {formatFullCurrency(item.minAskingPrice ?? item.currentBid)}
                          </span>
                          <span className="text-[10px] text-emerald-300 block mt-0.5">
                            Transfer instant la această sumă
                          </span>
                        </div>
                      </div>

                      {/* Offers List Received with Compact Icon-Only Accept & Refuse Buttons */}
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between text-xs text-slate-300 font-bold">
                          <span>Oferte Primite ({offers.length}):</span>
                        </div>

                        {offers.length === 0 ? (
                          <div className="p-3 bg-slate-950/40 rounded-xl text-center text-xs text-slate-400 border border-slate-800">
                            Nu ai primit încă oferte suplimentare. Ai garantată oferta ligii de {formatCurrency(item.leagueBaseOffer)}.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {offers.map((offer) => {
                              const isLeagueOffer =
                                offer.bidderId === 'superliga_lpf' || offer.id === 'superliga_lpf';
                              return (
                                <div
                                  key={offer.id}
                                  className="flex items-center justify-between gap-2 p-2.5 bg-slate-800/60 border border-slate-700/60 rounded-2xl text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-mono font-bold text-amber-400 text-sm">
                                        {formatFullCurrency(offer.amount)}
                                      </span>
                                      {!item.isLeagueListing &&
                                        item.minAskingPrice !== null &&
                                        offer.amount >= item.minAskingPrice && (
                                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold text-[9px]">
                                          Clauză depășită!
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[10px] text-slate-400 block mt-0.5 truncate">
                                      {offer.bidderName || 'Ofertă primită de la manager'} · {offer.time}
                                    </span>
                                  </div>

                                  {/* Right Side: Compact Icon-Only Accept (✓) & Refuse (✕) */}
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleAcceptOffer(item.id, offer.id)}
                                      className="w-9 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shadow-md shadow-emerald-500/20 transition-all active:scale-95"
                                      title="Acceptă oferta"
                                      aria-label="Acceptă oferta"
                                    >
                                      <Check className="w-4 h-4 stroke-[3]" />
                                    </button>

                                    <button
                                      type="button"
                                      disabled={isLeagueOffer}
                                      onClick={() => {
                                        if (!isLeagueOffer) {
                                          void handleRefuseOffer(item.id, offer.id);
                                        }
                                      }}
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-colors ${
                                        isLeagueOffer
                                          ? 'bg-slate-800/60 text-slate-600 border-slate-700/50 cursor-not-allowed opacity-60'
                                          : 'bg-rose-500/15 hover:bg-rose-500/30 text-rose-400 border-rose-500/40 active:scale-95'
                                      }`}
                                      title={isLeagueOffer ? 'Oferta ligii este garantată' : 'Respinge oferta'}
                                      aria-label={isLeagueOffer ? 'Oferta ligii este garantată' : 'Respinge oferta'}
                                    >
                                      <X className="w-4 h-4 stroke-[2.5]" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Jucători Disponibili din Lot pentru Vânzare */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-indigo-400" />
                <span>Fotbaliști Disponibili în Lotul Tău ({myPlayers.length})</span>
              </h3>
            </div>

            <div className="space-y-2">
              {myPlayers.map((player) => {
                const club = resolveClub(player.clubId);
                const badge = getPositionBadge(player.position);
                const isAlreadyListed = myListings.some((l) => l.playerId === player.id);

                return (
                  <div
                    key={player.id}
                    className="p-3 bg-slate-900 border border-slate-800 rounded-2xl flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={getPlayerDisplayAvatar(player, user.membership)}
                        alt={player.name}
                        className="w-10 h-10 rounded-xl object-cover border border-slate-700 bg-slate-950 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[9px] font-bold px-1 py-0.2 rounded border ${badge.bg} ${badge.text}`}>
                            {badge.label}
                          </span>
                          <span className="text-xs font-bold text-white truncate">{player.name}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 block truncate">
                          {club?.shortName} · Cotă de piață: {formatCurrency(player.marketValue)}
                        </span>
                      </div>
                    </div>

                    {isAlreadyListed ? (
                      <span className="px-2.5 py-1 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold shrink-0">
                        Listat pe Piață ✓
                      </span>
                    ) : (
                      <button
                        onClick={() => {
                          if (squadCount <= 11) {
                            setActionMessage({
                              text: 'Lot minim atins! Lotul tău nu poate scădea sub 11 jucători conform regulamentului.',
                              type: 'error',
                            });
                            return;
                          }
                          if (player.position === 'GK' && gkCount <= 1) {
                            setActionMessage({
                              text: 'Nu poți vinde singurul portar din lot! Regulamentul impune cel puțin 1 portar în echipă.',
                              type: 'error',
                            });
                            return;
                          }
                          setSellingPlayerId(player.id);
                          setMinAskingPrice(Math.round(player.marketValue * 1.25));
                          setShowCreateListingModal(true);
                        }}
                        className="py-1.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition-colors shrink-0 shadow-sm"
                      >
                        Scoate la Vânzare
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Istoric Tranzacții */}
          <div className="space-y-3 pt-3 border-t border-slate-800">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <History className="w-4 h-4 text-emerald-400" />
                <span>Istoric Tranzacții Efectuate ({transactions.length})</span>
              </h3>
            </div>

            <div className="space-y-2">
              {transactions.slice(0, 6).map((tx) => (
                <div
                  key={tx.id}
                  className="p-3 bg-slate-900 border border-slate-800 rounded-2xl flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[9px] font-bold px-1.5 py-0.2 rounded uppercase ${
                          tx.type === 'buy'
                            ? 'bg-rose-500/20 text-rose-300'
                            : tx.type === 'sell'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {tx.type === 'buy' ? 'CUMPĂRAT' : tx.type === 'sell' ? 'VÂNDUT' : 'RECOMPENSĂ'}
                      </span>
                      <span className="font-bold text-white">{tx.playerName || tx.description}</span>
                    </div>
                    <span className="text-[10px] text-slate-400 block mt-0.5">
                      {tx.description} · {tx.date}
                    </span>
                  </div>

                  <span
                    className={`font-mono font-bold text-sm ${
                      tx.type === 'buy' ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {tx.type === 'buy' ? '-' : '+'}
                    {formatFullCurrency(tx.amount)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: SHORTLIST (Jucători urmăriți + status activ pe piață)              */}
      {/* ========================================================================= */}
      {activeMainTab === 'shortlist' && (
        <div className="space-y-3">
          {shortlistPlayers.length === 0 ? (
            <div className="p-8 bg-slate-900/70 border border-slate-800 rounded-3xl text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
                <Star className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-white">Shortlist gol</h3>
              <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                Nu ai niciun jucător în Shortlist. Deschide profilul oricărui jucător și apasă pe ⭐ pentru a-l urmări.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {shortlistPlayers.map((p) => {
                const club =
                  clubs.find((c) => c.id === p.clubId) ||
                  SUPERLIGA_CLUBS.find((c) => c.id === p.clubId);
                const posBadge = getPositionBadge(p.position);
                const matchesPlayed =
                  typeof p.matchesPlayed === 'number'
                    ? p.matchesPlayed
                    : typeof p.stats?.matches === 'number'
                    ? p.stats.matches
                    : (Array.isArray(p.matchHistory) ? p.matchHistory.length : 0) +
                      (p.lastMatchDetails ? 1 : 0);
                const avgPts = matchesPlayed > 0 ? ((p.pointsTotal || 0) / matchesPlayed).toFixed(1) : '0.0';
                const activeListing = buyableMarketItems.find((item) => item.playerId === p.id);

                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPlayerForDetail(p)}
                    className={`p-3.5 bg-slate-900 border rounded-3xl shadow-md space-y-2.5 cursor-pointer transition-colors ${
                      activeListing
                        ? 'border-emerald-500/50 hover:border-emerald-400/70'
                        : 'border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <img
                          src={getPlayerDisplayAvatar(p, user.membership)}
                          alt={p.name}
                          className="w-12 h-12 rounded-2xl object-cover border border-slate-700 shrink-0 bg-slate-950"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(p.name)}&background=0f172a&color=05df72&bold=true`;
                          }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10px] font-black uppercase px-1.5 py-0.5 rounded-md border ${posBadge.bg} ${posBadge.text}`}
                            >
                              {posBadge.label}
                            </span>
                            {activeListing && (
                              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                Pe Piață Acum
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-extrabold text-white truncate mt-0.5">
                            {p.name}
                          </h4>
                          <span className="text-[11px] text-slate-400 block truncate">
                            {club?.name || club?.shortName || p.clubId}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <span className="text-xs sm:text-sm font-mono font-black text-emerald-400 block">
                            {formatCurrency(p.marketValue)}
                          </span>
                          <span className="text-[10px] font-mono text-slate-300 block">
                            {p.pointsTotal || 0} pts · Med {avgPts}p
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleShortlistPlayer(p.id);
                          }}
                          className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-400 hover:bg-amber-500/25 flex items-center justify-center transition-colors cursor-pointer"
                          title="Scoate din Shortlist"
                          aria-label="Scoate din Shortlist"
                        >
                          <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                        </button>
                      </div>
                    </div>

                    {activeListing && (
                      <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-emerald-300 font-semibold">
                          Disponibil la transfer ({formatCurrency(activeListing.leagueBaseOffer || activeListing.currentBid)})
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSearchQuery(p.name);
                            setSelectedPosition('ALL');
                            setSelectedClub('ALL');
                            setListingTypeFilter('ALL');
                            setActiveMainTab('buy');
                          }}
                          className="py-1.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[11px] flex items-center gap-1 shadow-sm transition-all cursor-pointer"
                        >
                          <span>Vezi pe piață</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* Modal: Scoate jucător la vânzare (FĂRĂ DURATĂ LISTARE)                     */}
      {/* ========================================================================= */}
      {showCreateListingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-5 text-slate-100 shadow-2xl">
            <h3 className="text-base font-bold text-white mb-1 flex items-center gap-2">
              <Tag className="w-4 h-4 text-indigo-400" /> Scoate Jucător la Vânzare
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Jucătorul rămâne listat permanent pe piață până îl scoți tu sau accepți o ofertă. Primești automat oferta garantată de la ligă.
            </p>

            <form onSubmit={handleLaunchMemberListing} className="space-y-3.5 text-xs">
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Selectează Jucătorul din Lot</label>
                <select
                  value={sellingPlayerId}
                  onChange={(e) => {
                    setSellingPlayerId(e.target.value);
                    const p = myPlayers.find((pl) => pl.id === e.target.value);
                    if (p) {
                      setMinAskingPrice(Math.round(p.marketValue * 1.25));
                    }
                  }}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white focus:outline-none"
                >
                  {myPlayers.map((p) => {
                    const isAlreadyListed = myListings.some((item) => item.playerId === p.id);
                    return (
                      <option key={p.id} value={p.id} disabled={isAlreadyListed}>
                        {p.name} ({p.position}) - Cotă: {formatCurrency(p.marketValue)}{isAlreadyListed ? ' [DEJA PE PIAȚĂ]' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-slate-300 font-semibold text-xs">
                    Clauză Transfer Instant (€)
                  </label>
                  <span className="text-emerald-400 font-mono font-bold text-xs bg-emerald-950/60 border border-emerald-500/40 px-2 py-0.5 rounded-lg">
                    {formatFullCurrency(minAskingPrice)}
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={minAskingPrice ? minAskingPrice.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''}
                    onChange={(e) => {
                      const digitsOnly = e.target.value.replace(/\D/g, '');
                      setMinAskingPrice(digitsOnly ? parseInt(digitsOnly, 10) : 0);
                    }}
                    placeholder="ex: 1.500.000"
                    className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-mono text-base font-bold focus:border-emerald-500 focus:outline-none"
                    required
                  />
                  <span className="absolute right-3 top-2.5 text-xs text-slate-400 font-bold">EUR</span>
                </div>
                <span className="text-[10px] text-emerald-400 mt-1 block">
                  Dacă un manager oferă această sumă ({formatFullCurrency(minAskingPrice)}), transferul se activează instant!
                </span>
              </div>

              <div className="p-3 bg-slate-800/60 rounded-xl border border-slate-700/60 text-[11px] text-slate-300 space-y-1">
                <span className="font-semibold text-white block">Durată Listare:</span>
                <p className="text-slate-400">
                  Permanentă. Jucătorul rămâne pe piață până îl retragi sau accepți o ofertă de la manageri.
                </p>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateListingModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold transition-colors"
                >
                  Anulează
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingListing}
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold shadow-lg shadow-indigo-600/30 transition-all active:scale-95 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSubmittingListing && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
                  <span>Publică pe Piață</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Overdraft Warning Confirmation Pop-up */}
      {overdraftPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-slate-900 border-2 border-amber-500/50 rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400 shrink-0">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black uppercase tracking-tight text-white">
                  Avertisment: Vei intra pe minus!
                </h3>
                <span className="text-xs text-amber-300 font-bold">
                  Fonduri insuficiente în bugetul direct
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span>Jucător vizat:</span>
                <b className="text-white uppercase font-bold">{overdraftPrompt.playerName}</b>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Sumă ofertată:</span>
                <b className="text-emerald-400 font-mono font-bold">{formatCurrency(overdraftPrompt.offerAmount)}</b>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Bugetul tău curent:</span>
                <b className="text-slate-200 font-mono">{formatCurrency(overdraftPrompt.currentBudget)}</b>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-800 text-slate-300">
                <span>Sold rezultat (pe minus):</span>
                <b className="text-rose-400 font-mono font-black text-sm">{formatCurrency(overdraftPrompt.resultingBudget)}</b>
              </div>
              <div className="flex items-center justify-between text-slate-400 text-[11px]">
                <span>Limită maximă permisă (-30% din lot):</span>
                <span className="font-mono text-amber-300">{formatCurrency(overdraftPrompt.maxLimit)}</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1.5 leading-relaxed">
              <div className="flex items-center gap-1.5 font-black uppercase text-[11px] text-amber-300">
                <span>⚠️ Regulă Oficială SuperManager</span>
              </div>
              <p>
                Poți intra în minus până la maximum 30% din valoarea lotului tău ({formatCurrency(overdraftPrompt.maxLimit)}).
              </p>
              <p className="font-bold text-white">
                Trebuie să fii pe plus înainte să înceapă etapa în realitate, când se salvează echipa pentru LIVE! Dacă te prinde începutul etapei în minus, NU primești puncte în clasament în etapa respectivă.
              </p>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setOverdraftPrompt(null)}
                className="flex-1 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-extrabold uppercase text-xs transition-colors"
              >
                Renunță
              </button>
              <button
                type="button"
                onClick={() => {
                  const targetItemId = overdraftPrompt.itemId;
                  setOverdraftPrompt(null);
                  handleBidSubmit(targetItemId, true);
                }}
                className="flex-1 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black uppercase tracking-wider text-xs shadow-lg shadow-amber-500/20 active:scale-95 transition-all text-center"
              >
                Confirmă pe Minus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Overdraft Block Modal (Exceeded 30% Squad Value Limit) */}
      {overdraftBlockMessage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-slate-900 border-2 border-rose-500/60 rounded-3xl p-5 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-rose-500/20 text-rose-400 shrink-0">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black uppercase tracking-tight text-white">
                  Limită Overdraft Depășită
                </h3>
                <span className="text-xs text-rose-300 font-bold">
                  Maxim 30% din valoarea lotului permis în minus
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 whitespace-pre-line leading-relaxed">
              {overdraftBlockMessage}
            </div>

            <button
              onClick={() => {
                setOverdraftBlockMessage(null);
                setActiveMainTab('sell');
              }}
              className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-black uppercase tracking-wider text-xs shadow-lg shadow-rose-600/30 transition-all active:scale-95 text-center"
            >
              Închide și Vinde Jucători
            </button>
          </div>
        </div>
      )}

      {/* Squad Full Info Pop-up Modal (16/16 Limit Reached) */}
      {showSquadFullModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-slate-900 border-2 border-amber-500/60 rounded-3xl p-6 shadow-2xl space-y-4 text-center relative">
            <button
              onClick={() => setShowSquadFullModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
              aria-label="Închide"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 flex items-center justify-center mx-auto text-amber-400 shadow-inner">
              <Users className="w-8 h-8" />
            </div>

            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-mono font-bold uppercase mb-2">
                <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                <span>Capacitate Maximă Atinsă</span>
              </div>
              <h3 className="text-base font-black uppercase tracking-tight text-white">
                Lot Complet: 16/16 Jucători
              </h3>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Nu poți face ofertă pentru acest fotbalist deoarece lotul clubului tău este deja la capacitate maximă (<b className="text-white">16/16 jucători</b>).
            </p>

            <div className="p-3.5 bg-slate-950/80 border border-slate-800 rounded-2xl text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Titulari pe teren (Primul 11):</span>
                <span className="font-mono font-bold text-white">11 / 11</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Jucători pe banca de rezerve:</span>
                <span className="font-mono font-bold text-white">5 / 5</span>
              </div>
              <div className="border-t border-slate-800 pt-2 flex items-center justify-between text-xs font-bold">
                <span className="text-amber-400">Total Lot SuperManager:</span>
                <span className="font-mono text-amber-400">16 / 16 (100% Plin)</span>
              </div>
            </div>

            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-[11px] text-amber-200 text-left flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Conform regulamentului oficial, numărul maxim admis este de 16 jucători. Pentru a putea cumpăra sau licita, trebuie mai întâi să vinzi un jucător din lot.
              </span>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                onClick={() => {
                  setShowSquadFullModal(false);
                  setActiveMainTab('sell');
                }}
                className="flex-1 py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black uppercase text-xs tracking-wider shadow-lg shadow-emerald-500/20 active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                <Tag className="w-4 h-4" />
                <span>Mergi la Vânzare Jucători</span>
              </button>

              <button
                onClick={() => setShowSquadFullModal(false)}
                className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs active:scale-95 transition-all"
              >
                Am înțeles
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Player Detail Modal */}
      {selectedPlayerForDetail && (
        <PlayerDetailModal
          player={selectedPlayerForDetail}
          onClose={() => setSelectedPlayerForDetail(null)}
          onOpenAuction={(p) => {
            setSellingPlayerId(p.id);
            setMinAskingPrice(Math.round(p.marketValue * 1.25));
            setShowCreateListingModal(true);
          }}
        />
      )}
    </div>
  );
};
