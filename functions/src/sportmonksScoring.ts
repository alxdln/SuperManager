export type ScoringPlayerPosition = 'GK' | 'DEF' | 'MID' | 'FWD';

/**
 * ID sintetic intern pentru autogol extras din `match.events` (type_id === 15 / 'own'),
 * injectat în `details` de `buildFixturePlayerStats`.
 */
export const SPORTMONKS_OWN_GOAL_TYPE_ID = 999015;

export const SCORING_RULES = {
  PASS_FORWARD: 1,
  KEY_PASS: 5,
  LONG_PASS: 3,
  ASSIST: 25,
  CROSS_SUCCESSFUL: 3,
  SHOT_ON_TARGET: 10,
  GOAL: 50,
  OWN_GOAL: -25,
  DRIBBLE_SUCCESS: 5,
  DISPOSSESSED: -3,
  PASS_ERROR: -1,
  SHOT_MISSED: -3,
  BIG_CHANCE_MISSED: -25,
  PENALTY_WON: 25,
  PENALTY_MISSED: -30,
  TACKLE: 3,
  CLEARANCE: 3,
  SHOT_BLOCKED: 3,
  DUEL_WON: 3,
  DUEL_LOST: -3,
  INTERCEPTION: 3,
  AERIAL_WON: 3,
  AERIAL_LOST: -1,
  GOAL_LINE_CLEARANCE: 25,
  DRIBBLED_PAST: -3,
  ERROR_LEAD_TO_GOAL: -25,
  FOUL_COMMITTED: -3,
  FOUL_DRAWN: 1,
  PENALTY_CONCEDED: -25,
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
  MATCH_DRAW: 5,
  STARTER: 5,
  SUBSTITUTE_IN: 3,
  POINTS_PER_10_MIN: 1,
  TEAM_GOAL_SCORED: 5,
  TEAM_GOAL_CONCEDED: -5,
};

export const SPORTMONKS_ACTION_POINTS: Record<number, number> = {
  52: 50,
  79: 25,
  86: 10,
  41: -3,
  581: -25,
  117: 5,
  99: 3,
  109: 5,
  123: 3,
  27264: 3,
  85: 25,
  91: -30,
  116: 1,
  27269: 2,
  114: -1,
  94: -3,
  100: 3,
  66: 3,
  101: 3,
  27267: 3,
  78: 3,
  583: 3,
  106: 3,
  107: 3,
  1491: -3,
  27266: -1,
  110: -3,
  97: 3,
  56: -3,
  96: 1,
  84: -15,
  83: -50,
  82: -25,
  57: 5,
  104: 10,
  113: 25,
  103: 3,
  76: 5,
  584: 3,
  582: 25,
  571: -25,
  [SPORTMONKS_OWN_GOAL_TYPE_ID]: -25,
};

const SPECIAL_HANDLED_SPORTMONKS_TYPES = new Set<number>([
  119,
  117172,
  80,
  57,
  104,
  116,
  27269,
  114,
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
  84,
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

  // 1. Parade portar (57 = total parade, 104 = parade din careu): fara dubla contorizare
  const saves57 = counts.get(57) ?? 0;
  const savesInsideBox104 = counts.get(104) ?? 0;
  const savesOutsideBox = Math.max(0, saves57 - savesInsideBox104);
  points += savesOutsideBox * SCORING_RULES.SAVE + savesInsideBox104 * SCORING_RULES.SAVE_IN_BOX;

  // 2. Pase (116 = pase precise, 27269 = pase in treimea adversa +2p total per pasa)
  const accurate116 = counts.get(116) ?? 0;
  const finalThird27269 = counts.get(27269) ?? 0;
  if (accurate116 > 0) {
    const regularAccurate = Math.max(0, accurate116 - finalThird27269);
    points += regularAccurate * 1 + finalThird27269 * 2;
  } else {
    points += finalThird27269 * 2;
  }

  // Pase gresite: explicit 114, sau fallback totalPasses(80) - accuratePasses(116)
  const totalPasses80 = counts.get(80) ?? 0;
  if (counts.has(114)) {
    points += (counts.get(114) ?? 0) * (SPORTMONKS_ACTION_POINTS[114] ?? -1);
  } else if (totalPasses80 > 0 && totalPasses80 > accurate116) {
    points += (totalPasses80 - accurate116) * (SPORTMONKS_ACTION_POINTS[114] ?? -1);
  }

  // 3. Deduplicare aliasuri Sportmonks v3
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

  // Penalty aparat: exclusiv 113 (126 eliminat)
  points += (counts.get(113) ?? 0) * 25;

  // 4. Cartonas galben / rosu: rosu = -50p, fara cumulare cu galben
  const redCardCount = counts.get(83) ?? 0;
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
