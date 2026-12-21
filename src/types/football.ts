export type PlayerPosition = 'GK' | 'DEF' | 'MID' | 'FWD';

export interface Club {
  id: string;
  name: string;
  shortName: string;
  city: string;
  logoColor: string;
  secondaryColor: string;
  badgeText?: string;
  stadium: string;
  logoUrl?: string;
  isActive?: boolean;
}

export interface PlayerStats {
  matches: number;
  goals: number;
  assists: number;
  shotsOnTarget: number;
  shotsMissed: number;
  passesCompleted: number;
  keyPasses: number;
  crossesCompleted: number;
  tacklesWon: number;
  recoveries: number;
  dribblesCompleted: number;
  ballsLost: number;
  foulsCommitted: number;
  foulsDrawn: number;
  yellowCards: number;
  redCards: number;
  cleanSheets: number;
  penaltySaves: number;
  goalsConceded: number;
}

export interface MatchHistoryItem {
  matchday: number;
  opponentClubId: string;
  result: string;
  minutesPlayed: number;
  points: number;
  goals: number;
  assists: number;
  ownGoals?: number;
  rating: number;
  eventsSummary?: string;
}

export interface PlayerMatchSummary {
  fixtureId: number | string;
  gameweek: number;
  opponentClubId: string;
  points: number;
  minutesPlayed: number;
  date: string;
  result?: string; // 'W' | 'D' | 'L'
}

export interface PlayerLastMatchDetails {
  fixtureId: number | string;
  gameweek: number;
  opponentClubId: string;
  points: number;
  minutesPlayed: number;
  contextualPoints: {
    cleanSheet: number;
    starter: number;
    minutes: number;
    result: number;
  };
  detailedStats?: Record<string, number> & { ownGoals?: number };
  breakdownPoints: Record<string, number>;
  finalizedAt: string;
  events?: Array<{ minute: number; description: string; points: number }>;
}

export interface Player {
  id: string; // ID intern (ex: "fcsb_d_olaru")
  sportmonksId?: number; // ID oficial Sportmonks
  transfermarktId?: number; // ID oficial Transfermarkt
  name: string; // 1. Nume Complet
  clubId: string; // 2. Club
  position: PlayerPosition; // 3. Poziție
  nationality: string; // 4. Naționalitate
  avatar: string; // 5. Avatar / Poză
  marketValue: number; // 6. Cotă Transfermarkt (EUR)
  pointsTotal: number; // Punctaj Fantasy Total

  // Câmpuri de runtime fantasy engine
  pointsMatchday: number;
  previousMarketValue: number;
  valueTrend: number[];
  stats: PlayerStats;
  matchHistory: MatchHistoryItem[];

  // Arhivă compactă & detalii granulare ultimul meci
  lastMatchDetails?: PlayerLastMatchDetails | null;
  totalSeasonPoints?: number;
  matchesPlayed?: number;
  lastMatchPoints?: number;

  // Câmpuri secundare opționale (eliminate din formular și baza de date)
  firstName?: string;
  lastName?: string;
  clubName?: string;
  clubBadge?: string;
  number?: number;
  status?: 'active' | 'injured' | 'suspended';
  isActive?: boolean;
  injuryReason?: string;
  age?: number;
}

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

export interface MarketValuationMover {
  playerId: string;
  playerName: string;
  clubId: string;
  position: PlayerPosition;
  previousValue: number;
  newValue: number;
  delta: number;
  deltaPercent: number;
  buysCount: number;
  leagueSellsCount: number;
  reason: string;
}

export interface DynamicMarketValuationReport {
  ok: boolean;
  totalActivePlayers: number;
  updatedCount: number;
  increasedCount: number;
  decreasedCount: number;
  unchangedCount: number;
  processedBuysCount: number;
  processedLeagueSellsCount: number;
  settledAuctionsCount: number;
  updatedSquadsCount: number;
  topMovers: MarketValuationMover[];
  evaluatedAt: string;
  message: string;
}

export type TacticalFormation = 
  | '3-4-3'
  | '3-5-2'
  | '3-6-1'
  | '4-3-3'
  | '4-4-2'
  | '4-5-1'
  | '5-3-2'
  | '5-2-3';

export interface FormationSlot {
  slotId: string;
  label: string; // e.g., 'GK', 'LCB', 'RCB', 'LB', 'RB', 'LCM', etc.
  position: PlayerPosition;
  x: number; // percentage from left (0 to 100)
  y: number; // percentage from top (0 to 100)
}

export interface SquadState {
  formation: TacticalFormation;
  startingSlots: Record<string, string | null>; // slotId -> playerId
  benchPlayerIds: string[]; // up to 7 reserves
  captainPlayerId: string | null; // 2x points multiplier
  boosterActive: boolean; // 1.2x fan rewards booster
}

export interface BidEntry {
  bidderId: string;
  bidderName: string;
  amount: number;
  time: string;
}

export interface MarketOfferEntry {
  id: string;
  bidderId: string;
  bidderName?: string;
  amount: number;
  time: string;
  status: 'pending' | 'accepted' | 'refused';
}

export interface UnifiedMarketItem {
  id: string;
  playerId: string;
  isLeagueListing: boolean; // true if listed by Superliga, false if listed by a manager
  sellerId: string; // 'superliga_lpf' or user.id
  sellerName: string; // 'Superliga României' or teamName
  currentBid: number;
  highestBidderId: string | null;
  highestBidderName: string | null;
  minAskingPrice: number | null; // null for league listings (auction-only); instant buyout clause for member listings
  leagueBaseOffer: number; // guaranteed league baseline offer for seller
  expiresAt: number | null; // null for member listings (stays until manager cancels), timestamp for league listings (24h-72h)
  bidHistory: BidEntry[];
  receivedOffers?: MarketOfferEntry[];
  createdAt?: string;
  updatedAt?: string;
}

// Keep AuctionItem as alias if needed
export type AuctionItem = UnifiedMarketItem;

export interface Transaction {
  id: string;
  userId?: string;
  leagueId?: string;
  type: 'buy' | 'sell' | 'auction_win' | 'reward' | 'clause_triggered' | 'prediction_win';
  playerId?: string;
  playerName?: string;
  amount: number;
  date: string;
  description: string;
  soldToLeague?: boolean;
  createdAt?: string;
}

export interface LeagueNewsArticle {
  id: string;
  leagueId?: string;
  userId?: string;
  timestamp?: number;
  title: string;
  summary: string;
  content: string;
  date: string;
  tag: 'TRANSFER' | 'RECORD' | 'CLAUZĂ ACTIVATĂ' | 'ETAPĂ' | 'COTE PIAȚĂ' | 'LICITAȚIE';
  amount?: number;
  playerName?: string;
  buyerName?: string;
  sellerName?: string;
  avatar?: string;
}

export type MatchEventType =
  // Pase & Atac
  | 'pass_forward'
  | 'pass_error'
  | 'key_pass'
  | 'long_pass'
  | 'assist'
  | 'cross_successful'
  | 'cross_error'
  | 'shot_on_target'
  | 'goal'
  | 'penalty_goal'
  | 'own_goal'
  | 'shot_missed'
  | 'big_chance_missed'
  | 'dribble_success'
  | 'dispossessed'
  | 'offside'
  | 'penalty_won'
  | 'penalty_missed'
  // Dueluri & Apărare
  | 'tackle'
  | 'last_man_tackle'
  | 'clearance'
  | 'shot_blocked'
  | 'interception'
  | 'duel_won'
  | 'duel_lost'
  | 'aerial_won'
  | 'aerial_lost'
  | 'goal_line_clearance'
  | 'dribbled_past'
  | 'error_lead_to_shot'
  | 'error_lead_to_goal'
  // Disciplină & Faulturi
  | 'foul'
  | 'foul_drawn'
  | 'penalty_conceded'
  | 'yellow_card'
  | 'red_card'
  // Portar
  | 'save'
  | 'save_in_box'
  | 'penalty_save'
  | 'punch'
  | 'keeper_sweeper'
  | 'high_claim'
  // Meci & Prezență
  | 'clean_sheet_bonus'
  | 'captain_bonus'
  | 'starter_bonus'
  | 'substitute_in_bonus'
  | 'sub_in'
  | 'sub_out'
  | 'match_won'
  | 'match_lost'
  | 'match_draw'
  | 'minutes_bonus'
  | 'recovery'
  | 'team_goal_scored'
  | 'team_goal_conceded';

export interface GranularActionEntry {
  minute: number;
  typeId: number;
  pts: number;
}

export interface MatchLiveEvent {
  id: string;
  minute: number;
  type: MatchEventType;
  title?: string;
  playerId: string;
  playerName: string;
  clubId: string;
  pointsChange: number;
  description: string;
}

export interface Fixture {
  id: string;
  round: number;
  homeClubId: string;
  awayClubId: string;
  homeScore: number;
  awayScore: number;
  minute: number;
  isLive: boolean;
  isFinished: boolean;
  scheduledTime: string;
  events: MatchLiveEvent[];
  kickoffTimestamp?: number;
  homeClubName?: string;
  awayClubName?: string;
  homeClubShort?: string;
  awayClubShort?: string;
  homeClubLogo?: string;
  awayClubLogo?: string;
  stadium?: string;
  stateShort?: string;
  isPostponed?: boolean;
  isRescheduled?: boolean;
}

export interface SuperligaStanding {
  clubId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  points: number;
  form: ('W' | 'D' | 'L')[];
  position?: number;
  clubName?: string;
  clubShort?: string;
  clubLogo?: string;
}

export interface SuperligaNextMatch {
  fixtureId: string;
  round: number;
  homeClubId: string;
  awayClubId: string;
  homeClubName: string;
  awayClubName: string;
  homeClubShort: string;
  awayClubShort: string;
  homeClubLogo?: string;
  awayClubLogo?: string;
  stadium: string;
  scheduledTime: string;
  kickoffTimestamp: number;
}

export interface SuperligaUpcomingScheduleItem {
  fixtureId: string;
  round: number;
  homeClubId: string;
  awayClubId: string;
  homeClubShort: string;
  awayClubShort: string;
  kickoffTimestamp: number;
}

export interface SuperligaOverviewSnapshot {
  seasonId: number | null;
  seasonName: string;
  currentRound: number | null;
  nextMatch: SuperligaNextMatch | null;
  fixtures: Fixture[];
  upcomingSchedule?: SuperligaUpcomingScheduleItem[];
  standings: SuperligaStanding[];
  hasToken: boolean;
  updatedAt: string;
  source: string;
}

export interface Prediction {
  fixtureId: string;
  homeScore: number;
  awayScore: number;
  status: 'pending' | 'won_exact' | 'won_diff' | 'won_sign' | 'lost';
  rewardClaimed: boolean;
  rewardAmount: number;
}

export interface LeagueMemberPlayerSlot {
  slotLabel: string;
  playerId: string;
  isCaptain?: boolean;
}

export interface MemberGameweekHistoryItem {
  matchday: number;
  points: number;
  rank?: number;
  topScorerName?: string;
}

export interface LeagueMember {
  id: string;
  name: string;
  teamName: string;
  avatar: string;
  totalPoints: number;
  matchdayPoints: number;
  matchdayGameweek?: number;
  squadValue: number;
  rank: number;
  formation: TacticalFormation;
  startingLineup: LeagueMemberPlayerSlot[];
  gameweekHistory?: MemberGameweekHistoryItem[];
}

export type UserMembership = 'gratuit' | 'pro' | 'admin' | 'creator';

export interface LeagueSettings {
  leagueName: string;
  leagueCode: string;
  creatorId?: string;
  startingBudget: number;
  maxSquadSize: number;
  maxSameClubPlayers?: number;
  allowMemberAuctions: boolean;
  transferWindowOpen: boolean;
  requireApproval?: boolean;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: 'transfer' | 'auction' | 'injury' | 'live_event' | 'reward';
  time: string;
  read: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  teamName: string;
  avatar: string;
  favoriteClubId: string;
  budget: number;
  fanCoins: number;
  checkinsCount: number;
  leagueId?: string;
  leagueCode?: string;
  leagueStatus?: 'none' | 'pending_approval' | 'active';
  starterPackClaimed?: boolean;
  membership?: UserMembership;
  shortlistPlayerIds?: string[];
}


