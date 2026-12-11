import React, { useMemo, useState } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { LeagueMember } from '../../types/football';
import { formatCurrency } from '../../utils/scoringEngine';
import { sortLeaderboardMembers } from '../../utils/leaderboard';
import { findPlayerFixture, resolvePlayerCurrentMatchdayPoints } from '../../utils/livePoints';
import { ManagerSquadModal } from './ManagerSquadModal';
import { ManagerSeasonStatsModal } from './ManagerSeasonStatsModal';
import { Trophy, Medal, Flame, Copy, Check, ChevronRight, X, UserPlus, RefreshCw } from 'lucide-react';

export const LeaderboardView: React.FC = () => {
  const {
    user,
    isAdmin,
    leagueMembers,
    leagueSettings,
    squadPointsMatchday,
    players,
    squad,
    fixtures,
    currentSeasonGameweek,
    currentRound,
    sportmonksScores,
    sportmonksActiveMatches,
    isOverdraftPenalized,
    pendingLeagueRequests,
    approveLeagueJoinRequest,
    rejectLeagueJoinRequest,
  } = useFantasy();
  const [viewType, setViewType] = useState<'matchday' | 'general'>('matchday');
  const [copiedCode, setCopiedCode] = useState(false);
  const [selectedMemberForSquad, setSelectedMemberForSquad] = useState<LeagueMember | null>(null);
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

  const effectiveGameweek = currentSeasonGameweek ?? currentRound ?? null;
  const hasActiveLiveMatch = useMemo(
    () =>
      (Array.isArray(sportmonksActiveMatches) && sportmonksActiveMatches.length > 0) ||
      fixtures.some((f) => f.isLive),
    [sportmonksActiveMatches, fixtures]
  );

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const membersForMatchday = useMemo(() => {
    return leagueMembers.map((member) => {
      const lineupSlots =
        member.startingLineup && member.startingLineup.length > 0
          ? member.startingLineup
          : member.id === user.id
          ? Object.entries(squad.startingSlots)
              .filter(([, pId]) => Boolean(pId))
              .map(([slotLabel, pId]) => ({
                slotLabel: slotLabel.toUpperCase(),
                playerId: pId!,
                isCaptain: squad.captainPlayerId === pId,
              }))
          : [];

      const computedLivePts =
        member.id === user.id && isOverdraftPenalized
          ? 0
          : lineupSlots.reduce((sum, slot) => {
              const player = playerMap.get(slot.playerId);
              if (!player) return sum;
              return (
                sum +
                resolvePlayerCurrentMatchdayPoints({
                  player,
                  fixture: findPlayerFixture(fixtures, player.clubId),
                  currentSeasonGameweek: effectiveGameweek,
                  sportmonksScores,
                  sportmonksActiveMatches,
                })
              );
            }, 0);

      let effectiveMatchdayPoints: number;
      if (member.id === user.id && isOverdraftPenalized && hasActiveLiveMatch) {
        effectiveMatchdayPoints = 0;
      } else if (hasActiveLiveMatch) {
        effectiveMatchdayPoints = computedLivePts;
      } else if ((member.matchdayPoints ?? 0) !== 0) {
        effectiveMatchdayPoints = member.matchdayPoints;
      } else if (computedLivePts !== 0) {
        effectiveMatchdayPoints = computedLivePts;
      } else {
        effectiveMatchdayPoints = member.matchdayPoints ?? 0;
      }

      return {
        ...member,
        matchdayPoints: effectiveMatchdayPoints,
      };
    });
  }, [
    leagueMembers,
    user.id,
    squad.startingSlots,
    squad.captainPlayerId,
    isOverdraftPenalized,
    playerMap,
    fixtures,
    effectiveGameweek,
    sportmonksScores,
    sportmonksActiveMatches,
    hasActiveLiveMatch,
  ]);

  const sortedMembers = useMemo(
    () => sortLeaderboardMembers(viewType === 'matchday' ? membersForMatchday : leagueMembers, viewType),
    [membersForMatchday, leagueMembers, viewType]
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
          onClick={() => setViewType('matchday')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            viewType === 'matchday'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Flame className="w-3.5 h-3.5" />
          <span>Clasament Etapă Live</span>
        </button>

        <button
          onClick={() => setViewType('general')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
            viewType === 'general'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Medal className="w-3.5 h-3.5" />
          <span>Clasament General Sezon</span>
        </button>
      </div>

      {/* Top 3 Podium Cards */}
      {sortedMembers.length === 0 ? (
        <div className="p-6 bg-slate-900/70 border border-slate-800 rounded-3xl text-center text-xs text-slate-400">
          Clasamentul ligii se sincronizează sau nu există încă membri activi.
        </div>
      ) : sortedMembers.length === 1 ? (
        <div className="flex justify-center pt-1">
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[0]);
              } else {
                setSelectedMemberForSquad(sortedMembers[0]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[0].matchdayPoints}p` : `${sortedMembers[0].totalPoints}p`}
            </span>
          </div>
        </div>
      ) : sortedMembers.length === 2 ? (
        <div className="grid grid-cols-2 gap-3 pt-1 max-w-sm mx-auto w-full">
          {/* 1st place */}
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[0]);
              } else {
                setSelectedMemberForSquad(sortedMembers[0]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[0].matchdayPoints}p` : `${sortedMembers[0].totalPoints}p`}
            </span>
          </div>

          {/* 2nd place */}
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[1]);
              } else {
                setSelectedMemberForSquad(sortedMembers[1]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[1].matchdayPoints}p` : `${sortedMembers[1].totalPoints}p`}
            </span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2 pt-1">
          {/* 2nd place */}
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[1]);
              } else {
                setSelectedMemberForSquad(sortedMembers[1]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[1].matchdayPoints}p` : `${sortedMembers[1].totalPoints}p`}
            </span>
          </div>

          {/* 1st place */}
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[0]);
              } else {
                setSelectedMemberForSquad(sortedMembers[0]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[0].matchdayPoints}p` : `${sortedMembers[0].totalPoints}p`}
            </span>
          </div>

          {/* 3rd place */}
          <div
            onClick={() => {
              if (viewType === 'general') {
                setSelectedMemberForSeasonStats(sortedMembers[2]);
              } else {
                setSelectedMemberForSquad(sortedMembers[2]);
              }
            }}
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
              {viewType === 'matchday' ? `${sortedMembers[2].matchdayPoints}p` : `${sortedMembers[2].totalPoints}p`}
            </span>
          </div>
        </div>
      )}

      {/* Full Leaderboard List Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4">
        <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3">
          {viewType === 'matchday' ? 'Ierarhie Etapă' : 'Ierarhie Sezon'}
        </h4>

        <div className="space-y-2">
          {sortedMembers.map((member, idx) => {
            const isMe = member.id === user.id;

            return (
              <div
                key={member.id}
                onClick={() => {
                  if (viewType === 'general') {
                    setSelectedMemberForSeasonStats(member);
                  } else {
                    setSelectedMemberForSquad(member);
                  }
                }}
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
                      {isMe && viewType === 'general' && squadPointsMatchday > 0 && (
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
                      {viewType === 'matchday' ? `${member.matchdayPoints} pts` : `${member.totalPoints} pts`}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono block">
                      {viewType === 'matchday'
                        ? `Total: ${member.totalPoints}p`
                        : `Etapă: +${member.matchdayPoints}p`}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal with Manager Squad & Player Matchday Points (for Matchday View) */}
      {selectedMemberForSquad && (
        <ManagerSquadModal
          member={selectedMemberForSquad}
          onClose={() => setSelectedMemberForSquad(null)}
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
