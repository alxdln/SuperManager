import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { LeagueMember, Player, PlayerPosition } from '../../types/football';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { formatCurrency, getPositionBadge } from '../../utils/scoringEngine';
import { sortLeaderboardMembers } from '../../utils/leaderboard';
import { getPlayerDisplayAvatar } from '../../utils/playerAvatar';
import { ManagerSeasonStatsModal } from './ManagerSeasonStatsModal';
import { PlayerDetailModal } from '../player/PlayerDetailModal';
import { AnimatedScoreBadge } from '../common/AnimatedScoreBadge';
import { Trophy, Medal, Copy, Check, ChevronRight, X, UserPlus, RefreshCw, Users, Star, Search } from 'lucide-react';

const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

export const LeaderboardView: React.FC = () => {
  const {
    user,
    isAdmin,
    leagueMembers,
    leagueSettings,
    squadPointsMatchday,
    players,
    clubs,
    shortlistPlayerIds,
    standings,
    seasonName,
    currentRound,
    hasSportmonksToken,
    pendingLeagueRequests,
    approveLeagueJoinRequest,
    rejectLeagueJoinRequest,
  } = useFantasy();
  const [viewType, setViewType] = useState<'general' | 'topPlayers' | 'superliga'>('general');
  const [topSortBy, setTopSortBy] = useState<'points' | 'avg' | 'value'>('points');
  const [topPosFilter, setTopPosFilter] = useState<PlayerPosition | 'ALL'>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedSearchQuery, setAppliedSearchQuery] = useState<string>('');
  const [visibleCount, setVisibleCount] = useState<number>(15);
  const [selectedPlayerForDetail, setSelectedPlayerForDetail] = useState<Player | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [selectedMemberForSeasonStats, setSelectedMemberForSeasonStats] = useState<LeagueMember | null>(null);
  const [processingAction, setProcessingAction] = useState<{ id: string; type: 'approve' | 'reject' } | null>(null);

  const handleApprove = async (reqId: string) => {
    setProcessingAction({ id: reqId, type: 'approve' });
    try {
      await approveLeagueJoinRequest(reqId);
    } finally {
      setProcessingAction(null);
    }
  };

  const handleReject = async (reqId: string) => {
    setProcessingAction({ id: reqId, type: 'reject' });
    try {
      await rejectLeagueJoinRequest(reqId);
    } finally {
      setProcessingAction(null);
    }
  };

  const isLeagueAdmin =
    Boolean(user.id && leagueSettings.creatorId && leagueSettings.creatorId === user.id) || isAdmin;

  const sortedMembers = useMemo(
    () => sortLeaderboardMembers(leagueMembers, 'general'),
    [leagueMembers]
  );

  const resolveClub = (clubId?: string) =>
    clubId
      ? clubs.find((c) => c.id === clubId) || SUPERLIGA_CLUBS.find((c) => c.id === clubId)
      : undefined;

  const getPlayerMatchesCount = (p: Player): number => {
    if (typeof p.matchesPlayed === 'number') return Math.max(0, p.matchesPlayed);
    if (typeof p.stats?.matches === 'number') return Math.max(0, p.stats.matches);
    const pastLen = Array.isArray(p.matchHistory) ? p.matchHistory.length : 0;
    return pastLen + (p.lastMatchDetails ? 1 : 0);
  };

  const getPlayerAvgPoints = (p: Player): number => {
    const m = getPlayerMatchesCount(p);
    return m > 0 ? (p.pointsTotal || 0) / m : 0;
  };

  const sortedTopPlayers = useMemo(() => {
    const activeQuery = topPosFilter === 'ALL' ? normalizeSearchText(appliedSearchQuery) : '';
    return players
      .filter((p) => {
        if (topPosFilter !== 'ALL' && p.position !== topPosFilter) {
          return false;
        }
        if (!activeQuery) return true;
        const club = resolveClub(p.clubId);
        return (
          normalizeSearchText(p.name || '').includes(activeQuery) ||
          normalizeSearchText(club?.name || '').includes(activeQuery) ||
          normalizeSearchText(club?.shortName || '').includes(activeQuery) ||
          normalizeSearchText(p.clubId || '').includes(activeQuery)
        );
      })
      .sort((a, b) => {
        if (topSortBy === 'avg') {
          return (
            getPlayerAvgPoints(b) - getPlayerAvgPoints(a) ||
            (b.pointsTotal || 0) - (a.pointsTotal || 0)
          );
        }
        if (topSortBy === 'value') {
          return (
            (b.marketValue || 0) - (a.marketValue || 0) ||
            (b.pointsTotal || 0) - (a.pointsTotal || 0)
          );
        }
        return (
          (b.pointsTotal || 0) - (a.pointsTotal || 0) ||
          (b.marketValue || 0) - (a.marketValue || 0)
        );
      });
  }, [players, clubs, topPosFilter, topSortBy, appliedSearchQuery]);

  const handleTopSearchSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAppliedSearchQuery(searchInput.trim());
    setVisibleCount(15);
  };

  const handleClearTopSearch = () => {
    setSearchInput('');
    setAppliedSearchQuery('');
    setVisibleCount(15);
  };

  useEffect(() => {
    setVisibleCount(15);
  }, [topSortBy, topPosFilter, appliedSearchQuery, viewType]);

  useEffect(() => {
    if (viewType !== 'topPlayers') return;
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= sortedTopPlayers.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => Math.min(prev + 15, sortedTopPlayers.length));
        }
      },
      { rootMargin: '140px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [viewType, visibleCount, sortedTopPlayers.length]);

  const visibleTopPlayers = useMemo(
    () => sortedTopPlayers.slice(0, visibleCount),
    [sortedTopPlayers, visibleCount]
  );

  const handleCopyCode = () => {
    navigator.clipboard.writeText(leagueSettings.leagueCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2500);
  };

  return (
    <div className="flex flex-col gap-4 pb-20">
      {/* League Header Card */}
      <div className="p-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 border border-slate-700/80 rounded-3xl shadow-xl flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-bold text-white">{leagueSettings.leagueName}</h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Liga privată a comunității · {leagueMembers.length} Manageri înscriși
          </p>
        </div>

        <button
          onClick={handleCopyCode}
          className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-mono font-bold text-slate-200 border border-slate-700 transition-colors"
          title="Copiază codul de invitație"
        >
          {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedCode ? 'Copiat!' : leagueSettings.leagueCode}</span>
        </button>
      </div>

      {/* Pending Join Requests Admin Panel */}
      {isLeagueAdmin && pendingLeagueRequests.length > 0 && (
        <div className="p-4 bg-amber-950/40 border border-amber-500/50 rounded-3xl space-y-3 shadow-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping"></span>
              <h4 className="text-xs font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-amber-400" />
                <span>Cereri de Aderare în Așteptare ({pendingLeagueRequests.length})</span>
              </h4>
            </div>
            <span className="text-[10px] bg-amber-500/20 text-amber-300 font-mono font-bold px-2 py-0.5 rounded-full border border-amber-500/30">
              Necesită Aprobare Admin
            </span>
          </div>
          <p className="text-xs text-slate-300">
            Managerii de mai jos au introdus codul ligii tale. Când îi accepți, aceștia primesc imediat lotul oficial de 11 fotbaliști și devin activi în clasament.
          </p>

          <div className="space-y-2">
            {pendingLeagueRequests.map((req) => (
              <div
                key={req.id}
                className="p-3 bg-slate-900/90 rounded-2xl border border-slate-800 flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-black text-white">{req.userName}</span>
                    <span className="text-[10px] text-emerald-400 font-bold">• {req.teamName}</span>
                  </div>
                  <span className="text-[10px] text-slate-400 block font-mono">{req.userEmail}</span>
                </div>

                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                  <button
                    onClick={() => handleApprove(req.id)}
                    disabled={processingAction?.id === req.id}
                    className="flex-1 sm:flex-none py-1.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingAction?.id === req.id && processingAction.type === 'approve' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-current" />
                    ) : (
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    )}
                    <span>Acceptă &amp; Acordă Lot</span>
                  </button>
                  <button
                    onClick={() => handleReject(req.id)}
                    disabled={processingAction?.id === req.id}
                    className="flex-1 sm:flex-none py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-rose-950 hover:text-rose-400 text-slate-400 font-bold text-xs flex items-center justify-center gap-1.5 border border-slate-700 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingAction?.id === req.id && processingAction.type === 'reject' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-current" />
                    ) : (
                      <X className="w-3.5 h-3.5" />
                    )}
                    <span>Respinge</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Leaderboard Segmented Selector */}
      <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-2xl">
        <button
          onClick={() => setViewType('general')}
          className={`flex-1 py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
            viewType === 'general'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Medal className="w-3.5 h-3.5 shrink-0" />
          <span>General</span>
        </button>

        <button
          onClick={() => setViewType('topPlayers')}
          className={`flex-1 py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
            viewType === 'topPlayers'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Top Jucători</span>
        </button>

        <button
          onClick={() => setViewType('superliga')}
          className={`flex-1 py-2 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer ${
            viewType === 'superliga'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 shrink-0" />
          <span>SuperLiga</span>
        </button>
      </div>

      {viewType === 'superliga' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                Clasament SuperLiga {seasonName || ''}
              </h3>
              <p className="text-[11px] text-slate-400">Date sincronizate oficial Sportmonks v3</p>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
              {currentRound ? `Etapa ${currentRound}` : 'Sportmonks v3'}
            </span>
          </div>

          {standings.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              {!hasSportmonksToken
                ? 'Sincronizarea cu Sportmonks este temporar indisponibilă.'
                : 'Clasamentul SuperLigii nu este sincronizat încă.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800 text-[11px]">
                    <th className="py-2 px-1 text-center font-mono">#</th>
                    <th className="py-2 px-2">Club</th>
                    <th className="py-2 px-2 text-center font-mono">M</th>
                    <th className="py-2 px-2 text-center font-mono">V</th>
                    <th className="py-2 px-2 text-center font-mono">E</th>
                    <th className="py-2 px-2 text-center font-mono">Î</th>
                    <th className="py-2 px-2 text-center font-mono">G</th>
                    <th className="py-2 px-2 text-center font-mono font-bold text-white">Pct</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {standings.map((row, idx) => {
                    const club = resolveClub(row.clubId);
                    const pos = row.position ?? idx + 1;
                    const isPlayoff = pos <= 6;

                    return (
                      <tr
                        key={`${row.clubId}_${pos}`}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-1 text-center font-bold">
                          <span
                            className={`w-5 h-5 rounded-md inline-flex items-center justify-center text-[11px] ${
                              isPlayoff
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                : 'text-slate-400'
                            }`}
                          >
                            {pos}
                          </span>
                        </td>

                        <td className="py-2.5 px-2 font-sans font-semibold text-white">
                          <div className="flex items-center gap-2">
                            {row.clubLogo ? (
                              <img src={row.clubLogo} alt={row.clubName || club?.name} className="w-4 h-4 object-contain shrink-0" />
                            ) : (
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: club?.logoColor || '#666' }}
                              />
                            )}
                            <span className="truncate max-w-[140px]">
                              {row.clubName || club?.name || row.clubId}
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-2 text-center text-slate-300">{row.played}</td>
                        <td className="py-2.5 px-2 text-center text-slate-300">{row.won}</td>
                        <td className="py-2.5 px-2 text-center text-slate-300">{row.drawn}</td>
                        <td className="py-2.5 px-2 text-center text-slate-300">{row.lost}</td>
                        <td className="py-2.5 px-2 text-center text-slate-400 text-[11px]">
                          {row.gf}:{row.ga}
                        </td>
                        <td className="py-2.5 px-2 text-center font-bold text-amber-400 text-sm">
                          {row.points}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-3 pt-3 border-t border-slate-800 flex items-center gap-4 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400" /> Locurile 1-6: Play-off
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-500" /> Locurile 7-16: Play-out
            </span>
          </div>
        </div>
      ) : viewType === 'topPlayers' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
              Top Jucători SuperLiga ({sortedTopPlayers.length})
            </h4>

            {/* Sort pills */}
            <div className="flex items-center gap-1 p-0.5 bg-slate-950/80 border border-slate-800 rounded-xl">
              {(
                [
                  { id: 'points', label: 'Puncte' },
                  { id: 'avg', label: 'Medie' },
                  { id: 'value', label: 'Valoare' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTopSortBy(opt.id)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer ${
                    topSortBy === opt.id
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Position filter pills */}
          <div className="flex items-center gap-1 p-1 bg-slate-950/80 border border-slate-800 rounded-2xl overflow-x-auto scrollbar-none">
            {(
              [
                { id: 'ALL', label: 'Toți', activeClass: 'bg-emerald-500 text-slate-950' },
                { id: 'GK', label: 'GK', activeClass: 'bg-amber-500 text-slate-950' },
                { id: 'DEF', label: 'DEF', activeClass: 'bg-blue-500 text-white' },
                { id: 'MID', label: 'MID', activeClass: 'bg-emerald-500 text-slate-950' },
                { id: 'FWD', label: 'FWD', activeClass: 'bg-rose-500 text-white' },
              ] as const
            ).map((pos) => (
              <button
                key={pos.id}
                type="button"
                onClick={() => setTopPosFilter(pos.id)}
                className={`flex-1 py-1.5 px-2.5 rounded-xl text-[11px] font-bold transition-all shrink-0 cursor-pointer ${
                  topPosFilter === pos.id
                    ? `${pos.activeClass} shadow-sm`
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {pos.label}
              </button>
            ))}
          </div>

          {topPosFilter === 'ALL' && (
            <form onSubmit={handleTopSearchSubmit} className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSearchInput(nextVal);
                    if (!nextVal.trim() && appliedSearchQuery) {
                      setAppliedSearchQuery('');
                      setVisibleCount(15);
                    }
                  }}
                  placeholder="Caută jucător sau echipă..."
                  className="w-full py-2 pl-3 pr-8 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/60 transition-colors"
                />
                {searchInput.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearTopSearch}
                    aria-label="Golește căutarea"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="shrink-0 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 transition-colors shadow-sm cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Caută</span>
              </button>
            </form>
          )}

          <div className="space-y-2">
            {visibleTopPlayers.length === 0 ? (
              <div className="p-6 rounded-2xl bg-slate-900/60 border border-dashed border-slate-800 text-center text-xs text-slate-400">
                Niciun jucător găsit pentru această căutare.
              </div>
            ) : (
              visibleTopPlayers.map((p, idx) => {
              const club = resolveClub(p.clubId);
              const posBadge = getPositionBadge(p.position);
              const avgVal = getPlayerAvgPoints(p);
              const isShortlisted = shortlistPlayerIds.includes(p.id);

              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedPlayerForDetail(p)}
                  className="p-2.5 sm:p-3 rounded-2xl bg-slate-800/40 border border-slate-800 flex items-center gap-2.5 cursor-pointer hover:border-slate-700 transition-colors"
                >
                  <span
                    className={`font-mono text-xs font-black w-6 text-center shrink-0 ${
                      idx === 0
                        ? 'text-amber-400'
                        : idx === 1
                        ? 'text-slate-300'
                        : idx === 2
                        ? 'text-amber-600'
                        : 'text-slate-500'
                    }`}
                  >
                    #{idx + 1}
                  </span>

                  <img
                    src={getPlayerDisplayAvatar(p, user.membership)}
                    alt={p.name}
                    className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl object-cover border border-slate-700 shrink-0 bg-slate-900"
                    onError={(e) => {
                      (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(p.name)}&background=0f172a&color=05df72&bold=true`;
                    }}
                  />

                  <div className="min-w-0 flex-1 space-y-1">
                    {/* Rândul 1: Nume complet + steluță shortlist în stânga, doar metrica principală în dreapta */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0 flex-1 flex-wrap">
                        <span className="text-xs sm:text-[13px] font-extrabold text-white break-words leading-tight">
                          {p.name}
                        </span>
                        {isShortlisted && (
                          <Star
                            className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0"
                            aria-label="În Shortlist"
                          />
                        )}
                      </div>

                      <div className="shrink-0 text-right">
                        {topSortBy === 'value' ? (
                          <span className="text-xs sm:text-sm font-mono font-black text-emerald-400">
                            {formatCurrency(p.marketValue)}
                          </span>
                        ) : topSortBy === 'avg' ? (
                          <span className="text-xs sm:text-sm font-mono font-black text-amber-400">
                            {avgVal.toFixed(1)} med
                          </span>
                        ) : (
                          <AnimatedScoreBadge
                            score={p.pointsTotal}
                            prefixPlus={false}
                            suffix="pts"
                            size="sm"
                          />
                        )}
                      </div>
                    </div>

                    {/* Rândul 2: Badge poziție + club în stânga, celelalte 2 metrici secundare în dreapta */}
                    <div className="flex items-center justify-between gap-2 flex-nowrap">
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span
                          className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md border shrink-0 ${posBadge.bg} ${posBadge.text}`}
                        >
                          {p.position}
                        </span>
                        <span className="text-[11px] text-slate-400 truncate">
                          {club?.name || club?.shortName || p.clubId}
                        </span>
                      </div>

                      <span className="text-[10px] font-mono text-slate-400 shrink-0 whitespace-nowrap">
                        {topSortBy === 'value' ? (
                          <>
                            {p.pointsTotal} pts · Med {avgVal.toFixed(1)}
                          </>
                        ) : topSortBy === 'avg' ? (
                          <>
                            {p.pointsTotal} pts ·{' '}
                            <span className="text-emerald-400">{formatCurrency(p.marketValue)}</span>
                          </>
                        ) : (
                          <>
                            Med {avgVal.toFixed(1)} ·{' '}
                            <span className="text-emerald-400">{formatCurrency(p.marketValue)}</span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })
            )}
          </div>

          {visibleCount < sortedTopPlayers.length && (
            <div className="pt-2 flex flex-col items-center gap-2">
              <div ref={sentinelRef} className="h-3 w-full" aria-hidden="true" />
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => Math.min(prev + 15, sortedTopPlayers.length))
                }
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
              >
                Încarcă încă 15 ({sortedTopPlayers.length - visibleCount} rămași)
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Top 3 Podium Cards (General Sezon) */}
      {sortedMembers.length === 0 ? (
        <div className="p-6 bg-slate-900/70 border border-slate-800 rounded-3xl text-center text-xs text-slate-400">
          Clasamentul ligii se sincronizează sau nu există încă membri activi.
        </div>
      ) : sortedMembers.length === 1 ? (
        <div className="flex justify-center pt-1">
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[0])}
            className="w-full max-w-[200px] flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
          >
            <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
              👑
            </span>
            <img
              src={sortedMembers[0].avatar}
              alt={sortedMembers[0].name}
              className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
            />
            <span className="text-xs font-black text-white truncate w-full">{sortedMembers[0].name}</span>
            <span className="text-[10px] text-slate-300 truncate w-full">{sortedMembers[0].teamName}</span>
            <span className="font-mono font-black text-sm text-amber-400 mt-1">
              {sortedMembers[0].totalPoints}p
            </span>
          </div>
        </div>
      ) : sortedMembers.length === 2 ? (
        <div className="grid grid-cols-2 gap-3 pt-1 max-w-sm mx-auto w-full">
          {/* 1st place */}
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[0])}
            className="flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
          >
            <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
              👑
            </span>
            <img
              src={sortedMembers[0].avatar}
              alt={sortedMembers[0].name}
              className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
            />
            <span className="text-xs font-black text-white truncate w-full">{sortedMembers[0].name}</span>
            <span className="text-[10px] text-slate-300 truncate w-full">{sortedMembers[0].teamName}</span>
            <span className="font-mono font-black text-sm text-amber-400 mt-1">
              {sortedMembers[0].totalPoints}p
            </span>
          </div>

          {/* 2nd place */}
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[1])}
            className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-2 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
          >
            <span className="w-6 h-6 rounded-full bg-slate-400 text-slate-950 font-black text-xs flex items-center justify-center shadow-md mb-1.5">
              2
            </span>
            <img
              src={sortedMembers[1].avatar}
              alt={sortedMembers[1].name}
              className="w-11 h-11 rounded-full object-cover border-2 border-slate-400 mb-1"
            />
            <span className="text-xs font-bold text-white truncate w-full">{sortedMembers[1].name}</span>
            <span className="text-[10px] text-slate-400 truncate w-full">{sortedMembers[1].teamName}</span>
            <span className="font-mono font-bold text-xs text-amber-400 mt-1">
              {sortedMembers[1].totalPoints}p
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2 pt-1">
          {/* 2nd place */}
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[1])}
            className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-3 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
          >
            <span className="w-6 h-6 rounded-full bg-slate-400 text-slate-950 font-black text-xs flex items-center justify-center shadow-md mb-1.5">
              2
            </span>
            <img
              src={sortedMembers[1].avatar}
              alt={sortedMembers[1].name}
              className="w-11 h-11 rounded-full object-cover border-2 border-slate-400 mb-1"
            />
            <span className="text-xs font-bold text-white truncate w-full">{sortedMembers[1].name}</span>
            <span className="text-[10px] text-slate-400 truncate w-full">{sortedMembers[1].teamName}</span>
            <span className="font-mono font-bold text-xs text-amber-400 mt-1">
              {sortedMembers[1].totalPoints}p
            </span>
          </div>

          {/* 1st place */}
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[0])}
            className="flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
          >
            <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
              👑
            </span>
            <img
              src={sortedMembers[0].avatar}
              alt={sortedMembers[0].name}
              className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
            />
            <span className="text-xs font-black text-white truncate w-full">{sortedMembers[0].name}</span>
            <span className="text-[10px] text-slate-300 truncate w-full">{sortedMembers[0].teamName}</span>
            <span className="font-mono font-black text-sm text-amber-400 mt-1">
              {sortedMembers[0].totalPoints}p
            </span>
          </div>

          {/* 3rd place */}
          <div
            onClick={() => setSelectedMemberForSeasonStats(sortedMembers[2])}
            className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-3 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
          >
            <span className="w-6 h-6 rounded-full bg-amber-700 text-white font-black text-xs flex items-center justify-center shadow-md mb-1.5">
              3
            </span>
            <img
              src={sortedMembers[2].avatar}
              alt={sortedMembers[2].name}
              className="w-11 h-11 rounded-full object-cover border-2 border-amber-700 mb-1"
            />
            <span className="text-xs font-bold text-white truncate w-full">{sortedMembers[2].name}</span>
            <span className="text-[10px] text-slate-400 truncate w-full">{sortedMembers[2].teamName}</span>
            <span className="font-mono font-bold text-xs text-amber-400 mt-1">
              {sortedMembers[2].totalPoints}p
            </span>
          </div>
        </div>
      )}

      {/* Full Leaderboard List Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4">
        <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3">
          Ierarhie Sezon
        </h4>

        <div className="space-y-2">
          {sortedMembers.map((member, idx) => {
            const isMe = member.id === user.id;

            return (
              <div
                key={member.id}
                onClick={() => setSelectedMemberForSeasonStats(member)}
                className={`flex items-center justify-between p-3 rounded-2xl border transition-all cursor-pointer hover:border-slate-600 ${
                  isMe
                    ? 'bg-emerald-950/40 border-emerald-500/60 shadow-md'
                    : 'bg-slate-800/40 border-slate-800'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-6 text-center font-mono font-bold text-xs ${
                      idx === 0
                        ? 'text-amber-400'
                        : idx === 1
                        ? 'text-slate-300'
                        : idx === 2
                        ? 'text-amber-600'
                        : 'text-slate-500'
                    }`}
                  >
                    #{idx + 1}
                  </span>

                  <img
                    src={member.avatar}
                    alt={member.name}
                    className="w-10 h-10 rounded-full object-cover border border-slate-700 shrink-0"
                  />

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white truncate">{member.name}</span>
                      {isMe && (
                        <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-500 text-slate-950">
                          Tu
                        </span>
                      )}
                      {isMe && squadPointsMatchday > 0 && (
                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Live: {squadPointsMatchday}p
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 block truncate">{member.teamName}</span>
                    <span className="text-[10px] text-slate-500 font-mono">
                      Lot: {formatCurrency(member.squadValue)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <span className="font-mono font-bold text-sm text-amber-400 block">
                      {member.totalPoints} pts
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono block">
                      Etapă: +{member.matchdayPoints}p
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                </div>
              </div>
            );
          })}
        </div>
      </div>
        </>
      )}

      {/* Modal Profil Detaliat Jucător (pentru Top Jucători) */}
      {selectedPlayerForDetail && (
        <PlayerDetailModal
          player={selectedPlayerForDetail}
          onClose={() => setSelectedPlayerForDetail(null)}
        />
      )}

      {/* Modal with Season Gameweek-by-Gameweek Performance Stats (for General Season View) */}
      {selectedMemberForSeasonStats && (
        <ManagerSeasonStatsModal
          member={selectedMemberForSeasonStats}
          onClose={() => setSelectedMemberForSeasonStats(null)}
        />
      )}
    </div>
  );
};
