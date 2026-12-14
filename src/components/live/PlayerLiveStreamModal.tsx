import React, { useState, useMemo } from 'react';
import { Player, Fixture, MatchLiveEvent, MatchEventType, PlayerPosition } from '../../types/football';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import {
  formatCurrency,
  LIVE_SCORING_CATEGORIES,
  SCORING_RULES,
  SPORTMONKS_ACTION_POINTS,
  SPORTMONKS_ACTION_LABELS,
  SPORTMONKS_OWN_GOAL_TYPE_ID,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID,
  extractDetailValue,
} from '../../utils/scoringEngine';
import { useFantasy } from '../../context/FantasyContext';
import { LiveActionMinuteTracker } from '../../services/liveActionTracker';
import { X, Activity, Flame, BookOpen, FileSpreadsheet, Lock } from 'lucide-react';
import { GoogleSheetsExportModal } from '../common/GoogleSheetsExportModal';
import { AnimatedScoreBadge } from '../common/AnimatedScoreBadge';
import { CORVINUL_SPORTMONKS_PLAYER_MAP } from '../../data/superligaAll16ClubsPlayers';
import { mapSportmonksTeamToClubId } from '../../services/liveFootballApis';
import { resolvePlayerCurrentMatchdayPoints } from '../../utils/livePoints';

interface PlayerLiveStreamModalProps {
  player: Player;
  fixture?: Fixture;
  isCaptain: boolean;
  isStarter: boolean;
  onClose: () => void;
}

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

// Titluri 100% în limba română pentru fiecare tip de eveniment (fără termeni în engleză)
const RO_EVENT_TITLES: Record<string, string> = {
  goal: 'Gol marcat',
  penalty_goal: 'Gol din penalty',
  own_goal: 'Autogol',
  assist: 'Pasă de gol',
  shot_on_target: 'Șut pe Poartă',
  shot_missed: 'Șut Ratat / pe Lângă',
  key_pass: 'Pasă cheie',
  pass_forward: 'Pasă Precisă Înainte',
  pass_error: 'Pasă greșită',
  long_pass: 'Pasă Lungă Câștigată',
  cross_successful: 'Centrare Reușită',
  cross_error: 'Centrare greșită',
  dribble_success: 'Dribling Reușit',
  dispossessed: 'Deposedat / Minge Pierdută',
  offside: 'Surprins în ofsaid',
  big_chance_missed: 'Ocazie Mare Ratată',
  penalty_won: 'Penalty obținut',
  penalty_missed: 'Penalty ratat',
  tackle: 'Deposedare reușită',
  last_man_tackle: 'Deposedare ultim apărător',
  clearance: 'Degajare',
  interception: 'Intercepție Reușită',
  recovery: 'Recuperare Balon',
  shot_blocked: 'Șut advers blocat',
  duel_won: 'Duel Câștigat',
  duel_lost: 'Duel Pierdut',
  aerial_won: 'Duel Aerian Câștigat',
  aerial_lost: 'Duel Aerian Pierdut',
  goal_line_clearance: 'Salvare de pe Linia Porții',
  dribbled_past: 'Driblat de Adversar',
  error_lead_to_shot: 'Greșeală care duce la șut',
  error_lead_to_goal: 'Greșeală Directă la Gol',
  foul: 'Fault Comis',
  foul_drawn: 'Fault Obținut',
  penalty_conceded: 'Penalty comis',
  yellow_card: 'Cartonaș Galben',
  red_card: 'Cartonaș Roșu',
  save: 'Paradă șut din afara careului',
  save_in_box: 'Paradă din Careu',
  penalty_save: 'Penalty apărat',
  punch: 'Minge Boxată',
  keeper_sweeper: 'Ieșire din poartă',
  high_claim: 'Centrare Reținută',
  clean_sheet_bonus: 'Poartă Intactă (Clean Sheet)',
  captain_bonus: 'Bonus Căpitan (×2)',
  starter_bonus: 'Prezență Titular',
  substitute_in_bonus: 'Intrat de pe bancă',
  sub_in: 'Intrat de pe bancă',
  sub_out: 'A părăsit terenul (Schimbat)',
  minutes_bonus: 'Timp pe Teren (Minute Jucate)',
  match_won: 'Rezultat Final: Victorie Echipă',
  match_draw: 'Rezultat Final: Egal Echipă',
  match_lost: 'Rezultat Final: Înfrângere Echipă',
  team_goal_scored: 'Gol Marcat de Echipă',
  team_goal_conceded: 'Gol Primit de Echipă',
};

export const PlayerLiveStreamModal: React.FC<PlayerLiveStreamModalProps> = ({
  player,
  fixture,
  isCaptain,
  isStarter: _isStarter,
  onClose,
}) => {
  const {
    clubs,
    sportmonksScores,
    sportmonksPlayerDetails,
    sportmonksActiveMatches,
    fixtures,
    demoEvents,
    demoEventsByPlayer,
    currentSeasonGameweek,
    currentRound,
    isOverdraftPenalized,
  } = useFantasy();
  const resolveClub = (clubId?: string) =>
    clubId ? clubs.find((c) => c.id === clubId) || SUPERLIGA_CLUBS.find((c) => c.id === clubId) : undefined;
  // Tabul implicit este 'player' (Evenimente Live cronologice ale fotbalistului)
  const [activeTab, setActiveTab] = useState<'player' | 'match' | 'rules'>('player');
  const [selectedRuleCategory, setSelectedRuleCategory] = useState<string>('Pase & Atac');
  const [showSheetsModal, setShowSheetsModal] = useState<boolean>(false);

  // Determinare meci și scor în timp real din Sportmonks sau fixture
  const matchFixture = fixture || fixtures.find(
    (f) => f.homeClubId === player.clubId || f.awayClubId === player.clubId
  );

  const activeSmMatch = sportmonksActiveMatches?.find((m) => {
    if (m.homeTeamId === player.clubId || m.awayTeamId === player.clubId) return true;
    if (Array.isArray(m.participants)) {
      return m.participants.some((p: any) => mapSportmonksTeamToClubId(p) === player.clubId);
    }
    return false;
  });

  const homeClubId = matchFixture?.homeClubId || player.clubId;
  const awayClubId = matchFixture?.awayClubId || '';

  const homeClub = resolveClub(homeClubId);
  const awayClub = awayClubId ? resolveClub(awayClubId) : undefined;

  const playerClub = resolveClub(player.clubId);

  const smState = (activeSmMatch?.state?.state || activeSmMatch?.state?.short_name || activeSmMatch?.status || '').toUpperCase();
  const isMatchFinished = Boolean(
    smState === 'FT' ||
    smState === 'FINISHED' ||
    smState === 'ENDED' ||
    smState === 'AET' ||
    matchFixture?.isFinished
  );
  const isMatchLive = !isMatchFinished && Boolean(activeSmMatch || matchFixture?.isLive);

  const smHomeGoals = activeSmMatch?.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'home' || s.score?.participant === 'participant1'))?.score?.goals ??
    activeSmMatch?.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
    activeSmMatch?.homeScore;
  const smAwayGoals = activeSmMatch?.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'away' || s.score?.participant === 'participant2'))?.score?.goals ??
    activeSmMatch?.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
    activeSmMatch?.awayScore;

  const liveMinute = activeSmMatch?.minute ?? matchFixture?.minute ?? 0;
  const liveHomeScore = smHomeGoals ?? matchFixture?.homeScore ?? 0;
  const liveAwayScore = smAwayGoals ?? matchFixture?.awayScore ?? 0;

  const posFullName = fullPosMap[player.position];
  const posStyle = posColorMap[player.position];

  const smId = (player.sportmonksId ? Number(player.sportmonksId) : undefined) || CORVINUL_SPORTMONKS_PLAYER_MAP[player.id];
  const smData = smId ? sportmonksPlayerDetails.get(smId) : undefined;
  const smLiveScore = smId ? sportmonksScores.get(smId) : undefined;

  // Evenimentele live reale ale acestui jucător
  const playerFixtureEvents = matchFixture?.events?.filter((ev) => ev.playerId === player.id) || [];
  const playerDemoEvents = demoEventsByPlayer?.[player.id] || demoEvents?.filter((ev) => ev.playerId === player.id) || [];

  // Mapare oficială a codurilor de detalii Sportmonks în tipuri de evenimente SuperManager
  const SPORTMONKS_TYPE_TO_EVENT_TYPE: Record<number, MatchEventType> = {
    52: 'goal',
    111: 'penalty_goal',
    79: 'assist',
    86: 'shot_on_target',
    41: 'shot_missed',
    581: 'big_chance_missed',
    51: 'offside',
    117: 'key_pass',
    99: 'cross_successful',
    [SPORTMONKS_CROSS_ERROR_TYPE_ID]: 'cross_error',
    109: 'dribble_success',
    123: 'long_pass',
    115: 'penalty_won',
    91: 'penalty_missed',
    [SPORTMONKS_PENALTY_MISSED_TYPE_ID]: 'penalty_missed',
    116: 'pass_forward',
    [SPORTMONKS_PASS_ERROR_TYPE_ID]: 'pass_error',
    94: 'dispossessed',
    100: 'interception',
    101: 'clearance',
    27267: 'tackle',
    78: 'tackle',
    106: 'duel_won',
    107: 'aerial_won',
    1491: 'duel_lost',
    27266: 'aerial_lost',
    110: 'dribbled_past',
    104: 'save_in_box',
    56: 'foul',
    96: 'foul_drawn',
    84: 'yellow_card',
    83: 'red_card',
    85: 'red_card',
    114: 'penalty_conceded',
    57: 'save',
    113: 'penalty_save',
    103: 'punch',
    76: 'keeper_sweeper',
    584: 'high_claim',
    582: 'goal_line_clearance',
    48997: 'error_lead_to_shot',
    571: 'error_lead_to_goal',
    27264: 'long_pass',
    66: 'interception',
    97: 'shot_blocked',
    27269: 'pass_forward',
    583: 'last_man_tackle',
    [SPORTMONKS_OWN_GOAL_TYPE_ID]: 'own_goal',
  };

  // Determinare statut real în meci (Titular vs Rezervă intrată de pe bancă + Schimbat)
  const { isMatchStarter, subInMin, subOutMin, wasSubbedOut, playerTeamId } = useMemo(() => {
    const realEventsFromApi = activeSmMatch?.events || matchFixture?.events || [];
    const playerLineupEntry = activeSmMatch?.lineups?.find((l: any) =>
      (smId && l.player_id === smId) ||
      (l.player_name && player.name && l.player_name.toLowerCase().includes(player.name.toLowerCase()))
    );

    let teamId = playerLineupEntry?.team_id;
    if (!teamId && activeSmMatch?.participants) {
      const isHome = player.clubId === matchFixture?.homeClubId;
      teamId = isHome ? activeSmMatch.participants[0]?.id : activeSmMatch.participants[1]?.id;
    }

    let detectedSubInMin: number | null = null;
    let detectedSubOutMin = 999;

    realEventsFromApi.forEach((e: any) => {
      const evCode = (e.type?.code || e.type_code || e.type?.name || '').toLowerCase();
      const isSub = e.type_id === 18 || evCode.includes('sub');
      if (isSub) {
        const isPlayerEntering =
          (smId && e.player_id === smId) ||
          (player.lastName && e.player_name && e.player_name.toLowerCase().includes(player.lastName.toLowerCase())) ||
          (player.name && e.player_name && player.name.toLowerCase().includes(e.player_name.toLowerCase()));
        const isPlayerLeaving =
          (smId && e.related_player_id === smId) ||
          (player.lastName && e.related_player_name && e.related_player_name.toLowerCase().includes(player.lastName.toLowerCase())) ||
          (player.name && e.related_player_name && player.name.toLowerCase().includes(e.related_player_name.toLowerCase()));

        if (isPlayerEntering) {
          detectedSubInMin = Number(e.minute) || 1;
        }
        if (isPlayerLeaving) {
          detectedSubOutMin = Number(e.minute) || 90;
        }
      }
    });

    if (detectedSubInMin === null && typeof smData?.subInMinute === 'number' && smData.subInMinute > 0) {
      detectedSubInMin = smData.subInMinute;
    }
    if (detectedSubOutMin === 999 && typeof smData?.subOutMinute === 'number' && smData.subOutMinute > 0) {
      detectedSubOutMin = smData.subOutMinute;
    }

    let realStarter = true;
    if (playerLineupEntry) {
      if (playerLineupEntry.formation_position !== undefined && playerLineupEntry.formation_position !== null) {
        realStarter = Number(playerLineupEntry.formation_position) > 0;
      } else if (playerLineupEntry.type_id === 12 || playerLineupEntry.lineup_type_id === 12) {
        realStarter = false;
      }
    }
    if (detectedSubInMin !== null) {
      realStarter = false;
    }
    if (
      smData?.isStarter === false ||
      smData?.contextual?.starterBonus === SCORING_RULES.SUBSTITUTE_IN
    ) {
      realStarter = false;
    }

    const matchCurrentMinute = Math.max(1, Math.min(100, activeSmMatch?.minute || liveMinute || 90));
    let effectiveSubIn: number;
    if (realStarter) {
      effectiveSubIn = 1;
    } else {
      if (detectedSubInMin !== null) {
        effectiveSubIn = detectedSubInMin;
      } else if (smData?.minutes && smData.minutes > 0) {
        effectiveSubIn = Math.max(1, matchCurrentMinute - smData.minutes);
      } else {
        effectiveSubIn = 46;
      }
    }

    const hasSubOutFlag =
      detectedSubOutMin < 999 ||
      Boolean(smData?.wasSubstitutedOut) ||
      (smData?.contextual?.subOutPenalty ?? 0) < 0;

    return {
      isMatchStarter: realStarter,
      subInMin: effectiveSubIn,
      subOutMin: detectedSubOutMin,
      wasSubbedOut: hasSubOutFlag,
      playerTeamId: teamId,
    };
  }, [activeSmMatch, matchFixture, smId, player.name, player.lastName, player.clubId, smData?.isStarter, smData?.wasSubstitutedOut, smData?.subInMinute, smData?.subOutMinute, smData?.contextual?.starterBonus, smData?.contextual?.subOutPenalty, smData?.minutes, liveMinute]);

  // Generare cronologică acțiuni individuale din Sportmonks (actionTimeline pe server cu minut real + evenimente oficiale)
  const smGeneratedEvents: MatchLiveEvent[] = useMemo(() => {
    const hasDetails = Array.isArray(smData?.details) && smData.details.length > 0;
    const hasActionTimeline = Array.isArray(smData?.actionTimeline);
    if (!smData || (!hasDetails && !hasActionTimeline && !smData.contextual)) return [];
    const evs: MatchLiveEvent[] = [];
    const playedMinutes = Math.max(1, Math.min(smData.minutes || (liveMinute || 90), 95));

    // 0. Preluare evenimente oficiale cu MINUTUL EXACT din API-ul Sportmonks (activeSmMatch.events)
    // Asigură că Golurile, Pasele de Gol și Cartonașele au minutul real oficial
    const realEventsFromApi = activeSmMatch?.events || matchFixture?.events || [];
    let officialGoalsCount = 0;
    let officialPenGoalsCount = 0;
    let officialMissedPensCount = 0;
    let officialOwnGoalsCount = 0;
    let officialAssistsCount = 0;
    let officialYellowCardsCount = 0;
    let officialRedCardsCount = 0;

    let hasDirectGoalEvents = false;

    realEventsFromApi.forEach((e: any) => {
      const lastName = player.lastName || '';
      const isDirectPlayer =
        (smId && e.player_id === smId) ||
        (e.player_name && player.name && ((lastName && e.player_name.toLowerCase().includes(lastName.toLowerCase())) || player.name.toLowerCase().includes(e.player_name.toLowerCase())));
      const isAssistingPlayer =
        (smId && e.related_player_id === smId) ||
        (e.related_player_name && player.name && ((lastName && e.related_player_name.toLowerCase().includes(lastName.toLowerCase())) || player.name.toLowerCase().includes(e.related_player_name.toLowerCase())));
      const evCode = String(e.type?.code || e.type_code || e.type?.developer_name || e.type?.name || '').toLowerCase();
      const evName = String(e.type?.name || '').toLowerCase();
      const min = Number(e.minute) || 1;
      const isOwnGoalEvent =
        Number(e.type_id) === 15 ||
        e.type === 'own_goal' ||
        evCode.includes('own') ||
        evName.includes('own') ||
        evName.includes('autogol');

      // A0. Autogol marcat direct de acest fotbalist (-25p, NU +50p!)
      if (isDirectPlayer && isOwnGoalEvent) {
        officialOwnGoalsCount += 1;
        evs.push({
          id: `sm_real_owngoal_${player.id}_${e.id || min}`,
          minute: min,
          type: 'own_goal',
          title: 'Autogol',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: SCORING_RULES.OWN_GOAL,
          description: 'Autogol',
        });
      }

      // A0b. Penalty ratat (type_id === 17 MISSED_PENALTY -> -30p)
      const isMissedPenaltyEvent =
        !isOwnGoalEvent &&
        (Number(e.type_id) === 17 ||
          e.type === 'penalty_missed' ||
          evCode === 'missed_penalty' ||
          (evCode.includes('pen') && evCode.includes('miss')) ||
          (evName.includes('pen') && evName.includes('miss')));

      if (isDirectPlayer && isMissedPenaltyEvent) {
        officialMissedPensCount += 1;
        evs.push({
          id: `sm_real_penmissed_${player.id}_${e.id || min}`,
          minute: min,
          type: 'penalty_missed',
          title: 'Penalty ratat',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: SCORING_RULES.PENALTY_MISSED,
          description: 'Penalty ratat',
        });
      }

      // A. Gol din penalty (type_id === 16 -> +40p) vs Gol din acțiune (type_id === 14 -> +50p)
      const isPenaltyGoalEvent =
        !isOwnGoalEvent &&
        !isMissedPenaltyEvent &&
        (Number(e.type_id) === 16 ||
          e.type === 'penalty_goal' ||
          evCode === 'penalty' ||
          evCode.includes('penalty_goal') ||
          evName.includes('penalty goal'));

      const isOpenPlayGoalEvent =
        !isOwnGoalEvent &&
        !isMissedPenaltyEvent &&
        !isPenaltyGoalEvent &&
        (Number(e.type_id) === 14 ||
          e.type === 'goal' ||
          ((evCode.includes('goal') || evName.includes('goal')) &&
            !evCode.includes('miss') &&
            !evName.includes('miss')));

      if (isDirectPlayer && isPenaltyGoalEvent) {
        officialPenGoalsCount += 1;
        evs.push({
          id: `sm_real_pengoal_${player.id}_${e.id || min}`,
          minute: min,
          type: 'penalty_goal',
          title: 'Gol din penalty',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: SCORING_RULES.PENALTY_GOAL,
          description: 'Gol din penalty',
        });
      } else if (isDirectPlayer && isOpenPlayGoalEvent) {
        officialGoalsCount += 1;
        evs.push({
          id: `sm_real_goal_${player.id}_${e.id || min}`,
          minute: min,
          type: 'goal',
          title: 'Gol marcat',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: SCORING_RULES.GOAL,
          description: 'Gol marcat',
        });
      }

      // B. Pasă de gol (Assist) oferită de acest fotbalist (minutul exact oficial din API!)
      if (isAssistingPlayer && (isPenaltyGoalEvent || isOpenPlayGoalEvent)) {
        officialAssistsCount += 1;
        evs.push({
          id: `sm_real_assist_${player.id}_${e.id || min}`,
          minute: min,
          type: 'assist',
          title: 'Pasă de gol',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: SCORING_RULES.ASSIST,
          description: 'Pasă de gol',
        });
      }

      // Verificăm dacă evenimentul este o schimbare (Substitution) - NICIODATĂ cartonaș!
      const isSubEvent = e.type_id === 18 || evCode.includes('sub') || evName.includes('sub');

      // Verificăm dacă este cartonaș roșu direct sau al doilea galben (Yellow-Red / eliminare)
      const isRedOrYellowRed =
        !isSubEvent &&
        (e.type_id === 20 ||
          e.type_id === 21 ||
          evCode === 'redcard' ||
          evCode === 'yellowred' ||
          evCode.includes('yellow-red') ||
          evCode.includes('yellowred') ||
          evName.includes('yellow/red') ||
          evName.includes('second yellow') ||
          (evCode.includes('red') && !evCode.includes('yellow') && !evName.includes('yellow')));

      // Verificăm dacă este cartonaș galben simplu (exclusiv dacă nu e schimbare și nu e eliminare/roșu)
      const isYellowCard =
        !isSubEvent &&
        !isRedOrYellowRed &&
        (e.type_id === 19 ||
          evCode === 'yellowcard' ||
          (evCode.includes('yellow') && !evCode.includes('red') && !evName.includes('red')));

      // C. Cartonaș galben (minutul exact oficial din API)
      if (isDirectPlayer && isYellowCard) {
        officialYellowCardsCount += 1;
        evs.push({
          id: `sm_real_yellow_${player.id}_${e.id || min}`,
          minute: min,
          type: 'yellow_card',
          title: 'Cartonaș Galben',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: -15,
          description: 'Cartonaș Galben',
        });
      }

      // D. Cartonaș roșu direct sau eliminare galben-roșu (decizie utilizator: doar cartonaș roșu cu -50p)
      if (isDirectPlayer && isRedOrYellowRed) {
        officialRedCardsCount += 1;
        evs.push({
          id: `sm_real_red_${player.id}_${e.id || min}`,
          minute: min,
          type: 'red_card',
          title: 'Cartonaș Roșu',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: -50,
          description: 'Cartonaș Roșu',
        });
      }

      // E. Gol marcat sau primit de echipa fotbalistului (calculat live, strict dacă fotbalistul a fost pe teren)
      const isGoalEvent =
        e.type_id === 14 ||
        e.type_id === 15 ||
        e.type_id === 16 ||
        evCode.includes('goal');

      if (isGoalEvent) {
        hasDirectGoalEvents = true;
        const goalMin = min;
        const wasOnPitch = subInMin !== null && subInMin <= goalMin && subOutMin >= goalMin;
        if (wasOnPitch && playerTeamId) {
          const isOwnGoal = e.type_id === 15 || evCode.includes('own');
          const scoredByMyTeam = e.participant_id === playerTeamId;
          if ((scoredByMyTeam && !isOwnGoal) || (!scoredByMyTeam && isOwnGoal)) {
            evs.push({
              id: `sm_team_goal_scored_${player.id}_${e.id || goalMin}`,
              minute: goalMin,
              type: 'team_goal_scored',
              title: 'Gol Marcat de Echipă',
              playerId: player.id,
              playerName: player.name,
              clubId: player.clubId,
              pointsChange: 5,
              description: 'Gol Marcat de Echipă',
            });
          } else {
            const concededPts =
              player.position === 'GK' ? SCORING_RULES.GK_GOAL_CONCEDED : SCORING_RULES.TEAM_GOAL_CONCEDED;
            const concededTitle = player.position === 'GK' ? 'Gol primit' : 'Gol primit de echipă';
            evs.push({
              id: `sm_team_goal_conceded_${player.id}_${e.id || goalMin}`,
              minute: goalMin,
              type: 'team_goal_conceded',
              title: concededTitle,
              playerId: player.id,
              playerName: player.name,
              clubId: player.clubId,
              pointsChange: concededPts,
              description: concededTitle,
            });
          }
        }
      }
    });

    // Fallback pentru afișare evenimente gol echipă dacă API-ul nu a transmis evenimente individuale de gol
    if (!hasDirectGoalEvents && smData.contextual) {
      const activeStart = subInMin;
      const activeEnd = Math.min(
        subOutMin,
        isMatchStarter ? Math.max(activeStart + 1, playedMinutes) : activeStart + Math.max(1, smData.minutes || playedMinutes)
      );
      const span = Math.max(1, activeEnd - activeStart);

      if (smData.contextual.teamScoredCount > 0) {
        for (let i = 0; i < smData.contextual.teamScoredCount; i++) {
          const fakeMin = Math.round(activeStart + ((i + 1) * span) / (smData.contextual.teamScoredCount + 1));
          evs.push({
            id: `sm_team_goal_scored_${player.id}_fallback_${i + 1}`,
            minute: fakeMin,
            type: 'team_goal_scored',
            title: 'Gol Marcat de Echipă',
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: 5,
            description: 'Gol Marcat de Echipă',
          });
        }
      }
      if (smData.contextual.teamConcededCount > 0) {
        const concededPts =
          player.position === 'GK' ? SCORING_RULES.GK_GOAL_CONCEDED : SCORING_RULES.TEAM_GOAL_CONCEDED;
        const concededTitle = player.position === 'GK' ? 'Gol primit' : 'Gol primit de echipă';
        for (let i = 0; i < smData.contextual.teamConcededCount; i++) {
          const fakeMin = Math.round(activeStart + ((i + 1) * span) / (smData.contextual.teamConcededCount + 1));
          evs.push({
            id: `sm_team_goal_conceded_${player.id}_fallback_${i + 1}`,
            minute: fakeMin,
            type: 'team_goal_conceded',
            title: concededTitle,
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: concededPts,
            description: concededTitle,
          });
        }
      }
    }

    // 1 & 2. Acțiuni pure de joc:
    // Sursa primară: `smData.actionTimeline` calculat prin diff la 1 minut pe server (minute reale exacte).
    // Fallback: `smData.details` + `LiveActionMinuteTracker` doar dacă `actionTimeline` lipsește complet (snapshot vechi).
    const smDetailsList = Array.isArray(smData.details) ? smData.details : [];
    if (Array.isArray(smData.actionTimeline)) {
      smData.actionTimeline.forEach((entry, idx) => {
        const rawTid = Number(entry.typeId);
        // Compatibilitate backward: intrările vechi din actionTimeline salvate înainte de migrarea la 999114 aveau { typeId: 114, pts: -1 }
        const tid =
          rawTid === 114 && Number(entry.pts) === -1 ? SPORTMONKS_PASS_ERROR_TYPE_ID : rawTid;
        const rule = SPORTMONKS_ACTION_LABELS[tid];
        const evType =
          SPORTMONKS_TYPE_TO_EVENT_TYPE[tid] || (tid === SPORTMONKS_PASS_ERROR_TYPE_ID ? 'pass_error' : 'pass_forward');
        const cleanLabel = rule?.label || RO_EVENT_TITLES[evType] || 'Acțiune de Joc';
        evs.push({
          id: `sm_tl_${player.id}_${tid}_${idx + 1}`,
          minute: Math.max(1, Math.round(Number(entry.minute) || 1)),
          type: evType,
          title: cleanLabel,
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: Number(entry.pts) || 0,
          description: cleanLabel,
        });
      });

      // Evenimente de protocol din details care ar putea lipsi din match.events într-un snapshot parțial
      const protocolFallbackMinute = Math.max(1, Math.round(liveMinute || smData.minutes || 1));
      const detailProtocolCounts = new Map<number, number>();
      for (const d of smDetailsList) {
        const tid = Number(d?.type_id);
        if (!Number.isFinite(tid)) continue;
        detailProtocolCounts.set(tid, (detailProtocolCounts.get(tid) ?? 0) + extractDetailValue(d));
      }
      const addUnmatchedProtocol = (tid: number, officialAlready: number) => {
        if ((tid === 84 || tid === 83 || tid === 85) && realEventsFromApi.length > 0) return;
        const missingCount = Math.max(0, (detailProtocolCounts.get(tid) ?? 0) - officialAlready);
        const rule = SPORTMONKS_ACTION_LABELS[tid];
        const pts = SPORTMONKS_ACTION_POINTS[tid];
        const evType = SPORTMONKS_TYPE_TO_EVENT_TYPE[tid];
        if (!rule || pts === undefined || !evType) return;
        for (let i = 0; i < missingCount; i++) {
          evs.push({
            id: `sm_proto_fb_${player.id}_${tid}_${i + 1}`,
            minute: protocolFallbackMinute,
            type: evType,
            title: rule.label,
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: pts,
            description: rule.label,
          });
        }
      };
      const protoPenGoals = detailProtocolCounts.get(111) ?? 0;
      addUnmatchedProtocol(111, officialPenGoalsCount);
      addUnmatchedProtocol(52, officialGoalsCount + protoPenGoals);
      addUnmatchedProtocol(SPORTMONKS_PENALTY_MISSED_TYPE_ID, officialMissedPensCount);
      addUnmatchedProtocol(SPORTMONKS_OWN_GOAL_TYPE_ID, officialOwnGoalsCount);
      addUnmatchedProtocol(79, officialAssistsCount);
      addUnmatchedProtocol(83, officialRedCardsCount);
      addUnmatchedProtocol(85, officialRedCardsCount);
      if ((detailProtocolCounts.get(83) ?? 0) + (detailProtocolCounts.get(85) ?? 0) === 0) {
        addUnmatchedProtocol(84, officialYellowCardsCount);
      }
    } else if (smDetailsList.length > 0) {
      const detailCounts = new Map<number, number>();
      for (const d of smDetailsList) {
        const tid = Number(d.type_id);
        if (!Number.isFinite(tid)) continue;
        detailCounts.set(tid, (detailCounts.get(tid) ?? 0) + extractDetailValue(d));
      }
      const count104 = detailCounts.get(104) ?? 0;
      const count111 = detailCounts.get(111) ?? 0;
      const count27269 = detailCounts.get(27269) ?? 0;
      const has27267 = detailCounts.has(27267);
      const has100 = detailCounts.has(100);
      const has123 = detailCounts.has(123);
      const hasSyntheticPenMissed = detailCounts.has(SPORTMONKS_PENALTY_MISSED_TYPE_ID);

      for (const d of smDetailsList) {
        const tid = Number(d.type_id);
        if (tid === 119 || tid === 117172) continue;
        // ID-uri eliminate sau aliasuri deduplicate
        if (tid === 58 || tid === 102 || tid === 89 || tid === 62 || tid === 126) continue;
        if (tid === 78 && has27267) continue;
        if (tid === 66 && has100) continue;
        if (tid === 27264 && has123) continue;
        if (tid === 91 && hasSyntheticPenMissed) continue;

        const rawCount = extractDetailValue(d);

        // Cartonașele sunt validate și afișate exclusiv din evenimentele oficiale de protocol API (realEventsFromApi)
        if (tid === 84 || tid === 83 || tid === 85) {
          if (realEventsFromApi.length > 0) {
            continue;
          }
          if (tid === 84 && ((detailCounts.get(83) ?? 0) + (detailCounts.get(85) ?? 0) > 0)) {
            continue;
          }
        }

        // Eliminăm dublarea golurilor, penalty-urilor, autogolurilor și paselor de gol deja extrase din events oficial
        let count = rawCount;
        if (tid === 52) count = Math.max(0, rawCount - count111 - officialGoalsCount);
        if (tid === 111) count = Math.max(0, rawCount - officialPenGoalsCount);
        if (tid === SPORTMONKS_PENALTY_MISSED_TYPE_ID || tid === 91) {
          count = Math.max(0, rawCount - officialMissedPensCount);
        }
        if (tid === SPORTMONKS_OWN_GOAL_TYPE_ID) {
          count = Math.max(0, rawCount - officialOwnGoalsCount);
        }
        if (tid === 79) count = Math.max(0, rawCount - officialAssistsCount);
        if (tid === 84) count = Math.max(0, rawCount - officialYellowCardsCount);
        if (tid === 83 || tid === 85) count = Math.max(0, rawCount - officialRedCardsCount);
        if (tid === 57) count = Math.max(0, rawCount - count104);
        if (tid === 116 && count27269 > 0) count = Math.max(0, rawCount - count27269);

        const rule = SPORTMONKS_ACTION_LABELS[tid];
        const pts = SPORTMONKS_ACTION_POINTS[tid];
        const evType =
          SPORTMONKS_TYPE_TO_EVENT_TYPE[tid] ||
          (tid === SPORTMONKS_PASS_ERROR_TYPE_ID ? 'pass_error' : 'pass_forward');

        if (rule && pts !== undefined && count > 0) {
          for (let i = 0; i < count; i++) {
            const eventMin = LiveActionMinuteTracker.getActionMinute({
              fixtureId: activeSmMatch?.id || matchFixture?.id || 'active',
              playerId: player.id,
              typeId: d.type_id,
              occurrenceIndex: i + 1,
              totalCount: count,
              playedMinutes,
              subInMin,
              subOutMin,
              playerTeamId,
              realEventsFromApi,
              playerName: player.name,
            });

            evs.push({
              id: `sm_ev_${player.id}_${d.type_id}_occ_${i + 1}`,
              minute: eventMin,
              type: evType,
              title: rule.label,
              playerId: player.id,
              playerName: player.name,
              clubId: player.clubId,
              pointsChange: pts,
              description: rule.label,
            });
          }
        }
      }

      // 2. Asigurăm că pasele greșite apar întotdeauna (-1p per pasă greșită):
      // Calculăm diferența: total pase (80) - pase reușite (116)
      // (Notă: type_id 114 în Sportmonks v3 este PENALTIES_COMMITTED = -15p, nu pasă greșită)
      const totPDetail = smDetailsList.find((d) => d.type_id === 80);
      const accPDetail = smDetailsList.find((d) => d.type_id === 116);
      if (totPDetail && accPDetail) {
        const totP = extractDetailValue(totPDetail);
        const accP = extractDetailValue(accPDetail);
        const passErrors = Math.max(0, totP - accP);
        for (let i = 0; i < passErrors; i++) {
          const eventMin = LiveActionMinuteTracker.getActionMinute({
            fixtureId: activeSmMatch?.id || matchFixture?.id || 'active',
            playerId: player.id,
            typeId: SPORTMONKS_PASS_ERROR_TYPE_ID,
            occurrenceIndex: i + 1,
            totalCount: passErrors,
            playedMinutes,
            subInMin,
            subOutMin,
            playerTeamId,
            realEventsFromApi,
            playerName: player.name,
          });

          evs.push({
            id: `sm_ev_${player.id}_pass_error_${i + 1}`,
            minute: eventMin,
            type: 'pass_error',
            title: 'Pasă greșită',
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: SCORING_RULES.PASS_ERROR,
            description: 'Pasă greșită',
          });
        }
      }

      // 2b. Centrări greșite: total centrări (98) - centrări reușite (99)
      const totCDetail = smDetailsList.find((d) => d.type_id === 98);
      const accCDetail = smDetailsList.find((d) => d.type_id === 99);
      if (totCDetail && accCDetail) {
        const totC = extractDetailValue(totCDetail);
        const accC = extractDetailValue(accCDetail);
        const crossErrors = Math.max(0, totC - accC);
        for (let i = 0; i < crossErrors; i++) {
          const eventMin = LiveActionMinuteTracker.getActionMinute({
            fixtureId: activeSmMatch?.id || matchFixture?.id || 'active',
            playerId: player.id,
            typeId: SPORTMONKS_CROSS_ERROR_TYPE_ID,
            occurrenceIndex: i + 1,
            totalCount: crossErrors,
            playedMinutes,
            subInMin,
            subOutMin,
            playerTeamId,
            realEventsFromApi,
            playerName: player.name,
          });

          evs.push({
            id: `sm_ev_${player.id}_cross_error_${i + 1}`,
            minute: eventMin,
            type: 'cross_error',
            title: 'Centrare greșită',
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: SCORING_RULES.CROSS_ERROR,
            description: 'Centrare greșită',
          });
        }
      }
    }

    // 3. Bonus de prezență (Titular +5p vs Intrat de pe bancă +1p) + Schimbat (-1p)
    const playedAnyMinutes = (smData.minutes ?? 0) > 0 || (smData.contextual?.starterBonus ?? 0) > 0;
    if (playedAnyMinutes) {
      const ctx = smData.contextual;
      if (isMatchStarter && (ctx?.starterBonus ?? 0) > 0) {
        evs.push({
          id: `sm_ev_ctx_starter_${player.id}`,
          minute: 1,
          type: 'starter_bonus',
          title: 'Prezență Titular',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: ctx.starterBonus,
          description: 'Prezență Titular',
        });
      } else if (!isMatchStarter) {
        const subInPts = ctx?.starterBonus || SCORING_RULES.SUBSTITUTE_IN;
        evs.push({
          id: `sm_ev_ctx_sub_${player.id}`,
          minute: subInMin,
          type: 'sub_in',
          title: 'Intrat de pe bancă',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: subInPts,
          description: 'Intrat de pe bancă',
        });
      }

      if (wasSubbedOut) {
        const exitMinute =
          subOutMin < 999
            ? subOutMin
            : Math.max(1, Math.round(smData.subOutMinute || smData.minutes || liveMinute || 90));
        const subOutPts =
          typeof ctx?.subOutPenalty === 'number' && ctx.subOutPenalty !== 0
            ? ctx.subOutPenalty
            : SCORING_RULES.SUBSTITUTE_OUT;
        evs.push({
          id: `sm_ev_ctx_sub_out_${player.id}`,
          minute: exitMinute,
          type: 'sub_out',
          title: 'A părăsit terenul (Schimbat)',
          playerId: player.id,
          playerName: player.name,
          clubId: player.clubId,
          pointsChange: subOutPts,
          description: 'A părăsit terenul (Schimbat)',
        });
      }
    }

    if (smData.contextual) {
      const ctx = smData.contextual;

      // 4. Bonusuri de FINAL de meci (minute jucate, victorie/înfrângere, clean sheet)
      // Conform cerinței: se afișează DOAR după terminarea meciului (FT / isMatchFinished) și sunt poziționate SUS DE TOT (minut 999)!
      if (isMatchFinished) {
        if (ctx.cleanSheetPoints > 0) {
          evs.push({
            id: `sm_ev_ctx_cs_${player.id}`,
            minute: 999, // Minut prioritar maxim pentru a apărea sus de tot
            type: 'clean_sheet_bonus',
            title: 'Poartă Intactă (Clean Sheet)',
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: ctx.cleanSheetPoints,
            description: 'Poartă Intactă (Clean Sheet)',
          });
        }
        if (ctx.matchResultBonus && ctx.matchResultBonus !== 0) {
          const isWin = ctx.matchResultBonus > 0;
          const resTitle = isWin
            ? 'Rezultat Final: Victorie Echipă'
            : 'Rezultat Final: Înfrângere Echipă';
          evs.push({
            id: `sm_ev_ctx_res_${player.id}`,
            minute: 999, // Minut prioritar maxim pentru a apărea sus de tot
            type: isWin ? 'match_won' : 'match_lost',
            title: resTitle,
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: ctx.matchResultBonus,
            description: resTitle,
          });
        }
        if (ctx.minutesBonus > 0) {
          evs.push({
            id: `sm_ev_ctx_min_${player.id}`,
            minute: 999, // Minut prioritar maxim pentru a apărea sus de tot
            type: 'minutes_bonus',
            title: `Timp pe Teren (${smData.minutes}')`,
            playerId: player.id,
            playerName: player.name,
            clubId: player.clubId,
            pointsChange: ctx.minutesBonus,
            description: `Timp pe Teren (${smData.minutes}')`,
          });
        }
      }
    }

    return evs;
  }, [smData, player.id, player.name, player.lastName, player.clubId, isMatchStarter, subInMin, subOutMin, wasSubbedOut, playerTeamId, liveMinute, isMatchFinished, activeSmMatch?.events, matchFixture?.events, smId]);

  const rawPlayerEvents = useMemo(() => {
    if (playerDemoEvents.length > 0) {
      return [...playerDemoEvents, ...playerFixtureEvents];
    }
    if (smGeneratedEvents.length > 0) {
      return smGeneratedEvents;
    }
    return playerFixtureEvents;
  }, [playerDemoEvents, playerFixtureEvents, smGeneratedEvents]);

  // Sortează ca cele mai recente evenimente să fie afișate sus, mergând cronologic în jos
  const playerEvents = useMemo(() => {
    return [...rawPlayerEvents].sort((a, b) => {
      if (b.minute !== a.minute) return b.minute - a.minute;
      return b.id.localeCompare(a.id);
    });
  }, [rawPlayerEvents]);

  // Calcul matematic exact dinamic din evenimentele reale ale meciului
  const eventsSum = useMemo(() => {
    return playerEvents.reduce((acc, ev) => acc + (ev.pointsChange || 0), 0);
  }, [playerEvents]);

  const resolvedBasePoints = resolvePlayerCurrentMatchdayPoints({
    player,
    fixture: matchFixture,
    currentSeasonGameweek: currentSeasonGameweek ?? currentRound ?? null,
    sportmonksScores,
    sportmonksActiveMatches,
  });

  // Punctajul de bază: strict 0 pentru meci neînceput (fără demo), altfel din Sportmonks/evenimente/etapa curentă
  const basePoints =
    !isMatchLive && !isMatchFinished && playerDemoEvents.length === 0
      ? 0
      : isMatchLive
      ? typeof smLiveScore === 'number'
        ? smLiveScore
        : playerEvents.length > 0
        ? eventsSum
        : 0
      : playerDemoEvents.length > 0
      ? eventsSum
      : resolvedBasePoints || (playerEvents.length > 0 ? eventsSum : 0);
  const hasCaptainBonusCard =
    isCaptain && isMatchFinished && !isOverdraftPenalized && basePoints !== 0;
  const totalEarned = hasCaptainBonusCard ? basePoints * 2 : basePoints;

  const playerEventsWithCaptain = useMemo(() => {
    if (!hasCaptainBonusCard) return playerEvents;
    const captainEvent: MatchLiveEvent = {
      id: `sm_ev_ctx_captain_${player.id}`,
      minute: 999,
      type: 'captain_bonus',
      title: 'Bonus Căpitan (×2)',
      playerId: player.id,
      playerName: player.name,
      clubId: player.clubId,
      pointsChange: basePoints,
      description: 'Bonus Căpitan (×2)',
    };
    return [captainEvent, ...playerEvents];
  }, [hasCaptainBonusCard, playerEvents, player.id, player.name, player.clubId, basePoints]);

  const getEventIcon = (type: MatchLiveEvent['type']) => {
    switch (type) {
      // Pase & Atac
      case 'goal': return '⚽';
      case 'own_goal': return '🥅';
      case 'assist': return '🎯';
      case 'shot_on_target': return '🔥';
      case 'shot_missed': return '💨';
      case 'key_pass': return '✨';
      case 'pass_forward': return '↗️';
      case 'long_pass': return '📡';
      case 'cross_successful': return '💫';
      case 'dribble_success': return '🕺';
      case 'dispossessed': return '⚠️';
      case 'pass_error': return '';
      case 'big_chance_missed': return '😱';
      case 'penalty_won': return '🌟';
      case 'penalty_missed': return '🤦';

      // Dueluri & Apărare
      case 'tackle': return '🛡️';
      case 'clearance': return '🥊';
      case 'interception':
      case 'recovery': return '🧱';
      case 'shot_blocked': return '🛑';
      case 'duel_won': return '💪';
      case 'duel_lost': return '📉';
      case 'aerial_won': return '🦘';
      case 'aerial_lost': return '⬇️';
      case 'goal_line_clearance': return '🏰';
      case 'dribbled_past': return '🔄';
      case 'error_lead_to_goal': return '💥';

      // Disciplină
      case 'foul': return '🚷';
      case 'foul_drawn': return '🤕';
      case 'penalty_conceded': return '⛔';
      case 'yellow_card': return '🟨';
      case 'red_card': return '🟥';

      // Portar
      case 'save':
      case 'save_in_box':
      case 'penalty_save': return '🧤';
      case 'punch': return '👊';
      case 'keeper_sweeper': return '🏃';
      case 'high_claim': return '👐';
      case 'clean_sheet_bonus': return '🏰';
      case 'captain_bonus': return '👑';

      // Meci
      case 'match_won': return '🏆';
      case 'match_draw': return '🤝';
      case 'match_lost': return '💔';
      case 'team_goal_scored': return '⚽';
      case 'team_goal_conceded': return '💔';
      case 'starter_bonus': return '⭐';
      case 'substitute_in_bonus':
      case 'sub_in':
      case 'sub_out':
        return '🔄';
      case 'minutes_bonus': return '⏱️';

      default: return '⚡';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-lg max-h-[90vh] bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Mobile handle */}
        <div className="w-10 h-1 bg-slate-700 rounded-full mx-auto my-2 sm:hidden" />

        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-900/80">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
            <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <span>Flux Evenimente Live &amp; Puncte</span>
            </h2>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Player Header Banner */}
        <div className="p-4 bg-gradient-to-b from-slate-800/80 to-slate-900/60 border-b border-slate-800">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="relative">
                <img
                  src={player.avatar}
                  alt={player.name}
                  className="w-14 h-14 rounded-2xl object-cover border-2 border-slate-700 shadow-md"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(player.name)}&background=0f172a&color=05df72&bold=true`;
                  }}
                />
                {isCaptain && (
                  <span className="absolute -top-1.5 -right-1.5 bg-amber-500 text-slate-950 font-black text-[9px] px-1.5 py-0.2 rounded-full shadow-lg border border-amber-300">
                    👑 C
                  </span>
                )}
              </div>

              <div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className={`inline-flex items-center text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-lg border ${posStyle.bg} ${posStyle.text}`}>
                    {posFullName}
                  </span>
                  <h3 className="text-base font-black uppercase tracking-tight text-white">{player.name}</h3>
                </div>

                <div className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5">
                  <span className="font-semibold text-slate-300">{playerClub?.name}</span>
                  <span>·</span>
                  <span className={isMatchLive || isMatchFinished ? (isMatchStarter ? 'text-emerald-400 font-bold' : 'text-slate-400 font-semibold') : 'text-slate-400 font-semibold'}>
                    {isMatchLive || isMatchFinished
                      ? isMatchStarter
                        ? 'Titular'
                        : `Rezervă (Intrat ${subInMin}')`
                      : 'Meci programat'}
                  </span>
                  {isCaptain && (
                    <>
                      <span>·</span>
                      <span className="text-amber-400 font-bold">Căpitan · x2 puncte la finalizarea meciului</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Matchday Points KPI Badge */}
            <div className="text-right bg-slate-950/70 border border-slate-800 p-2.5 rounded-2xl">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold block mb-0.5">
                Puncte Etapă
              </span>
              {isOverdraftPenalized ? (
                <div className="flex flex-col items-end gap-1">
                  <span className="px-2.5 py-1 rounded-xl bg-slate-800/90 text-amber-300 font-mono text-xs font-bold border border-amber-500/30 inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    <span>Blocat</span>
                  </span>
                  <span className="text-[9px] text-amber-400/90 font-semibold">
                    Blocat · Sold negativ
                  </span>
                </div>
              ) : (
                <>
                  <AnimatedScoreBadge score={totalEarned} prefixPlus={true} suffix="pts" size="lg" />
                  {isCaptain && isMatchFinished && !isOverdraftPenalized ? (
                    <span className="text-[9px] text-amber-300 font-mono block mt-0.5">
                      ({basePoints > 0 ? `+${basePoints}` : basePoints}p × 2 Căpitan)
                    </span>
                  ) : isCaptain ? (
                    <span className="text-[9px] text-amber-300 font-mono block mt-0.5">
                      x2 puncte la finalizarea meciului
                    </span>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Match Scoreboard Strip */}
        <div className="px-4 py-3 bg-slate-950/70 border-b border-slate-800/80">
          <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
            <span className="truncate max-w-[200px] font-medium text-slate-300">
              {homeClub?.stadium || 'Stadion Ilie Oană, Ploiești'}
            </span>
            {isMatchLive && !isMatchFinished ? (
              <span className="flex items-center gap-1.5 text-rose-400 font-mono font-black text-xs bg-rose-950/90 border border-rose-800 px-2.5 py-0.5 rounded-full shadow-sm">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                Minutul {liveMinute}&apos; (LIVE)
              </span>
            ) : isMatchFinished ? (
              <span className="text-slate-200 font-mono font-bold text-xs bg-slate-800 border border-slate-700 px-2.5 py-0.5 rounded-full">
                Meci Încheiat (Final FT)
              </span>
            ) : (
              <span className="text-emerald-400 font-mono text-xs bg-slate-800 px-2.5 py-0.5 rounded-full">
                Programat {matchFixture?.scheduledTime || 'Live'}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between bg-slate-900/90 p-3 rounded-2xl border border-slate-800 shadow-md">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center font-black text-xs text-white shrink-0 shadow"
                style={{ backgroundColor: homeClub?.logoColor || '#eab308' }}
              >
                {homeClub?.badgeText || 'P52'}
              </div>
              <div className="min-w-0">
                <span className="text-xs font-black text-white truncate block">
                  {homeClub?.name || 'Petrolul Ploiești'}
                </span>
                <span className="text-[10px] text-slate-400 font-semibold">Gazde</span>
              </div>
            </div>

            <div className="font-mono font-black text-2xl text-white px-4 tracking-wider shrink-0 bg-slate-950/80 border border-slate-800 rounded-xl py-1 shadow-inner">
              {liveHomeScore} - {liveAwayScore}
            </div>

            <div className="flex items-center gap-2.5 min-w-0 flex-1 justify-end text-right">
              <div className="min-w-0">
                <span className="text-xs font-black text-white truncate block">
                  {awayClub?.name || 'CFR 1907 Cluj'}
                </span>
                <span className="text-[10px] text-slate-400 font-semibold">Oaspeți</span>
              </div>
              <div
                className="w-8 h-8 rounded-xl flex items-center justify-center font-black text-xs text-white shrink-0 shadow"
                style={{ backgroundColor: awayClub?.logoColor || '#800000' }}
              >
                {awayClub?.badgeText || 'CFR'}
              </div>
            </div>
          </div>
        </div>

        {/* Modal Inner Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-900/50 px-4 pt-2 gap-1 overflow-x-auto">
          <button
            onClick={() => setActiveTab('player')}
            className={`py-2 px-3 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 shrink-0 ${
              activeTab === 'player'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5" /> Evenimente Live ({playerEvents.length})
          </button>
          <button
            onClick={() => setActiveTab('match')}
            className={`py-2 px-3 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 shrink-0 ${
              activeTab === 'match'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Cronologie Meci ({fixture?.events?.length || 0})
          </button>
          <button
            onClick={() => setActiveTab('rules')}
            className={`py-2 px-3 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 shrink-0 ${
              activeTab === 'rules'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" /> Grilă Puncte
          </button>
        </div>

        {/* Scrollable Events Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {activeTab === 'player' && (
            <>
              {playerEventsWithCaptain.length > 0 ? (
                <div className="space-y-2.5">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Acțiuni Înregistrate în Timp Real
                  </span>
                  {playerEventsWithCaptain.map((ev) => {
                    const eventPoints = ev.pointsChange;
                    const eventTitle = (
                      ev.title ||
                      RO_EVENT_TITLES[ev.type] ||
                      ev.description ||
                      'Acțiune de Joc'
                    ).replace(/\s*\([+-]?\d+\s*p(?:ts)?\)\s*$/i, '');
                    return (
                      <div
                        key={ev.id}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 shadow-sm transition-all ${
                          ev.minute >= 900
                            ? 'bg-gradient-to-r from-amber-950/40 via-slate-900 to-slate-900 border-amber-500/50 shadow-md ring-1 ring-amber-500/20'
                            : 'bg-slate-800/60 border-slate-700/70 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`font-mono text-xs font-black px-2 py-0.5 rounded-lg shrink-0 shadow-sm border ${
                              ev.minute >= 900
                                ? 'bg-amber-500 text-slate-950 border-amber-400 font-extrabold'
                                : 'bg-slate-950 text-amber-400 border-slate-800'
                            }`}
                          >
                            {ev.minute >= 900 ? 'FINAL' : `${ev.minute}'`}
                          </span>

                          <div className="min-w-0">
                            <h4 className="text-sm sm:text-base font-black text-white tracking-tight leading-snug">
                              {eventTitle}
                            </h4>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span
                            className={`font-mono text-xs sm:text-sm font-black px-2.5 py-1 rounded-xl block ${
                              eventPoints >= 0
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                            }`}
                          >
                            {eventPoints >= 0 ? `+${eventPoints}` : eventPoints} pts
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-5 rounded-2xl bg-slate-800/30 border border-dashed border-slate-700 text-center space-y-2">
                  <Activity className="w-7 h-7 text-emerald-400 mx-auto animate-pulse" />
                  <h4 className="text-xs font-bold text-white">
                    {isMatchLive
                      ? 'Jucător activ pe teren'
                      : isMatchFinished
                      ? 'Meci încheiat'
                      : 'Meci neînceput încă'}
                  </h4>
                  <p className="text-xs text-slate-400 leading-relaxed max-w-xs mx-auto">
                    {fixture?.isLive
                      ? `Meciul este în desfășurare (minutul ${fixture.minute}'). Toate acțiunile fotbalistului (pase cheie, șuturi, deposedări, goluri) vor genera puncte în timp real.`
                      : fixture?.isFinished
                      ? 'Meciul s-a încheiat. Punctajul oficial obținut este calculat în clasamentul etapei.'
                      : `Meciul este programat la ${fixture?.scheduledTime || 'această etapă'}. Punctajul va porni automat la fluierul de start.`}
                  </p>
                </div>
              )}
            </>
          )}

          {activeTab === 'match' && (
            <div className="space-y-2">
              <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                Cronologia Meciului
              </span>
              {fixture?.events && fixture.events.length > 0 ? (
                [...fixture.events]
                  .sort((a, b) => b.minute - a.minute)
                  .map((ev) => {
                  const isThisPlayer = ev.playerId === player.id;
                  return (
                    <div
                      key={ev.id}
                      className={`p-2.5 rounded-xl border flex items-center justify-between text-xs ${
                        isThisPlayer
                          ? 'bg-emerald-950/40 border-emerald-500/60 text-white font-semibold'
                          : 'bg-slate-800/40 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-bold text-amber-400 bg-slate-950 px-1.5 py-0.2 rounded border border-slate-800">
                          {ev.minute}&apos;
                        </span>
                        <span className="truncate">{ev.description}</span>
                      </div>
                      <span className="font-mono font-bold text-emerald-400 ml-2 shrink-0">
                        {ev.pointsChange >= 0 ? `+${ev.pointsChange}` : ev.pointsChange}p
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="text-center py-6 text-xs text-slate-400">
                  Nu sunt acțiuni înregistrate încă pentru acest meci.
                </div>
              )}
            </div>
          )}

          {activeTab === 'rules' && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {LIVE_SCORING_CATEGORIES.map((cat) => (
                  <button
                    key={cat.category}
                    onClick={() => setSelectedRuleCategory(cat.category)}
                    className={`py-1 px-2.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      selectedRuleCategory === cat.category
                        ? 'bg-emerald-500 text-slate-950 shadow-md'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    <span>{cat.icon}</span>
                    <span>{cat.category}</span>
                  </button>
                ))}
              </div>

              {/* Rules List for Selected Category */}
              {(() => {
                const cur = LIVE_SCORING_CATEGORIES.find((c) => c.category === selectedRuleCategory);
                if (!cur) return null;
                return (
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                      {cur.icon} {cur.category} — Puncte per Acțiune
                    </span>
                    <div className="space-y-1">
                      {cur.rules.map((r, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-2 rounded-xl bg-slate-850 border border-slate-800 text-xs"
                        >
                          <span className="text-slate-200 font-medium">{r.label}</span>
                          <span
                            className={`font-mono font-bold px-2 py-0.5 rounded-lg ${
                              r.type === 'pos'
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                : r.type === 'neg'
                                ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                                : 'bg-slate-700 text-slate-300'
                            }`}
                          >
                            {r.points}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Google Sheets Quick Export Banner */}
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setShowSheetsModal(true)}
                        className="w-full py-2.5 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-[0.99]"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Exportă Toată Grila &amp; Sportmonks în Google Sheets ↗</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-slate-800 bg-slate-900 flex justify-end">
          <button
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-colors"
          >
            Închide
          </button>
        </div>
      </div>

      {showSheetsModal && (
        <GoogleSheetsExportModal onClose={() => setShowSheetsModal(false)} />
      )}
    </div>
  );
};
