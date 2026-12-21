import type { Dispatch, SetStateAction } from 'react';
import {
  Player,
  TacticalFormation,
  SquadState,
  UnifiedMarketItem,
  Transaction,
  Fixture,
  MatchLiveEvent,
  GranularActionEntry,
  Prediction,
  LeagueMember,
  LeagueSettings,
  AppNotification,
  UserProfile,
  LeagueNewsArticle,
  Club,
  UserMembership,
  SuperligaStanding,
  SuperligaNextMatch,
  SuperligaUpcomingScheduleItem,
  MasterDbImportReport,
  TransfermarktSyncReport,
  DynamicMarketValuationReport,
} from '../types/football';
import type { DemoCompletedMatchData } from '../components/live/DemoMatchSaveModal';
import type { StoredUserAccount, LeagueJoinRequest, UserRewardItem } from '../lib/firebase';

export interface FrozenMatchdayLineup {
  formation: TacticalFormation;
  startingSlots: Record<string, string | null>;
  captainPlayerId: string | null;
}

export interface FantasyContextType {
  // User & Auth
  user: UserProfile;
  setUser: Dispatch<SetStateAction<UserProfile>>;
  isAuthenticated: boolean;
  isAuthLoading: boolean;
  isAdmin: boolean;
  authInitError: string | null;
  retryAuthInit: () => Promise<void>;
  registerUserAccount: (accountData: { email: string; password?: string; name: string; teamName: string }) => Promise<{ success: boolean; message: string }>;
  login: (email: string, pass: string) => Promise<{ success: boolean; hasLeague: boolean; isCreator?: boolean; isPendingApproval?: boolean; starterPackClaimed?: boolean; message?: string }>;
  loginWithProvider: (provider: 'apple' | 'google') => Promise<{ success: boolean; hasLeague: boolean; isCreator?: boolean; isPendingApproval?: boolean; starterPackClaimed?: boolean; message?: string }>;
  logout: () => Promise<void> | void;
  shortlistPlayerIds: string[];
  toggleShortlistPlayer: (playerId: string) => Promise<void>;
  updateUserProfileNames: (newManagerName: string, newTeamName: string) => Promise<{ success: boolean; message: string }>;
  updateUserTeamName: (newName: string) => void;
  updateUserAvatar: (avatarDataUrl: string) => Promise<{ success: boolean; message: string }>;
  updateUserPassword: (newPassword: string, oldPassword?: string) => Promise<{ success: boolean; message: string }>;
  updateUserEmail: (newEmail: string, currentPassword: string) => Promise<{ success: boolean; message: string }>;
  updateUserMembership: (membership: UserMembership) => void;
  updateManagerProfileGlobal: (account: StoredUserAccount, previousEmail?: string) => Promise<boolean>;
  pendingLeagueRequests: LeagueJoinRequest[];
  approveLeagueJoinRequest: (requestId: string) => Promise<boolean>;
  rejectLeagueJoinRequest: (requestId: string) => Promise<boolean>;

  // Clubs Master State & Management
  clubs: Club[];
  activeClubs: Club[];
  allPlayers: Player[];
  updateClub: (club: Club) => Promise<boolean>;
  addNewClub: (clubData: Omit<Club, 'id'> & { id?: string }) => Promise<boolean>;
  toggleClubStatus: (clubId: string, isActive: boolean) => Promise<boolean>;

  // League Creation & Join
  createNewLeague: (data: {
    name: string;
    startingBudget: number;
    maxSameClubPlayers: number;
    requireApproval?: boolean;
  }) => Promise<{ success: boolean; message: string }>;
  joinLeagueByCode: (code: string) => Promise<{ success: boolean; message: string; isPendingApproval?: boolean }>;
  addNewsArticle: (article: Omit<LeagueNewsArticle, 'id' | 'date'>) => void;

  // Players & Squad
  players: Player[];
  squad: SquadState;
  frozenMatchdayLineup: FrozenMatchdayLineup | null;
  isLineupLocked: boolean;
  lineupLockAt: string | null;
  lockedGameweek: number | null;
  allocateStarterSquad: () => Promise<Player[]>;
  changeFormation: (formation: TacticalFormation) => void;
  assignPlayerToSlot: (slotId: string, playerId: string) => void;
  removePlayerFromSlot: (slotId: string) => void;
  setCaptain: (playerId: string) => void;
  swapPlayers: (slotA: string, slotB: string) => void;
  substituteBenchPlayer: (slotId: string, benchPlayerId: string) => void;

  // Unified Market (League Listings + Member Listings in the same place)
  unifiedMarketItems: UnifiedMarketItem[];
  placeMarketOffer: (itemId: string, offerAmount: number) => Promise<{
    success: boolean;
    message: string;
    clauseTriggered?: boolean;
    effectiveAmount?: number;
    isOverdraftExceeded?: boolean;
    requiredAmount?: number;
  }>;
  withdrawMarketOffer: (itemId: string, offerId?: string) => Promise<{ success: boolean; message: string }>;
  createMemberListing: (playerId: string, minAskingPrice: number) => Promise<{ success: boolean; message: string }>;
  delistPlayerFromMarket: (itemId: string) => Promise<{ success: boolean; message: string }>;
  acceptMemberOffer: (itemId: string, offerId?: string) => Promise<{ success: boolean; message: string }>;
  refuseMemberOffer: (itemId: string, offerId: string) => Promise<{ success: boolean; message: string }>;
  recalculateMarketValuesFromWeeklyTrades: () => Promise<DynamicMarketValuationReport>;
  sellPlayerToMarket: (playerId: string) => Promise<{ success: boolean; message: string }>;

  // Transactions & News Feed
  transactions: Transaction[];
  newsArticles: LeagueNewsArticle[];

  // Fixtures & Simulation
  fixtures: Fixture[];
  isSimulating: boolean;
  toggleSimulation: () => void;
  simulationSpeed: number;
  setSimulationSpeed: (speed: number) => void;
  injectCustomEvent: (fixtureId: string, event: Omit<MatchLiveEvent, 'id'>) => void;

  // Predictions
  predictions: Record<string, Prediction>;
  makePrediction: (fixtureId: string, homeScore: number, awayScore: number) => void;
  claimPredictionReward: (fixtureId: string) => Promise<void> | void;

  // Fan Rewards (LPF Pitch)
  isLiveMatchWindow: boolean;
  checkInFanTVOrStadium: (type: 'tv' | 'stadium') => Promise<{ success: boolean; reward: number; message: string }>;

  // League Leaderboards & Settings
  leagueMembers: LeagueMember[];
  leagueSettings: LeagueSettings;
  currentSeasonGameweek: number | null;
  updateLeagueSettings: (settings: Partial<LeagueSettings>) => void;

  // Notifications
  notifications: AppNotification[];
  unreadNotificationsCount: number;
  markNotificationsAsRead: () => void;
  dismissNotification: (id: string) => void;

  // Admin Controls
  addNewPlayer: (playerData: Omit<Player, 'id' | 'pointsTotal' | 'pointsMatchday' | 'matchHistory' | 'valueTrend' | 'previousMarketValue'>) => void;
  updatePlayerStatus: (playerId: string, status: 'active' | 'injured' | 'suspended', reason?: string) => void;
  updatePlayerMarketValue: (playerId: string, newValue: number) => void;
  updateGlobalPlayerData: (updatedPlayer: Player) => Promise<boolean>;
  togglePlayerActiveStatus: (playerId: string, isActive: boolean) => Promise<boolean>;
  deletePlayerGlobal: (playerId: string) => Promise<boolean>;
  importMasterDatabaseFromSportmonks: () => Promise<MasterDbImportReport>;
  syncMarketValuesFromTransfermarkt: () => Promise<TransfermarktSyncReport>;

  // Computed Values & Squad Rules
  squadPointsMatchday: number;
  rawSquadPointsMatchday: number;
  squadTotalValue: number;
  squadMarketValue: number;
  maxOverdraftLimit: number;
  minAllowedBalance: number;
  isBudgetNegative: boolean;
  isOverdraftPenalized: boolean;
  squadCount: number;
  gkCount: number;
  emptyStarterSlotsCount: number;
  emptySlotsPenalty: number;
  isSquadValid: boolean;
  squadValidationErrors: string[];

  // Demo Match (1-Minute Live Simulation)
  isDemoMatchActive: boolean;
  demoTimeRemaining: number;
  demoMinute: number;
  demoHomeScore: number;
  demoAwayScore: number;
  demoEvents: MatchLiveEvent[];
  demoEventsByPlayer: Record<string, MatchLiveEvent[]>;
  pendingDemoMatchSave: DemoCompletedMatchData | null;
  showDemoSaveModal: boolean;
  setShowDemoSaveModal: (val: boolean) => void;
  startDemoMatch: () => void;
  resetDemoMatch: () => void;
  confirmSaveDemoMatch: () => Promise<void>;
  cancelDemoMatch: () => void;
  resetMatchdayDataToZero: () => void;

  // Sportmonks v3 Live Stats & Mappings
  sportmonksScores: Map<number, number>;
  sportmonksPlayerDetails: Map<
    number,
    {
      minutes: number;
      isStarter?: boolean;
      wasSubstitutedOut?: boolean;
      subInMinute?: number | null;
      subOutMinute?: number | null;
      details: any[];
      actionTimeline?: GranularActionEntry[];
      contextual?: any;
      playerInfo?: any;
    }
  >;
  sportmonksActiveMatches: any[];
  isSportmonksPolling: boolean;
  standings: SuperligaStanding[];
  currentRound: number | null;
  seasonName: string;
  nextMatch: SuperligaNextMatch | null;
  upcomingSchedule: SuperligaUpcomingScheduleItem[];
  hasSportmonksToken: boolean;
  isSyncingOverview: boolean;
  syncSportmonksPlayerIds: () => Promise<{ matchedCount: number; message: string }>;
  refreshSportmonksLiveScores: () => Promise<void>;
  testFixturesEnabled: boolean;
  toggleTestFixtures: () => void;

  // Finalizare Meciuri FT & Arhivare Compactă (5 min delay)
  finalizedMatchIds: string[];
  pendingFinalizations: Array<{
    fixtureId: string;
    homeClubId: string;
    awayClubId: string;
    homeScore: number;
    awayScore: number;
    scheduledTime: number;
    secondsRemaining: number;
  }>;
  finalizeMatchNow: (fixtureId: string | number) => Promise<{ success: boolean; alreadyFinalized?: boolean; message: string }>;
  simulateFinishedMatchFT: (fixtureId?: string, homeScore?: number, awayScore?: number) => void;

  // Rewards (One-shot: startup + post-transfer)
  pendingRewards: UserRewardItem[];
  checkStartupDailyRewards: () => Promise<UserRewardItem[]>;
  refreshPendingRewardsOneShot: () => Promise<UserRewardItem[]>;
  markRewardClaimedLocally: (rewardId: string, newBudget?: number) => void;
  dismissPendingRewardsPopup: () => void;
}

export const STORAGE_KEY = 'supermanager_fantasy_state_v2';

export const INITIAL_GUEST_USER: UserProfile = {
  id: '',
  name: 'Vizitator SuperLiga',
  email: '',
  teamName: 'Echipa Mea FC',
  avatar: 'https://ui-avatars.com/api/?name=Vizitator&background=1e293b&color=05df72&bold=true',
  favoriteClubId: 'c_fcsb',
  budget: 5000000,
  fanCoins: 0,
  checkinsCount: 0,
  membership: 'gratuit',
  shortlistPlayerIds: [],
};
