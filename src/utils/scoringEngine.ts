import { Player, PlayerPosition, MatchLiveEvent } from '../types/football';

/**
 * SISTEMUL OFICIAL DE PUNCTAJ LIVE SUPERMANAGER
 * Conform cerințelor detaliate ale utilizatorului:
 */
export const SCORING_RULES = {
  // Pase & Atac
  PASS_FORWARD: 1,             // pasa (doar pasele in terenul advers se vor calcula) +1p
  KEY_PASS: 5,                 // pasa cheie +5p
  LONG_PASS: 3,                // pasa lunga +3p
  ASSIST: 25,                  // pasa de gol +25p
  CROSS_SUCCESSFUL: 3,         // centrare reusita +3p
  CROSS_ERROR: -2,             // centrare gresita -2p
  SHOT_ON_TARGET: 10,          // sut pe poarta +10p
  GOAL: 50,                    // gol din actiune +50p
  PENALTY_GOAL: 40,            // gol din penalty +40p
  OWN_GOAL: -25,               // autogol -25p
  DRIBBLE_SUCCESS: 5,          // dribling reusit +5p
  DISPOSSESSED: -3,            // deposedat -3p
  PASS_ERROR: -1,              // pasa gresita -1p
  SHOT_MISSED: -3,             // sut ratat -3p
  BIG_CHANCE_MISSED: -25,      // ocazie mare ratata -25p
  OFFSIDE: -3,                 // surprins in ofsaid -3p
  PENALTY_WON: 15,             // penalty obtinut +15p
  PENALTY_MISSED: -30,         // penalty ratat -30p

  // Dueluri & Apărare
  TACKLE: 3,                   // deposedare +3p
  LAST_MAN_TACKLE: 10,         // deposedare ultim aparator +10p
  CLEARANCE: 1,                // degajare +1p
  SHOT_BLOCKED: 1,             // sut advers blocat +1p
  DUEL_WON: 3,                 // duel castigat +3p
  DUEL_LOST: -3,               // duel pierdut -3p
  INTERCEPTION: 3,             // interceptie +3p
  AERIAL_WON: 3,               // duel aerian castigat +3p
  AERIAL_LOST: -3,             // duel aerian pierdut -3p
  GOAL_LINE_CLEARANCE: 25,     // respingere de pe linia portii +25p
  DRIBBLED_PAST: -3,           // driblat (dribbled past) -3p
  ERROR_LEAD_TO_SHOT: -10,     // greseala care duce la sut -10p
  ERROR_LEAD_TO_GOAL: -25,     // greseala la gol -25p

  // Disciplină & Faulturi
  FOUL_COMMITTED: -3,          // fault -3p
  FOUL_DRAWN: 1,               // fault obtinut +1p
  PENALTY_CONCEDED: -15,       // penalty comis -15p
  YELLOW_CARD: -15,            // cartonas galben -15p
  RED_CARD: -50,               // cartonas rosu -50p

  // Portar
  PENALTY_SAVE: 50,            // penalty aparat +50p
  SAVE: 5,                     // parada sut din afara careului +5p
  SAVE_IN_BOX: 10,             // parada sut din careu +10p
  PUNCH: 3,                    // minge boxata +3p
  KEEPER_SWEEPER: 5,           // iesire din poarta +5p
  HIGH_CLAIM: 3,               // minge inalta prinsa +3p
  CLEAN_SHEET_GK: 30,          // poarta intacta (clean sheet portari) +30p
  CLEAN_SHEET_DEF: 15,         // poarta intacta (clean sheet fundasi) +15p

  // Meci & Prezență
  MATCH_WON: 15,               // meci castigat +15p
  MATCH_LOST: -15,             // meci pierdut -15p
  MATCH_DRAW: 0,               // meci egal 0p
  STARTER: 5,                  // titular +5p
  SUBSTITUTE_IN: 1,            // intrat de pe banca +1p
  SUBSTITUTE_OUT: -1,          // schimbat / a parasit terenul -1p
  POINTS_PER_10_MIN: 1,        // minute jucate +(1p pentru fiecare 10 min jucate)
  TEAM_GOAL_SCORED: 5,         // gol marcat de echipa +5p (in timp real cand e pe teren)
  TEAM_GOAL_CONCEDED: -5,      // gol primit de echipa -5p (in timp real cand e pe teren)
  GK_GOAL_CONCEDED: -10,       // gol primit de portar -10p (inlocuieste -5p pentru GK)
};

/**
 * Calculează punctele pentru orice acțiune din timpul meciului
 */
export function calculateEventPoints(type: MatchLiveEvent['type'], position?: PlayerPosition): number {
  switch (type) {
    // Pase & Atac
    case 'pass_forward':
      return SCORING_RULES.PASS_FORWARD;
    case 'key_pass':
      return SCORING_RULES.KEY_PASS;
    case 'long_pass':
      return SCORING_RULES.LONG_PASS;
    case 'assist':
      return SCORING_RULES.ASSIST;
    case 'cross_successful':
      return SCORING_RULES.CROSS_SUCCESSFUL;
    case 'cross_error':
      return SCORING_RULES.CROSS_ERROR;
    case 'shot_on_target':
      return SCORING_RULES.SHOT_ON_TARGET;
    case 'goal':
      return SCORING_RULES.GOAL;
    case 'penalty_goal':
      return SCORING_RULES.PENALTY_GOAL;
    case 'own_goal':
      return SCORING_RULES.OWN_GOAL;
    case 'dribble_success':
      return SCORING_RULES.DRIBBLE_SUCCESS;
    case 'pass_error':
      return SCORING_RULES.PASS_ERROR;
    case 'dispossessed':
      return SCORING_RULES.DISPOSSESSED;
    case 'offside':
      return SCORING_RULES.OFFSIDE;
    case 'shot_missed':
      return SCORING_RULES.SHOT_MISSED;
    case 'big_chance_missed':
      return SCORING_RULES.BIG_CHANCE_MISSED;
    case 'penalty_won':
      return SCORING_RULES.PENALTY_WON;
    case 'penalty_missed':
      return SCORING_RULES.PENALTY_MISSED;

    // Dueluri & Apărare
    case 'tackle':
      return SCORING_RULES.TACKLE;
    case 'last_man_tackle':
      return SCORING_RULES.LAST_MAN_TACKLE;
    case 'clearance':
      return SCORING_RULES.CLEARANCE;
    case 'shot_blocked':
      return SCORING_RULES.SHOT_BLOCKED;
    case 'duel_won':
      return SCORING_RULES.DUEL_WON;
    case 'duel_lost':
      return SCORING_RULES.DUEL_LOST;
    case 'interception':
    case 'recovery':
      return SCORING_RULES.INTERCEPTION;
    case 'aerial_won':
      return SCORING_RULES.AERIAL_WON;
    case 'aerial_lost':
      return SCORING_RULES.AERIAL_LOST;
    case 'goal_line_clearance':
      return SCORING_RULES.GOAL_LINE_CLEARANCE;
    case 'dribbled_past':
      return SCORING_RULES.DRIBBLED_PAST;
    case 'error_lead_to_shot':
      return SCORING_RULES.ERROR_LEAD_TO_SHOT;
    case 'error_lead_to_goal':
      return SCORING_RULES.ERROR_LEAD_TO_GOAL;

    // Disciplină & Faulturi
    case 'foul':
      return SCORING_RULES.FOUL_COMMITTED;
    case 'foul_drawn':
      return SCORING_RULES.FOUL_DRAWN;
    case 'penalty_conceded':
      return SCORING_RULES.PENALTY_CONCEDED;
    case 'yellow_card':
      return SCORING_RULES.YELLOW_CARD;
    case 'red_card':
      return SCORING_RULES.RED_CARD;

    // Portar
    case 'penalty_save':
      return SCORING_RULES.PENALTY_SAVE;
    case 'save':
      return SCORING_RULES.SAVE;
    case 'save_in_box':
      return SCORING_RULES.SAVE_IN_BOX;
    case 'punch':
      return SCORING_RULES.PUNCH;
    case 'keeper_sweeper':
      return SCORING_RULES.KEEPER_SWEEPER;
    case 'high_claim':
      return SCORING_RULES.HIGH_CLAIM;
    case 'clean_sheet_bonus':
      if (position === 'GK') return SCORING_RULES.CLEAN_SHEET_GK;
      if (position === 'DEF') return SCORING_RULES.CLEAN_SHEET_DEF;
      return 0;

    // Meci & Prezență
    case 'match_won':
      return SCORING_RULES.MATCH_WON;
    case 'match_lost':
      return SCORING_RULES.MATCH_LOST;
    case 'match_draw':
      return SCORING_RULES.MATCH_DRAW;
    case 'starter_bonus':
      return SCORING_RULES.STARTER;
    case 'substitute_in_bonus':
    case 'sub_in':
      return SCORING_RULES.SUBSTITUTE_IN;
    case 'sub_out':
      return SCORING_RULES.SUBSTITUTE_OUT;
    case 'minutes_bonus':
      return SCORING_RULES.POINTS_PER_10_MIN;
    case 'team_goal_scored':
      return SCORING_RULES.TEAM_GOAL_SCORED;
    case 'team_goal_conceded':
      return position === 'GK' ? SCORING_RULES.GK_GOAL_CONCEDED : SCORING_RULES.TEAM_GOAL_CONCEDED;

    default:
      return 0;
  }
}

/**
 * Ghid detaliat al regulilor de punctaj pentru interfață
 */
export interface ScoringRuleCategory {
  category: string;
  icon: string;
  rules: { label: string; points: string; type: 'pos' | 'neg' | 'neutral' }[];
}

export const LIVE_SCORING_CATEGORIES: ScoringRuleCategory[] = [
  {
    category: 'Pase & Atac',
    icon: '⚽',
    rules: [
      { label: 'Gol marcat', points: '+50p', type: 'pos' },
      { label: 'Gol din penalty', points: '+40p', type: 'pos' },
      { label: 'Pasă de gol', points: '+25p', type: 'pos' },
      { label: 'Penalty obținut', points: '+15p', type: 'pos' },
      { label: 'Șut pe poartă', points: '+10p', type: 'pos' },
      { label: 'Pasă cheie', points: '+5p', type: 'pos' },
      { label: 'Dribling reușit', points: '+5p', type: 'pos' },
      { label: 'Pasă lungă', points: '+3p', type: 'pos' },
      { label: 'Centrare reușită', points: '+3p', type: 'pos' },
      { label: 'Pasă în teren advers', points: '+1p', type: 'pos' },
      { label: 'Pasă greșită', points: '-1p', type: 'neg' },
      { label: 'Centrare greșită', points: '-2p', type: 'neg' },
      { label: 'Șut ratat', points: '-3p', type: 'neg' },
      { label: 'Deposedat de minge', points: '-3p', type: 'neg' },
      { label: 'Surprins în ofsaid', points: '-3p', type: 'neg' },
      { label: 'Ocazie mare ratată', points: '-25p', type: 'neg' },
      { label: 'Penalty ratat', points: '-30p', type: 'neg' },
    ],
  },
  {
    category: 'Dueluri & Apărare',
    icon: '🛡️',
    rules: [
      { label: 'Respingere pe linia porții', points: '+25p', type: 'pos' },
      { label: 'Deposedare ultim apărător', points: '+10p', type: 'pos' },
      { label: 'Deposedare reușită', points: '+3p', type: 'pos' },
      { label: 'Intercepție', points: '+3p', type: 'pos' },
      { label: 'Duel câștigat', points: '+3p', type: 'pos' },
      { label: 'Duel aerian câștigat', points: '+3p', type: 'pos' },
      { label: 'Degajare', points: '+1p', type: 'pos' },
      { label: 'Șut advers blocat', points: '+1p', type: 'pos' },
      { label: 'Duel pierdut', points: '-3p', type: 'neg' },
      { label: 'Duel aerian pierdut', points: '-3p', type: 'neg' },
      { label: 'Driblat de adversar', points: '-3p', type: 'neg' },
      { label: 'Greșeală care duce la șut', points: '-10p', type: 'neg' },
      { label: 'Greșeală la gol', points: '-25p', type: 'neg' },
      { label: 'Autogol', points: '-25p', type: 'neg' },
    ],
  },
  {
    category: 'Disciplină & Faulturi',
    icon: '🟨',
    rules: [
      { label: 'Fault obținut', points: '+1p', type: 'pos' },
      { label: 'Fault comis', points: '-3p', type: 'neg' },
      { label: 'Penalty comis', points: '-15p', type: 'neg' },
      { label: 'Cartonaș galben', points: '-15p', type: 'neg' },
      { label: 'Cartonaș roșu', points: '-50p', type: 'neg' },
    ],
  },
  {
    category: 'Portar',
    icon: '🧤',
    rules: [
      { label: 'Penalty apărat', points: '+50p', type: 'pos' },
      { label: 'Poartă intactă (Clean Sheet POR)', points: '+30p', type: 'pos' },
      { label: 'Paradă șut din careu', points: '+10p', type: 'pos' },
      { label: 'Paradă șut din afara careului', points: '+5p', type: 'pos' },
      { label: 'Ieșire din poartă', points: '+5p', type: 'pos' },
      { label: 'Minge înaltă prinsă', points: '+3p', type: 'pos' },
      { label: 'Minge boxată', points: '+3p', type: 'pos' },
      { label: 'Gol primit', points: '-10p', type: 'neg' },
    ],
  },
  {
    category: 'Meci & Prezență',
    icon: '⏱️',
    rules: [
      { label: 'Gol marcat de echipă', points: '+5p', type: 'pos' },
      { label: 'Meci câștigat', points: '+15p', type: 'pos' },
      { label: 'Poartă intactă (Clean Sheet FUN)', points: '+15p', type: 'pos' },
      { label: 'Titular în meci', points: '+5p', type: 'pos' },
      { label: 'Intrat de pe bancă', points: '+1p', type: 'pos' },
      { label: 'Schimbat / A părăsit terenul', points: '-1p', type: 'neg' },
      { label: 'Minute jucate (+1p / 10 min)', points: '+1p', type: 'pos' },
      { label: 'Gol primit de echipă', points: '-5p', type: 'neg' },
      { label: 'Meci pierdut', points: '-15p', type: 'neg' },
    ],
  },
];

export function formatCurrency(amount: number): string {
  const rounded = Math.round(amount || 0);
  const formatted = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `€${formatted}`;
}

export function formatFullCurrency(amount: number): string {
  const rounded = Math.round(amount || 0);
  const formatted = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `€${formatted}`;
}

export function getPositionBadge(position: PlayerPosition): { label: string; bg: string; text: string } {
  switch (position) {
    case 'GK':
      return { label: 'PORTAR', bg: 'bg-amber-500/20 border-amber-500/40', text: 'text-amber-400' };
    case 'DEF':
      return { label: 'FUNDAȘ', bg: 'bg-blue-500/20 border-blue-500/40', text: 'text-blue-400' };
    case 'MID':
      return { label: 'MIJLOCAȘ', bg: 'bg-emerald-500/20 border-emerald-500/40', text: 'text-emerald-400' };
    case 'FWD':
      return { label: 'ATACANT', bg: 'bg-rose-500/20 border-rose-500/40', text: 'text-rose-400' };
  }
}

export function calculatePlayerRating(player: Player): number {
  const pts = player.pointsMatchday;
  if (pts <= 0) return 5.5;
  if (pts < 15) return 6.2;
  if (pts < 25) return 7.4;
  if (pts < 35) return 8.3;
  if (pts < 45) return 9.1;
  return 9.8;
}

/**
 * ID sintetic intern pentru autogol extras din `match.events` (type_id === 15 / 'own').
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

/**
 * Maparea type_id Sportmonks -> Punctajele definite în sistemul Kickbase SuperManager
 * Verificat direct pe schema oficială Sportmonks Football v3
 */
export const SPORTMONKS_ACTION_POINTS: Record<number, number> = {
  // Goluri & Atac
  52: 50,      // Goal (+50p)
  111: 40,     // Penalties Scored / Gol din penalty (+40p)
  79: 25,      // Assist (+25p)
  86: 10,      // Shots On Target (+10p)
  41: -3,      // Shots Off Target (-3p)
  581: -25,    // Big Chance Missed (-25p)
  51: -3,      // Offsides (-3p)
  117: 5,      // Key Passes (+5p)
  99: 3,       // Accurate Crosses (+3p)
  [SPORTMONKS_CROSS_ERROR_TYPE_ID]: -2, // Centrare greșită (-2p, calculat din 98 - 99)
  109: 5,      // Successful Dribbles (+5p)
  123: 3,      // Long Balls Won (+3p)
  27264: 3,    // Successful Long Passes (+3p, fallback dacă 123 lipsește)
  115: 15,     // Penalties Won (+15p)
  91: -30,     // Penalty missed (-30p fallback)
  [SPORTMONKS_PENALTY_MISSED_TYPE_ID]: -30, // Penalty ratat (-30p, din events: 17)

  // Pase & Posesie
  116: 1,      // Accurate Passes (+1p)
  27269: 2,    // Passes In Final Third (+2p total; +1p suplimentar peste 116 când 116 este prezent)
  [SPORTMONKS_PASS_ERROR_TYPE_ID]: -1, // Pasă greșită (-1p, calculat din 80 - 116)
  94: -3,      // Dispossessed / Minge Pierdută (-3p)

  // Dueluri & Apărare
  100: 3,      // Interceptions (+3p)
  66: 3,       // Successful Interceptions (+3p, fallback dacă 100 lipsește)
  101: 1,      // Clearances / Degajare (+1p)
  27267: 3,    // Tackles Won (+3p)
  78: 3,       // Tackles (+3p, fallback dacă 27267 lipsește)
  583: 10,     // Last Man Tackle / Deposedare ultim apărător (+10p)
  106: 3,      // Duels Won (+3p)
  107: 3,      // Aerials Won (+3p)
  1491: -3,    // Duels Lost (-3p)
  27266: -3,   // Aerials Lost (-3p)
  110: -3,     // Dribbled Past (-3p)
  97: 1,       // Blocked Shots defensiv / Șut advers blocat (+1p)

  // Disciplină & Faulturi
  56: -3,      // Fouls Committed (-3p)
  96: 1,       // Fouls Drawn (+1p)
  84: -15,     // Yellowcards (-15p)
  83: -50,     // Redcards (-50p)
  114: -15,    // Penalties Conceded (-15p)

  // Portari
  57: 5,       // Saves total (+5p pentru cele din afara careului)
  104: 10,     // Saves inside box (+10p)
  103: 3,      // Punches / Minge boxată (+3p)
  76: 5,       // Goalkeeper Comes Out / Ieșire din poartă (+5p)
  584: 3,      // Good High Claim / Minge înaltă prinsă (+3p)
  113: 50,     // Penalties Saved (+50p)

  // Acțiuni speciale & autogol
  582: 25,     // Clearance Offline / Respingere de pe linia porții (+25p)
  48997: -10,  // Error Lead To Shot / Greșeală care duce la șut (-10p)
  571: -25,    // Error Lead To Goal / Greșeală ce a dus la gol (-25p)
  [SPORTMONKS_OWN_GOAL_TYPE_ID]: -25, // Autogol (-25p)
};

export const SPORTMONKS_ACTION_LABELS: Record<number, { label: string; icon: string }> = {
  52: { label: 'Gol marcat', icon: '⚽' },
  111: { label: 'Gol din penalty', icon: '⚽' },
  79: { label: 'Pasă de gol', icon: '🎯' },
  86: { label: 'Șut pe Poartă', icon: '🔥' },
  41: { label: 'Șut Ratat / pe Lângă', icon: '💨' },
  581: { label: 'Ocazie Mare Ratată', icon: '😱' },
  51: { label: 'Surprins în ofsaid', icon: '🚩' },
  117: { label: 'Pasă cheie', icon: '✨' },
  99: { label: 'Centrare Reușită', icon: '💫' },
  [SPORTMONKS_CROSS_ERROR_TYPE_ID]: { label: 'Centrare greșită', icon: '' },
  109: { label: 'Dribling Reușit', icon: '🕺' },
  123: { label: 'Pasă Lungă Câștigată', icon: '📡' },
  27264: { label: 'Pasă Lungă Reușită', icon: '📡' },
  27269: { label: 'Pasă în Treimea Adversă', icon: '↗️' },
  115: { label: 'Penalty obținut', icon: '🌟' },
  91: { label: 'Penalty ratat', icon: '🤦' },
  [SPORTMONKS_PENALTY_MISSED_TYPE_ID]: { label: 'Penalty ratat', icon: '🤦' },
  116: { label: 'Pasă Reușită', icon: '↗️' },
  [SPORTMONKS_PASS_ERROR_TYPE_ID]: { label: 'Pasă greșită', icon: '' },
  94: { label: 'Deposedat / Minge Pierdută', icon: '⚠️' },
  100: { label: 'Intercepție', icon: '🧱' },
  66: { label: 'Intercepție Reușită', icon: '🧱' },
  101: { label: 'Degajare', icon: '🥊' },
  582: { label: 'Respingere de pe Linia Porții', icon: '🏰' },
  27267: { label: 'Deposedare reușită', icon: '🛡️' },
  78: { label: 'Deposedare reușită', icon: '🛡️' },
  583: { label: 'Deposedare ultim apărător', icon: '🛡️' },
  106: { label: 'Duel Câștigat', icon: '💪' },
  107: { label: 'Duel Aerian Câștigat', icon: '🦘' },
  1491: { label: 'Duel Pierdut', icon: '📉' },
  27266: { label: 'Duel Aerian Pierdut', icon: '⬇️' },
  97: { label: 'Șut advers blocat', icon: '🛑' },
  110: { label: 'Driblat de Adversar', icon: '🔄' },
  104: { label: 'Paradă din Careu Portar', icon: '🧱' },
  48997: { label: 'Greșeală care duce la șut', icon: '⚠️' },
  571: { label: 'Greșeală ce a dus la Gol', icon: '💥' },
  56: { label: 'Fault Comis', icon: '🚷' },
  96: { label: 'Fault Obținut', icon: '🤕' },
  84: { label: 'Cartonaș Galben', icon: '🟨' },
  83: { label: 'Cartonaș Roșu', icon: '🟥' },
  114: { label: 'Penalty comis', icon: '⛔' },
  57: { label: 'Paradă șut din afara careului', icon: '🧤' },
  103: { label: 'Minge Boxată (Portar)', icon: '👊' },
  76: { label: 'Ieșire din poartă', icon: '🏃' },
  584: { label: 'Minge Înaltă Prinsă', icon: '👐' },
  113: { label: 'Penalty apărat', icon: '🧤' },
  [SPORTMONKS_OWN_GOAL_TYPE_ID]: { label: 'Autogol', icon: '🥅' },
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

export function calculateLivePointsFromSportmonks(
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

  // 1. Goluri din acțiune (52 - 111) + Goluri din penalty (111)
  const goals52 = counts.get(52) ?? 0;
  const penGoals111 = counts.get(111) ?? 0;
  const openPlayGoals = Math.max(0, goals52 - penGoals111);
  points += openPlayGoals * SCORING_RULES.GOAL + penGoals111 * SCORING_RULES.PENALTY_GOAL;

  // 1b. Penalty ratat (-30p): primar din events (999017), fallback 91 doar dacă 999017 lipsește
  const penMissed = counts.has(SPORTMONKS_PENALTY_MISSED_TYPE_ID)
    ? (counts.get(SPORTMONKS_PENALTY_MISSED_TYPE_ID) ?? 0)
    : (counts.get(91) ?? 0);
  points += penMissed * SCORING_RULES.PENALTY_MISSED;

  // 2. Parade portar (57 = total parade, 104 = parade din careu): fără dublă contorizare
  const saves57 = counts.get(57) ?? 0;
  const savesInsideBox104 = counts.get(104) ?? 0;
  const savesOutsideBox = Math.max(0, saves57 - savesInsideBox104);
  points += savesOutsideBox * SCORING_RULES.SAVE + savesInsideBox104 * SCORING_RULES.SAVE_IN_BOX;

  // 3. Pase (116 = pase precise, 27269 = pase în treimea adversă +2p total per pasă)
  const accurate116 = counts.get(116) ?? 0;
  const finalThird27269 = counts.get(27269) ?? 0;
  if (accurate116 > 0) {
    const regularAccurate = Math.max(0, accurate116 - finalThird27269);
    points += regularAccurate * 1 + finalThird27269 * 2;
  } else {
    points += finalThird27269 * 2;
  }

  // Pase greșite: totalPasses(80) - accuratePasses(116)
  // Notă: type_id 114 în Sportmonks v3 este PENALTIES_COMMITTED (-15p), tratat în secțiunea 6.
  const totalPasses80 = counts.get(80) ?? 0;
  if (totalPasses80 > 0 && totalPasses80 > accurate116) {
    points += (totalPasses80 - accurate116) * SCORING_RULES.PASS_ERROR;
  }

  // Centrări greșite: totalCrosses(98) - accurateCrosses(99)
  const accurateCrosses99 = counts.get(99) ?? 0;
  const totalCrosses98 = counts.get(98) ?? 0;
  if (totalCrosses98 > 0 && totalCrosses98 > accurateCrosses99) {
    points += (totalCrosses98 - accurateCrosses99) * SCORING_RULES.CROSS_ERROR;
  }

  // 4. Deduplicare aliasuri Sportmonks v3
  const tackles = counts.has(27267) ? (counts.get(27267) ?? 0) : (counts.get(78) ?? 0);
  points += tackles * SCORING_RULES.TACKLE;

  const interceptions = counts.has(100) ? (counts.get(100) ?? 0) : (counts.get(66) ?? 0);
  points += interceptions * SCORING_RULES.INTERCEPTION;

  const longPasses = counts.has(123) ? (counts.get(123) ?? 0) : (counts.get(27264) ?? 0);
  points += longPasses * SCORING_RULES.LONG_PASS;

  points += (counts.get(97) ?? 0) * SCORING_RULES.SHOT_BLOCKED;
  points += (counts.get(56) ?? 0) * SCORING_RULES.FOUL_COMMITTED;
  points += (counts.get(113) ?? 0) * SCORING_RULES.PENALTY_SAVE;

  // 5. Disciplină: roșu (83 sau al 2-lea galben 85) = -50p (fără cumulare cu galben 84)
  const redCardCount = (counts.get(83) ?? 0) + (counts.get(85) ?? 0);
  const yellowCardCount = counts.get(84) ?? 0;
  if (redCardCount > 0) {
    points += SCORING_RULES.RED_CARD * redCardCount;
  } else if (yellowCardCount > 0) {
    points += SCORING_RULES.YELLOW_CARD * yellowCardCount;
  }

  // 5. Autogol (-25p)
  points += (counts.get(SPORTMONKS_OWN_GOAL_TYPE_ID) ?? 0) * SCORING_RULES.OWN_GOAL;

  // 6. Restul acțiunilor individuale unice
  for (const [typeId, count] of counts.entries()) {
    if (SPECIAL_HANDLED_SPORTMONKS_TYPES.has(typeId)) continue;
    const pts = SPORTMONKS_ACTION_POINTS[typeId] || 0;
    if (pts !== 0 && count !== 0) {
      points += pts * count;
    }
  }

  return points;
}

export interface ContextualMatchParams {
  position?: PlayerPosition;
  minutesPlayed: number;
  isStarter: boolean;
  wasSubstitutedOut?: boolean;
  teamGoalsFor: number;
  teamGoalsAgainst: number;
  isFinished?: boolean;
  teamGoalsScoredOnPitch?: number;
  teamGoalsConcededOnPitch?: number;
}

/**
 * Calculează punctele contextuale de meci:
 * - Gol marcat de echipă (+5p) & Gol primit de echipă (-5p) - în timp real dacă jucătorul este pe teren
 * - Titular (+5p) vs Intrat de pe bancă (+1p)
 * - Schimbat / A părăsit terenul (-1p)
 * - Minute jucate (+1p la fiecare 10 min) - acordat la final
 * - Clean Sheet (+30p GK, +15p DEF dacă goluri primite = 0 și minute jucate >= 60) - acordat la final
 * - Rezultat meci (Victorie: +15p | Egal: +5p | Înfrângere: -15p) - acordat la final
 */
export function calculateContextualPoints(params: ContextualMatchParams): {
  totalContextualPoints: number;
  cleanSheetPoints: number;
  starterBonus: number;
  subOutPenalty: number;
  minutesBonus: number;
  matchResultBonus: number;
  teamScoredPoints: number;
  teamConcededPoints: number;
  teamScoredCount: number;
  teamConcededCount: number;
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
      teamScoredCount: 0,
      teamConcededCount: 0,
      breakdown: [],
    };
  }
  let totalContextualPoints = 0;
  const breakdown: string[] = [];

  // 1. Prezență: Titular (+5p) vs Intrat de pe bancă (+1p) + Schimbat (-1p)
  let starterBonus = 0;
  if (minutesPlayed > 0) {
    if (isStarter) {
      starterBonus = SCORING_RULES.STARTER; // +5p
      breakdown.push(`Titular (+${starterBonus}p)`);
    } else {
      starterBonus = SCORING_RULES.SUBSTITUTE_IN; // +1p
      breakdown.push(`Intrat de pe bancă (+${starterBonus}p)`);
    }
    totalContextualPoints += starterBonus;
  }

  let subOutPenalty = 0;
  if (minutesPlayed > 0 && params.wasSubstitutedOut === true) {
    subOutPenalty = SCORING_RULES.SUBSTITUTE_OUT; // -1p
    totalContextualPoints += subOutPenalty;
    breakdown.push(`A părăsit terenul (${subOutPenalty}p)`);
  }

  // 2. Goluri marcate (+5p) și primite (-5p) de echipă în timp real (pentru minutele când jucătorul a fost pe teren)
  const teamScoredCount = params.teamGoalsScoredOnPitch ?? (minutesPlayed > 0 ? teamGoalsFor : 0);
  const teamConcededCount = params.teamGoalsConcededOnPitch ?? (minutesPlayed > 0 ? teamGoalsAgainst : 0);

  const perConcededGoalPts =
    position === 'GK' ? SCORING_RULES.GK_GOAL_CONCEDED : SCORING_RULES.TEAM_GOAL_CONCEDED;
  const teamScoredPoints = teamScoredCount * SCORING_RULES.TEAM_GOAL_SCORED;
  const teamConcededPoints = teamConcededCount * perConcededGoalPts;

  if (teamScoredPoints > 0) {
    totalContextualPoints += teamScoredPoints;
    breakdown.push(`Gol marcat de echipă: ${teamScoredCount} × (+${SCORING_RULES.TEAM_GOAL_SCORED}p)`);
  }
  if (teamConcededPoints < 0) {
    totalContextualPoints += teamConcededPoints;
    breakdown.push(
      position === 'GK'
        ? `Gol primit: ${teamConcededCount} × (${SCORING_RULES.GK_GOAL_CONCEDED}p)`
        : `Gol primit de echipă: ${teamConcededCount} × (${SCORING_RULES.TEAM_GOAL_CONCEDED}p)`
    );
  }

  // 3, 4 & 5: Bonusurile finale de meci (se acordă EXCLUSIV după fluierul final / meci terminat FT)
  let minutesBonus = 0;
  let cleanSheetPoints = 0;
  let matchResultBonus = 0;

  if (params.isFinished) {
    // 3. Minute jucate (+1p la fiecare 10 min)
    minutesBonus = Math.floor(minutesPlayed / 10);
    if (minutesBonus > 0) {
      totalContextualPoints += minutesBonus;
      breakdown.push(`Timp pe teren: ${minutesPlayed}' (+${minutesBonus}p)`);
    }

    // 4. Clean Sheet (Poartă Intactă: +30p GK, +15p DEF dacă goluri primite = 0 și minute >= 60)
    if (teamGoalsAgainst === 0 && minutesPlayed >= 60) {
      if (position === 'GK') {
        cleanSheetPoints = SCORING_RULES.CLEAN_SHEET_GK; // +30p
        breakdown.push(`Clean Sheet Portar (+${cleanSheetPoints}p)`);
      } else if (position === 'DEF') {
        cleanSheetPoints = SCORING_RULES.CLEAN_SHEET_DEF; // +15p
        breakdown.push(`Clean Sheet Fundaș (+${cleanSheetPoints}p)`);
      }
      totalContextualPoints += cleanSheetPoints;
    }

    // 5. Rezultat meci (Victorie: +15p | Egal: 0p | Înfrângere: -15p) dacă a jucat
    if (minutesPlayed > 0) {
      if (teamGoalsFor > teamGoalsAgainst) {
        matchResultBonus = SCORING_RULES.MATCH_WON; // +15p
        breakdown.push(`Victorie Echipă (+${matchResultBonus}p)`);
      } else if (teamGoalsFor === teamGoalsAgainst) {
        matchResultBonus = SCORING_RULES.MATCH_DRAW; // 0p
        if (matchResultBonus !== 0) {
          breakdown.push(`Egal Echipă (+${matchResultBonus}p)`);
        }
      } else {
        matchResultBonus = SCORING_RULES.MATCH_LOST; // -15p
        breakdown.push(`Înfrângere Echipă (${matchResultBonus}p)`);
      }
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
    teamScoredCount,
    teamConcededCount,
    breakdown,
  };
}

