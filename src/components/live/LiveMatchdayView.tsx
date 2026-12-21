import React, { useState, useMemo, useEffect } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { Player, PlayerPosition, Fixture, LeagueMember } from '../../types/football';
import { PlayerLiveStreamModal } from './PlayerLiveStreamModal';
import { DemoMatchSaveModal } from './DemoMatchSaveModal';
import { ManagerSquadModal } from '../leaderboard/ManagerSquadModal';
import { AnimatedScoreBadge } from '../common/AnimatedScoreBadge';
import {
  SoccerBallIcon,
  FootballBootIcon,
  CardIcon,
  getCanonicalMatchEventDisplay,
} from '../common/FootballIcons';
import {
  Activity,
  Flame,
  Clock,
  ChevronRight,
  Users,
  Sparkles,
  AlertTriangle,
  Info,
  Lock,
  Trophy,
} from 'lucide-react';
import { formatCurrency } from '../../utils/scoringEngine';
import { sortLeaderboardMembers } from '../../utils/leaderboard';
import { getPlayerDisplayAvatar } from '../../utils/playerAvatar';
import { BETA_FEATURES } from '../../config/betaFlags';
import { findPlayerFixture, resolvePlayerCurrentMatchdayPoints } from '../../utils/livePoints';

const fullPosMap: Record<PlayerPosition, string> = {
  GK: 'PORTAR',
  DEF: 'FUNDAȘ',
  MID: 'MIJLOCAȘ',
  FWD: 'ATACANT',
};

const posColorMap: Record<PlayerPosition, { bg: string; text: string }> = {
  GK: { bg: 'bg-amber-500/20 border-amber-500/40', text: 'text-amber-400' },
  DEF: { bg: 'bg-blue-500/20 border-blue-500/40', text: 'text-blue-400' },
  MID: { bg: 'bg-emerald-500/20 border-emerald-500/40', text: 'text-emerald-400' },
  FWD: { bg: 'bg-rose-500/20 border-rose-500/40', text: 'text-rose-400' },
};

const getSportmonksMatchState = (match: any): string =>
  String(
    match?.state?.developer_name ||
      match?.state?.state ||
      match?.state?.short_name ||
      match?.status ||
      ''
  )
    .trim()
    .toUpperCase();

const isSportmonksPreMatch = (match: any): boolean => {
  const matchState = getSportmonksMatchState(match);
  return (
    matchState === 'NS' ||
    (!match?.minute && matchState !== 'HT' && !matchState.includes('INPLAY'))
  );
};

const formatSportmonksMatchEvent = (ev: any): {
  minuteLabel: string;
  icon?: React.ReactNode;
  label: string;
  badge: string;
  labelClass: string;
  badgeClass: string;
  detailText: string;
  assistPlayer?: string;
} => {
  const typeId = Number(ev?.type_id);
  const rawCode = String(ev?.type?.code || ev?.type?.developer_name || '').toLowerCase();
  const rawName = String(ev?.type?.name || '').toLowerCase();
  const primaryPlayer = String(ev?.player_name || ev?.player?.display_name || '').trim();
  const relatedPlayer = String(
    ev?.related_player_name || ev?.related_player?.display_name || ''
  ).trim();
  const baseMin = Number(ev?.minute) || 0;
  const extraMin = Number(ev?.extra_minute) || 0;
  const minuteLabel = extraMin > 0 ? `${baseMin}+${extraMin}'` : `${baseMin}'`;

  if (
    typeId === 15 ||
    rawCode.includes('owngoal') ||
    rawCode.includes('own_goal') ||
    rawName.includes('own goal')
  ) {
    return {
      minuteLabel,
      icon: <SoccerBallIcon variant="ownGoal" className="w-3.5 h-3.5" />,
      label: 'Autogol',
      badge: 'AUTOGOL',
      labelClass: 'text-rose-300',
      badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
      detailText: primaryPlayer || 'Jucător',
    };
  }

  if (
    typeId === 17 ||
    rawCode.includes('missed_penalty') ||
    rawCode.includes('missed-penalty') ||
    (rawName.includes('missed') && rawName.includes('pen'))
  ) {
    return {
      minuteLabel,
      label: '❌ Penalty Ratat',
      badge: 'RATAT',
      labelClass: 'text-rose-300',
      badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
      detailText: primaryPlayer || 'Jucător',
    };
  }

  if (
    typeId === 16 ||
    (rawCode.includes('penalty') && !rawCode.includes('miss')) ||
    (rawName.includes('penalty') && !rawName.includes('miss'))
  ) {
    return {
      minuteLabel,
      icon: <SoccerBallIcon variant="goal" className="w-3.5 h-3.5" />,
      label: 'Gol',
      badge: 'PEN',
      labelClass: 'text-emerald-300',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
      detailText: primaryPlayer || 'Jucător',
    };
  }

  if (
    typeId === 14 ||
    (rawCode.includes('goal') && !rawCode.includes('own')) ||
    (rawName.includes('goal') && !rawName.includes('own'))
  ) {
    return {
      minuteLabel,
      icon: <SoccerBallIcon variant="goal" className="w-3.5 h-3.5" />,
      label: 'Gol',
      badge: 'GOL',
      labelClass: 'text-emerald-300',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
      detailText: primaryPlayer || 'Jucător',
      assistPlayer: relatedPlayer || undefined,
    };
  }

  if (typeId === 18 || rawCode.includes('sub') || rawName.includes('sub')) {
    return {
      minuteLabel,
      label: '🔄 Schimbare',
      badge: 'SUB',
      labelClass: 'text-sky-300',
      badgeClass: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
      detailText:
        primaryPlayer && relatedPlayer
          ? `${primaryPlayer} ⇄ ${relatedPlayer}`
          : primaryPlayer || relatedPlayer || 'Jucător',
    };
  }

  if (
    typeId === 21 ||
    rawCode.includes('yellowred') ||
    rawCode.includes('yellow-red') ||
    rawName.includes('2nd yellow') ||
    rawName.includes('second yellow') ||
    typeId === 20 ||
    rawCode === 'redcard' ||
    rawName === 'redcard' ||
    rawName.includes('red card')
  ) {
    return {
      minuteLabel,
      icon: <CardIcon variant="red" />,
      label: 'Cartonaș roșu',
      badge: 'ROȘU',
      labelClass: 'text-rose-300',
      badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-500/30',
      detailText: primaryPlayer || 'Jucător',
    };
  }

  if (
    typeId === 19 ||
    rawCode === 'yellowcard' ||
    rawName === 'yellowcard' ||
    rawName.includes('yellow card')
  ) {
    return {
      minuteLabel,
      icon: <CardIcon variant="yellow" />,
      label: 'Cartonaș galben',
      badge: 'GALBEN',
      labelClass: 'text-amber-300',
      badgeClass: 'bg-amber-500/15 text-amber-300 border border-amber-500/30',
      detailText: primaryPlayer || 'Jucător',
    };
  }

  if (typeId === 10 || rawCode === 'var' || rawName === 'var' || rawName.includes('var')) {
    return {
      minuteLabel,
      label: '📺 VAR',
      badge: 'VAR',
      labelClass: 'text-indigo-300',
      badgeClass: 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30',
      detailText: primaryPlayer || 'Verificare VAR',
    };
  }

  return {
    minuteLabel,
    label: 'Eveniment',
    badge: 'INFO',
    labelClass: 'text-slate-200',
    badgeClass: 'bg-slate-800 text-slate-300 border border-slate-700',
    detailText: primaryPlayer || 'Jucător',
  };
};

export const LiveMatchdayView: React.FC = () => {
  const {
    user,
    fixtures,
    players,
    allPlayers,
    clubs,
    squad,
    frozenMatchdayLineup,
    squadPointsMatchday,
    isLineupLocked,
    isOverdraftPenalized,
    demoEvents,
    demoEventsByPlayer,
    pendingDemoMatchSave,
    showDemoSaveModal,
    setShowDemoSaveModal,
    confirmSaveDemoMatch,
    cancelDemoMatch,
    sportmonksScores,
    sportmonksActiveMatches,
    testFixturesEnabled,
    toggleTestFixtures,
    leagueMembers,
    currentRound,
    currentSeasonGameweek,
    nextMatch,
    hasSportmonksToken,
    isSyncingOverview,
  } = useFantasy();

  const [countdown, setCountdown] = useState<{ days: string; hours: string; minutes: string; seconds: string }>({
    days: '00',
    hours: '00',
    minutes: '00',
    seconds: '00',
  });

  useEffect(() => {
    if (!nextMatch?.kickoffTimestamp) {
      setCountdown({ days: '00', hours: '00', minutes: '00', seconds: '00' });
      return;
    }
    const update = () => {
      const diff = Math.max(0, nextMatch.kickoffTimestamp - Date.now());
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);
      setCountdown({
        days: String(days).padStart(2, '0'),
        hours: String(hours).padStart(2, '0'),
        minutes: String(minutes).padStart(2, '0'),
        seconds: String(seconds).padStart(2, '0'),
      });
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [nextMatch]);

  // Primary tab is "myPlayers" as requested by user
  const [activeTab, setActiveTab] = useState<'myPlayers' | 'fixtures' | 'matchdayLeaderboard'>('myPlayers');
  const [selectedFixtureId, setSelectedFixtureId] = useState<string>('');
  const [showProUpgradeModal, setShowProUpgradeModal] = useState(false);
  const [selectedMemberForSquad, setSelectedMemberForSquad] = useState<LeagueMember | null>(null);

  // Selected player for "Flux Evenimente Live & Puncte" modal
  const [selectedPlayerForLive, setSelectedPlayerForLive] = useState<{
    player: Player;
    fixture?: Fixture;
    isCaptain: boolean;
    isStarter: boolean;
  } | null>(null);

  const resolveClub = (clubId?: string) =>
    clubId ? clubs.find((c) => c.id === clubId) || SUPERLIGA_CLUBS.find((c) => c.id === clubId) : undefined;

  const selectedFixture = fixtures.find((f) => f.id === selectedFixtureId) || fixtures[0];
  const homeClub = resolveClub(selectedFixture?.homeClubId);
  const awayClub = resolveClub(selectedFixture?.awayClubId);

  // Rezolvăm jucătorii din allPlayers cu fallback/prioritate din players (ca să găsim și jucătorii vânduți după lock)
  const playerByIdMap = useMemo(() => {
    const map = new Map<string, Player>();
    allPlayers.forEach((p) => map.set(p.id, p));
    players.forEach((p) => map.set(p.id, p));
    return map;
  }, [allPlayers, players]);

  const matchdayStartingSlots =
    isLineupLocked && frozenMatchdayLineup
      ? frozenMatchdayLineup.startingSlots
      : squad.startingSlots;
  const matchdayCaptainId =
    isLineupLocked && frozenMatchdayLineup
      ? frozenMatchdayLineup.captainPlayerId
      : squad.captainPlayerId;

  // Find user's starters (din snapshot-ul înghețat dacă etapa e blocată)
  const starterIds = Object.values(matchdayStartingSlots).filter(Boolean) as string[];
  const starterPlayers = starterIds.map((id) => playerByIdMap.get(id)).filter(Boolean) as Player[];

  // Find user's bench players
  const benchPlayers = squad.benchPlayerIds.map((id) => playerByIdMap.get(id)).filter(Boolean) as Player[];

  const effectiveGameweek = currentSeasonGameweek ?? currentRound ?? null;

  const hasActiveLiveMatch = useMemo(
    () =>
      (Array.isArray(sportmonksActiveMatches) && sportmonksActiveMatches.length > 0) ||
      fixtures.some((f) => f.isLive),
    [sportmonksActiveMatches, fixtures]
  );

  const membersForMatchday = useMemo(() => {
    return leagueMembers.map((member) => {
      const lineupSlots =
        member.startingLineup && member.startingLineup.length > 0
          ? member.startingLineup
          : member.id === user.id
          ? Object.entries(matchdayStartingSlots)
              .filter(([, pId]) => Boolean(pId))
              .map(([slotLabel, pId]) => ({
                slotLabel: slotLabel.toUpperCase(),
                playerId: pId!,
                isCaptain: matchdayCaptainId === pId,
              }))
          : [];

      const computedLivePts =
        member.id === user.id && isOverdraftPenalized
          ? 0
          : lineupSlots.reduce((sum, slot) => {
              const player = playerByIdMap.get(slot.playerId);
              if (!player) return sum;
              const playerFixture = findPlayerFixture(fixtures, player.clubId);
              const basePts = resolvePlayerCurrentMatchdayPoints({
                player,
                fixture: playerFixture,
                currentSeasonGameweek: effectiveGameweek,
                sportmonksScores,
                sportmonksActiveMatches,
              });
              const isFinishedCaptain = Boolean(slot.isCaptain && playerFixture?.isFinished);
              return sum + (isFinishedCaptain ? basePts * 2 : basePts);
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
    matchdayStartingSlots,
    matchdayCaptainId,
    isOverdraftPenalized,
    playerByIdMap,
    fixtures,
    effectiveGameweek,
    sportmonksScores,
    sportmonksActiveMatches,
    hasActiveLiveMatch,
  ]);

  const sortedMatchdayMembers = useMemo(
    () => sortLeaderboardMembers(membersForMatchday, 'matchday'),
    [membersForMatchday]
  );

  // Helper to find what match a player is currently playing in this matchday
  const getPlayerFixture = (clubId: string): Fixture | undefined => {
    return findPlayerFixture(fixtures, clubId);
  };

  const getPlayerBaseMatchdayPoints = (p: Player): number => {
    return resolvePlayerCurrentMatchdayPoints({
      player: p,
      fixture: getPlayerFixture(p.clubId),
      currentSeasonGameweek: effectiveGameweek,
      sportmonksScores,
      sportmonksActiveMatches,
    });
  };

  // Calculare punctaj afișat în pagina MECI: 1x în timpul meciului, ×2 pentru căpitan doar după FT
  const getPlayerMatchdayPoints = (p: Player): number => {
    const basePts = getPlayerBaseMatchdayPoints(p);
    const fixture = getPlayerFixture(p.clubId);
    const isFinishedCaptain =
      starterIds.includes(p.id) &&
      matchdayCaptainId === p.id &&
      Boolean(fixture?.isFinished);
    return isFinishedCaptain ? basePts * 2 : basePts;
  };

  // Sortare Titulari descrescător după puncte (sau alfabetic când soldul e negativ ca să nu dezvăluim ordinea punctelor)
  const sortedStarterPlayers = useMemo(() => {
    return [...starterPlayers].sort((a, b) => {
      if (!isOverdraftPenalized) {
        const ptsA = getPlayerMatchdayPoints(a);
        const ptsB = getPlayerMatchdayPoints(b);
        if (ptsB !== ptsA) return ptsB - ptsA;
      }
      return a.name.localeCompare(b.name);
    });
  }, [starterPlayers, sportmonksScores, fixtures, effectiveGameweek, sportmonksActiveMatches, isOverdraftPenalized, matchdayCaptainId]);

  // Sortare Rezerve descrescător după puncte (sau alfabetic când soldul e negativ)
  const sortedBenchPlayers = useMemo(() => {
    return [...benchPlayers].sort((a, b) => {
      if (!isOverdraftPenalized) {
        const ptsA = getPlayerMatchdayPoints(a);
        const ptsB = getPlayerMatchdayPoints(b);
        if (ptsB !== ptsA) return ptsB - ptsA;
      }
      return a.name.localeCompare(b.name);
    });
  }, [benchPlayers, sportmonksScores, fixtures, effectiveGameweek, sportmonksActiveMatches, isOverdraftPenalized, matchdayCaptainId]);

  // Render a player card inside the "Jucătorii Tăi" section
  const renderPlayerRow = (player: Player, isStarter: boolean, rankIndex?: number) => {
    const isCaptain = matchdayCaptainId === player.id;
    const playerClub = resolveClub(player.clubId);
    const fixture = getPlayerFixture(player.clubId);
    const posFullName = fullPosMap[player.position];
    const posStyle = posColorMap[player.position];

    // Determine opponent and status
    const isHome = fixture?.homeClubId === player.clubId;
    const oppClubId = isHome ? fixture?.awayClubId : fixture?.homeClubId;
    const oppClub = resolveClub(oppClubId);

    const currentBasePts = getPlayerBaseMatchdayPoints(player);
    const isFinished = Boolean(fixture?.isFinished);
    const ptsEarned =
      isStarter && isCaptain && isFinished && !isOverdraftPenalized
        ? currentBasePts * 2
        : currentBasePts;
    const hidePlayerLivePoints =
      !BETA_FEATURES.unlockLivePlayerDetailsForAll &&
      (!user.membership || user.membership === 'gratuit') &&
      !isFinished;

    return (
      <div
        key={player.id}
        onClick={() => {
          if (hidePlayerLivePoints) {
            setShowProUpgradeModal(true);
            return;
          }
          setSelectedPlayerForLive({
            player: { ...player, pointsMatchday: currentBasePts },
            fixture,
            isCaptain,
            isStarter,
          });
        }}
        className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
          isStarter
            ? 'bg-slate-900/90 border-slate-800 hover:border-emerald-500/60 hover:bg-slate-800/80'
            : 'bg-slate-900/60 border-slate-800/70 hover:border-slate-700'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {typeof rankIndex === 'number' && (
            <span
              className={`w-6 h-6 rounded-lg flex items-center justify-center font-mono font-black text-[11px] shrink-0 ${
                rankIndex === 0
                  ? 'bg-amber-400 text-slate-950 shadow-sm shadow-amber-400/30'
                  : rankIndex === 1
                  ? 'bg-slate-300 text-slate-950'
                  : rankIndex === 2
                  ? 'bg-amber-700 text-amber-100'
                  : 'bg-slate-800 text-slate-400 border border-slate-700/60'
              }`}
            >
              #{rankIndex + 1}
            </span>
          )}
          <div className="relative shrink-0">
            <img
              src={getPlayerDisplayAvatar(player, user.membership)}
              alt={player.name}
              className="w-10 h-10 rounded-xl object-cover border border-slate-700 shadow-sm"
              onError={(e) => {
                (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(player.name)}&background=0f172a&color=05df72&bold=true`;
              }}
            />
            {isCaptain && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-black text-[10px] flex items-center justify-center shadow border border-amber-200">
                C
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            {/* Rândul 1: doar badge-ul de poziție */}
            <div>
              <span className={`inline-flex items-center text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg border ${posStyle.bg} ${posStyle.text}`}>
                {posFullName}
              </span>
            </div>

            {/* Rândul 2: numele jucătorului */}
            <span className="text-sm font-extrabold uppercase tracking-tight text-white truncate block">
              {player.name}
            </span>

            {/* Rândul 3: meciul + scorul/ora */}
            <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
              <span className="font-semibold text-slate-300">{playerClub?.shortName || player.clubId.toUpperCase()}</span>
              {fixture ? (
                <>
                  <span>vs</span>
                  <span className="text-slate-300">
                    {oppClub?.shortName || (isHome ? fixture.awayClubShort : fixture.homeClubShort) || oppClubId?.toUpperCase()}
                  </span>
                  {fixture.isLive ? (
                    <span className="font-mono text-[10px] font-bold text-rose-400 bg-rose-950/60 border border-rose-800 px-1.5 py-0.2 rounded-full flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                      {fixture.minute}&apos; ({fixture.homeScore}-{fixture.awayScore})
                    </span>
                  ) : fixture.isFinished ? (
                    <span className="font-mono text-[10px] text-slate-400 bg-slate-800 px-1.5 py-0.2 rounded-full">
                      Fin ({fixture.homeScore}-{fixture.awayScore})
                    </span>
                  ) : (
                    <span className="text-[10px] text-emerald-400 font-mono">
                      {fixture.scheduledTime}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-500 text-[10px]">Fără meci în etapă</span>
              )}
            </div>
          </div>
        </div>

        {/* Right side: Points badge and action prompt */}
        <div className="flex items-center gap-2.5 shrink-0">
          {isOverdraftPenalized ? (
            <div className="text-right flex flex-col items-end justify-center">
              <span className="px-2.5 py-1 rounded-xl bg-slate-800/90 text-amber-300 font-mono text-xs font-bold border border-amber-500/30 inline-flex items-center gap-1.5">
                <Lock className="w-3 h-3 text-amber-400" />
                <span>—</span>
              </span>
              <span className="text-[9px] text-amber-400/90 font-semibold block mt-0.5">
                Blocat
              </span>
            </div>
          ) : hidePlayerLivePoints ? (
            <div className="text-right">
              <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 font-mono text-[10px] font-bold border border-slate-700/60 inline-flex items-center gap-1">
                <Lock className="w-3 h-3 text-amber-400" />
                <span>După final</span>
              </span>
              <span className="text-[9px] text-amber-400 font-medium block flex items-center gap-0.5 justify-end mt-0.5">
                <span>Deblocabil PRO</span>
              </span>
            </div>
          ) : (
            <div className="text-right flex flex-col items-end justify-center">
              <AnimatedScoreBadge score={ptsEarned} prefixPlus={true} suffix="pts" size="md" />
              <span className="text-[9px] text-emerald-400/90 font-medium block flex items-center gap-0.5 justify-end mt-0.5">
                <span>Flux Live</span>
                <ChevronRight className="w-3 h-3 text-emerald-400" />
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3.5 pb-20">
      {/* Overdraft Alert Banner if team is negative at round start */}
      {isOverdraftPenalized && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 shadow-md">
          <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 shrink-0 mt-0.5">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-black uppercase tracking-wider text-amber-300">
                Avertisment Sold Negativ (<span className="text-rose-400">{formatCurrency(user.budget)}</span>)
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                Puncte Înghețate în Clasament
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">
              Contul tău are sold negativ. Punctele jucătorilor și ale echipei sunt blocate și nu se acordă în clasamentul live sau general până când soldul nu revine pe plus înainte de salvarea etapei!
            </p>
          </div>
        </div>
      )}

      {isLineupLocked && !isOverdraftPenalized && user.budget < 0 && (
        <div className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-start gap-2.5 shadow-sm">
          <div className="p-1.5 rounded-xl bg-sky-500/20 text-sky-400 shrink-0 mt-0.5">
            <Info className="w-4 h-4" />
          </div>
          <p className="text-xs text-slate-200 leading-relaxed">
            Sold negativ pentru etapa următoare (
            <span className="font-bold text-rose-400">{formatCurrency(user.budget)}</span>
            ): revino pe plus înainte de startul etapei următoare. Punctele etapei curente nu sunt afectate.
          </p>
        </div>
      )}

      {/* Meciuri Live / Pre-Match Sportmonks (când există meciuri active în snapshot) */}
      {sportmonksActiveMatches && sportmonksActiveMatches.length > 0 && (() => {
        const allActiveMatchesPreMatch = sportmonksActiveMatches.every(isSportmonksPreMatch);
        return (
        <div className="space-y-3">
          <div
            className={`p-4 rounded-2xl bg-gradient-to-br border shadow-xl space-y-3 ${
              allActiveMatchesPreMatch
                ? 'from-sky-950/30 via-slate-900 to-slate-950 border-sky-500/40'
                : 'from-amber-950/40 via-slate-900 to-slate-950 border-amber-500/50'
            }`}
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                {allActiveMatchesPreMatch ? (
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                )}
                <h3
                  className={`text-xs font-black uppercase tracking-wider flex items-center gap-1.5 flex-wrap ${
                    allActiveMatchesPreMatch ? 'text-sky-300' : 'text-amber-400'
                  }`}
                >
                  <span>
                    {allActiveMatchesPreMatch
                      ? 'Meciuri SuperLiga (Sportmonks v3)'
                      : 'Meciuri Live SuperLiga (Sportmonks v3)'}
                  </span>
                  {allActiveMatchesPreMatch ? (
                    <span className="bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[9px] font-bold px-2 py-0.5 rounded-full normal-case tracking-normal">
                      Echipe confirmate · Începe în curând
                    </span>
                  ) : (
                    <span className="bg-rose-600 text-white text-[8px] font-black px-1.5 py-0.2 rounded-full">
                      INPLAY
                    </span>
                  )}
                </h3>
              </div>
              {testFixturesEnabled && (
                <button
                  onClick={toggleTestFixtures}
                  className="text-[10px] text-slate-400 hover:text-slate-200 bg-slate-900 px-2 py-0.5 rounded-md border border-slate-800"
                >
                  Închide Test
                </button>
              )}
            </div>

            {sportmonksActiveMatches.map((match: any, idx: number) => {
              const homePart = match.participants?.find((p: any) => p.meta?.location === 'home') || match.participants?.[0] || { name: 'Gazde' };
              const awayPart = match.participants?.find((p: any) => p.meta?.location === 'away') || match.participants?.[1] || { name: 'Oaspeți' };
              const homeScore =
                match.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'home' || s.participant_id === homePart.id))?.score?.goals ??
                match.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
                match.homeScore ?? 0;
              const awayScore =
                match.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'away' || s.participant_id === awayPart.id))?.score?.goals ??
                match.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
                match.awayScore ?? 0;
              const sortedLiveEvents = [...(Array.isArray(match.events) ? match.events : [])].sort(
                (a: any, b: any) => {
                  const minDiff = (Number(b?.minute) || 0) - (Number(a?.minute) || 0);
                  if (minDiff !== 0) return minDiff;
                  const extraDiff = (Number(b?.extra_minute) || 0) - (Number(a?.extra_minute) || 0);
                  if (extraDiff !== 0) return extraDiff;
                  return (Number(b?.sort_order ?? b?.id) || 0) - (Number(a?.sort_order ?? a?.id) || 0);
                }
              );
              const matchState = getSportmonksMatchState(match);
              const isPreMatch = isSportmonksPreMatch(match);

              return (
                <div key={match.id || idx} className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between text-center gap-2">
                    <div className="flex-1 text-left min-w-0">
                      <span className="text-xs font-black text-white truncate block">{homePart.name}</span>
                      <span className="text-[10px] text-slate-400">Gazde</span>
                    </div>
                    <div className="px-3 shrink-0">
                      <span className="font-mono text-xl font-black text-emerald-400">
                        {homeScore} - {awayScore}
                      </span>
                      {isPreMatch ? (
                        <span className="mt-1 inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          Echipe confirmate · Începe în curând
                        </span>
                      ) : (
                        <span className="block text-[9px] font-bold text-amber-400 animate-pulse">
                          {match.minute ? `${match.minute}' LIVE` : matchState === 'HT' ? 'HT · LIVE' : 'INPLAY'}
                        </span>
                      )}
                    </div>
                    <div className="flex-1 text-right min-w-0">
                      <span className="text-xs font-black text-white truncate block">{awayPart.name}</span>
                      <span className="text-[10px] text-slate-400">Oaspeți</span>
                    </div>
                  </div>

                  {sortedLiveEvents.length > 0 && (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto pt-2 border-t border-slate-800/80 pr-1">
                      <span className="text-[9px] font-bold uppercase text-slate-400 block">
                        Evenimente Extrase în Direct ({sortedLiveEvents.length}):
                      </span>
                      {sortedLiveEvents.map((ev: any, eIdx: number) => {
                        const formatted = formatSportmonksMatchEvent(ev);
                        return (
                          <div
                            key={ev.id || eIdx}
                            className="text-[11px] text-slate-300 flex items-center justify-between gap-2"
                          >
                            <span className="min-w-0 break-words leading-snug inline-flex items-center flex-wrap gap-1">
                              <span className="font-mono text-slate-400">
                                {formatted.minuteLabel}
                              </span>
                              {formatted.icon && (
                                <span className="inline-flex items-center">{formatted.icon}</span>
                              )}
                              <b className={`${formatted.labelClass} font-bold`}>
                                {formatted.label}
                              </b>
                              <span aria-hidden="true">·</span>
                              <span className="text-slate-200">{formatted.detailText}</span>
                              {formatted.assistPlayer && (
                                <span className="inline-flex items-center gap-1 text-slate-400">
                                  (
                                  <FootballBootIcon className="w-3.5 h-3.5" />
                                  <span>Pasă de gol: {formatted.assistPlayer})</span>
                                </span>
                              )}
                            </span>
                            <span
                              className={`font-mono font-bold text-[9px] px-1.5 py-0.5 rounded shrink-0 ${formatted.badgeClass}`}
                            >
                              {formatted.badge}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Info Bar for Live / Pre-Match */}
          <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center gap-2 shadow-md">
            <Activity className={`w-4 h-4 shrink-0 ${allActiveMatchesPreMatch ? 'text-sky-400' : 'text-emerald-400 animate-pulse'}`} />
            <span className="text-xs font-bold text-slate-200">
              {allActiveMatchesPreMatch
                ? 'Echipele de start sunt confirmate. Punctele live pornesc la fluierul de start.'
                : 'Punctajele fotbaliștilor se actualizează automat prin Sportmonks v3.'}
            </span>
          </div>
        </div>
        );
      })()}

      {/* Main Sub-Navigation Tabs: Grid egal 3 coloane (Jucători / Clasament / Meciuri) */}
      <div className="grid grid-cols-3 gap-1 p-1 items-stretch w-full overflow-hidden bg-slate-900 border border-slate-800 rounded-2xl">
        <button
          type="button"
          onClick={() => setActiveTab('myPlayers')}
          className={`h-full min-h-[46px] px-1.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
            activeTab === 'myPlayers'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Jucători</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('matchdayLeaderboard')}
          className={`h-full min-h-[46px] px-1.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
            activeTab === 'matchdayLeaderboard'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 shrink-0" />
          <span>Clasament</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('fixtures')}
          className={`h-full min-h-[46px] px-1.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
            activeTab === 'fixtures'
              ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Flame className="w-3.5 h-3.5 shrink-0" />
          <span>Meciuri</span>
        </button>
      </div>

      {/* TAB 1: JUCĂTORII MEI PENTRU ETAPA CURENTĂ */}
      {activeTab === 'myPlayers' && (
        <div className="space-y-4">
          {/* Card Puncte pe lățime completă cu badge LIVE centrat sus */}
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 text-center shadow-md flex flex-col items-center">
            <span className="mx-auto mb-1.5 inline-flex items-center justify-center bg-rose-600 text-white px-2.5 py-0.5 text-[10px] sm:text-xs font-black tracking-wider rounded-full animate-pulse shadow-sm shadow-rose-600/40">
              LIVE
            </span>
            <span className="text-[11px] uppercase font-bold text-slate-400 tracking-wider block mb-1">
              Puncte
            </span>
            <AnimatedScoreBadge score={isOverdraftPenalized ? 0 : squadPointsMatchday} prefixPlus={false} suffix="pts" size="xl" />
            {isOverdraftPenalized && (
              <span className="text-[10px] font-bold text-amber-400 block mt-1">
                Blocat · Sold negativ
              </span>
            )}
          </div>

          {/* Section: Titulari (Primul 11) - Sortați descrescător după puncte */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Titulari în Etapă ({starterPlayers.length}/11)
                </h3>
              </div>
            </div>

            {sortedStarterPlayers.length === 0 ? (
              <div className="p-6 rounded-2xl bg-slate-900/60 border border-dashed border-slate-800 text-center text-xs text-slate-400">
                Nu ai selectat încă niciun titular în primul 11. Mergi la secțiunea <b>Echipa</b> pentru a-ți așeza formația!
              </div>
            ) : (
              <div className="space-y-2">
                {sortedStarterPlayers.map((p, idx) => renderPlayerRow(p, true, idx))}
              </div>
            )}
          </div>

          {/* Section: Rezerve pe bancă - Sortate descrescător după puncte */}
          {sortedBenchPlayers.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-slate-500" />
                  <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Bancă de Rezerve ({benchPlayers.length})
                  </h3>
                </div>
                <span className="text-[11px] text-slate-500">Flux meciuri</span>
              </div>

              <div className="space-y-2">
                {sortedBenchPlayers.map((p, idx) => renderPlayerRow(p, false, idx + sortedStarterPlayers.length))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MECIURI ETAPĂ & SCOREBOARD */}
      {activeTab === 'fixtures' && (
        <div className="space-y-4">
          {/* Următorul Meci Programat (mutat în tab-ul Meciuri Etapă) */}
          {!(sportmonksActiveMatches && sportmonksActiveMatches.length > 0) && (
            <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-900/95 to-slate-950 border border-slate-800 shadow-xl space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 font-black text-xs uppercase tracking-wider border border-emerald-500/20">
                    SuperLiga României{nextMatch?.round ? ` · Etapa ${nextMatch.round}` : currentRound ? ` · Etapa ${currentRound}` : ''}
                  </span>
                </div>
                <span className="text-xs text-slate-400 font-medium flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Următorul Meci Programat</span>
                </span>
              </div>

              {nextMatch ? (
                <div className="flex flex-col md:flex-row items-center justify-between gap-6 py-2">
                  {/* Echipele */}
                  <div className="flex items-center justify-center gap-6 w-full md:w-auto text-center">
                    <div className="flex flex-col items-center gap-1.5">
                      {nextMatch.homeClubLogo ? (
                        <img
                          src={nextMatch.homeClubLogo}
                          alt={nextMatch.homeClubName}
                          className="w-12 h-12 rounded-2xl object-contain bg-slate-800/80 p-1.5 border border-white/10 shadow-md"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-2xl bg-slate-800 flex items-center justify-center text-white font-black text-sm shadow-md border border-white/10">
                          {nextMatch.homeClubShort}
                        </div>
                      )}
                      <span className="text-xs font-black text-white">{nextMatch.homeClubName}</span>
                      <span className="text-[10px] text-slate-400">Gazde</span>
                    </div>

                    <div className="flex flex-col items-center px-3">
                      <span className="text-xs font-black text-slate-500 uppercase tracking-widest">VS</span>
                      <span className="text-[11px] font-mono text-emerald-400 font-bold mt-1">
                        {nextMatch.scheduledTime}
                      </span>
                      <span className="text-[10px] text-slate-400 mt-0.5 truncate max-w-[160px]">
                        {nextMatch.stadium}
                      </span>
                    </div>

                    <div className="flex flex-col items-center gap-1.5">
                      {nextMatch.awayClubLogo ? (
                        <img
                          src={nextMatch.awayClubLogo}
                          alt={nextMatch.awayClubName}
                          className="w-12 h-12 rounded-2xl object-contain bg-slate-800/80 p-1.5 border border-white/10 shadow-md"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-2xl bg-slate-800 flex items-center justify-center text-white font-black text-sm shadow-md border border-white/10">
                          {nextMatch.awayClubShort}
                        </div>
                      )}
                      <span className="text-xs font-black text-white">{nextMatch.awayClubName}</span>
                      <span className="text-[10px] text-slate-400">Oaspeți</span>
                    </div>
                  </div>

                  {/* Countdown Timer */}
                  <div className="flex flex-col items-center md:items-end">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider mb-1.5">
                      Timp până la start
                    </span>
                    <div className="flex items-center gap-1.5 font-mono">
                      {Number(countdown.days) > 0 && (
                        <>
                          <div className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-center min-w-[44px]">
                            <span className="text-base font-black text-white">{countdown.days}</span>
                            <span className="text-[8px] uppercase tracking-wider text-slate-400 block">Zile</span>
                          </div>
                          <span className="text-slate-600 font-bold">:</span>
                        </>
                      )}
                      <div className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-center min-w-[44px]">
                        <span className="text-base font-black text-white">{countdown.hours}</span>
                        <span className="text-[8px] uppercase tracking-wider text-slate-400 block">Ore</span>
                      </div>
                      <span className="text-slate-600 font-bold">:</span>
                      <div className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-center min-w-[44px]">
                        <span className="text-base font-black text-white">{countdown.minutes}</span>
                        <span className="text-[8px] uppercase tracking-wider text-slate-400 block">Min</span>
                      </div>
                      <span className="text-slate-600 font-bold">:</span>
                      <div className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-center min-w-[44px]">
                        <span className="text-base font-black text-emerald-400">{countdown.seconds}</span>
                        <span className="text-[8px] uppercase tracking-wider text-slate-400 block">Sec</span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-4 text-center text-xs text-slate-400">
                  {!hasSportmonksToken
                    ? 'Sincronizarea cu Sportmonks este temporar indisponibilă.'
                    : isSyncingOverview
                    ? 'Se sincronizează programul oficial din Sportmonks...'
                    : 'Nu există meciuri programate momentan.'}
                </div>
              )}
            </div>
          )}

          {fixtures.length === 0 ? (
            <div className="p-8 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-2">
              <p className="text-xs font-bold text-slate-300">
                Niciun meci încărcat pentru etapa curentă.
              </p>
              <p className="text-[11px] text-slate-400">
                {!hasSportmonksToken
                  ? 'Sincronizarea cu Sportmonks este temporar indisponibilă.'
                  : 'Nu există meciuri programate momentan.'}
              </p>
            </div>
          ) : (
            <>
              {/* Fixtures Horizontal Scroller */}
              <div className="flex gap-2.5 overflow-x-auto pb-1">
                {fixtures.map((fix) => {
                  const hClub = resolveClub(fix.homeClubId);
                  const aClub = resolveClub(fix.awayClubId);
                  const isSelected = selectedFixture?.id === fix.id;

                  return (
                    <div
                      key={fix.id}
                      onClick={() => setSelectedFixtureId(fix.id)}
                      className={`shrink-0 w-64 p-3 rounded-2xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-slate-800/90 border-emerald-500 shadow-lg shadow-emerald-500/10'
                          : 'bg-slate-900/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] mb-2">
                        <span className="text-slate-400">Etapa {fix.round}</span>
                        {fix.isLive ? (
                          <span className="font-mono font-bold text-rose-400 bg-rose-950/60 border border-rose-800 px-1.5 py-0.2 rounded-full text-[10px] flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                            {fix.minute}&apos;
                          </span>
                        ) : fix.isFinished ? (
                          <span className="text-slate-400 font-mono text-[10px]">Final</span>
                        ) : (
                          <span className="text-emerald-400 text-[10px]">{fix.scheduledTime}</span>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white truncate max-w-[140px]">
                            {fix.homeClubShort || hClub?.shortName || fix.homeClubId}
                          </span>
                          <span className="font-mono font-bold text-sm text-white">
                            {fix.isLive || fix.isFinished ? fix.homeScore : '-'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white truncate max-w-[140px]">
                            {fix.awayClubShort || aClub?.shortName || fix.awayClubId}
                          </span>
                          <span className="font-mono font-bold text-sm text-white">
                            {fix.isLive || fix.isFinished ? fix.awayScore : '-'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active Fixture Big Scoreboard */}
              {selectedFixture && (
                <div className="p-5 bg-gradient-to-b from-slate-800/80 to-slate-900/90 border border-slate-700/80 rounded-3xl shadow-xl">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-4">
                    <span>{selectedFixture.stadium || homeClub?.stadium || 'Stadion SuperLiga'}</span>
                    {selectedFixture.isLive ? (
                      <span className="text-rose-400 font-mono font-bold text-sm bg-rose-950/80 border border-rose-800 px-2.5 py-0.5 rounded-full flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                        Minutul {selectedFixture.minute}&apos; (LIVE)
                      </span>
                    ) : (
                      <span className="text-slate-400">{selectedFixture.scheduledTime}</span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 items-center text-center">
                    <div className="flex flex-col items-center">
                      {selectedFixture.homeClubLogo ? (
                        <img
                          src={selectedFixture.homeClubLogo}
                          alt={selectedFixture.homeClubName || homeClub?.name}
                          className="w-12 h-12 rounded-2xl object-contain bg-slate-800/80 p-1.5 border border-white/10 shadow-md mb-2"
                        />
                      ) : (
                        <div
                          className="w-12 h-12 rounded-2xl flex items-center justify-center font-black text-sm text-white shadow-md mb-2"
                          style={{ backgroundColor: homeClub?.logoColor || '#333' }}
                        >
                          {selectedFixture.homeClubShort || homeClub?.badgeText || 'H'}
                        </div>
                      )}
                      <span className="text-sm font-bold text-white truncate w-full">
                        {selectedFixture.homeClubName || homeClub?.name}
                      </span>
                    </div>

                    <div>
                      <div className="font-mono text-3xl font-black text-white tracking-wider">
                        {selectedFixture.isLive || selectedFixture.isFinished
                          ? `${selectedFixture.homeScore} - ${selectedFixture.awayScore}`
                          : 'VS'}
                      </div>
                      <span className="text-[11px] text-emerald-400 font-semibold block mt-1">
                        Etapa {selectedFixture.round}
                      </span>
                    </div>

                    <div className="flex flex-col items-center">
                      {selectedFixture.awayClubLogo ? (
                        <img
                          src={selectedFixture.awayClubLogo}
                          alt={selectedFixture.awayClubName || awayClub?.name}
                          className="w-12 h-12 rounded-2xl object-contain bg-slate-800/80 p-1.5 border border-white/10 shadow-md mb-2"
                        />
                      ) : (
                        <div
                          className="w-12 h-12 rounded-2xl flex items-center justify-center font-black text-sm text-white shadow-md mb-2"
                          style={{ backgroundColor: awayClub?.logoColor || '#555' }}
                        >
                          {selectedFixture.awayClubShort || awayClub?.badgeText || 'A'}
                        </div>
                      )}
                      <span className="text-sm font-bold text-white truncate w-full">
                        {selectedFixture.awayClubName || awayClub?.name}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Live Action Ticker Feed (Kickbase real-time log) */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4">
                <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-3 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400" /> Flux Evenimente Live &amp; Puncte
                </h3>

                {selectedFixture?.events && selectedFixture.events.length > 0 ? (
                  <div className="space-y-2.5">
                    {[...selectedFixture.events]
                      .sort((a, b) => b.minute - a.minute)
                      .map((ev) => {
                      const isStarter = Object.values(matchdayStartingSlots).includes(ev.playerId);
                      const isCaptain = matchdayCaptainId === ev.playerId;
                      const ptsFinal = ev.pointsChange * (isCaptain && selectedFixture?.isFinished ? 2 : 1);

                      return (
                        <div
                          key={ev.id}
                          className={`p-3 rounded-2xl border transition-all flex items-start justify-between gap-3 ${
                            isStarter
                              ? 'bg-emerald-950/30 border-emerald-500/50 shadow-sm'
                              : 'bg-slate-800/40 border-slate-800'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span className="font-mono text-xs font-bold text-amber-400 bg-slate-950/80 px-2 py-0.5 rounded-md border border-slate-800 shrink-0 mt-0.5">
                              {ev.minute}&apos;
                            </span>

                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-white">{ev.playerName}</span>
                                {isStarter && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500 text-slate-950">
                                    În echipa ta {isCaptain && '(C)'}
                                  </span>
                                )}
                              </div>
                              {(() => {
                                const evDisplay = getCanonicalMatchEventDisplay(ev.type) || {
                                  label: 'Eveniment de joc',
                                  labelClass: 'text-slate-300 font-semibold',
                                };
                                return (
                                  <div className="flex items-center gap-1.5 text-xs mt-0.5">
                                    {evDisplay.icon}
                                    <span className={evDisplay.labelClass}>{evDisplay.label}</span>
                                  </div>
                                );
                              })()}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span
                              className={`font-mono text-xs font-bold px-2 py-0.5 rounded-lg block ${
                                ptsFinal >= 0
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                              }`}
                            >
                              {ptsFinal >= 0 ? `+${ptsFinal}` : ptsFinal} pts
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center py-8 text-xs text-slate-400">
                    Nu există acțiuni înregistrate încă pentru acest meci.
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: CLASAMENT ETAPĂ (Clasamentul managerilor în etapa curentă) */}
      {activeTab === 'matchdayLeaderboard' && (
        <div className="space-y-4">
          {sortedMatchdayMembers.length === 0 ? (
            <div className="p-6 bg-slate-900/70 border border-slate-800 rounded-3xl text-center text-xs text-slate-400">
              Clasamentul etapei se sincronizează sau nu există încă membri activi.
            </div>
          ) : (
            <>
              {/* Podium Top 3 */}
              {sortedMatchdayMembers.length === 1 ? (
                <div className="flex justify-center pt-1">
                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[0])}
                    className="w-full max-w-[200px] flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
                  >
                    <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
                      👑
                    </span>
                    <img
                      src={sortedMatchdayMembers[0].avatar}
                      alt={sortedMatchdayMembers[0].name}
                      className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
                    />
                    <span className="text-xs font-black text-white truncate w-full">
                      {sortedMatchdayMembers[0].name}
                    </span>
                    <span className="text-[10px] text-slate-300 truncate w-full">
                      {sortedMatchdayMembers[0].teamName}
                    </span>
                    <span className="font-mono font-black text-sm text-amber-400 mt-1">
                      {sortedMatchdayMembers[0].matchdayPoints}p
                    </span>
                  </div>
                </div>
              ) : sortedMatchdayMembers.length === 2 ? (
                <div className="grid grid-cols-2 gap-3 pt-1 max-w-sm mx-auto w-full">
                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[0])}
                    className="flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
                  >
                    <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
                      👑
                    </span>
                    <img
                      src={sortedMatchdayMembers[0].avatar}
                      alt={sortedMatchdayMembers[0].name}
                      className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
                    />
                    <span className="text-xs font-black text-white truncate w-full">
                      {sortedMatchdayMembers[0].name}
                    </span>
                    <span className="text-[10px] text-slate-300 truncate w-full">
                      {sortedMatchdayMembers[0].teamName}
                    </span>
                    <span className="font-mono font-black text-sm text-amber-400 mt-1">
                      {sortedMatchdayMembers[0].matchdayPoints}p
                    </span>
                  </div>

                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[1])}
                    className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-2 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
                  >
                    <span className="w-6 h-6 rounded-full bg-slate-400 text-slate-950 font-black text-xs flex items-center justify-center shadow-md mb-1.5">
                      2
                    </span>
                    <img
                      src={sortedMatchdayMembers[1].avatar}
                      alt={sortedMatchdayMembers[1].name}
                      className="w-11 h-11 rounded-full object-cover border-2 border-slate-400 mb-1"
                    />
                    <span className="text-xs font-bold text-white truncate w-full">
                      {sortedMatchdayMembers[1].name}
                    </span>
                    <span className="text-[10px] text-slate-400 truncate w-full">
                      {sortedMatchdayMembers[1].teamName}
                    </span>
                    <span className="font-mono font-bold text-xs text-amber-400 mt-1">
                      {sortedMatchdayMembers[1].matchdayPoints}p
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {/* 2nd place */}
                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[1])}
                    className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-3 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
                  >
                    <span className="w-6 h-6 rounded-full bg-slate-400 text-slate-950 font-black text-xs flex items-center justify-center shadow-md mb-1.5">
                      2
                    </span>
                    <img
                      src={sortedMatchdayMembers[1].avatar}
                      alt={sortedMatchdayMembers[1].name}
                      className="w-11 h-11 rounded-full object-cover border-2 border-slate-400 mb-1"
                    />
                    <span className="text-xs font-bold text-white truncate w-full">
                      {sortedMatchdayMembers[1].name}
                    </span>
                    <span className="text-[10px] text-slate-400 truncate w-full">
                      {sortedMatchdayMembers[1].teamName}
                    </span>
                    <span className="font-mono font-bold text-xs text-amber-400 mt-1">
                      {sortedMatchdayMembers[1].matchdayPoints}p
                    </span>
                  </div>

                  {/* 1st place */}
                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[0])}
                    className="flex flex-col items-center p-3.5 rounded-3xl bg-gradient-to-b from-amber-950/40 via-slate-900 to-slate-900 border-2 border-amber-500/60 text-center shadow-xl shadow-amber-500/10 cursor-pointer hover:scale-102 transition-all"
                  >
                    <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center shadow-md mb-1.5">
                      👑
                    </span>
                    <img
                      src={sortedMatchdayMembers[0].avatar}
                      alt={sortedMatchdayMembers[0].name}
                      className="w-13 h-13 rounded-full object-cover border-2 border-amber-400 mb-1"
                    />
                    <span className="text-xs font-black text-white truncate w-full">
                      {sortedMatchdayMembers[0].name}
                    </span>
                    <span className="text-[10px] text-slate-300 truncate w-full">
                      {sortedMatchdayMembers[0].teamName}
                    </span>
                    <span className="font-mono font-black text-sm text-amber-400 mt-1">
                      {sortedMatchdayMembers[0].matchdayPoints}p
                    </span>
                  </div>

                  {/* 3rd place */}
                  <div
                    onClick={() => setSelectedMemberForSquad(sortedMatchdayMembers[2])}
                    className="flex flex-col items-center p-3 rounded-2xl bg-slate-900/80 border border-slate-800 text-center mt-3 cursor-pointer hover:border-slate-700 transition-all hover:scale-102"
                  >
                    <span className="w-6 h-6 rounded-full bg-amber-700 text-white font-black text-xs flex items-center justify-center shadow-md mb-1.5">
                      3
                    </span>
                    <img
                      src={sortedMatchdayMembers[2].avatar}
                      alt={sortedMatchdayMembers[2].name}
                      className="w-11 h-11 rounded-full object-cover border-2 border-amber-700 mb-1"
                    />
                    <span className="text-xs font-bold text-white truncate w-full">
                      {sortedMatchdayMembers[2].name}
                    </span>
                    <span className="text-[10px] text-slate-400 truncate w-full">
                      {sortedMatchdayMembers[2].teamName}
                    </span>
                    <span className="font-mono font-bold text-xs text-amber-400 mt-1">
                      {sortedMatchdayMembers[2].matchdayPoints}p
                    </span>
                  </div>
                </div>
              )}

              {/* Full Matchday List */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Ierarhie Etapă {effectiveGameweek ? `#${effectiveGameweek}` : ''}
                  </h4>
                  {hasActiveLiveMatch && (
                    <span className="text-[10px] text-slate-400 font-mono">
                      🔴 Live
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  {sortedMatchdayMembers.map((member, idx) => {
                    const isMe = member.id === user.id;

                    return (
                      <div
                        key={member.id}
                        onClick={() => setSelectedMemberForSquad(member)}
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
                              <span className="text-xs font-bold text-white truncate">
                                {member.name}
                              </span>
                              {isMe && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-500 text-slate-950">
                                  Tu
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 block truncate">
                              {member.teamName}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              Lot: {formatCurrency(member.squadValue)}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <span className="font-mono font-bold text-sm text-amber-400 block">
                              {member.matchdayPoints} pts
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono block">
                              Total: {member.totalPoints}p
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
        </div>
      )}

      {/* Modal Lot Manager în Clasament Etapă */}
      {selectedMemberForSquad && (
        <ManagerSquadModal
          member={selectedMemberForSquad}
          onClose={() => setSelectedMemberForSquad(null)}
        />
      )}

      {/* DEDICATED MODAL: FLUX EVENIMENTE LIVE & PUNCTE */}
      {selectedPlayerForLive && (
        <PlayerLiveStreamModal
          player={players.find((p) => p.id === selectedPlayerForLive.player.id) || selectedPlayerForLive.player}
          fixture={selectedPlayerForLive.fixture}
          isCaptain={selectedPlayerForLive.isCaptain}
          isStarter={selectedPlayerForLive.isStarter}
          onClose={() => setSelectedPlayerForLive(null)}
        />
      )}

      {/* PRO UPGRADE MODAL FOR FREE TIER */}
      {!BETA_FEATURES.unlockLivePlayerDetailsForAll && showProUpgradeModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/40 rounded-3xl max-w-sm w-full p-6 space-y-4 shadow-2xl text-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center mx-auto text-amber-400">
              <Sparkles className="w-7 h-7" />
            </div>

            <div>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-mono font-bold uppercase">
                Funcționalitate PRO
              </span>
              <h3 className="text-base font-bold text-white mt-2">
                Puncte &amp; Acțiuni Live per Jucător
              </h3>
              <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                În versiunea <b>Gratuit</b>, ai acces la scorul live total al echipei tale (<b>{squadPointsMatchday} pts</b>), iar punctajele fiecărui fotbalist sunt afișate după terminarea meciurilor.
              </p>
              <div className="mt-3 p-3 bg-slate-950/80 rounded-2xl border border-slate-800 text-left text-[11px] space-y-1.5 text-slate-300">
                <div className="flex items-center gap-2">
                  <span className="text-amber-400 font-bold">★</span>
                  <span>Scoruri și acțiuni live secundă cu secundă</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-amber-400 font-bold">★</span>
                  <span>Poze reale oficiale pentru toți fotbaliștii</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-amber-400 font-bold">★</span>
                  <span>Clasament al managerilor actualizat în timp real</span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                onClick={() => setShowProUpgradeModal(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold"
              >
                Am înțeles
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Demo Match Final Save Modal Prompt */}
      <DemoMatchSaveModal
        isOpen={showDemoSaveModal}
        data={pendingDemoMatchSave}
        teamName={user.teamName}
        starterPlayers={starterPlayers}
        onConfirmSave={confirmSaveDemoMatch}
        onCancel={cancelDemoMatch}
      />
    </div>
  );
};
