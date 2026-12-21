import React, { useState, useRef, useEffect } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { Player, MatchHistoryItem } from '../../types/football';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { formatCurrency, getPositionBadge } from '../../utils/scoringEngine';
import { useFantasy } from '../../context/FantasyContext';
import { getPlayerDisplayAvatar } from '../../utils/playerAvatar';
import { db } from '../../services/firebase/app';
import {
  X,
  ChevronLeft,
  Flame,
  Award,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Tag,
  Star,
} from 'lucide-react';

interface PlayerDetailModalProps {
  player: Player | null;
  onClose: () => void;
  onOpenAuction?: (player: Player) => void;
  zIndexClass?: string;
}

interface FormMatchBar {
  label: string;
  points?: number;
  opponent: string;
  opponentShort?: string;
  minutes?: number;
  goals?: number;
  assists?: number;
  ownGoals?: number;
  isUpcoming?: boolean;
  tooltip?: string;
}

const SoccerBallIcon: React.FC<{ variant: 'goal' | 'ownGoal' }> = ({ variant }) => {
  const strokeColor = variant === 'ownGoal' ? '#ef4444' : '#facc15';
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="w-4 h-4 sm:w-[19px] sm:h-[19px] shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" stroke={strokeColor} strokeWidth="1.65" />
      <polygon
        points="12,7.8 16,10.7 14.5,15.4 9.5,15.4 8,10.7"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path
        d="M12 7.8V2.5M16 10.7L21 9.1M14.5 15.4L17.6 19.7M9.5 15.4L6.4 19.7M8 10.7L3 9.1"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
};

const FootballBootIcon: React.FC = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    className="w-4 h-4 sm:w-[19px] sm:h-[19px] shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
    aria-hidden="true"
  >
    <path
      d="M4.2 6.2C4.2 5.4 4.8 4.8 5.6 4.8H8.8C9.5 4.8 10.1 5.2 10.3 5.9L11.2 8.7C11.9 10.7 13.5 11.9 15.7 12.2L19.4 12.8C20.9 13 22 14.2 22 15.7C22 16.9 21 17.8 19.8 17.8H4.9C4.4 17.8 4.2 17.4 4.2 16.9V6.2Z"
      fill="#facc15"
      stroke="#0f172a"
      strokeWidth="1.15"
      strokeLinejoin="round"
    />
    <path
      d="M12.3 10.4L14.1 9.8M13.6 11.6L15.3 11"
      stroke="#0f172a"
      strokeWidth="1.1"
      strokeLinecap="round"
    />
    <rect x="4.8" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="9.6" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="14.4" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="18.8" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
  </svg>
);

const RecentFormBarChart: React.FC<{ matches: FormMatchBar[]; maxPersonalPoints: number }> = ({
  matches,
  maxPersonalPoints,
}) => {
  if (!matches || matches.length === 0) return null;

  const safeMax = Math.max(1, maxPersonalPoints);

  return (
    <div className="p-3.5 bg-slate-900/90 rounded-2xl border border-slate-800 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
          Forma Recentă
        </span>
        <span className="text-[10px] text-slate-400 font-mono">
          Evoluție Puncte
        </span>
      </div>

      <div className="flex items-end justify-between gap-1 sm:gap-1.5 pt-2 pb-1 px-1 border-b border-slate-800">
        {matches.map((m, idx) => {
          if (m.isUpcoming) {
            return (
              <div key={idx} className="flex-1 min-w-0 flex flex-col items-center gap-1 group">
                <span className="text-[10px] font-mono font-bold text-slate-500">—</span>

                <div className="w-full h-40 sm:h-44 flex items-end justify-center border-b border-slate-700/70">
                  <div
                    className="h-[3px] w-full max-w-[28px] rounded-full bg-slate-600/80 border border-dashed border-slate-500/60"
                    title={m.tooltip || `vs ${m.opponent}`}
                  />
                </div>

                <span className="text-[10px] font-mono font-medium text-slate-400 tracking-tight leading-none mt-0.5">
                  {m.label}
                </span>
                <span className="text-[9px] font-mono text-slate-400 leading-none truncate max-w-full">
                  {m.opponentShort || m.opponent}
                </span>
              </div>
            );
          }

          const pts = m.points ?? 0;
          const isNegative = pts < 0;
          const isZero = pts === 0;
          const heightPct =
            isNegative || isZero
              ? 0
              : Math.max(8, Math.min(100, Math.round((pts / safeMax) * 100)));

          const textColor = isNegative
            ? 'text-orange-600'
            : pts < 25
            ? 'text-yellow-400'
            : pts < 100
            ? 'text-white'
            : pts < 150
            ? 'text-green-500'
            : 'text-[#39ff14]';

          const barClass = isNegative
            ? 'bg-rose-500 rounded-b-sm shadow-rose-500/20'
            : isZero
            ? 'bg-slate-600 rounded-t-sm'
            : pts < 25
            ? 'bg-yellow-400 rounded-t-lg shadow-yellow-400/20'
            : pts < 100
            ? 'bg-white rounded-t-lg shadow-white/15'
            : pts < 150
            ? 'bg-green-500 rounded-t-lg shadow-green-500/20'
            : 'bg-[#39ff14] rounded-t-lg shadow-[0_0_8px_rgba(57,255,20,0.65)]';

          const barStyle: React.CSSProperties = isNegative
            ? { height: '5px' }
            : isZero
            ? { height: '4px' }
            : { height: `${heightPct}%` };

          const goalsCount = Math.max(0, Math.round(m.goals || 0));
          const ownGoalsCount = Math.max(0, Math.round(m.ownGoals || 0));
          const assistsCount = Math.max(0, Math.round(m.assists || 0));
          const hasBarIcons = goalsCount > 0 || ownGoalsCount > 0 || assistsCount > 0;
          const tooltipStats: string[] = [];
          if (goalsCount > 0) tooltipStats.push(`${goalsCount} ${goalsCount === 1 ? 'gol' : 'goluri'}`);
          if (assistsCount > 0) tooltipStats.push(`${assistsCount} ${assistsCount === 1 ? 'assist' : 'assisturi'}`);
          if (ownGoalsCount > 0) tooltipStats.push(`${ownGoalsCount} ${ownGoalsCount === 1 ? 'autogol' : 'autogoluri'}`);
          const barTooltip = `vs ${m.opponent} (${m.minutes ?? 0}')${tooltipStats.length > 0 ? ` · ${tooltipStats.join(', ')}` : ''}`;

          return (
            <div key={idx} className="flex-1 min-w-0 flex flex-col items-center gap-1 group">
              <span className={`text-[10px] font-mono font-black tabular-nums ${textColor}`}>
                {pts > 0 ? `+${pts}` : pts}
              </span>

              <div className="w-full h-40 sm:h-44 flex items-end justify-center border-b border-slate-700/70">
                <div
                  style={barStyle}
                  className={`relative overflow-visible w-full max-w-[28px] transition-all duration-300 shadow-sm ${barClass}`}
                  title={barTooltip}
                >
                  {hasBarIcons && (
                    <div className="absolute bottom-1 left-1/2 -translate-x-1/2 flex flex-col-reverse items-center gap-0.5 pointer-events-none z-10">
                      {Array.from({ length: goalsCount }).map((_, gIdx) => (
                        <SoccerBallIcon key={`g-${gIdx}`} variant="goal" />
                      ))}
                      {Array.from({ length: ownGoalsCount }).map((_, ogIdx) => (
                        <SoccerBallIcon key={`og-${ogIdx}`} variant="ownGoal" />
                      ))}
                      {Array.from({ length: assistsCount }).map((_, aIdx) => (
                        <FootballBootIcon key={`a-${aIdx}`} />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <span className="text-[10px] font-mono font-medium text-slate-400 tracking-tight leading-none mt-0.5">
                {m.label}
              </span>
              <span className="text-[9px] font-mono text-slate-500 leading-none">
                {Math.max(0, Math.round(m.minutes || 0))}&apos;
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const PlayerDetailModal: React.FC<PlayerDetailModalProps> = ({
  player,
  onClose,
  onOpenAuction,
  zIndexClass = 'z-50',
}) => {
  const {
    user,
    squad,
    clubs,
    fixtures,
    upcomingSchedule,
    transactions,
    setCaptain,
    squadCount,
    gkCount,
    shortlistPlayerIds,
    toggleShortlistPlayer,
  } = useFantasy();
  const resolveClub = (clubId?: string) =>
    clubId ? clubs.find((c) => c.id === clubId) || SUPERLIGA_CLUBS.find((c) => c.id === clubId) : undefined;

  const isStarter = Boolean(player && Object.values(squad.startingSlots).includes(player.id));
  const isBench = Boolean(player && squad.benchPlayerIds.includes(player.id));
  const isOwned = isStarter || isBench;

  const [purchasePrice, setPurchasePrice] = useState<number | null>(null);

  useEffect(() => {
    if (!player?.id || !isOwned) {
      setPurchasePrice(null);
      return;
    }

    const resolveFallbackTransactionPrice = (): number | null => {
      const matchingTx = transactions
        .filter(
          (tx) =>
            tx.playerId === player.id &&
            (tx.type === 'buy' || tx.type === 'auction_win' || tx.type === 'clause_triggered') &&
            Math.abs(Number(tx.amount)) > 0
        )
        .sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));

      if (matchingTx.length === 0) return null;
      return Math.round(Math.abs(Number(matchingTx[0].amount)));
    };

    const leagueId = user.leagueId;
    if (!leagueId) {
      setPurchasePrice(resolveFallbackTransactionPrice());
      return;
    }

    let cancelled = false;
    setPurchasePrice(null);

    void (async () => {
      try {
        const ownedSnap = await getDoc(doc(db, 'leagues', leagueId, 'owned_players', player.id));
        if (cancelled) return;
        const rawOwnedPrice = ownedSnap.exists() ? Number(ownedSnap.data()?.purchasePrice) : 0;
        if (Number.isFinite(rawOwnedPrice) && rawOwnedPrice > 0) {
          setPurchasePrice(Math.round(rawOwnedPrice));
          return;
        }
      } catch {
        // Fallback pe tranzacțiile locale dacă citirea one-shot eșuează
      }
      if (!cancelled) {
        setPurchasePrice(resolveFallbackTransactionPrice());
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [player?.id, isOwned, user.leagueId, transactions]);

  // Mobile swipe-back gesture state
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const isSwipingHorizontalRef = useRef<boolean | null>(null);
  const modalContainerRef = useRef<HTMLDivElement>(null);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!player) return null;

  const club = resolveClub(player.clubId);
  const posBadge = getPositionBadge(player.position);

  const isCaptain = squad.captainPlayerId === player.id;

  const valueDiff = player.marketValue - player.previousMarketValue;
  const purchaseProfit =
    isOwned && purchasePrice !== null && purchasePrice > 0
      ? player.marketValue - purchasePrice
      : null;

  // Istoricul meciurilor reale (fără niciun meci inventat)
  const allPastMatches: MatchHistoryItem[] = Array.isArray(player.matchHistory)
    ? player.matchHistory
    : [];

  const realRecordedMatchesCount = allPastMatches.length + (player.lastMatchDetails ? 1 : 0);
  const playedCount =
    typeof player.matchesPlayed === 'number'
      ? player.matchesPlayed
      : typeof player.stats?.matches === 'number'
      ? player.stats.matches
      : realRecordedMatchesCount;

  const totalPointsDisplay = player.pointsTotal || 0;
  const recordedMatchesPoints =
    allPastMatches.reduce((acc, m) => acc + (m.points || 0), 0) +
    (player.lastMatchDetails ? player.lastMatchDetails.points || 0 : 0);

  // Medie puncte pe etapă: calculată exclusiv din date reale
  const averageMatchdayPoints =
    playedCount > 0
      ? Math.round(
          (typeof player.pointsTotal === 'number' ? player.pointsTotal : recordedMatchesPoints) /
            playedCount
        )
      : realRecordedMatchesCount > 0
      ? Math.round(recordedMatchesPoints / realRecordedMatchesCount)
      : 0;

  // Forma recentă pentru graficul cu bare (exclusiv din meciuri reale)
  const formMatches: FormMatchBar[] = [];
  const lastGw = player.lastMatchDetails?.gameweek;
  if (player.lastMatchDetails) {
    const opp = resolveClub(player.lastMatchDetails?.opponentClubId);
    formMatches.push({
      label: `E${player.lastMatchDetails.gameweek}`,
      points: player.lastMatchDetails.points,
      opponent: opp?.name || String(player.lastMatchDetails.opponentClubId),
      minutes: player.lastMatchDetails.minutesPlayed,
      goals: Number(player.lastMatchDetails.detailedStats?.goals || 0),
      assists: Number(player.lastMatchDetails.detailedStats?.assists || 0),
      ownGoals: Number(player.lastMatchDetails.detailedStats?.ownGoals || 0),
    });
  }

  allPastMatches
    .filter((m) => lastGw === undefined || m.matchday !== lastGw)
    .slice(0, 5 - formMatches.length)
    .forEach((m) => {
      const opp = resolveClub(m.opponentClubId);
      formMatches.push({
        label: `E${m.matchday}`,
        points: m.points,
        opponent: opp?.name || m.opponentClubId,
        minutes: m.minutesPlayed,
        goals: Number(m.goals || 0),
        assists: Number(m.assists || 0),
        ownGoals: Number(m.ownGoals || 0),
      });
    });

  formMatches.reverse();

  // Următoarele 3 meciuri neîncepute ale clubului (pentru graficul „Forma Recentă”)
  const playedRoundsSet = new Set<number>();
  if (typeof lastGw === 'number') playedRoundsSet.add(lastGw);
  allPastMatches.forEach((m) => {
    if (typeof m.matchday === 'number') playedRoundsSet.add(m.matchday);
  });

  const scheduleSource =
    upcomingSchedule.length > 0
      ? upcomingSchedule
      : fixtures
          .filter((f) => !f.isFinished && !f.isLive && !f.isPostponed && !f.isRescheduled)
          .map((f) => ({
            fixtureId: String(f.id),
            round: Number(f.round) || 0,
            homeClubId: f.homeClubId,
            awayClubId: f.awayClubId,
            homeClubShort: f.homeClubShort || f.homeClubId.toUpperCase(),
            awayClubShort: f.awayClubShort || f.awayClubId.toUpperCase(),
            kickoffTimestamp: Number(f.kickoffTimestamp) || 0,
          }));

  const upcomingFormBars: FormMatchBar[] = scheduleSource
    .filter(
      (m) =>
        (m.homeClubId === player.clubId || m.awayClubId === player.clubId) &&
        !playedRoundsSet.has(m.round)
    )
    .sort((a, b) => {
      const ka = a.kickoffTimestamp > 0 ? a.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
      const kb = b.kickoffTimestamp > 0 ? b.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
      if (ka !== kb) return ka - kb;
      return (a.round || 0) - (b.round || 0);
    })
    .slice(0, 3)
    .map((m) => {
      const isHome = m.homeClubId === player.clubId;
      const oppClubId = isHome ? m.awayClubId : m.homeClubId;
      const oppClub = resolveClub(oppClubId);
      const rawShort = isHome ? m.awayClubShort : m.homeClubShort;
      const oppShort = rawShort || oppClub?.shortName || oppClubId.toUpperCase();
      const oppName = oppClub?.name || oppShort;
      return {
        label: m.round > 0 ? `E${m.round}` : 'Viit.',
        opponent: oppName,
        opponentShort: oppShort,
        isUpcoming: true,
        tooltip: m.round > 0 ? `Etapa ${m.round} · vs ${oppName}` : `vs ${oppName}`,
      };
    });

  const combinedFormMatches: FormMatchBar[] = [...formMatches, ...upcomingFormBars];

  // Maxim personal din toate meciurile reale ale jucătorului
  const allRealPoints: number[] = [];
  if (player.lastMatchDetails) {
    allRealPoints.push(player.lastMatchDetails.points || 0);
  }
  allPastMatches
    .filter((m) => lastGw === undefined || m.matchday !== lastGw)
    .forEach((m) => allRealPoints.push(m.points || 0));
  const playerMaxPoints = Math.max(1, ...allRealPoints.filter((p) => p > 0));

  // Native Mobile Swipe-to-Back Handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
    isSwipingHorizontalRef.current = null;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    const diffX = currentX - touchStartXRef.current;
    const diffY = currentY - touchStartYRef.current;

    // Detect if movement is predominantly horizontal swipe right
    if (isSwipingHorizontalRef.current === null) {
      if (Math.abs(diffX) > 8 || Math.abs(diffY) > 8) {
        isSwipingHorizontalRef.current = diffX > 0 && Math.abs(diffX) > Math.abs(diffY);
      }
    }

    if (isSwipingHorizontalRef.current && diffX > 0) {
      setDragX(diffX);
    }
  };

  const handleTouchEnd = () => {
    if (dragX > 75) {
      // Swiped far enough: trigger mobile pop transition
      setIsExiting(true);
      setTimeout(() => {
        onClose();
      }, 160);
    } else {
      setDragX(0);
    }
    setIsDragging(false);
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    isSwipingHorizontalRef.current = null;
  };

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md transition-opacity duration-200`}
      style={{
        opacity: isExiting ? 0 : Math.max(0.3, 1 - dragX / 350),
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Modal / Screen Container with Mobile Swipe Animation */}
      <div
        ref={modalContainerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative w-full h-full sm:h-auto sm:max-w-md sm:max-h-[92vh] bg-slate-900 border-0 sm:border sm:border-slate-800 sm:rounded-3xl shadow-2xl text-slate-100 flex flex-col overflow-hidden will-change-transform"
        style={{
          transform: isExiting ? 'translateX(100%)' : `translateX(${dragX}px)`,
          transition: isDragging ? 'none' : 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Subtle Swipe-back Affordance Indicator on Left Edge */}
        <div className="absolute left-1 top-1/2 -translate-y-1/2 z-30 pointer-events-none hidden sm:flex flex-col items-center opacity-30 hover:opacity-75 transition-opacity">
          <div className="w-1 h-12 rounded-full bg-emerald-400/60" />
        </div>

        {/* Native Mobile Top Bar Navigation */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-800 bg-slate-900/95 backdrop-blur-md flex items-center justify-between z-20">
          <button
            onClick={onClose}
            className="flex items-center gap-1 text-xs font-bold text-emerald-400 hover:text-emerald-300 py-1.5 px-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-800 active:scale-95 transition-all"
            aria-label="Reveniți la ecranul precedent"
          >
            <ChevronLeft className="w-4 h-4 stroke-[2.5]" />
            <span>Înapoi</span>
          </button>

          <span className="text-xs font-bold uppercase tracking-wider text-slate-300 truncate max-w-[170px]">
            Profil Jucător
          </span>

          <div className="flex items-center gap-1.5">
            {(() => {
              const isShortlisted = shortlistPlayerIds.includes(player.id);
              return (
                <button
                  type="button"
                  onClick={() => {
                    void toggleShortlistPlayer(player.id);
                  }}
                  className={`w-8 h-8 flex items-center justify-center rounded-xl border active:scale-95 transition-all cursor-pointer ${
                    isShortlisted
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-400 hover:bg-amber-500/25'
                      : 'bg-slate-800/80 border-slate-700/60 text-slate-400 hover:text-amber-300 hover:bg-slate-800'
                  }`}
                  aria-label={isShortlisted ? 'Scoate din Shortlist' : 'Adaugă în Shortlist'}
                  title={isShortlisted ? 'Scoate din Shortlist' : 'Adaugă în Shortlist'}
                >
                  <Star className={`w-4 h-4 ${isShortlisted ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
              );
            })()}

            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-300 active:scale-95 transition-colors"
              aria-label="Închide"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Profile Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 overscroll-contain">
          {/* Showcase Player Avatar (50% din lățimea modalului) & Info Header */}
          <div className="flex flex-col items-center text-center pb-4 border-b border-slate-800/80 space-y-3">
            {/* Compact Showcase Photo */}
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 aspect-square mx-auto shrink-0">
              <img
                src={getPlayerDisplayAvatar(player, user.membership)}
                alt={player.name}
                className="w-full h-full rounded-2xl object-cover border-2 border-slate-700/90 shadow-xl bg-slate-950"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(player.name)}&background=0f172a&color=05df72&bold=true`;
                }}
              />
              {isCaptain && (
                <span
                  title="Căpitan Activ (x2 puncte)"
                  className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-amber-400 text-slate-950 font-black text-[11px] flex items-center justify-center shadow-lg ring-2 ring-amber-200"
                >
                  C
                </span>
              )}
            </div>

            {/* Position, Club, Name & Details */}
            <div className="w-full flex flex-col items-center">
              <div className="inline-flex items-center justify-center gap-2 flex-wrap">
                <span className={`inline-flex items-center px-2.5 py-1 rounded-xl text-xs font-black uppercase tracking-wider border ${posBadge.bg} ${posBadge.text}`}>
                  {posBadge.label}
                </span>
                <span className="inline-flex items-center text-xs text-slate-300 font-bold bg-slate-800/90 px-2.5 py-1 rounded-xl border border-slate-700/80">
                  {club?.name || 'Superliga'}
                </span>
              </div>

              <h2 className="text-2xl font-black uppercase tracking-tight text-white mt-2 truncate w-full">
                {player.name}
              </h2>

              <div className="inline-flex items-center justify-center gap-2 text-xs text-slate-400 mt-1 flex-wrap">
                <span className="font-medium">{player.nationality}</span>
                {player.status === 'injured' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-400 font-bold inline-flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 inline-block" /> Accidentat
                    </span>
                  </>
                )}
                {player.status === 'suspended' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-400 font-bold inline-flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 inline-block" /> Suspendat
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Injury Warning if any */}
          {(player.status === 'injured' || player.status === 'suspended') && player.injuryReason && (
            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{player.injuryReason}</span>
            </div>
          )}

          {/* Valuation & Points KPI Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            {/* Cotă de piață cu evoluția în sumă fixă */}
            <div className="p-3 bg-slate-800/60 rounded-2xl border border-slate-800">
              <span className="text-[11px] text-slate-400 font-medium block">Cotă de Piață</span>
              <span className="text-base font-bold font-mono text-emerald-400 block mt-0.5">
                {formatCurrency(player.marketValue)}
              </span>
              <div className={`flex items-center gap-1 text-[10px] mt-1 font-mono font-bold ${
                valueDiff > 0 ? 'text-emerald-400' : valueDiff < 0 ? 'text-rose-400' : 'text-slate-400'
              }`}>
                {valueDiff >= 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                <span className="truncate">
                  {valueDiff > 0
                    ? `+${formatCurrency(valueDiff)}`
                    : valueDiff < 0
                    ? `-${formatCurrency(Math.abs(valueDiff))}`
                    : '€0'}
                </span>
              </div>
              {purchaseProfit !== null && (
                <div
                  className={`mt-1.5 pt-1 border-t border-slate-700/60 text-[10px] font-mono font-bold leading-tight break-words ${
                    purchaseProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  Profit:{' '}
                  {purchaseProfit >= 0
                    ? `+${formatCurrency(purchaseProfit)}`
                    : `-${formatCurrency(Math.abs(purchaseProfit))}`}
                </div>
              )}
            </div>

            {/* Medie Puncte pe Etapă: fără zecimale, număr rotunjit */}
            <div className="p-3 bg-slate-800/60 rounded-2xl border border-slate-800">
              <span className="text-[11px] text-slate-400 font-medium block leading-tight">Medie Pct. Etapă</span>
              <span className="text-base font-bold font-mono text-amber-400 block mt-0.5">
                {averageMatchdayPoints} pts
              </span>
              <div className="flex items-center gap-1 text-[10px] text-slate-400 mt-1">
                <Flame className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="truncate">{playedCount} meciuri</span>
              </div>
            </div>

            {/* Puncte Totale */}
            <div className="p-3 bg-slate-800/60 rounded-2xl border border-slate-800">
              <span className="text-[11px] text-slate-400 font-medium block">Puncte Totale</span>
              <span className="text-base font-bold font-mono text-white block mt-0.5">
                {totalPointsDisplay} pts
              </span>
              <div className="flex items-center gap-1 text-[10px] text-slate-400 mt-1">
                <Award className="w-3 h-3 text-blue-400 shrink-0" />
                <span>{playedCount} partide</span>
              </div>
            </div>
          </div>

          {/* 1. Bar Chart: Forma Recentă & Următoarele 3 meciuri */}
          <RecentFormBarChart matches={combinedFormMatches} maxPersonalPoints={playerMaxPoints} />

          {/* 2. Ultimul Meci (Detaliat complet) */}
          <div className="space-y-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
              ⚡ Ultimul Meci
            </span>

            {player.lastMatchDetails ? (
              <div className="p-3.5 rounded-2xl bg-slate-900 border border-emerald-500/40 space-y-2.5 shadow-lg">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-amber-400 bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                      Etapa {player.lastMatchDetails.gameweek}
                    </span>
                    <span className="font-bold text-white text-xs">
                      vs {resolveClub(player.lastMatchDetails?.opponentClubId)?.name || player.lastMatchDetails.opponentClubId}
                    </span>
                  </div>
                  <span className="font-mono font-black text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-lg border border-emerald-500/30">
                    {player.lastMatchDetails.points > 0
                      ? `+${player.lastMatchDetails.points}`
                      : player.lastMatchDetails.points}{' '}
                    puncte
                  </span>
                </div>

                {/* Sub-breakdown: Contextual + Acțiuni */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                  <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block">Timp Jucat</span>
                    <span className="font-mono font-bold text-white">
                      {player.lastMatchDetails.minutesPlayed}&apos; (+{player.lastMatchDetails.contextualPoints?.minutes || 0}p)
                    </span>
                  </div>
                  <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block">Clean Sheet</span>
                    <span className={`font-mono font-bold ${player.lastMatchDetails.contextualPoints?.cleanSheet ? 'text-emerald-400' : 'text-slate-500'}`}>
                      {player.lastMatchDetails.contextualPoints?.cleanSheet ? `+${player.lastMatchDetails.contextualPoints.cleanSheet}p` : '0p'}
                    </span>
                  </div>
                  <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block">Rezultat Echipă</span>
                    {(() => {
                      const resPts = player.lastMatchDetails?.contextualPoints?.result || 0;
                      const colorCls =
                        resPts > 5
                          ? 'text-emerald-400'
                          : resPts > 0
                          ? 'text-amber-400'
                          : resPts < 0
                          ? 'text-rose-400'
                          : 'text-slate-500';
                      const label =
                        resPts > 5
                          ? `+${resPts}p (Victorie)`
                          : resPts > 0
                          ? `+${resPts}p (Egal)`
                          : resPts < 0
                          ? `${resPts}p (Înfrângere)`
                          : '0p (Egal)';
                      return <span className={`font-mono font-bold ${colorCls}`}>{label}</span>;
                    })()}
                  </div>
                  <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-800">
                    <span className="text-slate-400 block">Puncte Acțiuni</span>
                    {(() => {
                      const actPts =
                        player.lastMatchDetails?.breakdownPoints?.actions ??
                        player.lastMatchDetails?.points ??
                        0;
                      return (
                        <span className="font-mono font-bold text-teal-400">
                          {actPts > 0 ? `+${actPts}p` : `${actPts}p`}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-slate-900/70 border border-dashed border-slate-800 text-xs text-slate-400 text-center">
                Niciun meci finalizat încă în acest sezon.
              </div>
            )}
          </div>

          {/* Actions Bar */}
          <div className="pt-2 border-t border-slate-800 flex flex-col gap-2.5">
            {isOwned ? (
              <>
                <div className="flex gap-2">
                  <button
                    onClick={() => setCaptain(player.id)}
                    className={`flex-1 py-3 px-3 rounded-2xl text-xs font-extrabold uppercase tracking-wider transition-all inline-flex items-center justify-center gap-2 text-center leading-tight shadow-md break-words ${
                      isCaptain
                        ? 'bg-amber-500 text-slate-950 shadow-amber-500/20'
                        : 'bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700'
                    }`}
                  >
                    <Award className="w-4 h-4 shrink-0 inline-block" />
                    <span className="inline-block">{isCaptain ? 'CĂPITAN ACTIV' : 'SETEAZĂ CĂPITAN'}</span>
                  </button>

                  {onOpenAuction && (
                    <button
                      onClick={() => {
                        if (squadCount <= 11) {
                          alert('Lotul tău nu poate scădea sub 11 jucători (minim conform regulamentului)!');
                          return;
                        }
                        if (player.position === 'GK' && gkCount <= 1) {
                          alert('Nu poți vinde singurul portar din lot! Regulamentul impune cel puțin 1 portar.');
                          return;
                        }
                        onClose();
                        onOpenAuction(player);
                      }}
                      className="py-3 px-3.5 rounded-2xl text-xs font-extrabold uppercase tracking-wider bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/20 border border-indigo-400/40 transition-all inline-flex items-center justify-center gap-2 text-center leading-tight shrink-0"
                    >
                      <Tag className="w-4 h-4 shrink-0 inline-block" />
                      <span className="inline-block">PUNE PE PIAȚĂ</span>
                    </button>
                  )}
                </div>

                {squadCount <= 11 && (
                  <div className="p-2 rounded-xl bg-slate-800/60 border border-slate-700 text-slate-400 text-center text-xs">
                    Vânzare indisponibilă: Lotul are minim 11 jucători.
                  </div>
                )}
                {player.position === 'GK' && gkCount <= 1 && squadCount > 11 && (
                  <div className="p-2 rounded-xl bg-slate-800/60 border border-slate-700 text-slate-400 text-center text-xs">
                    Vânzare indisponibilă: Singurul portar din lot nu poate fi vândut.
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-2 text-xs text-slate-400 bg-slate-800/30 rounded-xl">
                Ofertele se plasează direct pe piața de transferuri
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
