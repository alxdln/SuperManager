export type ScoringPlayerPosition = 'GK' | 'DEF' | 'MID' | 'FWD';

/**
 * ID sintetic intern pentru autogol extras din `match.events` (type_id === 15 / 'own'),
 * injectat în `details` de `buildFixturePlayerStats`.
 */
export const SPORTMONKS_OWN_GOAL_TYPE_ID = 999015;

/**
 * ID sintetic intern pentru penalty ratat extras din `match.events` (type_id === 17 MISSED_PENALTY).
 */
export const SPORTMONKS_PENALTY_MISSED_TYPE_ID = 999017;

/**
 * ID sintetic intern pentru pase greșite calculate din totalPase (80) - paseReușite (116).
 * Sportmonks v3 folosește type_id 114 pentru PENALTIES_COMMITTED (-15p).
 */
export const SPORTMONKS_PASS_ERROR_TYPE_ID = 999114;

/**
 * ID sintetic intern pentru centrări greșite calculate din totalCentrări (98) - centrăriReușite (99).
 */
export const SPORTMONKS_CROSS_ERROR_TYPE_ID = 999098;

export const SCORING_RULES = {
  PASS_FORWARD: 1,
  KEY_PASS: 5,
  LONG_PASS: 3,
  ASSIST: 25,
  CROSS_SUCCESSFUL: 3,
  CROSS_ERROR: -2,
  SHOT_ON_TARGET: 10,
  GOAL: 50,
  PENALTY_GOAL: 40,
  OWN_GOAL: -25,
  DRIBBLE_SUCCESS: 5,
  DISPOSSESSED: -3,
  PASS_ERROR: -1,
  SHOT_MISSED: -3,
  BIG_CHANCE_MISSED: -25,
  OFFSIDE: -3,
  PENALTY_WON: 15,
  PENALTY_MISSED: -30,
  PENALTY_SAVE: 50,
  TACKLE: 3,
  LAST_MAN_TACKLE: 10,
  CLEARANCE: 1,
  SHOT_BLOCKED: 1,
  DUEL_WON: 3,
  DUEL_LOST: -3,
  INTERCEPTION: 3,
  AERIAL_WON: 3,
  AERIAL_LOST: -3,
  GOAL_LINE_CLEARANCE: 25,
  DRIBBLED_PAST: -3,
  ERROR_LEAD_TO_SHOT: -10,
  ERROR_LEAD_TO_GOAL: -25,
  FOUL_COMMITTED: -3,
  FOUL_DRAWN: 1,
  PENALTY_CONCEDED: -15,
  YELLOW_CARD: -15,
  RED_CARD: -50,
  SAVE: 5,
  SAVE_IN_BOX: 10,
  PUNCH: 3,
  KEEPER_SWEEPER: 5,
  HIGH_CLAIM: 3,
  CLEAN_SHEET_GK: 30,
  CLEAN_SHEET_DEF: 15,
  MATCH_WON: 15,
  MATCH_LOST: -15,
  MATCH_DRAW: 0,
  STARTER: 5,
  SUBSTITUTE_IN: 1,
  SUBSTITUTE_OUT: -1,
  POINTS_PER_10_MIN: 1,
  TEAM_GOAL_SCORED: 5,
  TEAM_GOAL_CONCEDED: -5,
  GK_GOAL_CONCEDED: -10,
};

export const SPORTMONKS_ACTION_POINTS: Record<number, number> = {
  52: 50,
  111: 40,
  79: 25,
  86: 10,
  41: -3,
  581: -25,
  51: -3,
  117: 5,
  99: 3,
  [SPORTMONKS_CROSS_ERROR_TYPE_ID]: -2,
  109: 5,
  123: 3,
  27264: 3,
  115: 15,
  91: -30,
  [SPORTMONKS_PENALTY_MISSED_TYPE_ID]: -30,
  116: 1,
  27269: 2,
  [SPORTMONKS_PASS_ERROR_TYPE_ID]: -1,
  94: -3,
  100: 3,
  66: 3,
  101: 1,
  27267: 3,
  78: 3,
  583: 10,
  106: 3,
  107: 3,
  1491: -3,
  27266: -3,
  110: -3,
  97: 1,
  56: -3,
  96: 1,
  84: -15,
  83: -50,
  114: -15,
  57: 5,
  104: 10,
  113: 50,
  103: 3,
  76: 5,
  584: 3,
  582: 25,
  48997: -10,
  571: -25,
  [SPORTMONKS_OWN_GOAL_TYPE_ID]: -25,
};

const SPECIAL_HANDLED_SPORTMONKS_TYPES = new Set<number>([
  119,
  117172,
  52,
  111,
  80,
  98,
  57,
  104,
  116,
  27269,
  SPORTMONKS_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID,
  27267,
  78,
  100,
  66,
  123,
  27264,
  97,
  58,
  102,
  56,
  89,
  62,
  113,
  126,
  83,
  85,
  84,
  91,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_OWN_GOAL_TYPE_ID,
]);

export function extractDetailValue(item: any): number {
  if (!item) return 0;
  if (typeof item.data?.value === 'number') return item.data.value;
  if (typeof item.value === 'number') return item.value;
  if (typeof item.data?.value?.total === 'number') return item.data.value.total;
  if (typeof item.value?.total === 'number') return item.value.total;
  return 0;
}

export interface GranularActionEntry {
  minute: number;
  typeId: number;
  pts: number;
}

const EXCLUDED_GRANULAR_TYPE_IDS = new Set<number>([
  119,
  117172,
  58,
  102,
  89,
  62,
  126,
  52,
  111,
  79,
  83,
  85,
  84,
  91,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_OWN_GOAL_TYPE_ID,
]);

function extractDeduplicatedGranularActionCounts(
  details: any[]
): Map<number, { count: number; pts: number }> {
  const result = new Map<number, { count: number; pts: number }>();
  if (!Array.isArray(details) || details.length === 0) return result;

  const rawCounts = new Map<number, number>();
  for (const item of details) {
    const typeId = Number(item?.type_id);
    if (!Number.isFinite(typeId) || EXCLUDED_GRANULAR_TYPE_IDS.has(typeId)) continue;
    const val = Math.max(0, Math.round(extractDetailValue(item)));
    rawCounts.set(typeId, (rawCounts.get(typeId) ?? 0) + val);
  }

  const setCount = (typeId: number, count: number, pts: number) => {
    if (pts !== 0 && count > 0) {
      result.set(typeId, { count, pts });
    }
  };

  // 1. Parade portar (57 = total parade, 104 = parade din careu)
  const count104 = rawCounts.get(104) ?? 0;
  const count57 = Math.max(0, (rawCounts.get(57) ?? 0) - count104);
  setCount(104, count104, SCORING_RULES.SAVE_IN_BOX);
  setCount(57, count57, SCORING_RULES.SAVE);

  // 2. Pase reușite & în treimea adversă (116, 27269) + pase greșite (totalPasses 80 - accurate 116)
  const raw116 = rawCounts.get(116) ?? 0;
  const count27269 = rawCounts.get(27269) ?? 0;
  const eff116 = count27269 > 0 ? Math.max(0, raw116 - count27269) : raw116;
  setCount(116, eff116, SPORTMONKS_ACTION_POINTS[116] ?? 1);
  setCount(27269, count27269, SPORTMONKS_ACTION_POINTS[27269] ?? 2);

  const totalPasses80 = rawCounts.get(80) ?? 0;
  const errPasses = Math.max(0, totalPasses80 - raw116);
  setCount(SPORTMONKS_PASS_ERROR_TYPE_ID, errPasses, SCORING_RULES.PASS_ERROR);

  // 2b. Centrări reușite (99) & centrări greșite (totalCrosses 98 - accurateCrosses 99)
  const count99 = rawCounts.get(99) ?? 0;
  const totalCrosses98 = rawCounts.get(98) ?? 0;
  const errCrosses = Math.max(0, totalCrosses98 - count99);
  setCount(99, count99, SCORING_RULES.CROSS_SUCCESSFUL);
  setCount(SPORTMONKS_CROSS_ERROR_TYPE_ID, errCrosses, SCORING_RULES.CROSS_ERROR);

  // 3. Deduplicare aliasuri Sportmonks v3 (78 ignorat dacă există 27267; 66 dacă există 100; 27264 dacă există 123)
  if (rawCounts.has(27267)) {
    setCount(27267, rawCounts.get(27267) ?? 0, SCORING_RULES.TACKLE);
  } else {
    setCount(78, rawCounts.get(78) ?? 0, SCORING_RULES.TACKLE);
  }

  if (rawCounts.has(100)) {
    setCount(100, rawCounts.get(100) ?? 0, SCORING_RULES.INTERCEPTION);
  } else {
    setCount(66, rawCounts.get(66) ?? 0, SCORING_RULES.INTERCEPTION);
  }

  if (rawCounts.has(123)) {
    setCount(123, rawCounts.get(123) ?? 0, SCORING_RULES.LONG_PASS);
  } else {
    setCount(27264, rawCounts.get(27264) ?? 0, SCORING_RULES.LONG_PASS);
  }

  // 4. ID-uri unice explicite gestionate special în motorul de scor
  setCount(97, rawCounts.get(97) ?? 0, SCORING_RULES.SHOT_BLOCKED);
  setCount(56, rawCounts.get(56) ?? 0, SCORING_RULES.FOUL_COMMITTED);
  setCount(113, rawCounts.get(113) ?? 0, SCORING_RULES.PENALTY_SAVE);

  // 5. Restul acțiunilor individuale unice
  for (const [typeId, count] of rawCounts.entries()) {
    if (SPECIAL_HANDLED_SPORTMONKS_TYPES.has(typeId)) continue;
    const pts = SPORTMONKS_ACTION_POINTS[typeId] || 0;
    setCount(typeId, count, pts);
  }

  return result;
}

export function computeUpdatedActionTimeline(
  prevDetails: any[],
  nextDetails: any[],
  prevTimeline: GranularActionEntry[],
  currentMinute: number
): GranularActionEntry[] {
  const safeMinute = Math.max(1, Math.round(Number(currentMinute) || 1));
  const timeline: GranularActionEntry[] = Array.isArray(prevTimeline)
    ? prevTimeline.map((entry) => ({
        minute: Math.max(1, Math.round(Number(entry.minute) || 1)),
        typeId: Number(entry.typeId),
        pts: Number(entry.pts) || 0,
      }))
    : [];

  const isFirstRun =
    timeline.length === 0 && (!Array.isArray(prevDetails) || prevDetails.length === 0);
  const prevMap = isFirstRun
    ? new Map<number, { count: number; pts: number }>()
    : extractDeduplicatedGranularActionCounts(prevDetails);
  const nextMap = extractDeduplicatedGranularActionCounts(
    Array.isArray(nextDetails) ? nextDetails : []
  );

  const allTypeIds = new Set<number>([
    ...prevMap.keys(),
    ...nextMap.keys(),
    ...timeline.map((e) => e.typeId),
  ]);

  for (const typeId of allTypeIds) {
    const prevCount = prevMap.get(typeId)?.count ?? 0;
    const nextEntry = nextMap.get(typeId);
    const nextCount = nextEntry?.count ?? 0;
    const pts =
      nextEntry?.pts ?? prevMap.get(typeId)?.pts ?? (SPORTMONKS_ACTION_POINTS[typeId] || 0);
    if (pts === 0) continue;

    const delta = nextCount - prevCount;
    if (delta > 0) {
      for (let i = 0; i < delta; i++) {
        timeline.push({ minute: safeMinute, typeId, pts });
      }
    } else if (delta < 0) {
      let toRemove = Math.abs(delta);
      for (let idx = timeline.length - 1; idx >= 0 && toRemove > 0; idx--) {
        if (timeline[idx].typeId === typeId) {
          timeline.splice(idx, 1);
          toRemove--;
        }
      }
    }
  }

  return timeline;
}

export function calculateLivePointsFromSportmonksServer(
  details: Array<{ type_id: number; data?: { value?: any }; value?: any }>
): number {
  if (!Array.isArray(details)) return 0;

  const counts = new Map<number, number>();
  for (const item of details) {
    const typeId = Number(item?.type_id);
    if (!Number.isFinite(typeId) || typeId === 119 || typeId === 117172) continue;
    const val = extractDetailValue(item);
    counts.set(typeId, (counts.get(typeId) ?? 0) + val);
  }

  let points = 0;

  // 1. Goluri din actiune (52 - 111) + Goluri din penalty (111)
  const goals52 = counts.get(52) ?? 0;
  const penGoals111 = counts.get(111) ?? 0;
  const openPlayGoals = Math.max(0, goals52 - penGoals111);
  points += openPlayGoals * SCORING_RULES.GOAL + penGoals111 * SCORING_RULES.PENALTY_GOAL;

  // 1b. Penalty ratat (-30p): primar din events (999017), fallback 91 doar daca 999017 lipseste
  const penMissed = counts.has(SPORTMONKS_PENALTY_MISSED_TYPE_ID)
    ? (counts.get(SPORTMONKS_PENALTY_MISSED_TYPE_ID) ?? 0)
    : (counts.get(91) ?? 0);
  points += penMissed * SCORING_RULES.PENALTY_MISSED;

  // 2. Parade portar (57 = total parade, 104 = parade din careu): fara dubla contorizare
  const saves57 = counts.get(57) ?? 0;
  const savesInsideBox104 = counts.get(104) ?? 0;
  const savesOutsideBox = Math.max(0, saves57 - savesInsideBox104);
  points += savesOutsideBox * SCORING_RULES.SAVE + savesInsideBox104 * SCORING_RULES.SAVE_IN_BOX;

  // 3. Pase (116 = pase precise, 27269 = pase in treimea adversa +2p total per pasa)
  const accurate116 = counts.get(116) ?? 0;
  const finalThird27269 = counts.get(27269) ?? 0;
  if (accurate116 > 0) {
    const regularAccurate = Math.max(0, accurate116 - finalThird27269);
    points += regularAccurate * 1 + finalThird27269 * 2;
  } else {
    points += finalThird27269 * 2;
  }

  // Pase gresite: totalPasses(80) - accuratePasses(116)
  // Nota: type_id 114 in Sportmonks v3 este PENALTIES_COMMITTED (-15p), tratat in sectiunea 6.
  const totalPasses80 = counts.get(80) ?? 0;
  if (totalPasses80 > 0 && totalPasses80 > accurate116) {
    points += (totalPasses80 - accurate116) * SCORING_RULES.PASS_ERROR;
  }

  // Centrari gresite: totalCrosses(98) - accurateCrosses(99)
  const accurateCrosses99 = counts.get(99) ?? 0;
  const totalCrosses98 = counts.get(98) ?? 0;
  if (totalCrosses98 > 0 && totalCrosses98 > accurateCrosses99) {
    points += (totalCrosses98 - accurateCrosses99) * SCORING_RULES.CROSS_ERROR;
  }

  // 4. Deduplicare aliasuri Sportmonks v3
  // Deposedari: prefera 27267 (Tackles Won), fallback 78 doar daca 27267 lipseste
  const tackles = counts.has(27267) ? (counts.get(27267) ?? 0) : (counts.get(78) ?? 0);
  points += tackles * SCORING_RULES.TACKLE;

  // Interceptii: prefera 100 (Interceptions), fallback 66 doar daca 100 lipseste
  const interceptions = counts.has(100) ? (counts.get(100) ?? 0) : (counts.get(66) ?? 0);
  points += interceptions * SCORING_RULES.INTERCEPTION;

  // Pase lungi: 62 eliminat; prefera 123 (Long Balls Won), fallback 27264 doar daca 123 lipseste
  const longPasses = counts.has(123) ? (counts.get(123) ?? 0) : (counts.get(27264) ?? 0);
  points += longPasses * SCORING_RULES.LONG_PASS;

  // Suturi blocate defensiv: exclusiv 97 (58 si 102 eliminate)
  points += (counts.get(97) ?? 0) * SCORING_RULES.SHOT_BLOCKED;

  // Faulturi comise: exclusiv 56 (89 eliminat)
  points += (counts.get(56) ?? 0) * SCORING_RULES.FOUL_COMMITTED;

  // Penalty aparat: exclusiv 113 (126 eliminat) -> +50p
  points += (counts.get(113) ?? 0) * SCORING_RULES.PENALTY_SAVE;

  // 5. Cartonas galben / rosu: rosu (83 sau al 2-lea galben 85) = -50p, fara cumulare cu galben 84
  const redCardCount = (counts.get(83) ?? 0) + (counts.get(85) ?? 0);
  const yellowCardCount = counts.get(84) ?? 0;
  if (redCardCount > 0) {
    points += SCORING_RULES.RED_CARD * redCardCount;
  } else if (yellowCardCount > 0) {
    points += SCORING_RULES.YELLOW_CARD * yellowCardCount;
  }

  // 5. Autogol (-25p)
  points += (counts.get(SPORTMONKS_OWN_GOAL_TYPE_ID) ?? 0) * SCORING_RULES.OWN_GOAL;

  // 6. Restul actiunilor individuale unice
  for (const [typeId, count] of counts.entries()) {
    if (SPECIAL_HANDLED_SPORTMONKS_TYPES.has(typeId)) continue;
    const pts = SPORTMONKS_ACTION_POINTS[typeId] || 0;
    if (pts !== 0 && count !== 0) {
      points += pts * count;
    }
  }

  return points;
}

export function calculateContextualPointsServer(params: {
  position?: ScoringPlayerPosition;
  minutesPlayed: number;
  isStarter: boolean;
  wasSubstitutedOut?: boolean;
  teamGoalsFor: number;
  teamGoalsAgainst: number;
  isFinished?: boolean;
  teamGoalsScoredOnPitch?: number;
  teamGoalsConcededOnPitch?: number;
}): {
  totalContextualPoints: number;
  cleanSheetPoints: number;
  starterBonus: number;
  subOutPenalty: number;
  minutesBonus: number;
  matchResultBonus: number;
  teamScoredPoints: number;
  teamConcededPoints: number;
  breakdown: string[];
} {
  const { position, minutesPlayed, isStarter, teamGoalsFor, teamGoalsAgainst } = params;
  if (!minutesPlayed || minutesPlayed <= 0) {
    return {
      totalContextualPoints: 0,
      cleanSheetPoints: 0,
      starterBonus: 0,
      subOutPenalty: 0,
      minutesBonus: 0,
      matchResultBonus: 0,
      teamScoredPoints: 0,
      teamConcededPoints: 0,
      breakdown: [],
    };
  }
  let totalContextualPoints = 0;
  const breakdown: string[] = [];

  let starterBonus = 0;
  if (minutesPlayed > 0) {
    starterBonus = isStarter ? SCORING_RULES.STARTER : SCORING_RULES.SUBSTITUTE_IN;
    totalContextualPoints += starterBonus;
    breakdown.push(
      isStarter ? `Titular (+${starterBonus}p)` : `Intrat de pe bancă (+${starterBonus}p)`
    );
  }

  let subOutPenalty = 0;
  if (minutesPlayed > 0 && params.wasSubstitutedOut === true) {
    subOutPenalty = SCORING_RULES.SUBSTITUTE_OUT;
    totalContextualPoints += subOutPenalty;
    breakdown.push(`A părăsit terenul (${subOutPenalty}p)`);
  }

  const teamScoredCount = params.teamGoalsScoredOnPitch ?? (minutesPlayed > 0 ? teamGoalsFor : 0);
  const teamConcededCount = params.teamGoalsConcededOnPitch ?? (minutesPlayed > 0 ? teamGoalsAgainst : 0);

  const perConcededGoalPts =
    position === 'GK' ? SCORING_RULES.GK_GOAL_CONCEDED : SCORING_RULES.TEAM_GOAL_CONCEDED;
  const teamScoredPoints = teamScoredCount * SCORING_RULES.TEAM_GOAL_SCORED;
  const teamConcededPoints = teamConcededCount * perConcededGoalPts;

  if (teamScoredPoints > 0) totalContextualPoints += teamScoredPoints;
  if (teamConcededPoints < 0) totalContextualPoints += teamConcededPoints;

  let minutesBonus = 0;
  let cleanSheetPoints = 0;
  let matchResultBonus = 0;

  if (params.isFinished) {
    minutesBonus = Math.floor(minutesPlayed / 10);
    if (minutesBonus > 0) totalContextualPoints += minutesBonus;

    if (teamGoalsAgainst === 0 && minutesPlayed >= 60) {
      if (position === 'GK') cleanSheetPoints = SCORING_RULES.CLEAN_SHEET_GK;
      else if (position === 'DEF') cleanSheetPoints = SCORING_RULES.CLEAN_SHEET_DEF;
      totalContextualPoints += cleanSheetPoints;
    }

    if (minutesPlayed > 0) {
      if (teamGoalsFor > teamGoalsAgainst) matchResultBonus = SCORING_RULES.MATCH_WON;
      else if (teamGoalsFor === teamGoalsAgainst) matchResultBonus = SCORING_RULES.MATCH_DRAW;
      else matchResultBonus = SCORING_RULES.MATCH_LOST;
      totalContextualPoints += matchResultBonus;
    }
  }

  return {
    totalContextualPoints,
    cleanSheetPoints,
    starterBonus,
    subOutPenalty,
    minutesBonus,
    matchResultBonus,
    teamScoredPoints,
    teamConcededPoints,
    breakdown,
  };
}

export function computeTeamGoalsOnPitch(
  matchEvents: any[],
  playerTeamId: number | string | null | undefined,
  isStarter: boolean,
  subInMinute: number | null,
  subOutMinute: number | null,
  fallbackGoalsFor: number,
  fallbackGoalsAgainst: number
): { scoredOnPitch: number; concededOnPitch: number } {
  const safeGoalsFor = Math.max(0, Number(fallbackGoalsFor) || 0);
  const safeGoalsAgainst = Math.max(0, Number(fallbackGoalsAgainst) || 0);
  const hasSubOut = typeof subOutMinute === 'number' && subOutMinute > 0;

  // Un titular care NU a fost schimbat a fost pe teren tot meciul:
  // primește întotdeauna scorul real al echipei chiar dacă un eveniment din `events` lipsește.
  if (isStarter && !hasSubOut) {
    return {
      scoredOnPitch: safeGoalsFor,
      concededOnPitch: safeGoalsAgainst,
    };
  }

  const onPitchStart = isStarter
    ? 1
    : typeof subInMinute === 'number' && subInMinute > 0
    ? subInMinute
    : null;
  const onPitchEnd = hasSubOut ? subOutMinute! : 999;

  const eventsList = Array.isArray(matchEvents) ? matchEvents : [];
  const goalEvents = eventsList.filter((ev) => {
    const tid = Number(ev?.type_id);
    const evCode = String(
      ev?.type?.code || ev?.type_code || ev?.type?.developer_name || ev?.type?.name || ''
    ).toLowerCase();
    if (tid === 17 || evCode.includes('miss')) return false;
    return tid === 14 || tid === 15 || tid === 16 || evCode.includes('goal');
  });

  const hasTeamId =
    playerTeamId !== null && playerTeamId !== undefined && String(playerTeamId).trim() !== '';
  const totalGoals = safeGoalsFor + safeGoalsAgainst;

  if (hasTeamId && (goalEvents.length > 0 || totalGoals === 0)) {
    if (!isStarter && onPitchStart === null) {
      return { scoredOnPitch: 0, concededOnPitch: 0 };
    }
    const effectiveStart = onPitchStart ?? 1;
    let scoredOnPitch = 0;
    let concededOnPitch = 0;
    for (const ev of goalEvents) {
      const goalMin = Number(ev?.minute) || 1;
      if (goalMin < effectiveStart || goalMin > onPitchEnd) continue;
      const tid = Number(ev?.type_id);
      const evCode = String(
        ev?.type?.code || ev?.type_code || ev?.type?.developer_name || ev?.type?.name || ''
      ).toLowerCase();
      const isOwnGoal = tid === 15 || evCode.includes('own');
      const byMyTeam = String(ev?.participant_id) === String(playerTeamId);
      if ((byMyTeam && !isOwnGoal) || (!byMyTeam && isOwnGoal)) {
        scoredOnPitch += 1;
      } else {
        concededOnPitch += 1;
      }
    }
    return { scoredOnPitch, concededOnPitch };
  }

  if (totalGoals === 0) {
    return { scoredOnPitch: 0, concededOnPitch: 0 };
  }

  if (isStarter) {
    return {
      scoredOnPitch: safeGoalsFor,
      concededOnPitch: safeGoalsAgainst,
    };
  }

  if (subInMinute !== null) {
    return { scoredOnPitch: 0, concededOnPitch: 0 };
  }

  return {
    scoredOnPitch: safeGoalsFor,
    concededOnPitch: safeGoalsAgainst,
  };
}

function getBucharestOffsetMs(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Bucharest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  let hour = get('hour');
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    hour,
    get('minute'),
    get('second')
  );
  return asUtc - utcMs;
}

export interface RoundWindowFilterOptions {
  roundEndMs?: number | null;
  nextRoundFirstKickoffMs?: number | null;
}

const RESCHEDULE_AFTER_ROUND_END_GRACE_MS = 48 * 60 * 60 * 1000;
const RESCHEDULE_AFTER_FIRST_MATCH_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Filtrează meciurile care aparțin efectiv ferestrei etapei curente, excluzând:
 * - meciurile amânate/anulate explicit (`isPostponed` / `_isCancelledOrPostponed`);
 * - meciurile neîncepute (`!isFinished && !isLive`) reprogramate în afara etapei
 *   (după startul etapei următoare, > 48h după `ending_at`, sau > 7 zile după primul meci din etapă).
 */
export function filterInWindowRoundFixtures<
  T extends {
    isFinished?: boolean;
    isLive?: boolean;
    isPostponed?: boolean;
    _isCancelledOrPostponed?: boolean;
    kickoffTimestamp?: number;
  }
>(fixtures: T[], options?: RoundWindowFilterOptions): T[] {
  if (!Array.isArray(fixtures) || fixtures.length === 0) return [];

  const nonPostponed = fixtures.filter(
    (f) => f && !f._isCancelledOrPostponed && !f.isPostponed
  );
  if (nonPostponed.length === 0) return [];

  const validKickoffs = nonPostponed
    .map((f) => Number(f.kickoffTimestamp) || 0)
    .filter((ts) => ts > 0);
  const earliestKickoffMs = validKickoffs.length > 0 ? Math.min(...validKickoffs) : 0;

  const roundEndMs =
    typeof options?.roundEndMs === 'number' &&
    Number.isFinite(options.roundEndMs) &&
    options.roundEndMs > 0
      ? options.roundEndMs
      : null;
  const nextRoundFirstKickoffMs =
    typeof options?.nextRoundFirstKickoffMs === 'number' &&
    Number.isFinite(options.nextRoundFirstKickoffMs) &&
    options.nextRoundFirstKickoffMs > 0
      ? options.nextRoundFirstKickoffMs
      : null;

  return nonPostponed.filter((f) => {
    if (f.isFinished || f.isLive) return true;
    const ts = Number(f.kickoffTimestamp) || 0;
    if (ts <= 0) return true;

    if (nextRoundFirstKickoffMs !== null && ts >= nextRoundFirstKickoffMs) {
      return false;
    }
    if (roundEndMs !== null && ts > roundEndMs + RESCHEDULE_AFTER_ROUND_END_GRACE_MS) {
      return false;
    }
    if (earliestKickoffMs > 0 && ts > earliestKickoffMs + RESCHEDULE_AFTER_FIRST_MATCH_MS) {
      return false;
    }
    return true;
  });
}

/**
 * Calculează timestamp-ul exact al orei `05:00:00 Europe/Bucharest` din ziua calendaristică
 * următoare ultimului meci eligibil (ne-amânat și ne-reprogramat) al etapei (EET +02:00 / EEST +03:00).
 */
export function getRoundCloseTimestampMs(
  fixtures: Array<{
    isFinished?: boolean;
    isLive?: boolean;
    _isCancelledOrPostponed?: boolean;
    isPostponed?: boolean;
    kickoffTimestamp?: number;
  }>,
  options?: RoundWindowFilterOptions
): number | null {
  const activeFixtures = filterInWindowRoundFixtures(fixtures, options);
  if (activeFixtures.length === 0) return null;

  const lastKickoffMs = Math.max(
    ...activeFixtures.map((f) => Number(f?.kickoffTimestamp) || 0)
  );
  if (lastKickoffMs <= 0) return null;

  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Bucharest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(lastKickoffMs));
  const [year, month, day] = dateStr.split('-').map(Number);
  if (!year || !month || !day) return null;

  const targetLocalAsUtc = Date.UTC(year, month - 1, day + 1, 5, 0, 0);
  let estimate = targetLocalAsUtc - getBucharestOffsetMs(targetLocalAsUtc - 2 * 60 * 60 * 1000);
  estimate = targetLocalAsUtc - getBucharestOffsetMs(estimate);
  return estimate;
}

export function shouldKeepRoundActive(
  fixtures: Array<{
    isFinished?: boolean;
    isLive?: boolean;
    _isCancelledOrPostponed?: boolean;
    isPostponed?: boolean;
    kickoffTimestamp?: number;
  }>,
  nowMs: number = Date.now(),
  options?: RoundWindowFilterOptions
): boolean {
  const activeFixtures = filterInWindowRoundFixtures(fixtures, options);
  if (activeFixtures.length === 0) return false;
  if (activeFixtures.some((f) => Boolean(f?.isLive))) return true;
  if (activeFixtures.some((f) => !f?.isFinished)) return true;

  const closeAtMs = getRoundCloseTimestampMs(activeFixtures, options);
  if (closeAtMs !== null && nowMs < closeAtMs) {
    return true;
  }

  return false;
}

export interface SportmonksRoundLike {
  id?: any;
  name?: any;
  is_current?: boolean;
  finished?: boolean;
  starting_at?: string;
  ending_at?: string;
}

export function parseRoundDateMs(raw: unknown, endOfDayIfDateOnly = false): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const iso = endOfDayIfDateOnly ? `${trimmed}T23:59:59Z` : `${trimmed}T00:00:00Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }
  const normalized =
    trimmed.includes(' ') && !trimmed.includes('T') ? `${trimmed.replace(' ', 'T')}Z` : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

const ROUND_CALENDAR_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * Selectează runda candidată curentă din Sportmonks cu protecție anti-regresie:
 * 1) `is_current === true`
 * 2) fereastra calendaristică `[starting_at - 24h, ending_at + 24h]` ce conține `nowMs`
 * 3) ultima rundă începută (`startMs <= nowMs`), altfel prima rundă viitoare (`startMs > nowMs`)
 * 4) fallback: prima rundă cu `!finished` sau ultima rundă din listă.
 */
export function selectCandidateRound<T extends SportmonksRoundLike>(
  sortedRounds: T[],
  nowMs: number = Date.now(),
  minRoundNumber?: number | null
): T | null {
  if (!Array.isArray(sortedRounds) || sortedRounds.length === 0) {
    return null;
  }

  const getRoundNum = (r: T) => parseInt(String(r?.name || ''), 10) || 0;
  const hasMinRound =
    typeof minRoundNumber === 'number' &&
    Number.isFinite(minRoundNumber) &&
    minRoundNumber > 0;
  const filteredRounds = hasMinRound
    ? sortedRounds.filter((r) => getRoundNum(r) >= (minRoundNumber as number))
    : sortedRounds;
  const eligibleRounds = filteredRounds.length > 0 ? filteredRounds : sortedRounds;

  // 1. Rundă marcată oficial is_current
  const currentFlagRound = eligibleRounds.find((r) => Boolean(r?.is_current) === true);
  if (currentFlagRound) {
    return currentFlagRound;
  }

  // 2. Fereastră calendaristică activă pentru nowMs
  const windowRound = eligibleRounds.find((r) => {
    const startMs = parseRoundDateMs(r?.starting_at, false) ?? 0;
    const endMs = parseRoundDateMs(r?.ending_at, true) ?? 0;
    return (
      startMs > 0 &&
      nowMs >= startMs - ROUND_CALENDAR_MARGIN_MS &&
      (endMs === 0 || nowMs <= endMs + ROUND_CALENDAR_MARGIN_MS)
    );
  });
  if (windowRound) {
    return windowRound;
  }

  // 3. Ultima rundă începută deja, altfel prima rundă viitoare
  const startedRounds = eligibleRounds.filter((r) => {
    const startMs = parseRoundDateMs(r?.starting_at, false) ?? 0;
    return startMs > 0 && startMs <= nowMs;
  });
  if (startedRounds.length > 0) {
    return startedRounds[startedRounds.length - 1];
  }

  const futureRound = eligibleRounds.find((r) => {
    const startMs = parseRoundDateMs(r?.starting_at, false) ?? 0;
    return startMs > nowMs;
  });
  if (futureRound) {
    return futureRound;
  }

  // 4. Fallback final
  return eligibleRounds.find((r) => !r?.finished) || eligibleRounds[eligibleRounds.length - 1] || null;
}
