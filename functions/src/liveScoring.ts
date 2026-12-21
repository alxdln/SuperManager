import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import * as logger from 'firebase-functions/logger';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { ensureLineupSnapshot, positiveInt } from './lineup.js';
import { getOwnedSquadIds, ownedPlayersCollection } from './ownership.js';
import { awardGameweekRewardsIfComplete } from './rewards.js';
import {
  SPORTMONKS_OWN_GOAL_TYPE_ID,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID,
  SCORING_RULES,
  SPORTMONKS_ACTION_POINTS,
  extractDetailValue,
  calculateLivePointsFromSportmonksServer,
  calculateContextualPointsServer,
  computeTeamGoalsOnPitch,
  filterInWindowRoundFixtures,
  getRoundCloseTimestampMs,
  shouldKeepRoundActive,
  parseRoundDateMs,
  selectCandidateRound,
  computeUpdatedActionTimeline,
  type GranularActionEntry,
  type RoundWindowFilterOptions,
  type SportmonksRoundLike,
  type ScoringPlayerPosition,
} from './sportmonksScoring.js';

export {
  SPORTMONKS_OWN_GOAL_TYPE_ID,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID,
  SCORING_RULES,
  SPORTMONKS_ACTION_POINTS,
  extractDetailValue,
  calculateLivePointsFromSportmonksServer,
  calculateContextualPointsServer,
  computeTeamGoalsOnPitch,
  filterInWindowRoundFixtures,
  getRoundCloseTimestampMs,
  shouldKeepRoundActive,
  parseRoundDateMs,
  selectCandidateRound,
  computeUpdatedActionTimeline,
  type GranularActionEntry,
  type RoundWindowFilterOptions,
  type SportmonksRoundLike,
};

const REGION = 'europe-west1';
export const SPORTMONKS_API_TOKEN = defineSecret('SPORTMONKS_API_TOKEN');
export const SUPERLIGA_ROMANIA_LEAGUE_ID = 474;

type PlayerPosition = ScoringPlayerPosition;

function getSportmonksTokenSafe(): string {
  // În suita izolată de testare emulator (demo-supermanager-test), nu folosim tokenul real local din .secret.local
  if (process.env.GCLOUD_PROJECT === 'demo-supermanager-test') {
    return '';
  }
  try {
    const val = SPORTMONKS_API_TOKEN.value();
    if (val && typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // În emulatorul local fără secret configurat în Secret Manager, folosim variabila de mediu dacă există
  }
  return (process.env.SPORTMONKS_API_TOKEN || '').trim();
}

function inferPositionFromSportmonksLineup(entry: any): PlayerPosition {
  const posName = (entry?.player?.position?.name || '').toLowerCase();
  if (
    posName.includes('goalkeeper') ||
    entry?.position_id === 24 ||
    entry?.position_id === 1 ||
    entry?.formation_position === 1
  ) {
    return 'GK';
  }
  if (
    posName.includes('defender') ||
    posName.includes('back') ||
    entry?.position_id === 25 ||
    entry?.position_id === 2 ||
    (entry?.formation_position >= 2 && entry?.formation_position <= 5)
  ) {
    return 'DEF';
  }
  if (
    posName.includes('forward') ||
    posName.includes('attack') ||
    posName.includes('winger') ||
    posName.includes('striker') ||
    entry?.position_id === 27 ||
    entry?.position_id === 4 ||
    (entry?.formation_position >= 9 && entry?.formation_position <= 11)
  ) {
    return 'FWD';
  }
  return 'MID';
}

// Stările oficiale Sportmonks v3 pentru meciuri încheiate (+ aliasuri de compatibilitate)
const FINISHED_SPORTMONKS_STATES = new Set([
  'FT',       // Full Time (state_id = 5)
  'AET',      // After Extra Time (state_id = 7)
  'FT_PEN',   // After Penalties (developer_name / state, state_id = 8)
  'FTP',      // After Penalties (short_name, state_id = 8)
  'ENDED',    // Alias intern
  'FINISHED', // Alias intern
]);

function extractMatchGoals(match: any): {
  homeGoals: number;
  awayGoals: number;
  isFT: boolean;
  stateStr: string;
} {
  const homeGoals =
    match.scores?.find(
      (s: any) =>
        s.description === 'CURRENT' &&
        (s.score?.participant === 'home' || s.score?.participant === 'participant1')
    )?.score?.goals ??
    match.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
    match.homeScore ??
    0;

  const awayGoals =
    match.scores?.find(
      (s: any) =>
        s.description === 'CURRENT' &&
        (s.score?.participant === 'away' || s.score?.participant === 'participant2')
    )?.score?.goals ??
    match.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
    match.awayScore ??
    0;

  const primaryState = String(
    match.state?.developer_name || match.state?.state || match.state?.short_name || match.status || ''
  )
    .trim()
    .toUpperCase();
  const shortState = String(match.state?.short_name || '').trim().toUpperCase();
  const rawState = String(match.state?.state || '').trim().toUpperCase();
  const isFT =
    FINISHED_SPORTMONKS_STATES.has(primaryState) ||
    FINISHED_SPORTMONKS_STATES.has(shortState) ||
    FINISHED_SPORTMONKS_STATES.has(rawState);

  return {
    homeGoals: Number(homeGoals) || 0,
    awayGoals: Number(awayGoals) || 0,
    isFT,
    stateStr: primaryState || shortState || rawState || 'NECUNOSCUT',
  };
}

function extractRealDetailedStatsServer(
  details: Array<{ type_id: number; data?: { value?: any }; value?: any }>
): Record<string, number> | null {
  if (!Array.isArray(details) || details.length === 0) return null;
  const stats: Record<string, number> = { goals: 0, assists: 0, ownGoals: 0 };
  const add = (key: string, val: number) => {
    if (val > 0) {
      stats[key] = (stats[key] || 0) + val;
    }
  };

  let goals52 = 0;
  let goals111 = 0;

  const hasPrimaryTackle = details.some((d) => Number(d?.type_id) === 27267);
  const hasPrimaryInterception = details.some((d) => Number(d?.type_id) === 100);

  for (const item of details) {
    const val = extractDetailValue(item);
    if (!Number.isFinite(val) || val <= 0) continue;
    switch (Number(item.type_id)) {
      case 52:
        goals52 += val;
        break;
      case 111:
        goals111 += val;
        break;
      case SPORTMONKS_OWN_GOAL_TYPE_ID:
        add('ownGoals', val);
        break;
      case 79:
        add('assists', val);
        break;
      case 86:
        add('shotsOnTarget', val);
        break;
      case 41:
        add('shotsMissed', val);
        break;
      case 116:
        add('passesCompleted', val);
        break;
      case 117:
        add('keyPasses', val);
        break;
      case 99:
        add('crossesCompleted', val);
        break;
      case 109:
        add('dribblesCompleted', val);
        break;
      case 27267:
        add('tacklesWon', val);
        break;
      case 78:
        if (!hasPrimaryTackle) add('tacklesWon', val);
        break;
      case 100:
        add('interceptions', val);
        break;
      case 66:
        if (!hasPrimaryInterception) add('interceptions', val);
        break;
      case 101:
        add('clearances', val);
        break;
      case 57:
        add('saves', val);
        break;
      case 104:
        add('savesInBox', val);
        break;
      case 56:
        add('foulsCommitted', val);
        break;
      case 96:
        add('foulsDrawn', val);
        break;
      case 84:
        add('yellowCards', val);
        break;
      case 83:
      case 85:
        add('redCards', val);
        break;
    }
  }

  stats.goals = Math.max(goals52, goals111);

  return stats;
}

interface BuiltFixturePlayerStats {
  fixtureId: string;
  homeGoals: number;
  awayGoals: number;
  isFT: boolean;
  stateStr: string;
  minute: number;
  players: Record<
    string,
    {
      minutes: number;
      isStarter: boolean;
      wasSubstitutedOut?: boolean;
      subInMinute?: number | null;
      subOutMinute?: number | null;
      teamGoalsScoredOnPitch?: number;
      teamGoalsConcededOnPitch?: number;
      details: any[];
      teamId: number | string | null;
      actionTimeline?: GranularActionEntry[];
    }
  >;
  liveScores: Record<string, number>;
  livePlayerDetails: Record<string, any>;
}

const CANCELLED_OR_POSTPONED_SPORTMONKS_STATES = new Set([
  'POSTPONED',
  'CANCELLED',
  'ABANDONED',
  'SUSPENDED',
  'TBA',
  'POSTP',
  'CANC',
]);

function parseSportmonksKickoffTimestampMs(smFix: any): number {
  if (typeof smFix?.starting_at_timestamp === 'number' && smFix.starting_at_timestamp > 0) {
    return smFix.starting_at_timestamp * 1000;
  }
  if (typeof smFix?.starting_at === 'string' && smFix.starting_at.trim()) {
    const rawDate = smFix.starting_at.trim();
    const isoDate = rawDate.includes('T') ? rawDate : `${rawDate.replace(' ', 'T')}Z`;
    const parsed = Date.parse(isoDate);
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

export function extractSportmonksLiveMinute(
  smFix: any,
  isLive: boolean,
  isFT: boolean,
  kickoffTimestamp?: number,
  nowMs: number = Date.now()
): number {
  if (isFT) return 90;

  const stateStr = String(
    smFix?.state?.developer_name ||
      smFix?.state?.state ||
      smFix?.state?.short_name ||
      smFix?.status ||
      ''
  )
    .trim()
    .toUpperCase();
  const isHalfTime = ['HT', 'BREAK', 'HALF_TIME'].includes(stateStr);

  if (Array.isArray(smFix?.periods) && smFix.periods.length > 0) {
    const tickingPeriod = smFix.periods.find(
      (p: any) => p?.ticking === true && Number.isFinite(Number(p?.minutes))
    );
    if (tickingPeriod) {
      return Math.max(1, Math.round(Number(tickingPeriod.minutes)));
    }
    if (isHalfTime) {
      return 45;
    }
    const lastPeriodWithMinutes = [...smFix.periods]
      .reverse()
      .find((p: any) => typeof p?.minutes === 'number' && p.minutes > 0);
    if (lastPeriodWithMinutes) {
      return Math.max(1, Math.round(Number(lastPeriodWithMinutes.minutes)));
    }
  }

  if (typeof smFix?.minute === 'number' && smFix.minute > 0) {
    return Math.round(smFix.minute);
  }

  if (isHalfTime) {
    return 45;
  }

  if (isLive && typeof kickoffTimestamp === 'number' && kickoffTimestamp > 0) {
    const elapsedMin = Math.floor((nowMs - kickoffTimestamp) / 60000) + 1;
    if (stateStr === 'INPLAY_2ND_HALF' || stateStr === '2ND_HALF') {
      return Math.max(46, Math.min(95, elapsedMin - 15));
    }
    return Math.max(1, Math.min(45, elapsedMin));
  }

  return 0;
}

function isOwnGoalEventServer(ev: any): boolean {
  const tid = Number(ev?.type_id);
  if (tid === 15) return true;
  const code = String(
    ev?.type?.code || ev?.type_code || ev?.type?.developer_name || ev?.type?.name || ''
  ).toLowerCase();
  return code.includes('own') || code.includes('autogol');
}

function buildFixturePlayerStats(match: any): BuiltFixturePlayerStats {
  const { homeGoals, awayGoals, isFT, stateStr } = extractMatchGoals(match || {});
  const isNotStarted = ['NS', 'TBA', 'DELAYED', 'POSTP'].includes(stateStr);
  const isCancelledOrPostponed = CANCELLED_OR_POSTPONED_SPORTMONKS_STATES.has(stateStr);
  const kickoffTimestamp = parseSportmonksKickoffTimestampMs(match);
  const resolvedMinute = extractSportmonksLiveMinute(
    match,
    !isFT && !isNotStarted && !isCancelledOrPostponed,
    isFT,
    kickoffTimestamp
  );
  const fixtureId =
    match?.id !== undefined && match?.id !== null ? String(match.id).trim() : '';
  const homeParticipantId =
    match?.participants?.find((p: any) => p.meta?.location === 'home')?.id ??
    match?.participants?.[0]?.id ??
    match?.homeTeamId;
  const awayParticipantId =
    match?.participants?.find((p: any) => p.meta?.location === 'away')?.id ??
    match?.participants?.[1]?.id ??
    match?.awayTeamId;

  const ownGoalsBySmId = new Map<number, number>();
  const missedPenaltiesBySmId = new Map<number, number>();
  const subInMinuteByPlayerId = new Map<number, number>();
  const subOutMinuteByPlayerId = new Map<number, number>();
  const rawEvents = Array.isArray(match?.events) ? match.events : [];
  for (const ev of rawEvents) {
    if (isOwnGoalEventServer(ev)) {
      const pid = Number(ev?.player_id || ev?.sportmonksId);
      if (Number.isFinite(pid) && pid > 0) {
        ownGoalsBySmId.set(pid, (ownGoalsBySmId.get(pid) ?? 0) + 1);
      }
    }
    if (Number(ev?.type_id) === 17) {
      const pid = Number(ev?.player_id || ev?.sportmonksId);
      if (Number.isFinite(pid) && pid > 0) {
        missedPenaltiesBySmId.set(pid, (missedPenaltiesBySmId.get(pid) ?? 0) + 1);
      }
    }
    const evCode = String(
      ev?.type?.code || ev?.type_code || ev?.type?.developer_name || ev?.type?.name || ''
    ).toLowerCase();
    const isSub = Number(ev?.type_id) === 18 || evCode.includes('sub');
    if (isSub) {
      const enteredId = Number(ev?.player_id);
      if (Number.isFinite(enteredId) && enteredId > 0) {
        subInMinuteByPlayerId.set(enteredId, Number(ev?.minute) || 1);
      }
      const relatedId = Number(ev?.related_player_id);
      if (Number.isFinite(relatedId) && relatedId > 0) {
        subOutMinuteByPlayerId.set(relatedId, Number(ev?.minute) || 90);
      }
    }
  }

  const players: BuiltFixturePlayerStats['players'] = {};
  const liveScores: Record<string, number> = {};
  const livePlayerDetails: Record<string, any> = {};

  const lineups = Array.isArray(match?.lineups) ? match.lineups : [];
  for (const entry of lineups) {
    const smPlayerId = Number(entry.player_id || entry.sportmonksId);
    if (!smPlayerId || isNaN(smPlayerId)) continue;

    const rawDetails = Array.isArray(entry.details)
      ? entry.details.filter(
          (d: any) =>
            Number(d?.type_id) !== SPORTMONKS_OWN_GOAL_TYPE_ID &&
            Number(d?.type_id) !== SPORTMONKS_PENALTY_MISSED_TYPE_ID
        )
      : [];
    const ownGoalsCount = ownGoalsBySmId.get(smPlayerId) ?? 0;
    const missedPenaltiesCount = missedPenaltiesBySmId.get(smPlayerId) ?? 0;
    const details = [
      ...rawDetails,
      ...(ownGoalsCount > 0
        ? [{ type_id: SPORTMONKS_OWN_GOAL_TYPE_ID, data: { value: ownGoalsCount } }]
        : []),
      ...(missedPenaltiesCount > 0
        ? [{ type_id: SPORTMONKS_PENALTY_MISSED_TYPE_ID, data: { value: missedPenaltiesCount } }]
        : []),
    ];
    const minDetail = details.find((d: any) => Number(d?.type_id) === 119);

    let isStarter = false;
    if (typeof entry.isStarter === 'boolean') {
      isStarter = entry.isStarter;
    } else if (entry.type_id === 11) {
      isStarter = true;
    } else if (entry.type_id === 12) {
      isStarter = false;
    } else {
      isStarter = typeof entry.formation_position === 'number';
    }

    let minutesPlayed = 0;
    if (typeof entry.minutesPlayed === 'number') {
      minutesPlayed = Math.max(0, Math.round(entry.minutesPlayed));
    } else if (minDetail) {
      minutesPlayed = Math.max(0, Math.round(extractDetailValue(minDetail)));
    } else if (isStarter && isFT) {
      minutesPlayed = 90;
    }

    const subInMinute = subInMinuteByPlayerId.has(smPlayerId)
      ? subInMinuteByPlayerId.get(smPlayerId)!
      : null;
    const subOutMinute = subOutMinuteByPlayerId.has(smPlayerId)
      ? subOutMinuteByPlayerId.get(smPlayerId)!
      : null;
    const wasSubstitutedOut = subOutMinute !== null;

    // În timpul unui meci LIVE (!isFT și deja început), Sportmonks nu trimite întotdeauna type_id: 119 imediat;
    // titularii (sau jucătorii cu acțiuni deja înregistrate / intrați de pe bancă) primesc minute provizorii >= 1
    // pentru a nu forța actionPts = 0 și contextual = 0 pe live.
    // Dacă meciul este încă neînceput (NS/TBA/DELAYED/POSTP), păstrăm 0 minute și 0 puncte.
    if (isNotStarted) {
      minutesPlayed = 0;
    } else if (
      !isFT &&
      typeof entry.minutesPlayed !== 'number' &&
      (!minDetail || minutesPlayed === 0) &&
      (isStarter === true || details.length > 0 || subInMinute !== null)
    ) {
      minutesPlayed =
        subInMinute !== null && !isStarter
          ? Math.max(1, (resolvedMinute || subInMinute) - subInMinute + 1)
          : Math.max(1, resolvedMinute || 1);
    }

    const isHome =
      homeParticipantId !== undefined
        ? entry.team_id === homeParticipantId
        : entry.isHome !== false;

    const teamGoalsFor = isHome ? homeGoals : awayGoals;
    const teamGoalsAgainst = isHome ? awayGoals : homeGoals;
    const resolvedPlayerTeamId =
      entry.team_id ?? (isHome ? homeParticipantId : awayParticipantId) ?? null;
    const { scoredOnPitch, concededOnPitch } = computeTeamGoalsOnPitch(
      rawEvents,
      resolvedPlayerTeamId,
      isStarter,
      subInMinute,
      subOutMinute,
      teamGoalsFor,
      teamGoalsAgainst
    );
    const position = (entry.position as PlayerPosition) || inferPositionFromSportmonksLineup(entry);

    const actionPts = minutesPlayed > 0 ? calculateLivePointsFromSportmonksServer(details) : 0;
    const contextual = calculateContextualPointsServer({
      position,
      minutesPlayed,
      isStarter,
      wasSubstitutedOut,
      teamGoalsFor,
      teamGoalsAgainst,
      isFinished: isFT,
      teamGoalsScoredOnPitch: scoredOnPitch,
      teamGoalsConcededOnPitch: concededOnPitch,
    });

    const totalPoints = minutesPlayed > 0 ? actionPts + contextual.totalContextualPoints : 0;
    const smIdKey = String(smPlayerId);

    liveScores[smIdKey] = totalPoints;
    livePlayerDetails[smIdKey] = {
      minutes: minutesPlayed,
      isStarter,
      wasSubstitutedOut,
      subInMinute,
      subOutMinute,
      teamGoalsScoredOnPitch: scoredOnPitch,
      teamGoalsConcededOnPitch: concededOnPitch,
      fixtureId: fixtureId || null,
      teamId: entry.team_id ?? null,
      details,
      contextual,
      actionPoints: actionPts,
      totalPoints,
      playerInfo: {
        name: entry.player?.display_name || entry.player_name || `Player #${smPlayerId}`,
        position,
      },
    };

    players[smIdKey] = {
      minutes: minutesPlayed,
      isStarter,
      wasSubstitutedOut,
      subInMinute,
      subOutMinute,
      teamGoalsScoredOnPitch: scoredOnPitch,
      teamGoalsConcededOnPitch: concededOnPitch,
      details,
      teamId: entry.team_id ?? null,
    };
  }

  return {
    fixtureId,
    homeGoals,
    awayGoals,
    isFT,
    stateStr,
    minute: resolvedMinute,
    players,
    liveScores,
    livePlayerDetails,
  };
}

async function writeFixturePlayerStatsPreservingMeta(
  db: FirebaseFirestore.Firestore,
  docId: string,
  payload: Record<string, any>,
  existingDataOverride?: Record<string, any>
): Promise<void> {
  const ref = db.collection('fixture_player_stats').doc(docId);
  const existingData =
    existingDataOverride !== undefined
      ? existingDataOverride
      : await ref.get().then((snap) => (snap.exists ? snap.data() || {} : {}));
  const preservedMeta: Record<string, any> = {};
  if (typeof existingData.ftDetectedAt === 'string') {
    preservedMeta.ftDetectedAt = existingData.ftDetectedAt;
  }
  if (typeof existingData.autoRetryCount === 'number') {
    preservedMeta.autoRetryCount = existingData.autoRetryCount;
  }
  if (typeof existingData.lastAutoError === 'string') {
    preservedMeta.lastAutoError = existingData.lastAutoError;
  }
  if (typeof existingData.lastAutoAttemptAt === 'string') {
    preservedMeta.lastAutoAttemptAt = existingData.lastAutoAttemptAt;
  }
  await ref.set({ ...preservedMeta, ...payload });
}

function attachActionTimelineFromExistingDoc(
  built: BuiltFixturePlayerStats,
  existingData: Record<string, any>
): void {
  const existingPlayers =
    existingData?.players && typeof existingData.players === 'object'
      ? (existingData.players as Record<string, any>)
      : {};
  for (const [smIdKey, currPlayer] of Object.entries(built.players)) {
    const prevPlayer = existingPlayers[smIdKey];
    const hasPrevTimeline = Array.isArray(prevPlayer?.actionTimeline);
    const actionTimeline = computeUpdatedActionTimeline(
      hasPrevTimeline ? (prevPlayer.details || []) : [],
      currPlayer.details,
      hasPrevTimeline ? prevPlayer.actionTimeline : [],
      built.minute
    );
    currPlayer.actionTimeline = actionTimeline;
    if (built.livePlayerDetails[smIdKey]) {
      built.livePlayerDetails[smIdKey].actionTimeline = actionTimeline;
    }
  }
}

async function processAndSaveLiveMatchesSnapshot(matches: any[], sourceLabel: string) {
  const db = getFirestore();
  const scores: Record<string, number> = {};
  const playerDetails: Record<string, any> = {};
  let hasInPlay = false;
  let allFinished = matches.length > 0;
  const nowIso = new Date().toISOString();
  const fixtureStatsWrites: Array<{
    fixtureId: string;
    isFT: boolean;
    players: BuiltFixturePlayerStats['players'];
    liveScores: Record<string, number>;
    existingData?: Record<string, any>;
  }> = [];

  const normalizedMatches: any[] = [];
  for (const match of matches) {
    const built = buildFixturePlayerStats(match);
    if (!built.isFT) {
      hasInPlay = true;
      allFinished = false;
    }

    let existingData: Record<string, any> | undefined;
    if (built.fixtureId) {
      const existingSnap = await db.collection('fixture_player_stats').doc(built.fixtureId).get();
      existingData = existingSnap.exists ? existingSnap.data() || {} : {};
      attachActionTimelineFromExistingDoc(built, existingData);
    }

    normalizedMatches.push(
      match && typeof match === 'object' ? { ...match, minute: built.minute } : match
    );

    Object.assign(scores, built.liveScores);
    Object.assign(playerDetails, built.livePlayerDetails);

    if (built.fixtureId) {
      fixtureStatsWrites.push({
        fixtureId: built.fixtureId,
        isFT: built.isFT,
        players: built.players,
        liveScores: built.liveScores,
        existingData,
      });
    }
  }

  for (const item of fixtureStatsWrites) {
    await writeFixturePlayerStatsPreservingMeta(
      db,
      item.fixtureId,
      {
        fixtureId: item.fixtureId,
        isFT: item.isFT,
        updatedAt: nowIso,
        players: item.players,
        liveScores: item.liveScores,
      },
      item.existingData
    );
  }

  const status: 'INPLAY' | 'FT' | 'STANDBY' = hasInPlay
    ? 'INPLAY'
    : allFinished
    ? 'FT'
    : 'STANDBY';

  const snapshotPayload = {
    matches: normalizedMatches,
    scores,
    playerDetails,
    updatedAt: nowIso,
    source: sourceLabel,
    status,
  };

  await db.collection('live_matches').doc('current').set(snapshotPayload, { merge: true });

  if (Object.keys(scores).length > 0) {
    await db
      .collection('gameweek_scores')
      .doc('gw_current')
      .set(
        {
          gwId: 'gw_current',
          scores,
          matches: normalizedMatches,
          savedAt: nowIso,
          isFinalized: allFinished,
        },
        { merge: true }
      );
  }

  return {
    matchesCount: matches.length,
    scoredPlayersCount: Object.keys(scores).length,
    status,
    scores,
    updatedAt: nowIso,
  };
}

async function fetchSportmonksInplayMatches(token: string): Promise<any[]> {
  if (!token) return [];
  const url = `https://api.sportmonks.com/v3/football/livescores/inplay?api_token=${encodeURIComponent(
    token
  )}&include=participants;scores;state;events.type;lineups.details;lineups.player;periods`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Sportmonks HTTP ${response.status}`);
  }

  const body = (await response.json()) as { data?: any[] };
  const allMatches = Array.isArray(body?.data) ? body.data : [];
  return allMatches.filter(
    (m) => !m.league_id || Number(m.league_id) === SUPERLIGA_ROMANIA_LEAGUE_ID
  );
}

async function fetchSportmonksFixtureById(token: string, fixtureId: string): Promise<any | null> {
  if (!token || !fixtureId) return null;
  const cleanId = encodeURIComponent(String(fixtureId).trim());
  const url = `https://api.sportmonks.com/v3/football/fixtures/${cleanId}?api_token=${encodeURIComponent(
    token
  )}&include=participants;scores;state;events;lineups.details;lineups.player;round`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new Error('Sportmonks network error');
  }

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`Sportmonks HTTP ${response.status}`);
  }

  const body = (await response.json()) as { data?: any };
  const fixtureData = body?.data && typeof body.data === 'object' ? body.data : null;
  if (!fixtureData) {
    return null;
  }

  if (
    fixtureData.league_id !== undefined &&
    fixtureData.league_id !== null &&
    Number(fixtureData.league_id) !== SUPERLIGA_ROMANIA_LEAGUE_ID
  ) {
    throw new HttpsError(
      'invalid-argument',
      `Meciul #${fixtureId} nu aparține SuperLigii României (league_id=${fixtureData.league_id}).`
    );
  }

  return fixtureData;
}

/**
 * Returnează starea curentă a serviciului live (fără a expune niciodată tokenul).
 */
export const getLiveServiceStatus = onCall(
  { region: REGION, secrets: [SPORTMONKS_API_TOKEN] },
  async () => {
  const db = getFirestore();
  const snap = await db.collection('live_matches').doc('current').get();
  const data = snap.exists ? snap.data() || {} : {};
  const matches = Array.isArray(data.matches) ? data.matches : [];
  const token = getSportmonksTokenSafe();

  return {
    status: 'ok',
    isPollingActive: data.status === 'INPLAY' || matches.length > 0,
    hasToken: token.length > 0,
    activeMatchesCount: matches.length,
    updatedAt: data.updatedAt || null,
  };
});

function mapSportmonksParticipantServer(participant: any): {
  clubId: string;
  name: string;
  shortName: string;
  logoUrl: string;
} {
  const rawName = String(participant?.name || '').trim();
  const n = rawName.toLowerCase();
  const rawShort = String(participant?.short_code || '').trim();
  const customShort = rawShort.length >= 2 && rawShort.length <= 5 ? rawShort.toUpperCase() : '';
  const logoUrl = String(participant?.image_path || '').trim();

  let clubId = '';
  let defaultShort = '';

  if (n.includes('universitatea cluj') || n.includes('u cluj') || n.includes('ucluj')) {
    clubId = 'ucluj';
    defaultShort = 'UCL';
  } else if (n.includes('cfr')) {
    clubId = 'cfr';
    defaultShort = 'CFR';
  } else if (n.includes('fcsb') || n.includes('steaua')) {
    clubId = 'fcsb';
    defaultShort = 'FCSB';
  } else if (n.includes('rapid')) {
    clubId = 'rapid';
    defaultShort = 'RAP';
  } else if (n.includes('craiova') || n.includes('ucv')) {
    clubId = 'craiova';
    defaultShort = 'UCV';
  } else if (n.includes('dinamo')) {
    clubId = 'dinamo';
    defaultShort = 'DIN';
  } else if (n.includes('farul') || n.includes('viitorul')) {
    clubId = 'farul';
    defaultShort = 'FAR';
  } else if (n.includes('otelul') || n.includes('oțelul') || n.includes('oţelul')) {
    clubId = 'otelul';
    defaultShort = 'OTE';
  } else if (n.includes('petrolul')) {
    clubId = 'petrolul';
    defaultShort = 'PET';
  } else if (n.includes('sepsi')) {
    clubId = 'sepsi';
    defaultShort = 'SEP';
  } else if (n.includes('hermannstadt') || n.includes('sibiu')) {
    clubId = 'hermannstadt';
    defaultShort = 'HER';
  } else if (n.includes('uta') || n.includes('arad')) {
    clubId = 'uta';
    defaultShort = 'UTA';
  } else if (n.includes('botosani') || n.includes('botoșani') || n.includes('botoşani')) {
    clubId = 'botosani';
    defaultShort = 'BOT';
  } else if (n.includes('csikszereda') || n.includes('miercurea')) {
    clubId = 'csikszereda';
    defaultShort = 'CSI';
  } else if (n.includes('arges') || n.includes('argeș') || n.includes('argeş')) {
    clubId = 'arges';
    defaultShort = 'ARG';
  } else if (n.includes('corvinul') || n.includes('hunedoara')) {
    clubId = 'corvinul';
    defaultShort = 'COR';
  } else if (n.includes('slobozia') || n.includes('unirea')) {
    clubId = 'slobozia';
    defaultShort = 'SLO';
  } else if (n.includes('iasi') || n.includes('iași') || n.includes('iaşi')) {
    clubId = 'iasi';
    defaultShort = 'IAS';
  } else if (n.includes('buzau') || n.includes('buzău') || n.includes('gloria')) {
    clubId = 'buzau';
    defaultShort = 'BUZ';
  } else if (n.includes('voluntari')) {
    clubId = 'voluntari';
    defaultShort = 'VOL';
  } else if (n.includes('metaloglobus')) {
    clubId = 'metaloglobus';
    defaultShort = 'MET';
  } else {
    clubId = n.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'club';
    defaultShort = (rawShort || rawName.slice(0, 3) || 'CLB').toUpperCase();
  }

  return {
    clubId,
    name: rawName || 'Club SuperLiga',
    shortName: customShort || defaultShort,
    logoUrl,
  };
}

function normalizeSportmonksFixtureServer(smFix: any, roundNumber: number) {
  const homePart =
    smFix.participants?.find((p: any) => p.meta?.location === 'home') ||
    smFix.participants?.[0] ||
    {};
  const awayPart =
    smFix.participants?.find((p: any) => p.meta?.location === 'away') ||
    smFix.participants?.[1] ||
    {};

  const home = mapSportmonksParticipantServer(homePart);
  const away = mapSportmonksParticipantServer(awayPart);
  const { homeGoals, awayGoals, isFT } = extractMatchGoals(smFix);

  const stateStr = String(
    smFix.state?.developer_name || smFix.state?.state || smFix.state?.short_name || smFix.status || ''
  ).toUpperCase();
  const isCancelledOrPostponed = CANCELLED_OR_POSTPONED_SPORTMONKS_STATES.has(stateStr);

  const isLive =
    !isFT &&
    !isCancelledOrPostponed &&
    ([
      'INPLAY_1ST_HALF',
      'INPLAY_2ND_HALF',
      'HT',
      'INPLAY_ET',
      'INPLAY_PENALTIES',
      'LIVE',
      '1ST_HALF',
      '2ND_HALF',
      'BREAK',
    ].includes(stateStr) ||
      [2, 3, 4, 6, 9, 21, 22, 23, 25].includes(Number(smFix.state_id)));

  const kickoffTimestamp = parseSportmonksKickoffTimestampMs(smFix);

  const scheduledTime =
    kickoffTimestamp > 0
      ? new Date(kickoffTimestamp).toLocaleString('ro-RO', {
          timeZone: 'Europe/Bucharest',
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'Programat';

  const rawEvents = Array.isArray(smFix.events) ? smFix.events : [];
  const events = rawEvents
    .filter((ev: any) => {
      const tid = Number(ev.type_id);
      return [14, 15, 16, 17, 19, 20, 21].includes(tid);
    })
    .map((ev: any, idx: number) => {
      const tid = Number(ev.type_id);
      const isOwnGoal = isOwnGoalEventServer(ev);
      const type = isOwnGoal
        ? 'own_goal'
        : tid === 14 || tid === 16 || tid === 17
        ? 'goal'
        : tid === 20 || tid === 21
        ? 'red_card'
        : 'yellow_card';
      const pointsChange =
        type === 'own_goal' ? -25 : type === 'goal' ? 50 : type === 'red_card' ? -50 : -15;
      const isHomeEv =
        homePart?.id !== undefined && Number(ev.participant_id) === Number(homePart.id);
      return {
        id: String(ev.id || `ev_${smFix.id}_${idx}`),
        minute: Number(ev.minute) || 0,
        type,
        playerId: ev.player_id ? `p_sm_${ev.player_id}` : `ev_p_${idx}`,
        playerName: ev.player_name || ev.player?.display_name || 'Jucător',
        clubId: isHomeEv ? home.clubId : away.clubId,
        pointsChange,
        description:
          ev.addition ||
          ev.type?.name ||
          (type === 'own_goal' ? 'Autogol' : type === 'goal' ? 'Gol marcat' : 'Cartonaș'),
      };
    });

  return {
    id: `fix_${smFix.id}`,
    round: roundNumber,
    homeClubId: home.clubId,
    awayClubId: away.clubId,
    homeClubName: home.name,
    awayClubName: away.name,
    homeClubShort: home.shortName,
    awayClubShort: away.shortName,
    homeClubLogo: home.logoUrl,
    awayClubLogo: away.logoUrl,
    stadium: String(smFix.venue?.name || 'Stadion SuperLiga'),
    stateShort: String(smFix.state?.short_name || ''),
    homeScore: homeGoals,
    awayScore: awayGoals,
    minute: extractSportmonksLiveMinute(smFix, isLive, isFT, kickoffTimestamp),
    isLive,
    isFinished: isFT,
    scheduledTime,
    kickoffTimestamp,
    isPostponed: isCancelledOrPostponed,
    events,
    _isCancelledOrPostponed: isCancelledOrPostponed,
  };
}

async function fetchSportmonksJson(url: string): Promise<any> {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Sportmonks HTTP ${response.status}`);
  }
  return await response.json();
}

function getRoundFirstKickoffMs(
  roundObj: any,
  fixtures: Array<{ _isCancelledOrPostponed?: boolean; isPostponed?: boolean; kickoffTimestamp?: number }>
): number | null {
  const validKickoffs = fixtures
    .filter((f) => f && !f._isCancelledOrPostponed && !f.isPostponed)
    .map((f) => Number(f.kickoffTimestamp) || 0)
    .filter((ts) => ts > 0);
  if (validKickoffs.length > 0) {
    return Math.min(...validKickoffs);
  }
  return parseRoundDateMs(roundObj?.starting_at, false);
}

function markRescheduledOutOfRoundFixtures<
  T extends {
    isFinished?: boolean;
    isLive?: boolean;
    isPostponed?: boolean;
    _isCancelledOrPostponed?: boolean;
    kickoffTimestamp?: number;
  }
>(fixtures: T[], options?: RoundWindowFilterOptions): Array<T & { isRescheduled?: boolean }> {
  const inWindowSet = new Set(filterInWindowRoundFixtures(fixtures, options));
  return fixtures.map((f) => {
    if (!f._isCancelledOrPostponed && !f.isPostponed && !inWindowSet.has(f)) {
      return {
        ...f,
        isPostponed: true,
        _isCancelledOrPostponed: true,
        isRescheduled: true,
      };
    }
    return f;
  });
}

export async function fetchAndSaveSuperligaOverview(token: string) {
  const firestore = getFirestore();

  const leagueUrl = `https://api.sportmonks.com/v3/football/leagues/${SUPERLIGA_ROMANIA_LEAGUE_ID}?api_token=${encodeURIComponent(
    token
  )}&include=currentSeason`;
  const leagueBody = await fetchSportmonksJson(leagueUrl);
  const season = leagueBody?.data?.currentseason || leagueBody?.data?.currentSeason;
  if (!season?.id) {
    throw new Error('Sezonul curent SuperLiga nu a fost găsit în Sportmonks.');
  }

  const roundsUrl = `https://api.sportmonks.com/v3/football/rounds/seasons/${season.id}?api_token=${encodeURIComponent(
    token
  )}`;
  const roundsBody = await fetchSportmonksJson(roundsUrl);
  const rawRounds: any[] = Array.isArray(roundsBody?.data) ? roundsBody.data : [];
  const sortedRounds = [...rawRounds].sort((a, b) => {
    const tA = Date.parse(a.starting_at || '') || 0;
    const tB = Date.parse(b.starting_at || '') || 0;
    if (tA !== tB) return tA - tB;
    const nA = parseInt(String(a.name || ''), 10) || Number(a.id) || 0;
    const nB = parseInt(String(b.name || ''), 10) || Number(b.id) || 0;
    return nA - nB;
  });

  const seasonSnap = await firestore.collection('app_settings').doc('season').get();
  const existingSeasonData = seasonSnap.exists ? seasonSnap.data() || {} : {};
  const existingAutoMinRound =
    existingSeasonData.gameweekMode !== 'manual'
      ? positiveInt(existingSeasonData.currentGameweek) ?? null
      : null;

  const nowMs = Date.now();
  const candidateRound = selectCandidateRound(sortedRounds, nowMs, existingAutoMinRound);

  type OverviewFixture = ReturnType<typeof normalizeSportmonksFixtureServer> & {
    isRescheduled?: boolean;
  };
  const roundFixturesCache = new Map<string, OverviewFixture[]>();

  const fetchRoundFixturesWithInclude = async (
    roundObj: any,
    includeStr: string
  ): Promise<OverviewFixture[]> => {
    if (!roundObj?.id) return [];
    const roundNum = parseInt(String(roundObj.name || ''), 10) || 1;
    const roundUrl = `https://api.sportmonks.com/v3/football/rounds/${roundObj.id}?api_token=${encodeURIComponent(
      token
    )}&include=${includeStr}`;
    const roundBody = await fetchSportmonksJson(roundUrl);
    const rawFixtures: any[] = Array.isArray(roundBody?.data?.fixtures)
      ? roundBody.data.fixtures
      : [];
    return rawFixtures
      .map((f) => normalizeSportmonksFixtureServer(f, roundNum))
      .sort((a, b) => (a.kickoffTimestamp || 0) - (b.kickoffTimestamp || 0));
  };

  const fetchRoundFixtures = async (roundObj: any) => {
    const list = await fetchRoundFixturesWithInclude(
      roundObj,
      'fixtures.participants;fixtures.scores;fixtures.state;fixtures.venue;fixtures.events.type;fixtures.periods'
    );
    if (roundObj?.id) {
      roundFixturesCache.set(String(roundObj.id), list);
    }
    return list;
  };

  const fetchRoundScheduleLight = async (roundObj: any) => {
    if (!roundObj?.id) return [];
    const cacheKey = String(roundObj.id);
    const cached = roundFixturesCache.get(cacheKey);
    if (cached) return cached;
    try {
      const list = await fetchRoundFixturesWithInclude(
        roundObj,
        'fixtures.participants;fixtures.state'
      );
      roundFixturesCache.set(cacheKey, list);
      return list;
    } catch (err) {
      logger.warn('fetchRoundScheduleLight: eroare non-fatală la preluarea unei runde viitoare:', {
        roundId: roundObj.id,
        error: err instanceof Error ? err.message : String(err),
      });
      return [];
    }
  };

  let activeRound = candidateRound;
  let displayRoundNumber = activeRound
    ? parseInt(String(activeRound.name || ''), 10) || 1
    : null;
  let displayFixtures: OverviewFixture[] = [];

  const candidateIdx = candidateRound ? sortedRounds.indexOf(candidateRound) : -1;
  if (candidateIdx > 0) {
    const prevRound = sortedRounds[candidateIdx - 1];
    const [prevFixtures, candidateFixtures] = await Promise.all([
      fetchRoundFixtures(prevRound),
      activeRound ? fetchRoundFixtures(activeRound) : Promise.resolve([]),
    ]);
    const prevRoundNumber = parseInt(String(prevRound.name || ''), 10) || 1;
    const prevWindowOptions: RoundWindowFilterOptions = {
      roundEndMs: parseRoundDateMs(prevRound?.ending_at, true),
      nextRoundFirstKickoffMs: getRoundFirstKickoffMs(candidateRound, candidateFixtures),
    };
    const markedPrevFixtures = markRescheduledOutOfRoundFixtures(prevFixtures, prevWindowOptions);

    const nextAfterCandidate = sortedRounds[candidateIdx + 1] || null;
    const candidateWindowOptions: RoundWindowFilterOptions = {
      roundEndMs: parseRoundDateMs(candidateRound?.ending_at, true),
      nextRoundFirstKickoffMs: nextAfterCandidate
        ? parseRoundDateMs(nextAfterCandidate.starting_at, false)
        : null,
    };
    const markedCandidateFixtures = markRescheduledOutOfRoundFixtures(
      candidateFixtures,
      candidateWindowOptions
    );

    const canKeepPrevRound = !existingAutoMinRound || prevRoundNumber >= existingAutoMinRound;
    if (canKeepPrevRound && shouldKeepRoundActive(markedPrevFixtures, nowMs, prevWindowOptions)) {
      activeRound = prevRound;
      displayRoundNumber = prevRoundNumber;
      displayFixtures = markedPrevFixtures;
    } else {
      // Garantăm acordarea reward-urilor etapei anterioare ÎNAINTE să suprascriem superliga_overview pe etapa nouă
      try {
        await awardGameweekRewardsIfComplete({
          gameweek: prevRoundNumber,
          firestore,
          roundFixtures: markedPrevFixtures,
          nowMs,
          ...prevWindowOptions,
        });
      } catch (rewErr) {
        logger.warn('fetchAndSaveSuperligaOverview: eroare non-fatală la reward-urile etapei anterioare:', {
          gameweek: prevRoundNumber,
          error: rewErr instanceof Error ? rewErr.message : String(rewErr),
        });
      }
      displayFixtures = markedCandidateFixtures;
    }
  } else if (activeRound) {
    const rawCandidateFixtures = await fetchRoundFixtures(activeRound);
    displayFixtures = markRescheduledOutOfRoundFixtures(rawCandidateFixtures, {
      roundEndMs: parseRoundDateMs(activeRound?.ending_at, true),
    });
  } else {
    displayFixtures = [];
  }

  const findNextUpcoming = (list: OverviewFixture[]) =>
    list.find(
      (f) =>
        !f.isFinished &&
        !f.isLive &&
        !f._isCancelledOrPostponed &&
        f.kickoffTimestamp > nowMs - 5 * 60 * 1000
    ) || null;

  let displayedRoundObj = activeRound;
  let nextMatchCandidate = findNextUpcoming(displayFixtures);

  if (!nextMatchCandidate && activeRound) {
    const activeIdx = sortedRounds.indexOf(activeRound);
    const nextRound =
      sortedRounds
        .slice(activeIdx >= 0 ? activeIdx + 1 : 0)
        .find((r) => !r.finished) || null;

    if (nextRound) {
      const nextRoundFixtures = await fetchRoundFixtures(nextRound);
      nextMatchCandidate =
        findNextUpcoming(nextRoundFixtures) ||
        nextRoundFixtures.find((f) => !f.isFinished && !f._isCancelledOrPostponed) ||
        null;

      const activeWindowOptions: RoundWindowFilterOptions = {
        roundEndMs: parseRoundDateMs(activeRound?.ending_at, true),
        nextRoundFirstKickoffMs: getRoundFirstKickoffMs(nextRound, nextRoundFixtures),
      };
      const markedDisplayFixtures = markRescheduledOutOfRoundFixtures(
        displayFixtures,
        activeWindowOptions
      );

      if (!shouldKeepRoundActive(markedDisplayFixtures, nowMs, activeWindowOptions)) {
        if (displayRoundNumber && displayRoundNumber > 0) {
          try {
            await awardGameweekRewardsIfComplete({
              gameweek: displayRoundNumber,
              firestore,
              roundFixtures: markedDisplayFixtures,
              nowMs,
              ...activeWindowOptions,
            });
          } catch (rewErr) {
            logger.warn('fetchAndSaveSuperligaOverview: eroare non-fatală la reward-urile etapei curente:', {
              gameweek: displayRoundNumber,
              error: rewErr instanceof Error ? rewErr.message : String(rewErr),
            });
          }
        }
        displayedRoundObj = nextRound;
        displayRoundNumber =
          parseInt(String(nextRound.name || ''), 10) ||
          (displayRoundNumber ? displayRoundNumber + 1 : 1);
        displayFixtures = nextRoundFixtures;
      } else {
        displayFixtures = markedDisplayFixtures;
      }
    }
  }

  // Programul următoarelor 3 etape (meciuri neîncepute din etapa curentă + următoarele 3 runde)
  const displayedIdx = displayedRoundObj ? sortedRounds.indexOf(displayedRoundObj) : -1;
  const futureScheduleRounds =
    displayedIdx >= 0 ? sortedRounds.slice(displayedIdx + 1, displayedIdx + 4) : [];
  const futureScheduleLists = await Promise.all(
    futureScheduleRounds.map((r) => fetchRoundScheduleLight(r))
  );
  const upcomingScheduleMap = new Map<
    string,
    {
      fixtureId: string;
      round: number;
      homeClubId: string;
      awayClubId: string;
      homeClubShort: string;
      awayClubShort: string;
      kickoffTimestamp: number;
    }
  >();
  [...displayFixtures, ...futureScheduleLists.flat()].forEach((f) => {
    if (f.isFinished || f.isLive || f.isPostponed || f._isCancelledOrPostponed) {
      return;
    }
    const fid = String(f.id);
    if (!upcomingScheduleMap.has(fid)) {
      upcomingScheduleMap.set(fid, {
        fixtureId: fid,
        round: Number(f.round) || 0,
        homeClubId: String(f.homeClubId || ''),
        awayClubId: String(f.awayClubId || ''),
        homeClubShort: String(f.homeClubShort || ''),
        awayClubShort: String(f.awayClubShort || ''),
        kickoffTimestamp: Number(f.kickoffTimestamp) || 0,
      });
    }
  });
  const upcomingSchedule = Array.from(upcomingScheduleMap.values()).sort((a, b) => {
    const ka = a.kickoffTimestamp > 0 ? a.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
    const kb = b.kickoffTimestamp > 0 ? b.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
    if (ka !== kb) return ka - kb;
    return a.round - b.round;
  });

  const nextMatch = nextMatchCandidate
    ? {
        fixtureId: nextMatchCandidate.id,
        round: nextMatchCandidate.round,
        homeClubId: nextMatchCandidate.homeClubId,
        awayClubId: nextMatchCandidate.awayClubId,
        homeClubName: nextMatchCandidate.homeClubName,
        awayClubName: nextMatchCandidate.awayClubName,
        homeClubShort: nextMatchCandidate.homeClubShort,
        awayClubShort: nextMatchCandidate.awayClubShort,
        homeClubLogo: nextMatchCandidate.homeClubLogo,
        awayClubLogo: nextMatchCandidate.awayClubLogo,
        stadium: nextMatchCandidate.stadium,
        scheduledTime: nextMatchCandidate.scheduledTime,
        kickoffTimestamp: nextMatchCandidate.kickoffTimestamp,
      }
    : null;

  const cleanFixtures = displayFixtures.map(({ _isCancelledOrPostponed, ...rest }) => rest);

  // Clasament oficial SuperLiga pe sezon
  const standingsUrl = `https://api.sportmonks.com/v3/football/standings/seasons/${season.id}?api_token=${encodeURIComponent(
    token
  )}&include=participant;details`;
  const standingsBody = await fetchSportmonksJson(standingsUrl);
  const rawStandings: any[] = Array.isArray(standingsBody?.data) ? standingsBody.data : [];

  const activeStageId = activeRound?.stage_id ? Number(activeRound.stage_id) : null;
  let stageRows = activeStageId
    ? rawStandings.filter((r) => Number(r.stage_id) === activeStageId)
    : [];
  if (stageRows.length === 0 && rawStandings.length > 0) {
    const lastStageId = Number(rawStandings[rawStandings.length - 1].stage_id);
    stageRows = rawStandings.filter((r) => Number(r.stage_id) === lastStageId);
  }

  stageRows.sort((a, b) => (Number(a.position) || 99) - (Number(b.position) || 99));

  const standings = stageRows.map((row, idx) => {
    const mapped = mapSportmonksParticipantServer(row.participant || {});
    const details: any[] = Array.isArray(row.details) ? row.details : [];
    const getStat = (typeId: number) => {
      const found = details.find((d) => Number(d.type_id) === typeId);
      return found ? extractDetailValue(found) : 0;
    };

    const formRaw = String(row.form || '')
      .toUpperCase()
      .replace(/[^WDL]/g, '')
      .split('') as ('W' | 'D' | 'L')[];

    return {
      clubId: mapped.clubId,
      clubName: mapped.name,
      clubShort: mapped.shortName,
      clubLogo: mapped.logoUrl,
      position: Number(row.position) || idx + 1,
      played: getStat(129),
      won: getStat(130),
      drawn: getStat(131),
      lost: getStat(132),
      gf: getStat(133),
      ga: getStat(134),
      points: Number(row.points) || 0,
      form: formRaw.slice(-5),
    };
  });

  const nowIso = new Date().toISOString();
  const payload = {
    seasonId: Number(season.id),
    seasonName: String(season.name || ''),
    currentRound: displayRoundNumber,
    nextMatch,
    fixtures: cleanFixtures,
    upcomingSchedule,
    standings,
    hasToken: true,
    updatedAt: nowIso,
    source: 'sportmonks_v3',
  };

  await firestore.collection('live_matches').doc('superliga_overview').set(payload);
  await syncSeasonLockFromOverview(payload, Date.now(), firestore);
  return payload;
}

/**
 * Sincronizează `app_settings/season` (`currentGameweek` și `lineupLockAt`) din datele de overview
 * ale SuperLigii (cel mai mic `kickoffTimestamp` dintre meciurile etapei active care nu sunt amânate).
 * Respectă `gameweekMode: 'manual'`, `lockMode: 'manual'` și nu modifică `lineupLockAt` după ce
 * ora de blocare a trecut deja pentru aceeași etapă.
 */
export async function syncSeasonLockFromOverview(
  overview: {
    currentRound?: unknown;
    fixtures?: Array<Record<string, any>>;
  } | null | undefined,
  nowMs = Date.now(),
  firestore: FirebaseFirestore.Firestore = getFirestore()
): Promise<{
  currentGameweek: number | null;
  lineupLockAt: string | null;
  lineupLockGameweek: number | null;
  lineupLockSource: string | null;
} | null> {
  const round = positiveInt(overview?.currentRound);
  if (!round) {
    return null;
  }

  const seasonRef = firestore.collection('app_settings').doc('season');
  const nowIso = new Date(nowMs).toISOString();

  return firestore.runTransaction(async (tx) => {
    const seasonSnap = await tx.get(seasonRef);
    const seasonData = seasonSnap.exists ? seasonSnap.data() || {} : {};

    const updates: Record<string, any> = {};

    if (seasonData.gameweekMode !== 'manual') {
      const existingCurrentGameweek = positiveInt(seasonData.currentGameweek);
      if (existingCurrentGameweek && round < existingCurrentGameweek) {
        logger.warn('syncSeasonLockFromOverview: blocată regresia etapei în mod Auto.', {
          existingCurrentGameweek,
          incomingRound: round,
        });
        return {
          currentGameweek: existingCurrentGameweek,
          lineupLockAt: seasonData.lineupLockAt ?? null,
          lineupLockGameweek: positiveInt(seasonData.lineupLockGameweek) ?? null,
          lineupLockSource: seasonData.lineupLockSource ?? null,
        };
      }
      updates.currentGameweek = round;
    }

    if (seasonData.lockMode !== 'manual') {
      const existingLockGw = positiveInt(seasonData.lineupLockGameweek);
      const existingLockMs =
        typeof seasonData.lineupLockAt === 'string'
          ? Date.parse(seasonData.lineupLockAt)
          : NaN;
      const lockAlreadyPassedForRound =
        existingLockGw === round &&
        Number.isFinite(existingLockMs) &&
        existingLockMs > 0 &&
        nowMs >= existingLockMs;

      if (!lockAlreadyPassedForRound) {
        const rawFixtures = Array.isArray(overview?.fixtures) ? overview!.fixtures! : [];
        let minKickoffMs: number | null = null;

        for (const f of rawFixtures) {
          if (!f || typeof f !== 'object') continue;
          const fRound = positiveInt(f.round);
          if (fRound !== round) continue;
          if (f.isPostponed === true || f._isCancelledOrPostponed === true) continue;
          const statusStr = String(f.stateShort || f.status || '').toUpperCase();
          if (['POSTP', 'CANC', 'ABD', 'TBA', 'POSTPONED', 'CANCELLED'].includes(statusStr)) {
            continue;
          }
          const ts = Number(f.kickoffTimestamp);
          if (Number.isFinite(ts) && ts > 0) {
            if (minKickoffMs === null || ts < minKickoffMs) {
              minKickoffMs = ts;
            }
          }
        }

        updates.lineupLockAt = minKickoffMs !== null ? new Date(minKickoffMs).toISOString() : null;
        updates.lineupLockSource = 'sportmonks';
        updates.lineupLockGameweek = round;
        updates.lockSyncedAt = nowIso;
      }
    }

    if (Object.keys(updates).length > 0) {
      tx.set(seasonRef, updates, { merge: true });
    }

    return {
      currentGameweek:
        positiveInt(updates.currentGameweek ?? seasonData.currentGameweek) ?? null,
      lineupLockAt:
        updates.lineupLockAt !== undefined
          ? updates.lineupLockAt
          : (seasonData.lineupLockAt ?? null),
      lineupLockGameweek:
        positiveInt(updates.lineupLockGameweek ?? seasonData.lineupLockGameweek) ?? null,
      lineupLockSource:
        updates.lineupLockSource ?? seasonData.lineupLockSource ?? null,
    };
  });
}

async function assertIsAdminUser(
  db: FirebaseFirestore.Firestore,
  uid: string | undefined,
  unauthenticatedMessage: string,
  permissionDeniedMessage: string
): Promise<string> {
  if (!uid) {
    throw new HttpsError('unauthenticated', unauthenticatedMessage);
  }
  const adminSnap = await db.collection('admins').doc(uid).get();
  if (!adminSnap.exists) {
    throw new HttpsError('permission-denied', permissionDeniedMessage);
  }
  return uid;
}

/**
 * Sincronizează etapa curentă, următorul meci programat, meciurile etapei și clasamentul
 * SuperLigii României din Sportmonks v3 (`league_id = 474`) în `live_matches/superliga_overview`.
 */
export const syncSuperligaOverview = onCall(
  { region: REGION, secrets: [SPORTMONKS_API_TOKEN] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError(
        'unauthenticated',
        'Trebuie să fii autentificat pentru a sincroniza programul și clasamentul SuperLigii.'
      );
    }

    const data = (request.data || {}) as {
      mockOverview?: Record<string, any>;
      source?: string;
    };
    const firestore = getFirestore();
    const nowIso = new Date().toISOString();

    if (data.mockOverview !== undefined && data.mockOverview !== null) {
      await assertIsAdminUser(
        firestore,
        uid,
        'Trebuie să fii autentificat.',
        'Doar administratorii pot trimite date mockOverview.'
      );
      if (typeof data.mockOverview !== 'object' || Array.isArray(data.mockOverview)) {
        throw new HttpsError('invalid-argument', 'Parametrul mockOverview trebuie să fie un obiect valid.');
      }
      const mockPayload = {
        seasonId: data.mockOverview.seasonId ?? null,
        seasonName: String(data.mockOverview.seasonName || ''),
        currentRound: data.mockOverview.currentRound ?? null,
        nextMatch: data.mockOverview.nextMatch ?? null,
        fixtures: Array.isArray(data.mockOverview.fixtures) ? data.mockOverview.fixtures : [],
        upcomingSchedule: Array.isArray(data.mockOverview.upcomingSchedule)
          ? data.mockOverview.upcomingSchedule
          : [],
        standings: Array.isArray(data.mockOverview.standings) ? data.mockOverview.standings : [],
        hasToken: true,
        updatedAt: nowIso,
        source: data.source || 'emulator_mock_overview',
      };
      await firestore.collection('live_matches').doc('superliga_overview').set(mockPayload);
      await syncSeasonLockFromOverview(mockPayload, Date.now(), firestore);
      return { ok: true, ...mockPayload };
    }

    const token = getSportmonksTokenSafe();
    if (!token) {
      const existingSnap = await firestore.collection('live_matches').doc('superliga_overview').get();
      if (existingSnap.exists) {
        const existingData = existingSnap.data() || {};
        if (existingData.source === 'emulator_mock_overview' || existingData.source === 'sportmonks_v3') {
          return { ok: true, ...existingData };
        }
      }
      const noTokenPayload = {
        seasonId: null,
        seasonName: '',
        currentRound: null,
        nextMatch: null,
        fixtures: [],
        upcomingSchedule: [],
        standings: [],
        hasToken: false,
        updatedAt: nowIso,
        source: 'no_token',
      };
      await firestore.collection('live_matches').doc('superliga_overview').set(noTokenPayload);
      return { ok: true, ...noTokenPayload };
    }

    try {
      const overview = await fetchAndSaveSuperligaOverview(token);
      return { ok: true, ...overview };
    } catch (err: any) {
      logger.error('Eroare la sincronizarea superliga_overview din Sportmonks:', err);
      throw new HttpsError(
        'unavailable',
        `Nu s-au putut prelua datele SuperLigii din Sportmonks: ${err?.message || 'eroare rețea'}.`
      );
    }
  }
);

/**
 * Proxy Cloud Function pentru împrospătarea scorurilor live din Sportmonks (sau din date de test pe emulator).
 * Secretul SPORTMONKS_API_TOKEN este citit exclusiv pe server din Firebase Secret Manager.
 */
export const refreshLiveMatches = onCall(
  { region: REGION, secrets: [SPORTMONKS_API_TOKEN] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError(
        'unauthenticated',
        'Trebuie să fii autentificat pentru a actualiza scorurile live.'
      );
    }

    const data = (request.data || {}) as {
      mockMatches?: any[];
      source?: string;
    };

    if (data.mockMatches !== undefined && data.mockMatches !== null) {
      await assertIsAdminUser(
        getFirestore(),
        uid,
        'Trebuie să fii autentificat.',
        'Doar administratorii pot trimite date mockMatches.'
      );
      if (!Array.isArray(data.mockMatches)) {
        throw new HttpsError('invalid-argument', 'Parametrul mockMatches trebuie să fie un array.');
      }
      const result = await processAndSaveLiveMatchesSnapshot(
        data.mockMatches,
        data.source || 'emulator_test_feed'
      );
      logger.info('Snapshot live_matches actualizat din mockMatches', {
        uid,
        matchesCount: result.matchesCount,
        scoredPlayersCount: result.scoredPlayersCount,
      });
      return {
        success: true,
        message: `Scorurile live au fost calculate pe server pentru ${result.scoredPlayersCount} jucători (${result.matchesCount} meciuri).`,
        ...result,
      };
    }

    const LIVE_REFRESH_COOLDOWN_MS = 45 * 1000;
    const db = getFirestore();
    const [currentSnap, adminSnap] = await Promise.all([
      db.collection('live_matches').doc('current').get(),
      db.collection('admins').doc(uid).get(),
    ]);
    const isCallerAdmin = adminSnap.exists;
    const currentData = currentSnap.exists ? currentSnap.data() || {} : {};
    const existingMatches = Array.isArray(currentData.matches) ? currentData.matches : [];
    const existingScores =
      currentData.scores && typeof currentData.scores === 'object' ? currentData.scores : {};
    const lastUpdatedMs =
      typeof currentData.updatedAt === 'string' ? Date.parse(currentData.updatedAt) || 0 : 0;

    if (
      !isCallerAdmin &&
      currentSnap.exists &&
      lastUpdatedMs > 0 &&
      Date.now() - lastUpdatedMs < LIVE_REFRESH_COOLDOWN_MS
    ) {
      return {
        success: true,
        cached: true,
        message: 'Snapshot live recent (<45s) returnat direct din Firestore.',
        matchesCount: existingMatches.length,
        scoredPlayersCount: Object.keys(existingScores).length,
        status: currentData.status || 'STANDBY',
        scores: existingScores,
        updatedAt: currentData.updatedAt || null,
      };
    }

    const token = getSportmonksTokenSafe();
    if (!token) {
      return {
        success: true,
        message:
          'SPORTMONKS_API_TOKEN nu este configurat în acest mediu; se păstrează ultimul snapshot din Firestore.',
        matchesCount: existingMatches.length,
        scoredPlayersCount: Object.keys(existingScores).length,
        status: currentData.status || 'STANDBY',
      };
    }

    try {
      const liveMatches = await fetchSportmonksInplayMatches(token);
      const result = await processAndSaveLiveMatchesSnapshot(liveMatches, 'sportmonks_v3');
      return {
        success: true,
        message: `Snapshot Sportmonks actualizat (${result.matchesCount} meciuri active, ${result.scoredPlayersCount} jucători).`,
        ...result,
      };
    } catch (err: any) {
      logger.error('Eroare la interogarea Sportmonks API:', err);
      throw new HttpsError(
        'unavailable',
        `Nu s-au putut prelua datele Sportmonks: ${err?.message || 'eroare rețea'}.`
      );
    }
  }
);

/**
 * Sincronizează maparea ID-urilor Sportmonks pentru fotbaliști (doar pentru administratori).
 */
export const syncSportmonksPlayerIds = onCall(
  { region: REGION, secrets: [SPORTMONKS_API_TOKEN] },
  async (request) => {
    const db = getFirestore();
    const uid = await assertIsAdminUser(
      db,
      request.auth?.uid,
      'Trebuie să fii autentificat.',
      'Doar administratorii pot sincroniza ID-urile Sportmonks.'
    );

    const data = (request.data || {}) as {
      mappings?: Record<string, number>;
    };

    const mappings: Record<string, number> = {};
    if (data.mappings && typeof data.mappings === 'object') {
      for (const [playerId, smId] of Object.entries(data.mappings)) {
        const num = Number(smId);
        if (playerId && !isNaN(num) && num > 0) {
          mappings[playerId] = num;
        }
      }
    }

    // De asemenea, extragem orice sportmonksId deja prezent în all_players
    const allPlayersSnap = await db.collection('all_players').get();
    allPlayersSnap.forEach((docSnap) => {
      const pData = docSnap.data();
      if (typeof pData.sportmonksId === 'number' && pData.sportmonksId > 0 && !mappings[docSnap.id]) {
        mappings[docSnap.id] = pData.sportmonksId;
      }
    });

    const nowIso = new Date().toISOString();
    const batch = db.batch();

    batch.set(
      db.collection('sportmonks_player_mappings').doc('global'),
      {
        mappings,
        updatedAt: nowIso,
        updatedBy: uid,
      },
      { merge: true }
    );

    let matchedCount = 0;
    for (const [playerId, smId] of Object.entries(mappings)) {
      batch.set(
        db.collection('all_players').doc(playerId),
        { sportmonksId: smId, updatedAt: nowIso },
        { merge: true }
      );
      matchedCount++;
    }

    await batch.commit();

    return {
      success: true,
      matchedCount,
      message: `Sincronizare finalizată pe server: ${matchedCount} jucători asociați cu ID-uri Sportmonks.`,
    };
  }
);

export interface FinalizeMatchPlayerInput {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  clubId: string;
  position: PlayerPosition;
  number?: number;
  marketValue?: number;
  avatar?: string;
  nationality?: string;
  sportmonksId?: number;
  pointsTotal?: number;
  pointsMatchday?: number;
  minutesPlayed?: number;
  isStarter?: boolean;
  wasSubstitutedOut?: boolean;
  teamGoalsScoredOnPitch?: number;
  teamGoalsConcededOnPitch?: number;
  actionPoints?: number;
  sportmonksDetails?: Array<{ type_id: number; data?: { value?: any }; value?: any }>;
  events?: Array<{ minute: number; description: string; points: number }>;
  lastMatchDetails?: any;
  matchHistory?: any[];
}

const STALE_FINALIZING_MS = 10 * 60 * 1000;
const FIRESTORE_BATCH_LIMIT = 500;

async function getDocsInChunks(
  db: FirebaseFirestore.Firestore,
  refs: FirebaseFirestore.DocumentReference[]
): Promise<FirebaseFirestore.DocumentSnapshot[]> {
  if (refs.length === 0) return [];
  const results: FirebaseFirestore.DocumentSnapshot[] = [];
  for (let i = 0; i < refs.length; i += 100) {
    const chunk = refs.slice(i, i + 100);
    const snaps = await db.getAll(...chunk);
    results.push(...snaps);
  }
  return results;
}

function isFinalizedOrActiveReservation(
  existingData: FirebaseFirestore.DocumentData,
  nowMs: number = Date.now()
): boolean {
  const existingStatus = existingData?.status;
  if (existingStatus === 'FAILED') {
    return false;
  }
  if (existingStatus === 'FINALIZING' && typeof existingData?.startedAt === 'string') {
    const startedMs = Date.parse(existingData.startedAt);
    if (Number.isFinite(startedMs) && nowMs - startedMs > STALE_FINALIZING_MS) {
      return false;
    }
  }
  return true;
}

export interface ExecuteFinalizeMatchdayParams {
  fixtureId: string | number;
  gameweek?: number;
  homeClubId: string;
  awayClubId: string;
  homeScore: number;
  awayScore: number;
  playersData?: FinalizeMatchPlayerInput[];
  mockFixture?: Record<string, any>;
  finalizedBy: string;
  firestore?: FirebaseFirestore.Firestore;
}

export async function executeFinalizeMatchdayScores(params: ExecuteFinalizeMatchdayParams): Promise<{
  success: boolean;
  alreadyFinalized: boolean;
  fixtureId: string;
  gameweek: number;
  playersCount: number;
  finalizedPlayerPoints?: Record<string, number>;
  scoreCorrected?: { from: [number, number]; to: [number, number] };
  message: string;
}> {
  const db = params.firestore ?? getFirestore();
  const uid = params.finalizedBy;

  const fixtureKey =
    params.fixtureId !== undefined && params.fixtureId !== null
      ? String(params.fixtureId).trim()
      : '';
  if (!fixtureKey) {
    throw new HttpsError('invalid-argument', 'ID-ul meciului (fixtureId) este obligatoriu.');
  }

  const homeClubId = typeof params.homeClubId === 'string' ? params.homeClubId.trim() : '';
  const awayClubId = typeof params.awayClubId === 'string' ? params.awayClubId.trim() : '';
  if (!homeClubId || !awayClubId || homeClubId === awayClubId) {
    throw new HttpsError(
      'invalid-argument',
      'Cluburile homeClubId și awayClubId sunt obligatorii și trebuie să fie diferite.'
    );
  }

  if (
    typeof params.homeScore !== 'number' ||
    !Number.isInteger(params.homeScore) ||
    params.homeScore < 0 ||
    typeof params.awayScore !== 'number' ||
    !Number.isInteger(params.awayScore) ||
    params.awayScore < 0
  ) {
    throw new HttpsError(
      'invalid-argument',
      'Scorurile homeScore și awayScore trebuie să fie numere întregi >= 0.'
    );
  }
  const requestedHomeScore = params.homeScore;
  const requestedAwayScore = params.awayScore;

  const requestedGameweek = positiveInt(params.gameweek);
  const rawFixtureId = fixtureKey.replace(/^fix_/, '');
  const altFixtureKey =
    fixtureKey.startsWith('fix_') ? rawFixtureId : rawFixtureId ? `fix_${rawFixtureId}` : fixtureKey;
  const finalizedRef = db.collection('finalized_matches').doc(fixtureKey);
  const altFinalizedRef =
    altFixtureKey && altFixtureKey !== fixtureKey
      ? db.collection('finalized_matches').doc(altFixtureKey)
      : null;

  // Pre-verificare read-only ca un meci deja finalizat să nu declanșeze fetch-uri Sportmonks
  const preSnap = await finalizedRef.get();
  if (preSnap.exists && isFinalizedOrActiveReservation(preSnap.data() || {})) {
    return {
      success: true,
      alreadyFinalized: true,
      fixtureId: fixtureKey,
      gameweek: requestedGameweek ?? positiveInt(preSnap.data()?.gameweek) ?? 0,
      playersCount: Number(preSnap.data()?.playersFinalizedCount || 0),
      message: `Meciul #${fixtureKey} este deja marcat ca finalizat în baza de date.`,
    };
  }
  if (altFinalizedRef) {
    const altPreSnap = await altFinalizedRef.get();
    if (altPreSnap.exists && isFinalizedOrActiveReservation(altPreSnap.data() || {})) {
      return {
        success: true,
        alreadyFinalized: true,
        fixtureId: fixtureKey,
        gameweek: requestedGameweek ?? positiveInt(altPreSnap.data()?.gameweek) ?? 0,
        playersCount: Number(altPreSnap.data()?.playersFinalizedCount || 0),
        message: `Meciul #${fixtureKey} este deja marcat ca finalizat în baza de date.`,
      };
    }
  }

  // 1. Obținem și validăm datele de participare + scorul final ÎNAINTE de tranzacția de rezervare
  const adminPlayersInput = Array.isArray(params.playersData) ? params.playersData : [];
  const hasAdminPlayersData = adminPlayersInput.length > 0;
  const adminDataById = new Map<string, FinalizeMatchPlayerInput>();

  let effectiveHomeScore = requestedHomeScore;
  let effectiveAwayScore = requestedAwayScore;
  let scoreCorrected: { from: [number, number]; to: [number, number] } | undefined = undefined;
  let smPlayersMap: Record<string, any> | null = null;
  let hasSportmonksData = false;
  let sportmonksGameweek: number | null = null;

  const isNumericFixtureId = /^\d+$/.test(rawFixtureId);

  if (hasAdminPlayersData) {
    for (const entry of adminPlayersInput) {
      const pId = typeof entry?.id === 'string' ? entry.id.trim() : '';
      if (!pId) {
        throw new HttpsError(
          'invalid-argument',
          'Fiecare jucător din playersData trebuie să conțină un id valid.'
        );
      }
      if (
        typeof entry.minutesPlayed !== 'number' ||
        !Number.isInteger(entry.minutesPlayed) ||
        entry.minutesPlayed < 0 ||
        entry.minutesPlayed > 130 ||
        typeof entry.isStarter !== 'boolean'
      ) {
        throw new HttpsError(
          'invalid-argument',
          `Date de participare incomplete sau invalide pentru jucătorul ${pId}: minutesPlayed (0-130) și isStarter (boolean) sunt obligatorii.`
        );
      }
      if (
        entry.actionPoints !== undefined &&
        (typeof entry.actionPoints !== 'number' || !Number.isFinite(entry.actionPoints))
      ) {
        throw new HttpsError(
          'invalid-argument',
          `actionPoints invalid pentru jucătorul ${pId}.`
        );
      }
      adminDataById.set(pId, { ...entry, id: pId });
    }
  } else {
    const token = getSportmonksTokenSafe();
    let smFixture: any | null = null;
    let sportmonksFetchError: string | null = null;

    if (params.mockFixture) {
      smFixture = params.mockFixture;
    } else if (token.length > 0 && isNumericFixtureId) {
      try {
        smFixture = await fetchSportmonksFixtureById(token, rawFixtureId);
      } catch (fetchErr: any) {
        if (fetchErr instanceof HttpsError) {
          throw fetchErr;
        }
        sportmonksFetchError = fetchErr?.message || 'Eroare la comunicarea cu Sportmonks.';
        logger.warn('Fetch Sportmonks după fixtureId a eșuat; se verifică fallback local FT.', {
          fixtureId: fixtureKey,
          error: sportmonksFetchError,
        });
      }

      if (!smFixture && !sportmonksFetchError) {
        throw new HttpsError(
          'not-found',
          `Meciul #${rawFixtureId} nu a fost găsit în Sportmonks.`
        );
      }
    }

    if (smFixture) {
      if (
        smFixture.league_id !== undefined &&
        smFixture.league_id !== null &&
        Number(smFixture.league_id) !== SUPERLIGA_ROMANIA_LEAGUE_ID
      ) {
        throw new HttpsError(
          'invalid-argument',
          `Meciul #${fixtureKey} nu aparține SuperLigii României (league_id=${smFixture.league_id}).`
        );
      }

      const participants = Array.isArray(smFixture.participants) ? smFixture.participants : [];
      const homePart =
        participants.find((p: any) => p?.meta?.location === 'home') || participants[0];
      const awayPart =
        participants.find((p: any) => p?.meta?.location === 'away') || participants[1];

      if (!homePart || !awayPart) {
        throw new HttpsError(
          'invalid-argument',
          `Datele de club (participants) din Sportmonks lipsesc pentru meciul #${fixtureKey}.`
        );
      }

      const smHome = mapSportmonksParticipantServer(homePart).clubId;
      const smAway = mapSportmonksParticipantServer(awayPart).clubId;
      const norm = (c: string) => c.trim().replace(/^c_/, '').toLowerCase();

      if (
        smHome === 'club' ||
        smAway === 'club' ||
        norm(smHome) !== norm(homeClubId) ||
        norm(smAway) !== norm(awayClubId)
      ) {
        throw new HttpsError(
          'invalid-argument',
          `Cluburile din Sportmonks (${smHome} vs ${smAway}) nu corespund cu cele trimise (${homeClubId} vs ${awayClubId}).`
        );
      }

      const built = buildFixturePlayerStats(smFixture);
      const rawSmRound =
        smFixture?.round && typeof smFixture.round === 'object'
          ? smFixture.round.name ?? smFixture.round.round
          : smFixture?.round;
      const parsedSmRound =
        rawSmRound !== undefined && rawSmRound !== null
          ? parseInt(String(rawSmRound), 10)
          : NaN;
      if (Number.isInteger(parsedSmRound) && parsedSmRound > 0) {
        sportmonksGameweek = parsedSmRound;
      }

      if (!built.isFT) {
        throw new HttpsError(
          'failed-precondition',
          `Meciul ${fixtureKey} nu s-a terminat încă (stare: ${built.stateStr}).`
        );
      }

      if (Object.keys(built.players).length === 0) {
        throw new HttpsError(
          'failed-precondition',
          `Meciul ${fixtureKey} este FT în Sportmonks, dar nu are lineup disponibil. Adminul poate trimite manual playersData.`
        );
      }

      if (built.homeGoals !== requestedHomeScore || built.awayGoals !== requestedAwayScore) {
        scoreCorrected = {
          from: [requestedHomeScore, requestedAwayScore],
          to: [built.homeGoals, built.awayGoals],
        };
        effectiveHomeScore = built.homeGoals;
        effectiveAwayScore = built.awayGoals;
        logger.warn(
          'Scorul primit diferă de scorul final Sportmonks; se folosește scorul Sportmonks.',
          {
            fixtureId: fixtureKey,
            from: scoreCorrected.from,
            to: scoreCorrected.to,
          }
        );
      }

      const statsDocId = isNumericFixtureId ? rawFixtureId : fixtureKey;
      const existingStatsSnap = await db.collection('fixture_player_stats').doc(statsDocId).get();
      const existingStatsData = existingStatsSnap.exists ? existingStatsSnap.data() || {} : {};
      attachActionTimelineFromExistingDoc(built, existingStatsData);
      const fetchedAt = new Date().toISOString();
      await writeFixturePlayerStatsPreservingMeta(
        db,
        statsDocId,
        {
          fixtureId: statsDocId,
          isFT: true,
          ...(sportmonksGameweek ? { round: sportmonksGameweek } : {}),
          source: 'sportmonks_fixture',
          fetchedAt,
          updatedAt: fetchedAt,
          players: built.players,
          liveScores: built.liveScores,
        },
        existingStatsData
      );

      smPlayersMap = built.players;
      hasSportmonksData = true;
    }

    if (!hasSportmonksData) {
      let statsSnap = await db.collection('fixture_player_stats').doc(fixtureKey).get();
      if (!statsSnap.exists && fixtureKey.startsWith('fix_')) {
        statsSnap = await db
          .collection('fixture_player_stats')
          .doc(rawFixtureId)
          .get();
      }
      const statsData = statsSnap.exists ? statsSnap.data() : null;
      const existingPlayers =
        statsData?.players && typeof statsData.players === 'object'
          ? (statsData.players as Record<string, any>)
          : null;

      if (statsData?.isFT === true && existingPlayers && Object.keys(existingPlayers).length > 0) {
        smPlayersMap = existingPlayers;
        hasSportmonksData = true;
        if (!sportmonksGameweek) {
          sportmonksGameweek = positiveInt(statsData?.round);
        }
      } else {
        const reason = sportmonksFetchError
          ? `Eroare la interogarea Sportmonks (${sportmonksFetchError}) și snapshot-ul local nu este final (isFT=${String(statsData?.isFT ?? false)})`
          : token.length === 0
          ? statsSnap.exists
            ? `Tokenul Sportmonks lipsește și datele salvate pentru meciul ${fixtureKey} nu sunt finale (isFT=false)`
            : `Tokenul Sportmonks lipsește și nu există date salvate pentru meciul ${fixtureKey}`
          : `ID-ul meciului (${fixtureKey}) nu este numeric Sportmonks și nu există snapshot final (isFT=true)`;
        throw new HttpsError(
          'failed-precondition',
          `Nu există date finale de participare pentru meciul ${fixtureKey}: ${reason}. Adminul poate trimite manual playersData.`
        );
      }
    }
  }

  // Rezolvare etapă în ordinea: request (admin) -> runda Sportmonks -> currentGameweek
  let gameweek: number | null = requestedGameweek ?? sportmonksGameweek ?? null;
  if (gameweek === null) {
    const seasonSnap = await db.collection('app_settings').doc('season').get();
    gameweek = positiveInt(seasonSnap.data()?.currentGameweek);
  }
  if (gameweek === null) {
    throw new HttpsError(
      'failed-precondition',
      'Etapa curentă (currentGameweek) nu este configurată în app_settings/season.'
    );
  }

  // 2. Rezervare atomică în tranzacție (abia după ce datele finale au fost validate)
  const reservation = await db.runTransaction(async (tx) => {
    const existingSnap = await tx.get(finalizedRef);
    const altSnap = altFinalizedRef ? await tx.get(altFinalizedRef) : null;

    if (existingSnap.exists) {
      const existingData = existingSnap.data() || {};
      if (isFinalizedOrActiveReservation(existingData)) {
        return {
          alreadyFinalized: true,
          playersCount: Number(existingData.playersFinalizedCount || 0),
        };
      }
    }
    if (altSnap && altSnap.exists) {
      const altData = altSnap.data() || {};
      if (isFinalizedOrActiveReservation(altData)) {
        return {
          alreadyFinalized: true,
          playersCount: Number(altData.playersFinalizedCount || 0),
        };
      }
    }

    tx.set(finalizedRef, {
      fixtureId: fixtureKey,
      gameweek,
      homeClubId,
      awayClubId,
      homeScore: effectiveHomeScore,
      awayScore: effectiveAwayScore,
      status: 'FINALIZING',
      finalizedBy: uid,
      startedAt: new Date().toISOString(),
    });
    return { alreadyFinalized: false, playersCount: 0 };
  });

  if (reservation.alreadyFinalized) {
    return {
      success: true,
      alreadyFinalized: true,
      fixtureId: fixtureKey,
      gameweek,
      playersCount: reservation.playersCount,
      message: `Meciul #${fixtureKey} este deja marcat ca finalizat în baza de date.`,
    };
  }

    try {
      const normHome = homeClubId.replace(/^c_/, '');
      const normAway = awayClubId.replace(/^c_/, '');
      const candidatesMap = new Map<string, FinalizeMatchPlayerInput>();

      const allPlayersSnap = await db.collection('all_players').get();
      allPlayersSnap.forEach((docSnap) => {
        const p = docSnap.data();
        const pClubNorm = String(p.clubId || '').replace(/^c_/, '');
        if (
          p.clubId === homeClubId ||
          p.clubId === awayClubId ||
          pClubNorm === normHome ||
          pClubNorm === normAway
        ) {
          candidatesMap.set(docSnap.id, {
            id: docSnap.id,
            name: p.name || docSnap.id,
            firstName: p.firstName || '',
            lastName: p.lastName || '',
            clubId: p.clubId || homeClubId,
            position: (p.position as PlayerPosition) || 'MID',
            number: p.number || 10,
            marketValue: p.marketValue || 500000,
            avatar: p.avatar || '',
            nationality: p.nationality || 'România',
            sportmonksId: p.sportmonksId,
            pointsTotal: p.pointsTotal || 0,
            pointsMatchday: p.pointsMatchday || 0,
            lastMatchDetails: p.lastMatchDetails,
            matchHistory: p.matchHistory || [],
          });
        }
      });

      if (!hasSportmonksData && hasAdminPlayersData) {
        for (const [pId, entry] of adminDataById.entries()) {
          if (!candidatesMap.has(pId)) {
            candidatesMap.set(pId, entry);
          }
        }
      }

      if (candidatesMap.size === 0) {
        throw new HttpsError(
          'failed-precondition',
          `Nu s-au găsit jucători pentru cele două cluburi ale meciului ${fixtureKey}.`
        );
      }

      const nowIso = new Date().toISOString();
      const writeOps: Array<(b: FirebaseFirestore.WriteBatch) => void> = [];
      const finalizedPlayerPoints: Record<string, number> = {};
      const sportmonksScoresUpdate: Record<string, number> = {};
      const playedUpdates: Array<{
        player: FinalizeMatchPlayerInput;
        playerPayload: Record<string, any>;
      }> = [];

      for (const player of candidatesMap.values()) {
        const pClubNorm = String(player.clubId || '').replace(/^c_/, '');
        const isHome = player.clubId === homeClubId || pClubNorm === normHome;
        const opponentClubId = isHome ? awayClubId : homeClubId;
        const teamGoalsFor = isHome ? effectiveHomeScore : effectiveAwayScore;
        const teamGoalsAgainst = isHome ? effectiveAwayScore : effectiveHomeScore;

        let minutesPlayed = 0;
        let isStarter = false;
        let wasSubstitutedOut = false;
        let teamGoalsScoredOnPitch: number | undefined = undefined;
        let teamGoalsConcededOnPitch: number | undefined = undefined;
        let details: any[] = [];
        let explicitActionPoints: number | undefined = undefined;

        if (hasSportmonksData) {
          const smKey =
            player.sportmonksId !== undefined && player.sportmonksId !== null
              ? String(player.sportmonksId)
              : '';
          const smEntry = smKey ? smPlayersMap![smKey] : undefined;
          if (smEntry) {
            minutesPlayed =
              typeof smEntry.minutes === 'number'
                ? Math.max(0, Math.round(smEntry.minutes))
                : 0;
            isStarter = Boolean(smEntry.isStarter);
            wasSubstitutedOut = Boolean(smEntry.wasSubstitutedOut);
            if (typeof smEntry.teamGoalsScoredOnPitch === 'number') {
              teamGoalsScoredOnPitch = smEntry.teamGoalsScoredOnPitch;
            }
            if (typeof smEntry.teamGoalsConcededOnPitch === 'number') {
              teamGoalsConcededOnPitch = smEntry.teamGoalsConcededOnPitch;
            }
            details = Array.isArray(smEntry.details) ? smEntry.details : [];
          }
        } else {
          const admEntry = adminDataById.get(player.id);
          if (admEntry) {
            minutesPlayed = admEntry.minutesPlayed!;
            isStarter = Boolean(admEntry.isStarter);
            wasSubstitutedOut = Boolean(admEntry.wasSubstitutedOut);
            if (typeof admEntry.teamGoalsScoredOnPitch === 'number') {
              teamGoalsScoredOnPitch = admEntry.teamGoalsScoredOnPitch;
            }
            if (typeof admEntry.teamGoalsConcededOnPitch === 'number') {
              teamGoalsConcededOnPitch = admEntry.teamGoalsConcededOnPitch;
            }
            details = Array.isArray(admEntry.sportmonksDetails) ? admEntry.sportmonksDetails : [];
            explicitActionPoints = admEntry.actionPoints;
          }
        }

        let actionPoints = 0;
        let contextual = calculateContextualPointsServer({
          position: player.position,
          minutesPlayed: 0,
          isStarter: false,
          wasSubstitutedOut: false,
          teamGoalsFor,
          teamGoalsAgainst,
          isFinished: true,
        });
        let totalFinalPoints = 0;

        if (minutesPlayed > 0) {
          contextual = calculateContextualPointsServer({
            position: player.position,
            minutesPlayed,
            isStarter,
            wasSubstitutedOut,
            teamGoalsFor,
            teamGoalsAgainst,
            isFinished: true,
            ...(typeof teamGoalsScoredOnPitch === 'number' ? { teamGoalsScoredOnPitch } : {}),
            ...(typeof teamGoalsConcededOnPitch === 'number' ? { teamGoalsConcededOnPitch } : {}),
          });

          if (details.length > 0) {
            actionPoints = calculateLivePointsFromSportmonksServer(details);
          } else if (typeof explicitActionPoints === 'number') {
            actionPoints = explicitActionPoints;
          } else {
            actionPoints = 0;
          }

          totalFinalPoints = actionPoints + contextual.totalContextualPoints;
        }

        finalizedPlayerPoints[player.id] = totalFinalPoints;
        if (player.sportmonksId) {
          sportmonksScoresUpdate[String(player.sportmonksId)] = totalFinalPoints;
        }

        const gwPlayerScoreRef = db
          .collection('gameweek_results')
          .doc(`gw_${gameweek}`)
          .collection('player_scores')
          .doc(player.id);

        writeOps.push((b) =>
          b.set(
            gwPlayerScoreRef,
            {
              playerId: player.id,
              playerName: player.name,
              clubId: player.clubId,
              points: totalFinalPoints,
              minutesPlayed,
              isStarter: minutesPlayed > 0 ? isStarter : false,
              isFinal: true,
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );

        if (minutesPlayed <= 0) {
          continue;
        }

        let archivedHistoryItem: any = null;
        if (player.lastMatchDetails && player.lastMatchDetails.contextualPoints) {
          const prevMinutes = player.lastMatchDetails.minutesPlayed ?? 0;
          archivedHistoryItem = {
            matchday: player.lastMatchDetails.gameweek || gameweek - 1,
            opponentClubId: player.lastMatchDetails.opponentClubId || opponentClubId,
            result:
              player.lastMatchDetails.contextualPoints.result > 0
                ? 'V'
                : player.lastMatchDetails.contextualPoints.result === 0
                ? 'E'
                : 'Î',
            minutesPlayed: prevMinutes,
            points: player.lastMatchDetails.points ?? 0,
            goals: Number(player.lastMatchDetails.detailedStats?.goals || 0),
            assists: Number(player.lastMatchDetails.detailedStats?.assists || 0),
            ownGoals: Number(player.lastMatchDetails.detailedStats?.ownGoals || 0),
            rating: totalFinalPoints > 30 ? 8.8 : totalFinalPoints > 15 ? 7.4 : 6.2,
            eventsSummary: `Puncte: ${player.lastMatchDetails.points ?? 0}p (${prevMinutes}')`,
          };
        }

        const realDetailedStats = extractRealDetailedStatsServer(details);
        const newLastMatchDetails: Record<string, any> = {
          fixtureId: fixtureKey,
          gameweek,
          opponentClubId,
          points: totalFinalPoints,
          minutesPlayed,
          isStarter,
          wasSubstitutedOut,
          contextualPoints: {
            cleanSheet: contextual.cleanSheetPoints,
            starter: contextual.starterBonus,
            ...(contextual.subOutPenalty ? { subOut: contextual.subOutPenalty } : {}),
            minutes: contextual.minutesBonus,
            result: contextual.matchResultBonus,
          },
          breakdownPoints: {
            actions: actionPoints,
            cleanSheet: contextual.cleanSheetPoints,
            minutes: contextual.minutesBonus,
            result: contextual.matchResultBonus,
            starter: contextual.starterBonus,
            ...(contextual.subOutPenalty ? { subOut: contextual.subOutPenalty } : {}),
          },
          finalizedAt: nowIso,
          events: Array.isArray(player.events) ? player.events : [],
        };
        newLastMatchDetails.detailedStats = realDetailedStats || {
          goals: 0,
          assists: 0,
          ownGoals: 0,
        };

        const playerPayload: Record<string, any> = {
          id: player.id,
          name: player.name,
          firstName: player.firstName || '',
          lastName: player.lastName || '',
          clubId: player.clubId,
          position: player.position,
          number: player.number || 10,
          marketValue: player.marketValue || 500000,
          avatar: player.avatar || '',
          nationality: player.nationality || 'România',
          totalSeasonPoints: FieldValue.increment(totalFinalPoints),
          pointsTotal: FieldValue.increment(totalFinalPoints),
          pointsMatchday: totalFinalPoints,
          matchesPlayed: FieldValue.increment(1),
          lastMatchPoints: totalFinalPoints,
          lastMatchDetails: newLastMatchDetails,
          updatedAt: nowIso,
        };

        if (player.sportmonksId !== undefined && player.sportmonksId !== null) {
          playerPayload.sportmonksId = player.sportmonksId;
        }
        if (archivedHistoryItem) {
          playerPayload.matchHistory = FieldValue.arrayUnion(archivedHistoryItem);
        }

        playedUpdates.push({ player, playerPayload });
      }

      if (playedUpdates.length > 0) {
        const customRefs = playedUpdates.map(({ player }) =>
          db.collection('custom_players').doc(player.id)
        );
        const customSnaps = await getDocsInChunks(db, customRefs);
        const existingCustomIds = new Set<string>();
        customSnaps.forEach((snap) => {
          if (snap.exists) {
            existingCustomIds.add(snap.id);
          }
        });

        for (const { player, playerPayload } of playedUpdates) {
          const mergeFields = Object.keys(playerPayload);
          const allPlayerRef = db.collection('all_players').doc(player.id);
          writeOps.push((b) => b.set(allPlayerRef, playerPayload, { mergeFields }));

          if (existingCustomIds.has(player.id)) {
            const customPlayerRef = db.collection('custom_players').doc(player.id);
            writeOps.push((b) => b.set(customPlayerRef, playerPayload, { mergeFields }));
          }
        }
      }

      // Salvăm în gameweek_scores/{gw_gameweek}
      const gwScoreDocRef = db.collection('gameweek_scores').doc(`gw_${gameweek}`);
      writeOps.push((b) =>
        b.set(
          gwScoreDocRef,
          {
            gwId: `gw_${gameweek}`,
            playerPoints: finalizedPlayerPoints,
            scores: sportmonksScoresUpdate,
            savedAt: nowIso,
            isFinalized: true,
          },
          { merge: true }
        )
      );

      // Recalculăm și actualizăm punctele managerilor din copia înghețată a primului 11 (gameweek_lineups/gw_{N}/lineups/{uid})
      const [squadsSnap, frozenLineupsSnap] = await Promise.all([
        db.collection('squads').get(),
        db
          .collection('gameweek_lineups')
          .doc(`gw_${gameweek}`)
          .collection('lineups')
          .get(),
      ]);

      const squadByUid = new Map<string, FirebaseFirestore.DocumentData>();
      squadsSnap.docs.forEach((docSnap) => {
        squadByUid.set(docSnap.id, docSnap.data());
      });

      const frozenByUid = new Map<string, FirebaseFirestore.DocumentData>();
      frozenLineupsSnap.docs.forEach((docSnap) => {
        frozenByUid.set(docSnap.id, docSnap.data());
      });

      // Dacă snapshot-ul lipsește pentru vreun manager, îl creăm idempotent din squads/{uid} curent ÎNAINTE de calcul (în afara batch-ului de puncte)
      for (const squadDoc of squadsSnap.docs) {
        if (!frozenByUid.has(squadDoc.id)) {
          const created = await ensureLineupSnapshot(db, squadDoc.id, gameweek, {
            source: 'finalize_fallback',
            nowIso,
          });
          if (created) {
            frozenByUid.set(squadDoc.id, created);
          }
        }
      }

      const affectedManagers: Array<{
        managerUid: string;
        sData: FirebaseFirestore.DocumentData;
        matchPointsForManager: number;
      }> = [];

      for (const [managerUid, lineupData] of frozenByUid.entries()) {
        const startingSlots = (lineupData.startingSlots || {}) as Record<string, string | null>;
        const captainId = lineupData.captainPlayerId || null;

        let matchPointsForManager = 0;
        let hasPlayersInMatch = false;

        for (const pId of Object.values(startingSlots)) {
          if (pId && finalizedPlayerPoints[pId] !== undefined) {
            hasPlayersInMatch = true;
            const pts = finalizedPlayerPoints[pId];
            matchPointsForManager += pId === captainId ? pts * 2 : pts;
          }
        }

        if (hasPlayersInMatch) {
          const currentSquad = squadByUid.get(managerUid) || {};
          affectedManagers.push({
            managerUid,
            sData: {
              ...lineupData,
              leagueId: lineupData.leagueId || currentSquad.leagueId || '',
            },
            matchPointsForManager,
          });
        }
      }

      if (affectedManagers.length > 0) {
        const userRefs = affectedManagers.map((m) => db.collection('users').doc(m.managerUid));
        const userSnaps = await getDocsInChunks(db, userRefs);
        const userById = new Map<string, FirebaseFirestore.DocumentData>();
        userSnaps.forEach((snap) => {
          if (snap.exists) {
            userById.set(snap.id, snap.data() || {});
          }
        });

        const resolvedManagers = affectedManagers.map((m) => {
          const userData = userById.get(m.managerUid) || {};
          const isOverdraft =
            typeof m.sData?.isOverdraftAtLock === 'boolean'
              ? m.sData.isOverdraftAtLock
              : typeof userData.budget === 'number' && userData.budget < 0;
          const awardedPoints = isOverdraft ? 0 : m.matchPointsForManager;
          const leagueId = m.sData.leagueId || userData.leagueId || null;
          return {
            ...m,
            isOverdraft,
            awardedPoints,
            leagueId,
            memberDocId: leagueId ? `${leagueId}_${m.managerUid}` : null,
          };
        });

        const memberRefsToRead = resolvedManagers
          .filter((m) => Boolean(m.memberDocId))
          .map((m) => db.collection('league_members').doc(m.memberDocId!));
        const memberSnaps = await getDocsInChunks(db, memberRefsToRead);
        const memberByDocId = new Map<string, FirebaseFirestore.DocumentData>();
        memberSnaps.forEach((snap) => {
          if (snap.exists) {
            memberByDocId.set(snap.id, snap.data() || {});
          }
        });

        for (const m of resolvedManagers) {
          const managerGwScoreRef = db
            .collection('gameweek_results')
            .doc(`gw_${gameweek}`)
            .collection('scores')
            .doc(m.managerUid);

          writeOps.push((b) =>
            b.set(
              managerGwScoreRef,
              {
                userId: m.managerUid,
                leagueId: m.leagueId,
                gameweek,
                pointsMatchday: FieldValue.increment(m.awardedPoints),
                isOverdraftPenalized: m.isOverdraft,
                lastFixtureId: fixtureKey,
                updatedAt: nowIso,
              },
              { merge: true }
            )
          );

          if (m.memberDocId) {
            const existingMember = memberByDocId.get(m.memberDocId);
            const prevGw =
              typeof existingMember?.matchdayGameweek === 'number' &&
              existingMember.matchdayGameweek > 0
                ? existingMember.matchdayGameweek
                : 0;
            const memberRef = db.collection('league_members').doc(m.memberDocId);

            const memberUpdatePayload: Record<string, unknown> = {
              totalPoints: FieldValue.increment(m.awardedPoints),
              updatedAt: nowIso,
            };

            if (prevGw === 0 || gameweek > prevGw) {
              memberUpdatePayload.matchdayPoints = m.awardedPoints;
              memberUpdatePayload.matchdayGameweek = gameweek;
            } else if (gameweek === prevGw) {
              memberUpdatePayload.matchdayPoints = FieldValue.increment(m.awardedPoints);
              memberUpdatePayload.matchdayGameweek = gameweek;
            }
            // Daca gameweek < prevGw (meci amanat dintr-o etapa anterioara),
            // NU suprascriem matchdayPoints sau matchdayGameweek ale etapei curente.

            writeOps.push((b) =>
              b.set(memberRef, memberUpdatePayload, { merge: true })
            );
          }
        }
      }

      // Marcăm meciul ca finalizat în același batch atomic
      writeOps.push((b) =>
        b.set(finalizedRef, {
          fixtureId: fixtureKey,
          gameweek,
          homeClubId,
          awayClubId,
          homeScore: effectiveHomeScore,
          awayScore: effectiveAwayScore,
          finalizedBy: uid,
          finalizedAt: nowIso,
          playersFinalizedCount: playedUpdates.length,
          status: 'FINALIZED',
        })
      );

      if (writeOps.length > FIRESTORE_BATCH_LIMIT) {
        throw new HttpsError(
          'failed-precondition',
          `Finalizarea meciului #${fixtureKey} necesită ${writeOps.length} operații Firestore, depășind limita atomică de ${FIRESTORE_BATCH_LIMIT}.`
        );
      }

      const batch = db.batch();
      for (const applyOp of writeOps) {
        applyOp(batch);
      }
      await batch.commit();

      logger.info('Meci finalizat cu succes prin Cloud Function', {
        fixtureId: fixtureKey,
        gameweek,
        playersCount: playedUpdates.length,
        totalCandidatesCount: candidatesMap.size,
        finalizedBy: uid,
        ...(scoreCorrected ? { scoreCorrected } : {}),
      });

      try {
        await awardGameweekRewardsIfComplete({ gameweek, firestore: db });
      } catch (rewErr) {
        logger.warn('Eroare non-fatală la verificarea reward-urilor de final de etapă:', rewErr);
      }

      return {
        success: true,
        alreadyFinalized: false,
        fixtureId: fixtureKey,
        gameweek,
        playersCount: playedUpdates.length,
        finalizedPlayerPoints,
        ...(scoreCorrected ? { scoreCorrected } : {}),
        message: `Meciul #${fixtureKey} (${effectiveHomeScore}-${effectiveAwayScore}) a fost finalizat și punctele celor ${playedUpdates.length} jucători care au evoluat au fost salvate definitiv în Firestore.`,
      };
    } catch (err: any) {
      try {
        await finalizedRef.set(
          {
            fixtureId: fixtureKey,
            status: 'FAILED',
            errorMessage: err?.message || String(err),
            failedAt: new Date().toISOString(),
            finalizedBy: uid,
          },
          { merge: true }
        );
      } catch (markErr) {
        logger.error('Eroare la marcarea finalized_matches ca FAILED:', markErr);
      }
      throw err;
    }
}

/**
 * Finalizează oficial un meci (FT) pe server (callable doar pentru admin).
 */
export const finalizeMatchdayScores = onCall(
  { region: REGION, timeoutSeconds: 120, secrets: [SPORTMONKS_API_TOKEN] },
  async (request) => {
    const db = getFirestore();
    const uid = await assertIsAdminUser(
      db,
      request.auth?.uid,
      'Trebuie să fii autentificat pentru a finaliza scorurile meciului.',
      'Doar administratorii pot finaliza scorurile meciurilor.'
    );

    const data = (request.data || {}) as {
      fixtureId?: string | number;
      gameweek?: number;
      homeClubId?: string;
      awayClubId?: string;
      homeScore?: number;
      awayScore?: number;
      playersData?: FinalizeMatchPlayerInput[];
      mockFixture?: Record<string, any>;
    };

    if (data.mockFixture !== undefined && data.mockFixture !== null) {
      await assertIsAdminUser(
        db,
        request.auth?.uid,
        'Trebuie să fii autentificat.',
        'Doar administratorii pot trimite date mockFixture.'
      );
      if (typeof data.mockFixture !== 'object' || Array.isArray(data.mockFixture)) {
        throw new HttpsError('invalid-argument', 'Parametrul mockFixture trebuie să fie un obiect valid.');
      }
    }

    return executeFinalizeMatchdayScores({
      fixtureId: data.fixtureId ?? '',
      gameweek: data.gameweek,
      homeClubId: data.homeClubId ?? '',
      awayClubId: data.awayClubId ?? '',
      homeScore: data.homeScore as number,
      awayScore: data.awayScore as number,
      playersData: data.playersData,
      mockFixture: data.mockFixture,
      finalizedBy: uid,
      firestore: db,
    });
  }
);

const AUTO_FINALIZE_DELAY_MS = 5 * 60 * 1000;
const AUTO_FINALIZE_MAX_RETRIES = 3;

export async function runAutoFinalizeEligibleMatches(options?: {
  nowMs?: number;
  mockFixturesById?: Record<string, any>;
  firestore?: FirebaseFirestore.Firestore;
}): Promise<{
  detectedCount: number;
  finalizedCount: number;
  alreadyFinalizedCount: number;
  retriedOrFailedCount: number;
}> {
  const firestore = options?.firestore ?? getFirestore();
  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const overviewSnap = await firestore.collection('live_matches').doc('superliga_overview').get();
  if (!overviewSnap.exists) {
    return {
      detectedCount: 0,
      finalizedCount: 0,
      alreadyFinalizedCount: 0,
      retriedOrFailedCount: 0,
    };
  }

  const overview = overviewSnap.data() || {};
  const fixtures: any[] = Array.isArray(overview.fixtures) ? overview.fixtures : [];
  if (fixtures.length === 0) {
    return {
      detectedCount: 0,
      finalizedCount: 0,
      alreadyFinalizedCount: 0,
      retriedOrFailedCount: 0,
    };
  }

  const overviewRound = positiveInt(overview.currentRound);
  const gameweeksToCheckRewards = new Set<number>();
  let detectedCount = 0;
  let finalizedCount = 0;
  let alreadyFinalizedCount = 0;
  let retriedOrFailedCount = 0;

  for (const f of fixtures) {
    if (!f) continue;
    const fRound = positiveInt(f.round);
    if (overviewRound && fRound && fRound !== overviewRound) continue;

    const stateStr = String(f.stateShort || f.status || '').trim().toUpperCase();
    const isFinished = Boolean(f.isFinished) || FINISHED_SPORTMONKS_STATES.has(stateStr);
    if (!isFinished) continue;

    const fixtureKey = String(f.id || '').trim();
    const rawFixtureId = fixtureKey.replace(/^fix_/, '');
    const homeClubId = String(f.homeClubId || '').trim();
    const awayClubId = String(f.awayClubId || '').trim();
    if (!fixtureKey || !rawFixtureId || !homeClubId || !awayClubId) continue;

    // Verificăm ambele chei posibile (`fix_123` și `123`) în finalized_matches
    const finalizedKeySnap = await firestore.collection('finalized_matches').doc(fixtureKey).get();
    if (
      finalizedKeySnap.exists &&
      isFinalizedOrActiveReservation(finalizedKeySnap.data() || {}, nowMs)
    ) {
      alreadyFinalizedCount++;
      continue;
    }
    if (rawFixtureId !== fixtureKey) {
      const finalizedRawSnap = await firestore
        .collection('finalized_matches')
        .doc(rawFixtureId)
        .get();
      if (
        finalizedRawSnap.exists &&
        isFinalizedOrActiveReservation(finalizedRawSnap.data() || {}, nowMs)
      ) {
        alreadyFinalizedCount++;
        continue;
      }
    }

    const statsRef = firestore.collection('fixture_player_stats').doc(rawFixtureId);
    let statsSnap = await statsRef.get();
    if (!statsSnap.exists && fixtureKey !== rawFixtureId) {
      const altStatsSnap = await firestore.collection('fixture_player_stats').doc(fixtureKey).get();
      if (altStatsSnap.exists) {
        statsSnap = altStatsSnap;
      }
    }
    const statsData = statsSnap.exists ? statsSnap.data() || {} : {};
    const ftDetectedAt =
      typeof statsData.ftDetectedAt === 'string' ? statsData.ftDetectedAt : null;
    const ftDetectedMs = ftDetectedAt ? Date.parse(ftDetectedAt) : NaN;

    if (!ftDetectedAt || !Number.isFinite(ftDetectedMs)) {
      await statsRef.set(
        {
          fixtureId: rawFixtureId,
          ftDetectedAt: nowIso,
          autoRetryCount: 0,
        },
        { merge: true }
      );
      detectedCount++;
      logger.info('auto-finalize: FT detectat, se așteaptă 5 minute.', {
        fixtureId: fixtureKey,
        ftDetectedAt: nowIso,
      });
      continue;
    }

    const autoRetryCount =
      typeof statsData.autoRetryCount === 'number' ? statsData.autoRetryCount : 0;
    if (autoRetryCount >= AUTO_FINALIZE_MAX_RETRIES) {
      continue;
    }

    if (nowMs - ftDetectedMs < AUTO_FINALIZE_DELAY_MS) {
      continue;
    }

    const mockFixture =
      options?.mockFixturesById?.[rawFixtureId] ?? options?.mockFixturesById?.[fixtureKey];

    try {
      const res = await executeFinalizeMatchdayScores({
        fixtureId: fixtureKey,
        homeClubId,
        awayClubId,
        homeScore: Math.max(0, Math.round(Number(f.homeScore) || 0)),
        awayScore: Math.max(0, Math.round(Number(f.awayScore) || 0)),
        ...(fRound ? { gameweek: fRound } : overviewRound ? { gameweek: overviewRound } : {}),
        ...(mockFixture ? { mockFixture } : {}),
        finalizedBy: 'system_auto_finalize',
        firestore,
      });
      if (res.alreadyFinalized) {
        alreadyFinalizedCount++;
        logger.info('auto-finalize: alreadyFinalized', { fixtureId: fixtureKey });
      } else {
        finalizedCount++;
        logger.info('auto-finalize: auto-finalized', {
          fixtureId: fixtureKey,
          gameweek: res.gameweek,
          playersCount: res.playersCount,
        });
      }
      if (res.gameweek > 0) {
        gameweeksToCheckRewards.add(res.gameweek);
      }
    } catch (err: any) {
      const nextRetry = autoRetryCount + 1;
      await statsRef.set(
        {
          fixtureId: rawFixtureId,
          autoRetryCount: nextRetry,
          lastAutoError: err?.message || String(err),
          lastAutoAttemptAt: nowIso,
        },
        { merge: true }
      );
      retriedOrFailedCount++;
      logger.warn('auto-finalize: retry scheduled', {
        fixtureId: fixtureKey,
        retryCount: nextRetry,
        error: err?.message || String(err),
      });
    }
  }

  if (overviewRound) {
    gameweeksToCheckRewards.add(overviewRound);
  }
  for (const gw of gameweeksToCheckRewards) {
    try {
      await awardGameweekRewardsIfComplete({ gameweek: gw, firestore, nowMs });
    } catch (rewErr) {
      logger.warn('auto-finalize: eroare non-fatală la acordarea reward-urilor etapei:', {
        gameweek: gw,
        error: rewErr instanceof Error ? rewErr.message : String(rewErr),
      });
    }
  }

  return {
    detectedCount,
    finalizedCount,
    alreadyFinalizedCount,
    retriedOrFailedCount,
  };
}

let gw20DetailedStatsRepairChecked = false;

function areDetailedStatsEqual(
  current: unknown,
  expected: Record<string, number>
): boolean {
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    return false;
  }
  const currentObj = current as Record<string, unknown>;
  const currentKeys = Object.keys(currentObj);
  const expectedKeys = Object.keys(expected);
  if (currentKeys.length !== expectedKeys.length) {
    return false;
  }
  return expectedKeys.every((key) => Number(currentObj[key]) === Number(expected[key]));
}

async function resolveFixturePlayerStatsDoc(
  db: FirebaseFirestore.Firestore,
  fixtureId: string,
  cache: Map<string, FirebaseFirestore.DocumentData | null>
): Promise<FirebaseFirestore.DocumentData | null> {
  if (cache.has(fixtureId)) {
    return cache.get(fixtureId) ?? null;
  }
  const rawId = fixtureId.replace(/^(fix_|sm_)/, '');
  const candidateIds = Array.from(
    new Set([fixtureId, rawId, `sm_${rawId}`, `fix_${rawId}`].filter(Boolean))
  );
  let resolved: FirebaseFirestore.DocumentData | null = null;
  for (const candidateId of candidateIds) {
    const snap = await db.collection('fixture_player_stats').doc(candidateId).get();
    if (snap.exists) {
      resolved = snap.data() || {};
      break;
    }
  }
  cache.set(fixtureId, resolved);
  return resolved;
}

/**
 * Migrare automată one-shot care repară retroactiv `lastMatchDetails.detailedStats`
 * pentru jucătorii din Etapa 20 folosind statisticile reale din `fixture_player_stats`.
 */
export async function runOneShotGw20DetailedStatsRepairIfNeeded(
  db: FirebaseFirestore.Firestore = getFirestore(),
  options?: { bypassWarmCache?: boolean }
): Promise<{ skipped: boolean; checkedCount: number; repairedCount: number }> {
  if (!options?.bypassWarmCache && gw20DetailedStatsRepairChecked) {
    return { skipped: true, checkedCount: 0, repairedCount: 0 };
  }

  const markerRef = db.collection('migrations').doc('repair_gw20_detailed_stats');
  const markerSnap = await markerRef.get();
  if (markerSnap.exists) {
    gw20DetailedStatsRepairChecked = true;
    return { skipped: true, checkedCount: 0, repairedCount: 0 };
  }

  const allPlayersSnap = await db.collection('all_players').get();
  const gw20Docs = allPlayersSnap.docs.filter((docSnap) => {
    const data = docSnap.data();
    return (
      data?.lastMatchDetails?.gameweek === 20 &&
      Boolean(data?.lastMatchDetails?.fixtureId)
    );
  });

  const fixtureStatsCache = new Map<string, FirebaseFirestore.DocumentData | null>();
  const pendingRepairs: Array<{
    playerId: string;
    repairedStats: Record<string, number>;
  }> = [];

  for (const playerDoc of gw20Docs) {
    const data = playerDoc.data();
    const smId = data?.sportmonksId;
    const fixtureId = String(data?.lastMatchDetails?.fixtureId || '').trim();
    if (!smId || !fixtureId) continue;

    const statsDoc = await resolveFixturePlayerStatsDoc(db, fixtureId, fixtureStatsCache);
    const statsPlayer = statsDoc?.players?.[String(smId)];
    if (!statsPlayer) continue;

    const repairedStats = extractRealDetailedStatsServer(
      Array.isArray(statsPlayer.details) ? statsPlayer.details : []
    ) || { goals: 0, assists: 0, ownGoals: 0 };

    if (!areDetailedStatsEqual(data?.lastMatchDetails?.detailedStats, repairedStats)) {
      pendingRepairs.push({ playerId: playerDoc.id, repairedStats });
    }
  }

  const existingCustomIds = new Set<string>();
  if (pendingRepairs.length > 0) {
    const customRefs = pendingRepairs.map(({ playerId }) =>
      db.collection('custom_players').doc(playerId)
    );
    const customSnaps = await getDocsInChunks(db, customRefs);
    customSnaps.forEach((snap) => {
      if (snap.exists) {
        existingCustomIds.add(snap.id);
      }
    });
  }

  const writeOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const { playerId, repairedStats } of pendingRepairs) {
    writeOps.push((batch) =>
      batch.update(db.collection('all_players').doc(playerId), {
        'lastMatchDetails.detailedStats': repairedStats,
      })
    );
    if (existingCustomIds.has(playerId)) {
      writeOps.push((batch) =>
        batch.update(db.collection('custom_players').doc(playerId), {
          'lastMatchDetails.detailedStats': repairedStats,
        })
      );
    }
  }

  const BATCH_LIMIT = 400;
  for (let i = 0; i < writeOps.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    writeOps.slice(i, i + BATCH_LIMIT).forEach((applyOp) => applyOp(batch));
    await batch.commit();
  }

  const checkedCount = gw20Docs.length;
  const repairedCount = pendingRepairs.length;
  await markerRef.set({
    completedAt: new Date().toISOString(),
    targetGameweek: 20,
    checkedCount,
    repairedCount,
  });
  gw20DetailedStatsRepairChecked = true;

  logger.info('[RepairGW20Stats] Reparare one-shot Etapa 20 finalizată.', {
    targetGameweek: 20,
    checkedCount,
    repairedCount,
    updatedCustomDocs: existingCustomIds.size,
  });

  return { skipped: false, checkedCount, repairedCount };
}

/**
 * Funcție programată (Scheduled Cloud Function Gen 2) care rulează la fiecare minut
 * pentru a sincroniza scorurile live din Sportmonks (fără scrieri inutile pe STANDBY)
 * și a auto-finaliza meciurile la 5 min după FT.
 */
export const scheduledLiveScoresSync = onSchedule(
  {
    schedule: 'every 1 minutes',
    region: REGION,
    secrets: [SPORTMONKS_API_TOKEN],
  },
  async () => {
    const token = getSportmonksTokenSafe();
    if (!token) {
      logger.info('scheduledLiveScoresSync: SPORTMONKS_API_TOKEN nu este setat, skip.');
      return;
    }

    try {
      const firestore = getFirestore();
      try {
        await runOneShotGw20DetailedStatsRepairIfNeeded(firestore);
      } catch (repairErr: any) {
        logger.error('[RepairGW20Stats] Eroare la repararea one-shot Etapa 20:', repairErr?.message || repairErr);
      }
      const liveMatches = await fetchSportmonksInplayMatches(token);

      let result: Record<string, any>;
      if (liveMatches.length === 0) {
        const currentSnap = await firestore.collection('live_matches').doc('current').get();
        const currentData = currentSnap.exists ? currentSnap.data() || {} : null;
        const currentMatches = Array.isArray(currentData?.matches) ? currentData!.matches : [];
        if (currentSnap.exists && currentData?.status === 'STANDBY' && currentMatches.length === 0) {
          result = {
            matchesCount: 0,
            scoredPlayersCount: 0,
            status: 'STANDBY',
            skippedStandbyWrite: true,
            updatedAt: currentData?.updatedAt || null,
          };
        } else {
          result = await processAndSaveLiveMatchesSnapshot(
            liveMatches,
            'sportmonks_scheduled_cron'
          );
        }
      } else {
        result = await processAndSaveLiveMatchesSnapshot(
          liveMatches,
          'sportmonks_scheduled_cron'
        );
      }

      try {
        const autoRes = await runAutoFinalizeEligibleMatches({
          nowMs: Date.now(),
          firestore,
        });
        logger.info('scheduledLiveScoresSync auto-finalize rezultat', autoRes);
      } catch (autoErr: any) {
        logger.error('Eroare la runAutoFinalizeEligibleMatches:', autoErr?.message || autoErr);
      }

      try {
        const nowMs = Date.now();
        const overviewSnap = await firestore.collection('live_matches').doc('superliga_overview').get();
        const overviewData = overviewSnap.exists ? overviewSnap.data() || {} : null;
        const lastUpdatedMs = overviewData
          ? Date.parse(String(overviewData.updatedAt || '')) || 0
          : 0;
        const overviewFixtures: any[] = Array.isArray(overviewData?.fixtures)
          ? overviewData.fixtures
          : [];
        const hasRecentUnfinishedMatch = overviewFixtures.some((fix: any) => {
          if (!fix || fix.isFinished || fix.isPostponed) return false;
          const kickoffMs = Number(fix.kickoffTimestamp) || 0;
          return kickoffMs > 0 && kickoffMs <= nowMs && nowMs - kickoffMs <= 4 * 60 * 60 * 1000;
        });

        const overviewCloseAtMs = getRoundCloseTimestampMs(overviewFixtures);
        const justCrossedRoundClose =
          overviewCloseAtMs !== null && nowMs >= overviewCloseAtMs && lastUpdatedMs < overviewCloseAtMs;

        const overviewIntervalMs =
          liveMatches.length > 0 || hasRecentUnfinishedMatch
            ? 5 * 60 * 1000
            : 15 * 60 * 1000;

        if (!overviewSnap.exists || justCrossedRoundClose || nowMs - lastUpdatedMs >= overviewIntervalMs) {
          await fetchAndSaveSuperligaOverview(token);
        }
      } catch (overviewErr: any) {
        logger.warn('Eroare la actualizarea superliga_overview din cron:', overviewErr?.message || overviewErr);
      }

      logger.info('scheduledLiveScoresSync finalizat cu succes', result);
    } catch (err: any) {
      logger.error('Eroare în scheduledLiveScoresSync:', err);
    }
  }
);

export interface MasterDbImportReport {
  ok: boolean;
  seasonName: string;
  clubsCount: number;
  playersCount: number;
  duplicatesRemoved: number;
  postCheckDuplicatesFound: number;
  duplicateCheckPassed: boolean;
  repairedSquadsCount: number;
  importedAt: string;
  message: string;
}

const KNOWN_CLUB_DEFAULTS: Record<
  string,
  { city: string; stadium: string; logoColor: string; secondaryColor: string; shortName: string }
> = {
  fcsb: {
    city: 'București',
    stadium: 'Arena Națională',
    logoColor: '#DC2626',
    secondaryColor: '#2563EB',
    shortName: 'FCSB',
  },
  cfr: {
    city: 'Cluj-Napoca',
    stadium: 'Dr. Constantin Rădulescu',
    logoColor: '#881337',
    secondaryColor: '#FFFFFF',
    shortName: 'CFR',
  },
  craiova: {
    city: 'Craiova',
    stadium: 'Ion Oblemenco',
    logoColor: '#2563EB',
    secondaryColor: '#FFFFFF',
    shortName: 'UCV',
  },
  rapid: {
    city: 'București',
    stadium: 'Superbet Arena - Giulești',
    logoColor: '#9F1239',
    secondaryColor: '#FFFFFF',
    shortName: 'RAP',
  },
  ucluj: {
    city: 'Cluj-Napoca',
    stadium: 'Cluj Arena',
    logoColor: '#1E293B',
    secondaryColor: '#FFFFFF',
    shortName: 'UCL',
  },
  dinamo: {
    city: 'București',
    stadium: 'Arena Națională',
    logoColor: '#DC2626',
    secondaryColor: '#FFFFFF',
    shortName: 'DIN',
  },
  farul: {
    city: 'Ovidiu',
    stadium: 'Stadionul Viitorul',
    logoColor: '#0284C7',
    secondaryColor: '#FFFFFF',
    shortName: 'FAR',
  },
  petrolul: {
    city: 'Ploiești',
    stadium: 'Ilie Oană',
    logoColor: '#EAB308',
    secondaryColor: '#1D4ED8',
    shortName: 'PET',
  },
  sepsi: {
    city: 'Sfântu Gheorghe',
    stadium: 'Sepsi Arena',
    logoColor: '#B91C1C',
    secondaryColor: '#FFFFFF',
    shortName: 'SEP',
  },
  hermannstadt: {
    city: 'Sibiu',
    stadium: 'Municipal Sibiu',
    logoColor: '#DC2626',
    secondaryColor: '#111827',
    shortName: 'HER',
  },
  otelul: {
    city: 'Galați',
    stadium: 'Oțelul',
    logoColor: '#1D4ED8',
    secondaryColor: '#DC2626',
    shortName: 'OTE',
  },
  uta: {
    city: 'Arad',
    stadium: 'Francisc Neuman',
    logoColor: '#B91C1C',
    secondaryColor: '#FFFFFF',
    shortName: 'UTA',
  },
  botosani: {
    city: 'Botoșani',
    stadium: 'Municipal Botoșani',
    logoColor: '#DC2626',
    secondaryColor: '#2563EB',
    shortName: 'BOT',
  },
  csikszereda: {
    city: 'Miercurea Ciuc',
    stadium: 'Municipal Miercurea Ciuc',
    logoColor: '#B91C1C',
    secondaryColor: '#111827',
    shortName: 'CSI',
  },
  arges: {
    city: 'Pitești',
    stadium: 'Nicolae Dobrin',
    logoColor: '#7C3AED',
    secondaryColor: '#FFFFFF',
    shortName: 'ARG',
  },
  metaloglobus: {
    city: 'București',
    stadium: 'Clinceni',
    logoColor: '#16A34A',
    secondaryColor: '#FFFFFF',
    shortName: 'MET',
  },
  slobozia: {
    city: 'Slobozia',
    stadium: '1 Mai Slobozia',
    logoColor: '#FACC15',
    secondaryColor: '#1E3A8A',
    shortName: 'SLO',
  },
  iasi: {
    city: 'Iași',
    stadium: 'Emil Alexandrescu',
    logoColor: '#2563EB',
    secondaryColor: '#FFFFFF',
    shortName: 'IAS',
  },
  buzau: {
    city: 'Buzău',
    stadium: 'Municipal Gloria',
    logoColor: '#DC2626',
    secondaryColor: '#2563EB',
    shortName: 'BUZ',
  },
  corvinul: {
    city: 'Hunedoara',
    stadium: 'Michael Klein',
    logoColor: '#2563EB',
    secondaryColor: '#FFFFFF',
    shortName: 'COR',
  },
  voluntari: {
    city: 'Voluntari',
    stadium: 'Anghel Iordănescu',
    logoColor: '#1E3A8A',
    secondaryColor: '#FFFFFF',
    shortName: 'VOL',
  },
};

const FALLBACK_CLUB_COLORS = [
  { logoColor: '#0284C7', secondaryColor: '#FFFFFF' },
  { logoColor: '#DC2626', secondaryColor: '#FFFFFF' },
  { logoColor: '#16A34A', secondaryColor: '#FFFFFF' },
  { logoColor: '#7C3AED', secondaryColor: '#FFFFFF' },
  { logoColor: '#D97706', secondaryColor: '#111827' },
  { logoColor: '#0F766E', secondaryColor: '#FFFFFF' },
];

function normalizeNameForDedup(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugifyIdPart(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function mapSportmonksPositionServer(rawPosId: any, posObj?: any, detailedPosObj?: any): PlayerPosition {
  const num = Number(rawPosId);
  if (num === 24 || num === 1) return 'GK';
  if (num === 25 || num === 2) return 'DEF';
  if (num === 26 || num === 3) return 'MID';
  if (num === 27 || num === 4) return 'FWD';

  const desc = [
    posObj?.code,
    posObj?.developer_name,
    posObj?.name,
    detailedPosObj?.code,
    detailedPosObj?.developer_name,
    detailedPosObj?.name,
    typeof rawPosId === 'string' ? rawPosId : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (desc.includes('goalkeeper') || desc === 'gk' || desc.includes('portar')) return 'GK';
  if (desc.includes('defender') || desc === 'def' || desc.includes('back') || desc.includes('fundas')) return 'DEF';
  if (
    desc.includes('attacker') ||
    desc.includes('forward') ||
    desc.includes('striker') ||
    desc.includes('winger') ||
    desc === 'fwd' ||
    desc.includes('atacant')
  ) {
    return 'FWD';
  }
  return 'MID';
}

function computeDeterministicMarketValue(seedStr: string, position: PlayerPosition): number {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const ranges: Record<PlayerPosition, { min: number; max: number }> = {
    GK: { min: 550000, max: 1050000 },
    DEF: { min: 600000, max: 1200000 },
    MID: { min: 650000, max: 1450000 },
    FWD: { min: 750000, max: 1600000 },
  };
  const { min, max } = ranges[position];
  const spanSteps = Math.max(1, Math.floor((max - min) / 50000));
  return min + (hash % (spanSteps + 1)) * 50000;
}

function buildEmptyStatsServer() {
  return {
    matches: 0,
    goals: 0,
    assists: 0,
    shotsOnTarget: 0,
    shotsMissed: 0,
    passesCompleted: 0,
    keyPasses: 0,
    crossesCompleted: 0,
    tacklesWon: 0,
    recoveries: 0,
    dribblesCompleted: 0,
    ballsLost: 0,
    foulsCommitted: 0,
    foulsDrawn: 0,
    yellowCards: 0,
    redCards: 0,
    cleanSheets: 0,
    penaltySaves: 0,
    goalsConceded: 0,
  };
}

async function fetchSportmonksTeamSquadWithFallback(
  smTeamId: number,
  seasonId: number | null,
  token: string
): Promise<any[]> {
  const includeChains = [
    'player.nationality;player.country;position;detailedPosition;transfer',
    'player.country;position;detailedPosition',
    'player;position',
  ];

  const fetchEndpoint = async (basePath: string): Promise<any[]> => {
    for (const inc of includeChains) {
      try {
        const collected: any[] = [];
        let page = 1;
        let hasMore = true;
        while (hasMore && page <= 5) {
          const url = `https://api.sportmonks.com/v3/football/${basePath}?api_token=${encodeURIComponent(
            token
          )}&include=${encodeURIComponent(inc)}&per_page=100&page=${page}`;
          const body = await fetchSportmonksJson(url);
          const rows = Array.isArray(body?.data) ? body.data : [];
          collected.push(...rows);
          hasMore = Boolean(body?.pagination?.has_more);
          page++;
        }
        return collected;
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (msg.includes('HTTP 401') || msg.includes('HTTP 403') || msg.includes('HTTP 429')) {
          throw err;
        }
        // Încercăm următorul lanț de include (unele planuri Sportmonks nu permit anumite nested includes)
      }
    }
    return [];
  };

  // Endpoint primar: lotul curent activ al echipei (reflectă transferurile la zi)
  const currentEntries = await fetchEndpoint(`squads/teams/${smTeamId}`);
  if (currentEntries.length > 0) {
    return currentEntries;
  }

  // Fallback per echipă: lotul pe sezonul curent (dacă `squads/teams` a returnat gol)
  if (seasonId) {
    return await fetchEndpoint(`squads/seasons/${seasonId}/teams/${smTeamId}`);
  }
  return [];
}

async function fetchCountriesMapBestEffort(token: string): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  try {
    let page = 1;
    let hasMore = true;
    while (hasMore && page <= 3) {
      const url = `https://api.sportmonks.com/v3/core/countries?api_token=${encodeURIComponent(
        token
      )}&per_page=300&page=${page}`;
      const body = await fetchSportmonksJson(url);
      const rows = Array.isArray(body?.data) ? body.data : [];
      for (const row of rows) {
        const cid = Number(row?.id);
        const cname = String(row?.name || '').trim();
        if (cid > 0 && cname) {
          map.set(cid, cname);
        }
      }
      hasMore = Boolean(body?.pagination?.has_more);
      page++;
    }
  } catch {
    // Dacă planul nu include /v3/core/countries, continuăm cu câmpurile de naționalitate din player include
  }
  return map;
}

type FirestoreBatchOp =
  | { type: 'set'; ref: FirebaseFirestore.DocumentReference; data: Record<string, any>; merge?: boolean }
  | { type: 'delete'; ref: FirebaseFirestore.DocumentReference };

async function commitBatchOpsInChunks(
  firestore: FirebaseFirestore.Firestore,
  ops: FirestoreBatchOp[]
): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE);
    const batch = firestore.batch();
    for (const op of chunk) {
      if (op.type === 'set') {
        if (op.merge) {
          batch.set(op.ref, op.data, { merge: true });
        } else {
          batch.set(op.ref, op.data);
        }
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

const REPAIR_433_SLOTS: Array<{ slotId: string; label: string; position: PlayerPosition }> = [
  { slotId: 'gk', label: 'POR', position: 'GK' },
  { slotId: 'lb', label: 'FS', position: 'DEF' },
  { slotId: 'lcb', label: 'FC', position: 'DEF' },
  { slotId: 'rcb', label: 'FC', position: 'DEF' },
  { slotId: 'rb', label: 'FD', position: 'DEF' },
  { slotId: 'lcm', label: 'MC', position: 'MID' },
  { slotId: 'cm', label: 'MDC', position: 'MID' },
  { slotId: 'rcm', label: 'MC', position: 'MID' },
  { slotId: 'lw', label: 'AS', position: 'FWD' },
  { slotId: 'st', label: 'AC', position: 'FWD' },
  { slotId: 'rw', label: 'AD', position: 'FWD' },
];

function buildStarterSquadFromImportedPlayers(activePlayers: any[], seedOffset: number) {
  const byPos: Record<PlayerPosition, any[]> = { GK: [], DEF: [], MID: [], FWD: [] };
  activePlayers.forEach((p) => {
    const pos = (p.position as PlayerPosition) || 'MID';
    if (byPos[pos]) byPos[pos].push(p);
  });

  const usedIds = new Set<string>();
  const clubCounts: Record<string, number> = {};
  const startingSlots: Record<string, string | null> = {};
  const selectedSlots: Array<{ label: string; player: any }> = [];

  for (let slotIdx = 0; slotIdx < REPAIR_433_SLOTS.length; slotIdx++) {
    const slot = REPAIR_433_SLOTS[slotIdx];
    const pool = byPos[slot.position];
    const fallbackPool = activePlayers;
    const candidates = pool.length > 0 ? pool : fallbackPool;

    let chosen: any = null;
    for (let k = 0; k < candidates.length; k++) {
      const idx = (seedOffset * 7 + slotIdx * 13 + k) % candidates.length;
      const cand = candidates[idx];
      if (!usedIds.has(cand.id) && (clubCounts[cand.clubId] || 0) < 3) {
        chosen = cand;
        break;
      }
    }
    if (!chosen) {
      chosen = activePlayers.find((c) => !usedIds.has(c.id)) || null;
    }

    if (chosen) {
      usedIds.add(chosen.id);
      clubCounts[chosen.clubId] = (clubCounts[chosen.clubId] || 0) + 1;
      startingSlots[slot.slotId] = chosen.id;
      selectedSlots.push({ label: slot.label, player: chosen });
    } else {
      startingSlots[slot.slotId] = null;
    }
  }

  const squadValue = selectedSlots.reduce((sum, s) => sum + (Number(s.player.marketValue) || 0), 0);
  const captainPlayer =
    selectedSlots.find((s) => s.player.position === 'FWD')?.player ||
    selectedSlots.find((s) => s.player.position === 'MID')?.player ||
    selectedSlots[0]?.player ||
    null;

  const captainId = captainPlayer ? captainPlayer.id : null;
  const startingLineup = selectedSlots.map((s) => ({
    slotLabel: s.label,
    playerId: s.player.id,
    isCaptain: s.player.id === captainId,
  }));

  return {
    formation: '4-3-3',
    startingSlots,
    benchPlayerIds: [] as string[],
    captainPlayerId: captainId,
    squadValue,
    startingLineup,
  };
}

export async function runSuperligaMasterDatabaseImport(
  firestore: FirebaseFirestore.Firestore,
  options: {
    token?: string;
    mockImport?: {
      seasonName?: string;
      clubs: any[];
      players: any[];
    };
    preserveRealHistory?: boolean;
  }
): Promise<MasterDbImportReport> {
  const nowIso = new Date().toISOString();
  const preserveRealHistory = options.preserveRealHistory !== false;

  let seasonName = '2025/2026';
  const importedClubs: any[] = [];
  const usedClubIds = new Set<string>();
  const rawCandidates: Array<{
    sportmonksId: number;
    name: string;
    avatar: string;
    clubId: string;
    position: PlayerPosition;
    nationality: string;
    dateOfBirth: string;
    marketValue?: number;
    hasEndDate: boolean;
    contractStartTs: number;
  }> = [];

  if (options.mockImport) {
    seasonName = String(options.mockImport.seasonName || '2025/2026');
    const mockClubs = Array.isArray(options.mockImport.clubs) ? options.mockImport.clubs : [];
    const mockPlayers = Array.isArray(options.mockImport.players) ? options.mockImport.players : [];

    mockClubs.forEach((rawClub: any, idx: number) => {
      const mapped = mapSportmonksParticipantServer(rawClub);
      let clubId = String(rawClub.id || mapped.clubId || `club_${idx + 1}`).trim();
      if (usedClubIds.has(clubId)) {
        clubId = `${clubId}_${rawClub.sportmonksTeamId || idx + 1}`;
      }
      usedClubIds.add(clubId);
      const defaults = KNOWN_CLUB_DEFAULTS[clubId];
      const palette = FALLBACK_CLUB_COLORS[idx % FALLBACK_CLUB_COLORS.length];
      importedClubs.push({
        id: clubId,
        sportmonksTeamId: rawClub.sportmonksTeamId || rawClub.id || null,
        name: String(rawClub.name || mapped.name).trim(),
        shortName: String(rawClub.shortName || rawClub.short_code || defaults?.shortName || mapped.shortName).trim(),
        badgeText: String(
          rawClub.badgeText || rawClub.shortName || defaults?.shortName || mapped.shortName
        )
          .slice(0, 4)
          .toUpperCase(),
        city: String(rawClub.city || defaults?.city || 'România'),
        stadium: String(rawClub.stadium || defaults?.stadium || 'Stadion SuperLiga'),
        logoColor: String(rawClub.logoColor || defaults?.logoColor || palette.logoColor),
        secondaryColor: String(rawClub.secondaryColor || defaults?.secondaryColor || palette.secondaryColor),
        logoUrl: String(rawClub.logoUrl || rawClub.image_path || '').trim(),
        isActive: true,
        updatedAt: nowIso,
      });
    });

    mockPlayers.forEach((rawP: any) => {
      const name = String(rawP.name || rawP.display_name || '').trim();
      if (!name) return;
      const smId = Number(rawP.sportmonksId || rawP.player_id || 0) || 0;
      const clubId = String(rawP.clubId || '').trim();
      if (!clubId) return;
      const position = mapSportmonksPositionServer(rawP.position_id ?? rawP.position, rawP.positionObj);
      const rawAvatar = String(rawP.avatar || rawP.image_path || '').trim();
      const avatar =
        rawAvatar && !rawAvatar.toLowerCase().includes('placeholder')
          ? rawAvatar
          : `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=0f172a&color=05df72&bold=true`;

      rawCandidates.push({
        sportmonksId: smId,
        name,
        avatar,
        clubId,
        position,
        nationality: String(rawP.nationality || 'România').trim(),
        dateOfBirth: String(rawP.dateOfBirth || rawP.date_of_birth || ''),
        marketValue: typeof rawP.marketValue === 'number' ? rawP.marketValue : undefined,
        hasEndDate: Boolean(rawP.end || rawP.hasEndDate),
        contractStartTs: Number(rawP.contractStartTs) || Date.parse(String(rawP.start || '')) || 0,
      });
    });
  } else {
    const token = (options.token || '').trim();
    if (!token) {
      throw new Error('SPORTMONKS_API_TOKEN lipsește din configurația serverului.');
    }

    const leagueUrl = `https://api.sportmonks.com/v3/football/leagues/${SUPERLIGA_ROMANIA_LEAGUE_ID}?api_token=${encodeURIComponent(
      token
    )}&include=currentSeason`;
    const leagueBody = await fetchSportmonksJson(leagueUrl);
    const season = leagueBody?.data?.currentseason || leagueBody?.data?.currentSeason;
    if (!season?.id) {
      throw new Error('Sezonul curent SuperLiga nu a fost găsit în Sportmonks.');
    }
    const seasonId = Number(season.id);
    seasonName = String(season.name || '2025/2026');

    const teamsUrl = `https://api.sportmonks.com/v3/football/teams/seasons/${seasonId}?api_token=${encodeURIComponent(
      token
    )}&include=venue&per_page=50`;
    const [teamsBody, countryMap] = await Promise.all([
      fetchSportmonksJson(teamsUrl),
      fetchCountriesMapBestEffort(token),
    ]);

    const rawTeams: any[] = Array.isArray(teamsBody?.data) ? teamsBody.data : [];
    if (rawTeams.length === 0) {
      throw new Error('Sportmonks nu a returnat echipe pentru sezonul curent SuperLiga.');
    }

    const teamDescriptors: Array<{ clubId: string; smTeamId: number }> = [];
    rawTeams.forEach((team: any, idx: number) => {
      const mapped = mapSportmonksParticipantServer(team);
      let clubId = mapped.clubId;
      if (usedClubIds.has(clubId)) {
        clubId = `${clubId}_${team.id || idx + 1}`;
      }
      usedClubIds.add(clubId);

      const defaults = KNOWN_CLUB_DEFAULTS[mapped.clubId];
      const palette = FALLBACK_CLUB_COLORS[idx % FALLBACK_CLUB_COLORS.length];
      const clubName = String(team.name || mapped.name).trim();
      const shortName = String(team.short_code || defaults?.shortName || mapped.shortName)
        .trim()
        .toUpperCase();

      importedClubs.push({
        id: clubId,
        sportmonksTeamId: Number(team.id),
        name: clubName,
        shortName,
        badgeText: shortName.slice(0, 4),
        city: String(team.venue?.city_name || defaults?.city || 'România').trim(),
        stadium: String(team.venue?.name || defaults?.stadium || 'Stadion SuperLiga').trim(),
        logoColor: defaults?.logoColor || palette.logoColor,
        secondaryColor: defaults?.secondaryColor || palette.secondaryColor,
        logoUrl: String(team.image_path || '').trim(),
        isActive: true,
        updatedAt: nowIso,
      });

      if (team.id) {
        teamDescriptors.push({ clubId, smTeamId: Number(team.id) });
      }
    });

    // Preluare loturi actuale în pachete de 4 echipe simultan (evită throttling)
    const CONCURRENCY = 4;
    for (let i = 0; i < teamDescriptors.length; i += CONCURRENCY) {
      const chunk = teamDescriptors.slice(i, i + CONCURRENCY);
      const chunkResults = await Promise.all(
        chunk.map(async (td) => ({
          clubId: td.clubId,
          entries: await fetchSportmonksTeamSquadWithFallback(td.smTeamId, seasonId, token),
        }))
      );

      for (const { clubId, entries } of chunkResults) {
        for (const entry of entries) {
          if (entry?.in_squad === false) continue;
          if (entry?.end) {
            const endTs = Date.parse(String(entry.end));
            if (!isNaN(endTs) && endTs < Date.now() - 86_400_000) {
              continue;
            }
          }

          const pObj = entry?.player || {};
          const smPlayerId = Number(pObj.id || entry?.player_id || 0);
          const playerName = String(
            pObj.display_name ||
              pObj.common_name ||
              pObj.name ||
              `${pObj.firstname || ''} ${pObj.lastname || ''}`.trim()
          ).trim();

          if (!playerName) continue;

          const position = mapSportmonksPositionServer(
            entry?.position_id ?? pObj.position_id,
            entry?.position || pObj.position,
            entry?.detailedPosition || entry?.detailedposition || pObj.detailedPosition
          );

          const rawAvatar = String(pObj.image_path || '').trim();
          const avatar =
            rawAvatar && !rawAvatar.toLowerCase().includes('placeholder')
              ? rawAvatar
              : `https://ui-avatars.com/api/?name=${encodeURIComponent(playerName)}&background=0f172a&color=05df72&bold=true`;

          const natId = Number(pObj.nationality_id || pObj.country_id || 0);
          const nationality = String(
            pObj.nationality?.name ||
              pObj.country?.name ||
              (natId > 0 ? countryMap.get(natId) : '') ||
              'România'
          ).trim();

          const contractStartTs =
            Date.parse(String(entry?.start || entry?.transfer?.date || '')) || 0;

          rawCandidates.push({
            sportmonksId: smPlayerId > 0 ? smPlayerId : 0,
            name: playerName,
            avatar,
            clubId,
            position,
            nationality,
            dateOfBirth: String(pObj.date_of_birth || ''),
            hasEndDate: Boolean(entry?.end),
            contractStartTs,
          });
        }
      }
    }
  }

  // ==========================================================
  // DEDUPLICARE MULTI-PASS (sportmonksId -> name+dob -> name+club)
  // ==========================================================
  let duplicatesRemoved = 0;

  const isBetterCandidate = (
    incoming: (typeof rawCandidates)[number],
    existing: (typeof rawCandidates)[number]
  ): boolean => {
    if (!incoming.hasEndDate && existing.hasEndDate) return true;
    if (incoming.hasEndDate && !existing.hasEndDate) return false;
    if (incoming.contractStartTs !== existing.contractStartTs) {
      return incoming.contractStartTs > existing.contractStartTs;
    }
    const incHasPhoto = !incoming.avatar.includes('ui-avatars.com');
    const exHasPhoto = !existing.avatar.includes('ui-avatars.com');
    return incHasPhoto && !exHasPhoto;
  };

  // Pas 1: Deduplicare după sportmonksId
  const bySmId = new Map<number, (typeof rawCandidates)[number]>();
  const noSmIdCandidates: typeof rawCandidates = [];

  for (const cand of rawCandidates) {
    if (cand.sportmonksId > 0) {
      const prev = bySmId.get(cand.sportmonksId);
      if (!prev) {
        bySmId.set(cand.sportmonksId, cand);
      } else {
        duplicatesRemoved++;
        if (isBetterCandidate(cand, prev)) {
          bySmId.set(cand.sportmonksId, cand);
        }
      }
    } else {
      noSmIdCandidates.push(cand);
    }
  }

  // Pas 2: Deduplicare secundară după (normalizedName + dob) și (normalizedName + clubId)
  const dedupedPass1 = [...bySmId.values(), ...noSmIdCandidates];
  const byNameDob = new Map<string, (typeof rawCandidates)[number]>();
  const withoutDob: typeof rawCandidates = [];

  for (const cand of dedupedPass1) {
    const normName = normalizeNameForDedup(cand.name);
    if (cand.dateOfBirth) {
      const key = `${normName}|${cand.dateOfBirth}`;
      const prev = byNameDob.get(key);
      if (!prev) {
        byNameDob.set(key, cand);
      } else {
        duplicatesRemoved++;
        if (isBetterCandidate(cand, prev)) {
          byNameDob.set(key, cand);
        }
      }
    } else {
      withoutDob.push(cand);
    }
  }

  const byNameClub = new Map<string, (typeof rawCandidates)[number]>();
  for (const cand of [...byNameDob.values(), ...withoutDob]) {
    const key = `${normalizeNameForDedup(cand.name)}|${cand.clubId}`;
    const prev = byNameClub.get(key);
    if (!prev) {
      byNameClub.set(key, cand);
    } else {
      duplicatesRemoved++;
      if (isBetterCandidate(cand, prev)) {
        byNameClub.set(key, cand);
      }
    }
  }

  const uniqueCandidates = Array.from(byNameClub.values());
  if (importedClubs.length === 0 || uniqueCandidates.length === 0) {
    throw new Error('Importul nu a produs cluburi sau jucători valizi.');
  }

  // Păstrăm eventualul istoric real finalizat și statusul `isActive: false` de pe documentele anterioare `p_sm_*`
  const existingPlayersSnap = await firestore.collection('all_players').get();
  const existingById = new Map<string, any>();
  const existingBySmId = new Map<number, any>();
  existingPlayersSnap.forEach((docSnap) => {
    const d = docSnap.data();
    existingById.set(docSnap.id, d);
    if (typeof d.sportmonksId === 'number' && d.sportmonksId > 0) {
      existingBySmId.set(d.sportmonksId, d);
    }
  });

  const importedPlayers: any[] = [];
  const usedPlayerDocIds = new Set<string>();

  for (const cand of uniqueCandidates) {
    let playerId =
      cand.sportmonksId > 0
        ? `p_sm_${cand.sportmonksId}`
        : `p_${cand.clubId}_${slugifyIdPart(cand.name)}`;
    if (!playerId || usedPlayerDocIds.has(playerId)) {
      playerId = `${playerId}_${usedPlayerDocIds.size + 1}`;
    }
    usedPlayerDocIds.add(playerId);

    const prevDoc =
      existingById.get(playerId) ||
      (cand.sportmonksId > 0 ? existingBySmId.get(cand.sportmonksId) : undefined);

    const hasRealFinalized = Boolean(
      preserveRealHistory && prevDoc && prevDoc.lastMatchDetails?.finalizedAt
    );
    const keepInactive = Boolean(
      preserveRealHistory && prevDoc && prevDoc.id?.startsWith('p_sm_') && prevDoc.isActive === false
    );

    const marketValue =
      typeof cand.marketValue === 'number' && cand.marketValue > 0
        ? cand.marketValue
        : computeDeterministicMarketValue(
            cand.sportmonksId > 0 ? String(cand.sportmonksId) : `${cand.clubId}_${cand.name}`,
            cand.position
          );

    const nameParts = cand.name.split(/\s+/);
    importedPlayers.push({
      id: playerId,
      ...(cand.sportmonksId > 0 ? { sportmonksId: cand.sportmonksId } : {}),
      name: cand.name,
      firstName: nameParts[0] || cand.name,
      lastName: nameParts.slice(1).join(' '),
      clubId: cand.clubId,
      position: cand.position,
      nationality: cand.nationality || 'România',
      avatar: cand.avatar,
      marketValue,
      previousMarketValue: marketValue,
      valueTrend: [marketValue],
      pointsTotal: hasRealFinalized ? Number(prevDoc.pointsTotal) || 0 : 0,
      pointsMatchday: hasRealFinalized ? Number(prevDoc.pointsMatchday) || 0 : 0,
      totalSeasonPoints: hasRealFinalized ? Number(prevDoc.totalSeasonPoints) || 0 : 0,
      matchesPlayed: hasRealFinalized ? Number(prevDoc.matchesPlayed) || 0 : 0,
      lastMatchPoints: hasRealFinalized ? Number(prevDoc.lastMatchPoints) || 0 : 0,
      stats: hasRealFinalized && prevDoc.stats ? prevDoc.stats : buildEmptyStatsServer(),
      matchHistory:
        hasRealFinalized && Array.isArray(prevDoc.matchHistory) ? prevDoc.matchHistory : [],
      lastMatchDetails: hasRealFinalized ? prevDoc.lastMatchDetails : null,
      status: 'active',
      isActive: !keepInactive,
      updatedAt: nowIso,
    });
  }

  // Curățăm colecțiile vechi și scriem noile cluburi + jucători
  const [existingClubsSnap, customPlayersSnap, deletedPlayersSnap, marketSnap] = await Promise.all([
    firestore.collection('clubs').get(),
    firestore.collection('custom_players').get(),
    firestore.collection('deleted_players').get(),
    firestore.collection('transfer_market').get(),
  ]);

  const newClubIdSet = new Set(importedClubs.map((c) => c.id));
  const newPlayerIdSet = new Set(importedPlayers.map((p) => p.id));
  const activePlayerIdSet = new Set(
    importedPlayers.filter((p) => p.isActive !== false).map((p) => p.id)
  );

  const ops: FirestoreBatchOp[] = [];

  existingClubsSnap.forEach((docSnap) => {
    if (!newClubIdSet.has(docSnap.id)) {
      ops.push({ type: 'delete', ref: docSnap.ref });
    }
  });
  existingPlayersSnap.forEach((docSnap) => {
    if (!newPlayerIdSet.has(docSnap.id)) {
      ops.push({ type: 'delete', ref: docSnap.ref });
    }
  });
  customPlayersSnap.forEach((docSnap) => {
    ops.push({ type: 'delete', ref: docSnap.ref });
  });
  deletedPlayersSnap.forEach((docSnap) => {
    ops.push({ type: 'delete', ref: docSnap.ref });
  });
  marketSnap.forEach((docSnap) => {
    const mData = docSnap.data();
    if (!mData?.playerId || !activePlayerIdSet.has(String(mData.playerId))) {
      ops.push({ type: 'delete', ref: docSnap.ref });
    }
  });

  ops.push({
    type: 'set',
    ref: firestore.collection('app_settings').doc('deleted_players'),
    data: { ids: [], updatedAt: nowIso },
  });

  importedClubs.forEach((club) => {
    ops.push({
      type: 'set',
      ref: firestore.collection('clubs').doc(club.id),
      data: club,
    });
  });

  importedPlayers.forEach((player) => {
    ops.push({
      type: 'set',
      ref: firestore.collection('all_players').doc(player.id),
      data: player,
    });
  });

  await commitBatchOpsInChunks(firestore, ops);

  // ==========================================================
  // VERIFICARE POST-IMPORT PENTRU DUBLURI ÎN FIRESTORE
  // ==========================================================
  const postSnap = await firestore.collection('all_players').get();
  const seenPostSmIds = new Set<number>();
  const seenPostNameClub = new Set<string>();
  const strayDupRefs: FirebaseFirestore.DocumentReference[] = [];

  postSnap.forEach((docSnap) => {
    const p = docSnap.data();
    const smId = Number(p.sportmonksId || 0);
    const ncKey = `${normalizeNameForDedup(String(p.name || ''))}|${String(p.clubId || '')}`;
    let isDup = false;
    if (smId > 0) {
      if (seenPostSmIds.has(smId)) isDup = true;
      seenPostSmIds.add(smId);
    }
    if (seenPostNameClub.has(ncKey)) isDup = true;
    seenPostNameClub.add(ncKey);
    if (isDup) {
      strayDupRefs.push(docSnap.ref);
    }
  });

  if (strayDupRefs.length > 0) {
    await commitBatchOpsInChunks(
      firestore,
      strayDupRefs.map((ref) => ({ type: 'delete', ref }))
    );
  }

  const finalCheckSnap = await firestore.collection('all_players').get();
  const verifySmIds = new Set<number>();
  const verifyNameClub = new Set<string>();
  let postCheckDuplicatesFound = 0;

  finalCheckSnap.forEach((docSnap) => {
    const p = docSnap.data();
    const smId = Number(p.sportmonksId || 0);
    const ncKey = `${normalizeNameForDedup(String(p.name || ''))}|${String(p.clubId || '')}`;
    if (smId > 0) {
      if (verifySmIds.has(smId)) postCheckDuplicatesFound++;
      verifySmIds.add(smId);
    }
    if (verifyNameClub.has(ncKey)) postCheckDuplicatesFound++;
    verifyNameClub.add(ncKey);
  });

  const duplicateCheckPassed = postCheckDuplicatesFound === 0;

  // ==========================================================
  // REPARARE AUTOMATĂ LOTURI EXISTENTE (`squads/{uid}`) + RECONSTRUCȚIE `owned_players`
  // ==========================================================
  const activeImportedPlayers = importedPlayers.filter((p) => p.isActive !== false);
  const [squadsSnap, allLeaguesSnap] = await Promise.all([
    firestore.collection('squads').get(),
    firestore.collection('leagues').get(),
  ]);

  let repairedSquadsCount = 0;
  const repairOps: FirestoreBatchOp[] = [];
  const usedByLeague = new Map<string, Set<string>>();
  const finalOwnersByLeague = new Map<string, Map<string, string>>();
  const affectedLeagueIds = new Set<string>();

  allLeaguesSnap.forEach((lgDoc) => affectedLeagueIds.add(lgDoc.id));

  interface SquadInspectEntry {
    docSnap: FirebaseFirestore.QueryDocumentSnapshot;
    sData: Record<string, any>;
    uid: string;
    leagueId: string;
    ownedIds: string[];
    needsRepair: boolean;
  }

  const entries: SquadInspectEntry[] = [];
  squadsSnap.forEach((squadDoc) => {
    const sData = squadDoc.data() || {};
    const uid = String(sData.userId || squadDoc.id);
    const leagueId = typeof sData.leagueId === 'string' ? sData.leagueId.trim() : '';
    if (leagueId) affectedLeagueIds.add(leagueId);

    const slots = sData.startingSlots && typeof sData.startingSlots === 'object' ? sData.startingSlots : {};
    const slotValues = Object.values(slots).filter((v): v is string => typeof v === 'string' && v.length > 0);
    const benchIds: string[] = Array.isArray(sData.benchPlayerIds)
      ? sData.benchPlayerIds.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : [];
    const ownedIds = getOwnedSquadIds(sData);

    const needsRepair =
      slotValues.length < 11 ||
      slotValues.some((id) => !activePlayerIdSet.has(id)) ||
      benchIds.some((id) => !activePlayerIdSet.has(id));

    entries.push({ docSnap: squadDoc, sData, uid, leagueId, ownedIds, needsRepair });
  });

  // Pas A: Inregistram loturile valide fara coliziuni per liga
  for (const entry of entries) {
    if (entry.needsRepair) continue;
    if (!entry.leagueId) continue;

    let usedSet = usedByLeague.get(entry.leagueId);
    let ownersMap = finalOwnersByLeague.get(entry.leagueId);
    if (!usedSet) {
      usedSet = new Set<string>();
      usedByLeague.set(entry.leagueId, usedSet);
    }
    if (!ownersMap) {
      ownersMap = new Map<string, string>();
      finalOwnersByLeague.set(entry.leagueId, ownersMap);
    }

    const hasCollision = entry.ownedIds.some((id) => usedSet!.has(id));
    if (hasCollision) {
      entry.needsRepair = true;
      continue;
    }

    for (const id of entry.ownedIds) {
      usedSet.add(id);
      ownersMap.set(id, entry.uid);
    }
  }

  // Pas B: Reparam loturile invalide evitand dublurile in aceeasi liga
  for (const entry of entries) {
    if (!entry.needsRepair) continue;

    const { docSnap, sData, uid, leagueId } = entry;
    let usedSet = leagueId ? usedByLeague.get(leagueId) : undefined;
    let ownersMap = leagueId ? finalOwnersByLeague.get(leagueId) : undefined;
    if (leagueId && !usedSet) {
      usedSet = new Set<string>();
      usedByLeague.set(leagueId, usedSet);
    }
    if (leagueId && !ownersMap) {
      ownersMap = new Map<string, string>();
      finalOwnersByLeague.set(leagueId, ownersMap);
    }

    const availablePool = usedSet
      ? activeImportedPlayers.filter((p) => !usedSet!.has(p.id))
      : activeImportedPlayers;

    if (availablePool.length >= 11) {
      const repaired = buildStarterSquadFromImportedPlayers(availablePool, repairedSquadsCount + 1);
      const repairedOwnedIds = getOwnedSquadIds(repaired);

      if (usedSet && ownersMap) {
        for (const pId of repairedOwnedIds) {
          usedSet.add(pId);
          ownersMap.set(pId, uid);
        }
      }

      repairOps.push({
        type: 'set',
        ref: docSnap.ref,
        merge: true,
        data: {
          ...sData,
          userId: uid,
          formation: repaired.formation,
          startingSlots: repaired.startingSlots,
          benchPlayerIds: repaired.benchPlayerIds,
          captainPlayerId: repaired.captainPlayerId,
          squadValue: repaired.squadValue,
          updatedAt: nowIso,
        },
      });
      if (leagueId) {
        repairOps.push({
          type: 'set',
          ref: firestore.collection('league_members').doc(`${leagueId}_${uid}`),
          merge: true,
          data: {
            formation: repaired.formation,
            squadValue: repaired.squadValue,
            startingLineup: repaired.startingLineup,
            updatedAt: nowIso,
          },
        });
      }
      repairedSquadsCount++;
    } else if (entry.ownedIds.length > 0) {
      // Nu mai exista 11 jucatori liberi in liga: golim lotul corupt in loc sa introducem dubluri
      const emptySlots: Record<string, null> = {};
      REPAIR_433_SLOTS.forEach((s) => {
        emptySlots[s.slotId] = null;
      });
      repairOps.push({
        type: 'set',
        ref: docSnap.ref,
        merge: true,
        data: {
          userId: uid,
          formation: '4-3-3',
          startingSlots: emptySlots,
          benchPlayerIds: [],
          captainPlayerId: null,
          squadValue: 0,
          updatedAt: nowIso,
        },
      });
      repairOps.push({
        type: 'set',
        ref: firestore.collection('users').doc(uid),
        merge: true,
        data: { starterPackClaimed: false },
      });
      if (leagueId) {
        repairOps.push({
          type: 'set',
          ref: firestore.collection('league_members').doc(`${leagueId}_${uid}`),
          merge: true,
          data: {
            formation: '4-3-3',
            squadValue: 0,
            startingLineup: [],
            updatedAt: nowIso,
          },
        });
      }
      repairedSquadsCount++;
    }
  }

  // Pas C: Reconstruim `leagues/{leagueId}/owned_players` si curatam listarile conflictuale per liga
  for (const leagueId of affectedLeagueIds) {
    const [existingOwnedSnap, leagueMarketSnap] = await Promise.all([
      ownedPlayersCollection(firestore, leagueId).get(),
      firestore.collection('transfer_market').where('leagueId', '==', leagueId).get(),
    ]);

    const expectedOwners = finalOwnersByLeague.get(leagueId) ?? new Map<string, string>();
    const existingOwnerDocs = new Map<string, Record<string, any>>();

    existingOwnedSnap.forEach((docSnap) => {
      existingOwnerDocs.set(docSnap.id, docSnap.data() || {});
      if (!expectedOwners.has(docSnap.id)) {
        repairOps.push({ type: 'delete', ref: docSnap.ref });
      }
    });

    for (const [pId, ownerUid] of expectedOwners.entries()) {
      const existingData = existingOwnerDocs.get(pId);
      if (!existingData || existingData.ownerId !== ownerUid) {
        repairOps.push({
          type: 'set',
          ref: ownedPlayersCollection(firestore, leagueId).doc(pId),
          data: {
            playerId: pId,
            ownerId: ownerUid,
            acquiredAt: nowIso,
            source: 'master_db_import',
          },
        });
      }
    }

    leagueMarketSnap.forEach((mDoc) => {
      const mData = mDoc.data() || {};
      const pId = typeof mData.playerId === 'string' ? mData.playerId.trim() : '';
      if (!pId) return;
      if (mData.isLeagueListing === true && expectedOwners.has(pId)) {
        repairOps.push({ type: 'delete', ref: mDoc.ref });
      } else if (mData.isLeagueListing === false && expectedOwners.get(pId) !== mData.sellerId) {
        repairOps.push({ type: 'delete', ref: mDoc.ref });
      }
    });
  }

  if (repairOps.length > 0) {
    await commitBatchOpsInChunks(firestore, repairOps);
  }

  const report: MasterDbImportReport = {
    ok: true,
    seasonName,
    clubsCount: importedClubs.length,
    playersCount: finalCheckSnap.size,
    duplicatesRemoved: duplicatesRemoved + strayDupRefs.length,
    postCheckDuplicatesFound,
    duplicateCheckPassed,
    repairedSquadsCount,
    importedAt: nowIso,
    message: `Import complet Sportmonks (${seasonName}): ${importedClubs.length} cluburi, ${finalCheckSnap.size} jucători actuali. Dubluri eliminate: ${
      duplicatesRemoved + strayDupRefs.length
    }. Verificare post-import: ${postCheckDuplicatesFound} dubluri.`,
  };

  await firestore.collection('live_matches').doc('master_db_status').set(report);

  if (!options.mockImport) {
    try {
      await runTransfermarktMarketValuesSync(firestore);
    } catch (tmErr: any) {
      logger.warn(
        'Auto-sync Transfermarkt după importul Sportmonks a fost sărit:',
        tmErr?.message || tmErr
      );
    }
  }

  return report;
}

/**
 * Import inițial / re-sincronizare completă a Bazei de Date Centrale (`clubs` și `all_players`)
 * direct din Sportmonks v3 (`league_id = 474`), cu deduplicare și verificare post-import (doar admini).
 */
export const importSuperligaMasterDatabase = onCall(
  {
    region: REGION,
    secrets: [SPORTMONKS_API_TOKEN],
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (request): Promise<MasterDbImportReport> => {
    const firestore = getFirestore();
    await assertIsAdminUser(
      firestore,
      request.auth?.uid,
      'Trebuie să fii autentificat ca administrator pentru importul Bazei de Date Centrale.',
      'Doar administratorii Creator OS pot importa și reseta Baza de Date Centrală.'
    );

    const data = (request.data || {}) as {
      mockImport?: { seasonName?: string; clubs: any[]; players: any[] };
      preserveRealHistory?: boolean;
    };

    if (!data.mockImport) {
      const token = getSportmonksTokenSafe();
      if (!token) {
        throw new HttpsError(
          'failed-precondition',
          'SPORTMONKS_API_TOKEN lipsește din configurația serverului (.secret.local / Secret Manager).'
        );
      }

      try {
        return await runSuperligaMasterDatabaseImport(firestore, {
          token,
          preserveRealHistory: data.preserveRealHistory,
        });
      } catch (err: any) {
        logger.error('Eroare la importul Bazei de Date Centrale din Sportmonks:', err);
        throw new HttpsError(
          'unavailable',
          `Importul Sportmonks a eșuat: ${err?.message || 'eroare rețea'}.`
        );
      }
    }

    return await runSuperligaMasterDatabaseImport(firestore, {
      mockImport: data.mockImport,
      preserveRealHistory: data.preserveRealHistory,
    });
  }
);

export interface TransfermarktSyncReport {
  ok: boolean;
  clubsScraped: number;
  transfermarktPlayersFound: number;
  totalPlayersInDb: number;
  matchedCount: number;
  unvaluedFallbackCount: number;
  updatedSquadsCount: number;
  syncedAt: string;
  message: string;
}

export interface TransfermarktScrapedPlayer {
  clubId: string;
  transfermarktId: number;
  displayName: string;
  slugName?: string;
  position?: PlayerPosition;
  marketValue: number | null;
}

const TM_REQUEST_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : '';
    });
}

function stripTagsAndDecode(html: string): string {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePersonName(raw: string): string {
  return decodeHtmlEntities(String(raw || ''))
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ø/g, 'o')
    .replace(/Ø/g, 'O')
    .replace(/ß/g, 'ss')
    .replace(/æ/gi, 'ae')
    .replace(/œ/gi, 'oe')
    .replace(/[șş]/g, 's')
    .replace(/[ȘŞ]/g, 'S')
    .replace(/[țţ]/g, 't')
    .replace(/[ȚŢ]/g, 'T')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseTransfermarktMarketValue(rawText: string): number | null {
  const cleaned = stripTagsAndDecode(rawText)
    .replace(/€/g, '')
    .replace(/\u20ac/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '0') {
    return null;
  }

  const m = cleaned.match(
    /([0-9]+(?:[.,][0-9]+)?)\s*(bn|mrd\.?|mil\.?|mio\.?|m|th\.?|tsd\.?|mii|k)?/i
  );
  if (!m) return null;

  const num = parseFloat(m[1].replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;

  const unit = (m[2] || '').toLowerCase().replace(/\./g, '');
  if (unit === 'bn' || unit === 'mrd') {
    return Math.round(num * 1_000_000_000);
  }
  if (unit === 'm' || unit === 'mil' || unit === 'mio') {
    return Math.round(num * 1_000_000);
  }
  if (unit === 'k' || unit === 'th' || unit === 'tsd' || unit === 'mii') {
    return Math.round(num * 1_000);
  }
  return Math.round(num);
}

function mapTransfermarktPositionText(rowHtml: string): PlayerPosition {
  const lower = String(rowHtml || '').toLowerCase();
  if (lower.includes('goalkeeper') || lower.includes('torwart') || lower.includes('portar')) {
    return 'GK';
  }
  if (
    lower.includes('centre-back') ||
    lower.includes('left-back') ||
    lower.includes('right-back') ||
    lower.includes('defender') ||
    lower.includes('abwehr')
  ) {
    return 'DEF';
  }
  if (
    lower.includes('centre-forward') ||
    lower.includes('second striker') ||
    lower.includes('left winger') ||
    lower.includes('right winger') ||
    lower.includes('striker') ||
    lower.includes('forward') ||
    lower.includes('attack') ||
    lower.includes('sturm')
  ) {
    return 'FWD';
  }
  return 'MID';
}

function parseTransfermarktCompetitionClubs(html: string): Array<{
  tmClubId: number;
  slug: string;
  clubId: string;
}> {
  const seasonRegex = /href="\/([^"\/]+)\/startseite\/verein\/(\d+)\/saison_id\/\d+"/gi;
  const fallbackRegex = /href="\/([^"\/]+)\/startseite\/verein\/(\d+)"/gi;

  const byClubId = new Map<string, { tmClubId: number; slug: string; clubId: string }>();
  const seenTmIds = new Set<number>();

  let matches = Array.from(html.matchAll(seasonRegex));
  if (matches.length === 0) {
    matches = Array.from(html.matchAll(fallbackRegex));
  }

  for (const m of matches) {
    const slug = String(m[1] || '').trim();
    const tmClubId = Number(m[2]);
    if (!slug || !Number.isFinite(tmClubId) || tmClubId <= 0) continue;
    if (slug.includes('steaua-bucuresti-1947')) continue;
    if (seenTmIds.has(tmClubId)) continue;
    seenTmIds.add(tmClubId);

    const mapped = mapSportmonksParticipantServer({ name: slug.replace(/-/g, ' ') });
    if (!byClubId.has(mapped.clubId)) {
      byClubId.set(mapped.clubId, { tmClubId, slug, clubId: mapped.clubId });
    }
  }

  return Array.from(byClubId.values());
}

function parseTransfermarktClubSquadHtml(
  html: string,
  clubId: string
): TransfermarktScrapedPlayer[] {
  const parts = html.split(/<tr class="(?:odd|even)">/i);
  const byTmId = new Map<number, TransfermarktScrapedPlayer>();

  for (let i = 1; i < parts.length; i++) {
    let rowChunk = parts[i];
    const tbodyEndIdx = rowChunk.toLowerCase().indexOf('</tbody>');
    if (tbodyEndIdx !== -1) {
      rowChunk = rowChunk.slice(0, tbodyEndIdx);
    }

    const profileMatch = rowChunk.match(
      /href="\/([^"\/]+)\/profil\/spieler\/(\d+)"[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!profileMatch) continue;

    const slugName = String(profileMatch[1] || '').replace(/-/g, ' ').trim();
    const transfermarktId = Number(profileMatch[2]);
    const displayName = stripTagsAndDecode(profileMatch[3]);
    if (!displayName || !Number.isFinite(transfermarktId) || transfermarktId <= 0) continue;

    const valueMatch = rowChunk.match(/<td class="rechts hauptlink[^"]*">([\s\S]*?)<\/td>/i);
    const marketValue = valueMatch ? parseTransfermarktMarketValue(valueMatch[1]) : null;
    const position = mapTransfermarktPositionText(rowChunk);

    if (!byTmId.has(transfermarktId)) {
      byTmId.set(transfermarktId, {
        clubId,
        transfermarktId,
        displayName,
        slugName,
        position,
        marketValue,
      });
    }
  }

  return Array.from(byTmId.values());
}

async function fetchTransfermarktHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    method: 'GET',
    headers: TM_REQUEST_HEADERS,
  });
  if (response.status === 403 || response.status === 429) {
    throw new Error(`Transfermarkt acces restricționat (HTTP ${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(`Transfermarkt HTTP ${response.status} la ${url}`);
  }
  const html = await response.text();
  if (
    html.includes('cf-turnstile') ||
    html.includes('g-recaptcha') ||
    html.toLowerCase().includes('verify you are human')
  ) {
    throw new Error('Transfermarkt a solicitat verificare anti-bot / CAPTCHA.');
  }
  return html;
}

async function fetchTransfermarktSuperligaPlayers(
  targetClubIds: Set<string>
): Promise<{ clubsScraped: number; tmPlayers: TransfermarktScrapedPlayer[] }> {
  const ro1Html = await fetchTransfermarktHtml(
    'https://www.transfermarkt.com/superliga/startseite/wettbewerb/RO1'
  );
  const clubEntries = parseTransfermarktCompetitionClubs(ro1Html);
  const clubMap = new Map(clubEntries.map((c) => [c.clubId, c]));

  const missingClubs = Array.from(targetClubIds).filter((cid) => !clubMap.has(cid));
  if (missingClubs.length > 0) {
    try {
      const ro2Html = await fetchTransfermarktHtml(
        'https://www.transfermarkt.com/liga-2/startseite/wettbewerb/RO2'
      );
      for (const c of parseTransfermarktCompetitionClubs(ro2Html)) {
        if (targetClubIds.has(c.clubId) && !clubMap.has(c.clubId)) {
          clubMap.set(c.clubId, c);
        }
      }
    } catch {
      // Continuăm cu cluburile găsite în SuperLiga RO1
    }
  }

  const clubsToFetch = Array.from(clubMap.values()).filter(
    (c) => targetClubIds.size === 0 || targetClubIds.has(c.clubId)
  );

  const tmPlayers: TransfermarktScrapedPlayer[] = [];
  let clubsScraped = 0;
  const CONCURRENCY = 4;

  for (let i = 0; i < clubsToFetch.length; i += CONCURRENCY) {
    const chunk = clubsToFetch.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(async (club) => {
        const html = await fetchTransfermarktHtml(
          `https://www.transfermarkt.com/${club.slug}/startseite/verein/${club.tmClubId}`
        );
        return parseTransfermarktClubSquadHtml(html, club.clubId);
      })
    );
    for (const list of chunkResults) {
      clubsScraped++;
      tmPlayers.push(...list);
    }
    if (i + CONCURRENCY < clubsToFetch.length) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  return { clubsScraped, tmPlayers };
}

function getBigrams(s: string): string[] {
  const clean = s.replace(/\s+/g, '');
  if (clean.length < 2) return [clean];
  const out: string[] = [];
  for (let i = 0; i < clean.length - 1; i++) {
    out.push(clean.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);
  const counts = new Map<string, number>();
  bigramsA.forEach((bg) => counts.set(bg, (counts.get(bg) || 0) + 1));

  let intersection = 0;
  bigramsB.forEach((bg) => {
    const c = counts.get(bg) || 0;
    if (c > 0) {
      intersection++;
      counts.set(bg, c - 1);
    }
  });
  return (2 * intersection) / (bigramsA.length + bigramsB.length);
}

function matchPlayersWithTransfermarkt(
  dbPlayers: Array<{
    id: string;
    name: string;
    clubId: string;
    position: PlayerPosition;
    transfermarktId?: number;
  }>,
  tmPlayers: TransfermarktScrapedPlayer[]
): Map<string, TransfermarktScrapedPlayer> {
  const matchedByDbId = new Map<string, TransfermarktScrapedPlayer>();
  const claimedTmIds = new Set<number>();

  const normalizedTm = tmPlayers.map((tm) => {
    const normDisplay = normalizePersonName(tm.displayName);
    const normSlug = normalizePersonName(tm.slugName || '');
    const tokens = normDisplay.split(/\s+/).filter(Boolean);
    const sortedKey = [...tokens].sort().join(' ');
    const surname = tokens[tokens.length - 1] || '';
    const firstInitial = tokens[0]?.[0] || '';
    return {
      tm,
      normDisplay,
      normSlug,
      tokens,
      sortedKey,
      surname,
      firstInitial,
    };
  });

  const normalizedDb = dbPlayers.map((p) => {
    const normName = normalizePersonName(p.name);
    const tokens = normName.split(/\s+/).filter(Boolean);
    const sortedKey = [...tokens].sort().join(' ');
    const surname = tokens[tokens.length - 1] || '';
    const firstInitial = tokens[0]?.[0] || '';
    return { p, normName, tokens, sortedKey, surname, firstInitial };
  });

  const assignTier = (
    finder: (
      dbItem: (typeof normalizedDb)[number],
      availTm: typeof normalizedTm
    ) => (typeof normalizedTm)[number] | undefined
  ) => {
    for (const dbItem of normalizedDb) {
      if (matchedByDbId.has(dbItem.p.id)) continue;
      const availTm = normalizedTm.filter((t) => !claimedTmIds.has(t.tm.transfermarktId));
      const hit = finder(dbItem, availTm);
      if (hit) {
        matchedByDbId.set(dbItem.p.id, hit.tm);
        claimedTmIds.add(hit.tm.transfermarktId);
      }
    }
  };

  // Tier 1: Exact transfermarktId
  assignTier((dbItem, availTm) =>
    dbItem.p.transfermarktId
      ? availTm.find((t) => t.tm.transfermarktId === dbItem.p.transfermarktId)
      : undefined
  );

  // Tier 2: Same club + exact normalized displayName or slugName
  assignTier((dbItem, availTm) =>
    availTm.find(
      (t) =>
        t.tm.clubId === dbItem.p.clubId &&
        (t.normDisplay === dbItem.normName ||
          (t.normSlug && t.normSlug === dbItem.normName))
    )
  );

  // Tier 3: Same club + identical sorted tokens (handles reversed surname/firstname)
  assignTier((dbItem, availTm) =>
    availTm.find(
      (t) =>
        t.tm.clubId === dbItem.p.clubId &&
        dbItem.sortedKey.length > 0 &&
        t.sortedKey === dbItem.sortedKey
    )
  );

  // Tier 4: Same club + token subset match (e.g. dropped middle name: "Vladislav Petruța" vs "Vladislav Ionuț Petruța")
  assignTier((dbItem, availTm) => {
    const sameClub = availTm.filter((t) => t.tm.clubId === dbItem.p.clubId);
    const candidates = sameClub.filter((t) => {
      const shorter = dbItem.tokens.length <= t.tokens.length ? dbItem.tokens : t.tokens;
      const longer = dbItem.tokens.length <= t.tokens.length ? t.tokens : dbItem.tokens;
      if (shorter.length === 0) return false;
      if (shorter.length === 1 && shorter[0].length < 5) return false;
      return shorter.every((tok) => longer.includes(tok));
    });
    if (candidates.length === 0) return undefined;
    return candidates.find((c) => c.tm.position === dbItem.p.position) || candidates[0];
  });

  // Tier 5: Same club + unambiguous surname with matching initial/position OR high Dice similarity (>= 0.80)
  assignTier((dbItem, availTm) => {
    const sameClub = availTm.filter((t) => t.tm.clubId === dbItem.p.clubId);
    if (dbItem.surname.length >= 4) {
      const surnameHits = sameClub.filter(
        (t) =>
          t.surname === dbItem.surname &&
          (t.firstInitial === dbItem.firstInitial || t.tm.position === dbItem.p.position)
      );
      if (surnameHits.length === 1) return surnameHits[0];
    }

    let best: (typeof normalizedTm)[number] | undefined;
    let bestScore = 0;
    for (const t of sameClub) {
      let score = diceSimilarity(dbItem.normName, t.normDisplay);
      if (t.tm.position === dbItem.p.position) score += 0.03;
      if (score > bestScore && score >= 0.8) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  });

  // Tier 6: Cross-club exact normalized full name (handles recent transfers not yet reflected on one provider)
  assignTier((dbItem, availTm) => {
    if (dbItem.tokens.length < 2) return undefined;
    const hits = availTm.filter((t) => t.normDisplay === dbItem.normName);
    if (hits.length === 1) return hits[0];
    return undefined;
  });

  return matchedByDbId;
}

export async function runTransfermarktMarketValuesSync(
  firestore: FirebaseFirestore.Firestore,
  options?: {
    mockPlayers?: TransfermarktScrapedPlayer[];
    resetUnmatchedYouthTo50k?: boolean;
  }
): Promise<TransfermarktSyncReport> {
  const playersSnap = await firestore.collection('all_players').get();
  if (playersSnap.empty) {
    throw new Error(
      'Colecția all_players este goală. Rulează mai întâi importul de bază Sportmonks.'
    );
  }

  const dbPlayers: Array<{
    ref: FirebaseFirestore.DocumentReference;
    id: string;
    name: string;
    clubId: string;
    position: PlayerPosition;
    transfermarktId?: number;
    marketValue: number;
  }> = [];
  const targetClubIds = new Set<string>();

  playersSnap.forEach((docSnap) => {
    const d = docSnap.data();
    const clubId = String(d.clubId || '').trim();
    if (clubId) targetClubIds.add(clubId);
    dbPlayers.push({
      ref: docSnap.ref,
      id: docSnap.id,
      name: String(d.name || ''),
      clubId,
      position: (d.position as PlayerPosition) || 'MID',
      transfermarktId: typeof d.transfermarktId === 'number' ? d.transfermarktId : undefined,
      marketValue: Number(d.marketValue) || 50000,
    });
  });

  let clubsScraped = 0;
  let tmPlayers: TransfermarktScrapedPlayer[] = [];

  if (Array.isArray(options?.mockPlayers)) {
    tmPlayers = options.mockPlayers;
    clubsScraped = new Set(tmPlayers.map((p) => p.clubId)).size;
  } else {
    const fetched = await fetchTransfermarktSuperligaPlayers(targetClubIds);
    clubsScraped = fetched.clubsScraped;
    tmPlayers = fetched.tmPlayers;
  }

  const matchedMap = matchPlayersWithTransfermarkt(dbPlayers, tmPlayers);
  const nowIso = new Date().toISOString();
  const resetUnmatched = options?.resetUnmatchedYouthTo50k !== false;

  let matchedCount = 0;
  let unvaluedFallbackCount = 0;
  const updatedValueById = new Map<string, number>();

  const updateOps: Array<{
    ref: FirebaseFirestore.DocumentReference;
    data: Record<string, any>;
  }> = [];

  for (const p of dbPlayers) {
    const tmMatch = matchedMap.get(p.id);
    let newMarketValue = p.marketValue;
    let source = 'transfermarkt_youth_default';

    if (tmMatch) {
      matchedCount++;
      if (typeof tmMatch.marketValue === 'number' && tmMatch.marketValue > 0) {
        newMarketValue = tmMatch.marketValue;
        source = 'transfermarkt';
      } else {
        newMarketValue = 50_000;
        unvaluedFallbackCount++;
      }
    } else if (resetUnmatched) {
      newMarketValue = 50_000;
      unvaluedFallbackCount++;
    }

    updatedValueById.set(p.id, newMarketValue);
    updateOps.push({
      ref: p.ref,
      data: {
        marketValue: newMarketValue,
        previousMarketValue: newMarketValue,
        valueTrend: [newMarketValue],
        marketValueSource: source,
        ...(tmMatch ? { transfermarktId: tmMatch.transfermarktId } : {}),
        updatedAt: nowIso,
      },
    });
  }

  // Actualizăm `all_players` în batch-uri cu { merge: true }
  const CHUNK_SIZE = 400;
  for (let i = 0; i < updateOps.length; i += CHUNK_SIZE) {
    const chunk = updateOps.slice(i, i + CHUNK_SIZE);
    const batch = firestore.batch();
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }

  // Actualizăm ofertele automate de ligă (fără licitator / fără oferte secrete active) din transfer_market cu noile cote
  const [marketSnap, activeBidsSnap] = await Promise.all([
    firestore.collection('transfer_market').get(),
    firestore.collection('market_bids').select('itemId').get(),
  ]);
  const itemsWithBids = new Set<string>();
  activeBidsSnap.forEach((bDoc) => {
    const bItemId = String(bDoc.data()?.itemId || '').trim();
    if (bItemId) itemsWithBids.add(bItemId);
  });
  const marketOps: Array<{
    ref: FirebaseFirestore.DocumentReference;
    data: Record<string, any>;
  }> = [];
  marketSnap.forEach((docSnap) => {
    const m = docSnap.data();
    const pId = String(m.playerId || '');
    const nextVal = updatedValueById.get(pId);
    if (nextVal && m.isLeagueListing === true && !m.highestBidderId && !itemsWithBids.has(docSnap.id)) {
      marketOps.push({
        ref: docSnap.ref,
        data: {
          currentBid: nextVal,
          leagueBaseOffer: nextVal,
          minAskingPrice: null,
          updatedAt: nowIso,
        },
      });
    } else if (m.isLeagueListing === true && m.minAskingPrice !== null && m.minAskingPrice !== undefined) {
      marketOps.push({
        ref: docSnap.ref,
        data: {
          minAskingPrice: null,
          updatedAt: nowIso,
        },
      });
    }
  });
  for (let i = 0; i < marketOps.length; i += CHUNK_SIZE) {
    const chunk = marketOps.slice(i, i + CHUNK_SIZE);
    const batch = firestore.batch();
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }

  // Recalculăm squadValue pentru loturile existente și league_members
  const squadsSnap = await firestore.collection('squads').get();
  let updatedSquadsCount = 0;
  const squadOps: Array<{
    ref: FirebaseFirestore.DocumentReference;
    data: Record<string, any>;
  }> = [];

  squadsSnap.forEach((docSnap) => {
    const s = docSnap.data() || {};
    const slotIds = Object.values(
      s.startingSlots && typeof s.startingSlots === 'object' ? s.startingSlots : {}
    ).filter((v): v is string => typeof v === 'string' && v.length > 0);
    const benchIds = Array.isArray(s.benchPlayerIds)
      ? s.benchPlayerIds.filter((v): v is string => typeof v === 'string' && v.length > 0)
      : [];
    const uniqueIds = Array.from(new Set([...slotIds, ...benchIds]));
    if (uniqueIds.length === 0) return;

    const newSquadValue = uniqueIds.reduce(
      (sum, id) => sum + (updatedValueById.get(id) ?? 0),
      0
    );
    const uid = String(s.userId || docSnap.id);

    squadOps.push({
      ref: docSnap.ref,
      data: {
        squadValue: newSquadValue,
        updatedAt: nowIso,
      },
    });
    if (s.leagueId) {
      squadOps.push({
        ref: firestore.collection('league_members').doc(`${s.leagueId}_${uid}`),
        data: {
          squadValue: newSquadValue,
          updatedAt: nowIso,
        },
      });
    }
    updatedSquadsCount++;
  });

  for (let i = 0; i < squadOps.length; i += CHUNK_SIZE) {
    const chunk = squadOps.slice(i, i + CHUNK_SIZE);
    const batch = firestore.batch();
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
  }

  const report: TransfermarktSyncReport = {
    ok: true,
    clubsScraped,
    transfermarktPlayersFound: tmPlayers.length,
    totalPlayersInDb: dbPlayers.length,
    matchedCount,
    unvaluedFallbackCount,
    updatedSquadsCount,
    syncedAt: nowIso,
    message: `Cote Transfermarkt actualizate: ${matchedCount}/${dbPlayers.length} jucători potriviți din ${clubsScraped} cluburi (${unvaluedFallbackCount} fără cotă oficială setați la €50.000).`,
  };

  await firestore.collection('live_matches').doc('transfermarkt_sync_status').set(report);
  return report;
}

/**
 * Preia cotele de piață reale de pe Transfermarkt pentru cluburile SuperLigii României
 * și actualizează `marketValue` în `all_players`, `transfer_market` și `squads` (doar admini).
 */
export const syncTransfermarktMarketValues = onCall(
  {
    region: REGION,
    timeoutSeconds: 180,
    memory: '512MiB',
  },
  async (request): Promise<TransfermarktSyncReport> => {
    const firestore = getFirestore();
    await assertIsAdminUser(
      firestore,
      request.auth?.uid,
      'Trebuie să fii autentificat ca administrator pentru actualizarea cotelor Transfermarkt.',
      'Doar administratorii Creator OS pot actualiza cotele de transfer din Transfermarkt.'
    );

    const data = (request.data || {}) as {
      mockPlayers?: TransfermarktScrapedPlayer[];
      resetUnmatchedYouthTo50k?: boolean;
    };

    try {
      return await runTransfermarktMarketValuesSync(firestore, {
        mockPlayers: Array.isArray(data.mockPlayers) ? data.mockPlayers : undefined,
        resetUnmatchedYouthTo50k: data.resetUnmatchedYouthTo50k,
      });
    } catch (err: any) {
      logger.error('Eroare la actualizarea cotelor din Transfermarkt:', err);
      throw new HttpsError(
        'unavailable',
        `Sincronizarea Transfermarkt a eșuat: ${err?.message || 'eroare rețea'}.`
      );
    }
  }
);
