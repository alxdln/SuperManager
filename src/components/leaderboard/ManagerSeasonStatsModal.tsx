import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { LeagueMember, MemberGameweekHistoryItem } from '../../types/football';
import { useFantasy } from '../../context/FantasyContext';
import { db } from '../../lib/firebase';
import { formatCurrency } from '../../utils/scoringEngine';
import { computeSeasonHistoryKpis } from '../../utils/leaderboard';
import { X, BarChart3, Calendar, RefreshCw } from 'lucide-react';

interface ManagerSeasonStatsModalProps {
  member: LeagueMember | null;
  onClose: () => void;
}

export const ManagerSeasonStatsModal: React.FC<ManagerSeasonStatsModalProps> = ({ member, onClose }) => {
  const { user, currentSeasonGameweek } = useFantasy();
  const [loadedHistory, setLoadedHistory] = useState<MemberGameweekHistoryItem[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!member) {
      setLoadedHistory([]);
      setIsLoadingHistory(false);
      setLoadError(null);
      return;
    }

    if (member.gameweekHistory && member.gameweekHistory.length > 0) {
      setLoadedHistory(member.gameweekHistory);
      setIsLoadingHistory(false);
      setLoadError(null);
      return;
    }

    if (currentSeasonGameweek === null || currentSeasonGameweek <= 0) {
      setLoadedHistory([]);
      setIsLoadingHistory(false);
      setLoadError(null);
      return;
    }

    let isCancelled = false;
    const maxGw = Math.min(40, Math.floor(currentSeasonGameweek));
    setIsLoadingHistory(true);
    setLoadError(null);

    Promise.all(
      Array.from({ length: maxGw }, (_, idx) => {
        const gw = idx + 1;
        return getDoc(doc(db, 'gameweek_results', `gw_${gw}`, 'scores', member.id)).then((snap) => ({
          gw,
          snap,
        }));
      })
    )
      .then((results) => {
        if (isCancelled) return;
        const items: MemberGameweekHistoryItem[] = [];
        for (const { gw, snap } of results) {
          if (!snap.exists()) continue;
          const data = snap.data();
          const pts = typeof data?.pointsMatchday === 'number' && Number.isFinite(data.pointsMatchday)
            ? data.pointsMatchday
            : 0;
          items.push({
            matchday: gw,
            points: pts,
          });
        }
        items.sort((a, b) => b.matchday - a.matchday);
        setLoadedHistory(items);
      })
      .catch((err) => {
        if (isCancelled) return;
        console.error('[ManagerSeasonStatsModal] Eroare la încărcarea istoricului etapelor:', err);
        setLoadedHistory([]);
        setLoadError('Nu s-a putut încărca istoricul etapelor din baza de date.');
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoadingHistory(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [member?.id, member?.gameweekHistory, currentSeasonGameweek]);

  const kpis = useMemo(() => computeSeasonHistoryKpis(loadedHistory), [loadedHistory]);

  if (!member) return null;

  const isMe = member.id === user.id;
  const gameweekHistory = kpis.orderedHistory;
  const { maxPoints, avgPoints, bestMatchday, count } = kpis;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-md max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl text-slate-100 p-5 flex flex-col">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 z-10 w-9 h-9 flex items-center justify-center rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition-colors"
          aria-label="Închide"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Manager Header */}
        <div className="flex items-center gap-3.5 pb-4 border-b border-slate-800 pr-8">
          <img
            src={member.avatar}
            alt={member.name}
            className="w-14 h-14 rounded-2xl object-cover border-2 border-slate-700 shadow-md shrink-0"
          />

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-amber-400 font-mono">
                Locul #{member.rank} Sezon
              </span>
              {isMe && (
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500 text-slate-950">
                  Echipa Ta
                </span>
              )}
            </div>

            <h3 className="text-base font-black text-white truncate mt-0.5">
              {member.teamName}
            </h3>

            <span className="text-xs text-slate-400 block truncate">
              Manager: {member.name} · {formatCurrency(member.squadValue)} valoare lot
            </span>
          </div>
        </div>

        {/* Season Summary KPIs */}
        <div className="grid grid-cols-3 gap-2 my-3 p-3 bg-slate-800/60 rounded-2xl border border-slate-700/60 text-xs">
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Total Sezon</span>
            <span className="font-mono font-black text-amber-400 text-base block mt-0.5">
              {member.totalPoints} pts
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Medie / Etapă</span>
            <span className="font-mono font-bold text-emerald-400 text-base block mt-0.5">
              {count > 0 ? `~${avgPoints} pts` : '0 pts'}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 uppercase font-semibold block">Record Etapă</span>
            <span className="font-mono font-bold text-white text-base block mt-0.5">
              {bestMatchday ? `${bestMatchday.points} pts` : '0 pts'}
            </span>
          </div>
        </div>

        {isLoadingHistory ? (
          <div className="my-4 p-6 bg-slate-950/70 rounded-2xl border border-slate-800 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <RefreshCw className="w-5 h-5 text-emerald-400 animate-spin" />
            <span>Se încarcă istoricul oficial al etapelor...</span>
          </div>
        ) : loadError ? (
          <div className="my-4 p-4 bg-rose-950/30 rounded-2xl border border-rose-500/40 text-xs text-rose-300 text-center">
            {loadError}
          </div>
        ) : count === 0 ? (
          <div className="my-4 p-6 bg-slate-950/70 rounded-2xl border border-slate-800 text-center text-xs text-slate-400">
            Încă nu există etape finalizate pentru acest manager în sezonul curent.
          </div>
        ) : (
          <>
            {/* Visual Bar Graph of Gameweek Performance */}
            <div className="my-2 p-3 bg-slate-950/80 rounded-2xl border border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                <span className="flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-emerald-400" />
                  <span>Evoluție Puncte pe Etape</span>
                </span>
              </div>

              {/* Bar Chart Container (Chronological order 1 to latest) */}
              {(() => {
                const safeMax = Math.max(1, maxPoints);
                return (
                  <div className="flex items-end justify-between gap-1 sm:gap-1.5 pt-2 pb-1 px-1 border-b border-slate-800">
                    {[...gameweekHistory].reverse().map((gw) => {
                      const pts = gw.points ?? 0;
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

                      return (
                        <div key={gw.matchday} className="flex-1 min-w-0 flex flex-col items-center gap-1 group">
                          <span className={`text-[10px] font-mono font-black tabular-nums ${textColor}`}>
                            {pts > 0 ? `+${pts}` : pts}
                          </span>

                          <div className="w-full h-40 sm:h-44 flex items-end justify-center border-b border-slate-700/70">
                            <div
                              style={barStyle}
                              className={`w-full max-w-[28px] transition-all duration-300 shadow-sm ${barClass}`}
                              title={`Etapa ${gw.matchday}: ${pts > 0 ? `+${pts}` : pts} pts`}
                            />
                          </div>

                          <span className="text-[10px] font-mono font-medium text-slate-400 tracking-tight leading-none mt-0.5">
                            E{gw.matchday}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Gameweek History Detailed Breakdown List */}
            <div className="mt-2 space-y-2 flex-1">
              <div className="flex items-center justify-between text-xs text-slate-300 font-bold uppercase tracking-wider">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>Punctaje pe Fiecare Etapă</span>
                </span>
                <span className="text-[11px] text-slate-400 font-mono font-normal">
                  {gameweekHistory.length} {gameweekHistory.length === 1 ? 'etapă disputată' : 'etape disputate'}
                </span>
              </div>

              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {gameweekHistory.map((gw) => {
                  const isBest = gw.points === maxPoints;

                  return (
                    <div
                      key={gw.matchday}
                      className={`flex items-center justify-between p-2.5 rounded-2xl border transition-all text-xs ${
                        isBest
                          ? 'bg-amber-950/20 border-amber-500/40'
                          : 'bg-slate-800/40 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 font-mono font-bold text-[11px] px-1 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300 text-center">
                          E{gw.matchday}
                        </span>

                        <div>
                          <span className="font-bold text-white block">
                            Etapa {gw.matchday}
                            {isBest && (
                              <span className="ml-1.5 text-[9px] px-1 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30 font-bold">
                                Record Personal ★
                              </span>
                            )}
                          </span>
                          {gw.topScorerName && (
                            <span className="text-[10px] text-slate-400 block">
                              Top: {gw.topScorerName}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="font-mono font-bold text-amber-400 text-sm block">
                          +{gw.points} pts
                        </span>
                        {gw.rank && (
                          <span className="text-[10px] text-slate-400 block font-mono">
                            Locul #{gw.rank} în etapă
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Footer info note */}
        <div className="mt-3 pt-3 border-t border-slate-800 text-[11px] text-slate-400 text-center">
          Statistică actualizată oficial după fluierul final al fiecărei etape din Superliga.
        </div>
      </div>
    </div>
  );
};
