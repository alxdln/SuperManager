import React, { createContext, useContext, useRef, useCallback } from 'react';
import { FantasyContextType } from './types';
import { useAuthDomain } from './domains/useAuthDomain';
import { useAdminDomain } from './domains/useAdminDomain';
import { useSquadDomain } from './domains/useSquadDomain';
import { useMarketDomain } from './domains/useMarketDomain';
import { useLiveDomain } from './domains/useLiveDomain';
import { useLeaguesDomain } from './domains/useLeaguesDomain';

export * from './types';

const FantasyContext = createContext<FantasyContextType | null>(null);

export const FantasyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Stable refs for cross-domain communication to avoid circular initialization
  const addNotificationRef = useRef<(notif: any) => void>(() => {});
  const addNewsArticleRef = useRef<(art: any) => void>(() => {});
  const setUnifiedMarketItemsRef = useRef<any>(() => {});
  const setLeagueSettingsRef = useRef<any>(() => {});
  const setAcceptedExtraMembersRef = useRef<any>(() => {});
  const setTransactionsRef = useRef<any>(() => {});
  const setSquadRef = useRef<any>(() => {});
  const squadRef = useRef<any>({
    formation: '4-4-2',
    startingSlots: {},
    benchPlayerIds: [],
    captainPlayerId: null,
    boosterActive: false,
  });

  const stableAddNotification = useCallback((notif: any) => addNotificationRef.current(notif), []);
  const stableAddNewsArticle = useCallback((art: any) => addNewsArticleRef.current(art), []);
  const stableSetUnifiedMarketItems = useCallback((val: any) => setUnifiedMarketItemsRef.current(val), []);
  const stableSetLeagueSettings = useCallback((val: any) => setLeagueSettingsRef.current(val), []);
  const stableSetAcceptedExtraMembers = useCallback((val: any) => setAcceptedExtraMembersRef.current(val), []);
  const stableSetTransactions = useCallback((val: any) => setTransactionsRef.current(val), []);
  const stableSetSquad = useCallback((val: any) => setSquadRef.current(val), []);
  const getSquad = useCallback(() => squadRef.current, []);

  // 1. Auth Domain
  const authDomain = useAuthDomain({
    addNotification: stableAddNotification,
    setLeagueSettings: stableSetLeagueSettings,
    setAcceptedExtraMembers: stableSetAcceptedExtraMembers,
  });

  // 2. Admin Domain (Clubs & Players Master State)
  const adminDomain = useAdminDomain({
    addNotification: stableAddNotification,
    addNewsArticle: stableAddNewsArticle,
    setUnifiedMarketItems: stableSetUnifiedMarketItems,
    isAuthenticated: authDomain.isAuthenticated,
    userId: authDomain.user.id,
  });

  // 3. Live Match Domain (Fixtures, Simulation, Demo Match, Sportmonks, admin FT finalization)
  const liveDomain = useLiveDomain({
    players: adminDomain.players,
    setPlayers: adminDomain.setMasterPlayers,
    getSquad,
    addNotification: stableAddNotification,
    setMasterPlayers: adminDomain.setMasterPlayers,
    isAdmin: authDomain.isAdmin,
    isAuthenticated: authDomain.isAuthenticated,
    userId: authDomain.user.id,
  });

  // 4. Squad Domain (Formations, starters, bench, captain, squad validation & points calculation)
  const squadDomain = useSquadDomain({
    players: adminDomain.players,
    user: authDomain.user,
    setUser: authDomain.setUser,
    sportmonksScores: liveDomain.sportmonksScores,
    fixtures: liveDomain.fixtures,
    sportmonksActiveMatches: liveDomain.sportmonksActiveMatches,
    currentRound: liveDomain.currentRound,
    addNotification: stableAddNotification,
    addNewsArticle: stableAddNewsArticle,
    refreshSportmonksLiveScores: liveDomain.refreshSportmonksLiveScores,
  });
  squadRef.current = squadDomain.squad;
  setSquadRef.current = squadDomain.setSquad;

  // 5. Market Domain (Unified transfer market, bids, clauses, weekly valuation recalculation)
  const marketDomain = useMarketDomain({
    players: adminDomain.players,
    setPlayers: adminDomain.setMasterPlayers,
    squad: squadDomain.squad,
    setSquad: squadDomain.setSquad,
    user: authDomain.user,
    setUser: authDomain.setUser,
    isAdmin: authDomain.isAdmin,
    squadCount: squadDomain.squadCount,
    gkCount: squadDomain.gkCount,
    squadTotalValue: squadDomain.squadTotalValue,
    minAllowedBalance: squadDomain.minAllowedBalance,
    leagueSettings: {} as any,
    addNotification: stableAddNotification,
    addNewsArticle: stableAddNewsArticle,
    reloadMasterDataFromFirestore: adminDomain.reloadMasterDataFromFirestore,
  });
  setUnifiedMarketItemsRef.current = marketDomain.setUnifiedMarketItems;
  setTransactionsRef.current = marketDomain.setTransactions;

  // 6. Leagues Domain (League creation & join, news, predictions, notifications, fan rewards, leaderboards)
  const leaguesDomain = useLeaguesDomain({
    user: authDomain.user,
    setUser: authDomain.setUser,
    isAdmin: authDomain.isAdmin,
    players: adminDomain.players,
    activeClubs: adminDomain.activeClubs,
    squad: squadDomain.squad,
    squadPointsMatchday: squadDomain.squadPointsMatchday,
    squadTotalValue: squadDomain.squadTotalValue,
    fixtures: liveDomain.fixtures,
    allocateStarterSquad: squadDomain.allocateStarterSquad,
    setTransactions: stableSetTransactions,
    setSquad: stableSetSquad,
  });
  addNotificationRef.current = leaguesDomain.addNotification;
  addNewsArticleRef.current = leaguesDomain.addNewsArticle;
  setLeagueSettingsRef.current = leaguesDomain.setLeagueSettings;
  setAcceptedExtraMembersRef.current = leaguesDomain.setAcceptedExtraMembers;

  const contextValue: FantasyContextType = {
    // Auth & User
    user: authDomain.user,
    setUser: authDomain.setUser,
    isAuthenticated: authDomain.isAuthenticated,
    isAuthLoading: authDomain.isAuthLoading,
    isAdmin: authDomain.isAdmin,
    authInitError: authDomain.authInitError,
    retryAuthInit: authDomain.retryAuthInit,
    registerUserAccount: authDomain.registerUserAccount,
    login: authDomain.login,
    loginWithProvider: authDomain.loginWithProvider,
    logout: authDomain.logout,
    updateUserTeamName: authDomain.updateUserTeamName,
    updateUserAvatar: authDomain.updateUserAvatar,
    updateUserPassword: authDomain.updateUserPassword,
    updateUserEmail: authDomain.updateUserEmail,
    updateUserMembership: authDomain.updateUserMembership,
    updateManagerProfileGlobal: authDomain.updateManagerProfileGlobal,

    // Leagues & Leaderboard
    pendingLeagueRequests: leaguesDomain.pendingLeagueRequests,
    approveLeagueJoinRequest: leaguesDomain.approveLeagueJoinRequest,
    rejectLeagueJoinRequest: leaguesDomain.rejectLeagueJoinRequest,
    createNewLeague: leaguesDomain.createNewLeague,
    joinLeagueByCode: leaguesDomain.joinLeagueByCode,
    addNewsArticle: leaguesDomain.addNewsArticle,
    leagueMembers: leaguesDomain.leagueMembers,
    leagueSettings: leaguesDomain.leagueSettings,
    currentSeasonGameweek: leaguesDomain.currentSeasonGameweek,
    updateLeagueSettings: leaguesDomain.updateLeagueSettings,

    // Players Master & Clubs
    players: adminDomain.players,
    clubs: adminDomain.clubs,
    activeClubs: adminDomain.activeClubs,
    allPlayers: adminDomain.allPlayers,
    updateClub: adminDomain.updateClub,
    addNewClub: adminDomain.addNewClub,
    toggleClubStatus: adminDomain.toggleClubStatus,
    addNewPlayer: adminDomain.addNewPlayer,
    updatePlayerStatus: adminDomain.updatePlayerStatus,
    updatePlayerMarketValue: adminDomain.updatePlayerMarketValue,
    updateGlobalPlayerData: adminDomain.updateGlobalPlayerData,
    togglePlayerActiveStatus: adminDomain.togglePlayerActiveStatus,
    deletePlayerGlobal: adminDomain.deletePlayerGlobal,
    importMasterDatabaseFromSportmonks: adminDomain.importMasterDatabaseFromSportmonks,
    syncMarketValuesFromTransfermarkt: adminDomain.syncMarketValuesFromTransfermarkt,

    // Squad
    squad: squadDomain.squad,
    isLineupLocked: squadDomain.isLineupLocked,
    lineupLockAt: squadDomain.lineupLockAt,
    lockedGameweek: squadDomain.lockedGameweek,
    allocateStarterSquad: squadDomain.allocateStarterSquad,
    changeFormation: squadDomain.changeFormation,
    assignPlayerToSlot: squadDomain.assignPlayerToSlot,
    removePlayerFromSlot: squadDomain.removePlayerFromSlot,
    setCaptain: squadDomain.setCaptain,
    swapPlayers: squadDomain.swapPlayers,
    substituteBenchPlayer: squadDomain.substituteBenchPlayer,

    // Squad computations
    squadPointsMatchday: squadDomain.squadPointsMatchday,
    rawSquadPointsMatchday: squadDomain.rawSquadPointsMatchday,
    squadTotalValue: squadDomain.squadTotalValue,
    squadMarketValue: squadDomain.squadMarketValue,
    maxOverdraftLimit: squadDomain.maxOverdraftLimit,
    minAllowedBalance: squadDomain.minAllowedBalance,
    isBudgetNegative: squadDomain.isBudgetNegative,
    isOverdraftPenalized: squadDomain.isOverdraftPenalized,
    squadCount: squadDomain.squadCount,
    gkCount: squadDomain.gkCount,
    emptyStarterSlotsCount: squadDomain.emptyStarterSlotsCount,
    emptySlotsPenalty: squadDomain.emptySlotsPenalty,
    isSquadValid: squadDomain.isSquadValid,
    squadValidationErrors: squadDomain.squadValidationErrors,

    // Market & Transactions
    unifiedMarketItems: marketDomain.unifiedMarketItems,
    placeMarketOffer: marketDomain.placeMarketOffer,
    withdrawMarketOffer: marketDomain.withdrawMarketOffer,
    createMemberListing: marketDomain.createMemberListing,
    delistPlayerFromMarket: marketDomain.delistPlayerFromMarket,
    acceptMemberOffer: marketDomain.acceptMemberOffer,
    refuseMemberOffer: marketDomain.refuseMemberOffer,
    recalculateMarketValuesFromWeeklyTrades: marketDomain.recalculateMarketValuesFromWeeklyTrades,
    sellPlayerToMarket: marketDomain.sellPlayerToMarket,
    transactions: marketDomain.transactions,
    newsArticles: leaguesDomain.newsArticles,

    // Live Matches, Simulation & Demo
    fixtures: liveDomain.fixtures,
    isSimulating: liveDomain.isSimulating,
    toggleSimulation: liveDomain.toggleSimulation,
    simulationSpeed: liveDomain.simulationSpeed,
    setSimulationSpeed: liveDomain.setSimulationSpeed,
    injectCustomEvent: liveDomain.injectCustomEvent,
    isDemoMatchActive: liveDomain.isDemoMatchActive,
    demoTimeRemaining: liveDomain.demoTimeRemaining,
    demoMinute: liveDomain.demoMinute,
    demoHomeScore: liveDomain.demoHomeScore,
    demoAwayScore: liveDomain.demoAwayScore,
    demoEvents: liveDomain.demoEvents,
    demoEventsByPlayer: liveDomain.demoEventsByPlayer,
    pendingDemoMatchSave: liveDomain.pendingDemoMatchSave,
    showDemoSaveModal: liveDomain.showDemoSaveModal,
    setShowDemoSaveModal: liveDomain.setShowDemoSaveModal,
    startDemoMatch: liveDomain.startDemoMatch,
    resetDemoMatch: liveDomain.resetDemoMatch,
    confirmSaveDemoMatch: liveDomain.confirmSaveDemoMatch,
    cancelDemoMatch: liveDomain.cancelDemoMatch,
    resetMatchdayDataToZero: liveDomain.resetMatchdayDataToZero,

    // Sportmonks
    sportmonksScores: liveDomain.sportmonksScores,
    sportmonksPlayerDetails: liveDomain.sportmonksPlayerDetails,
    sportmonksActiveMatches: liveDomain.sportmonksActiveMatches,
    isSportmonksPolling: liveDomain.isSportmonksPolling,
    standings: liveDomain.standings,
    currentRound: liveDomain.currentRound,
    seasonName: liveDomain.seasonName,
    nextMatch: liveDomain.nextMatch,
    hasSportmonksToken: liveDomain.hasSportmonksToken,
    isSyncingOverview: liveDomain.isSyncingOverview,
    syncSportmonksPlayerIds: liveDomain.syncSportmonksPlayerIds,
    refreshSportmonksLiveScores: liveDomain.refreshSportmonksLiveScores,
    testFixturesEnabled: liveDomain.testFixturesEnabled,
    toggleTestFixtures: liveDomain.toggleTestFixtures,

    // Finalize
    finalizedMatchIds: liveDomain.finalizedMatchIds,
    pendingFinalizations: liveDomain.pendingFinalizations,
    finalizeMatchNow: liveDomain.finalizeMatchNow,
    simulateFinishedMatchFT: liveDomain.simulateFinishedMatchFT,

    // Predictions & Fan
    predictions: leaguesDomain.predictions,
    makePrediction: leaguesDomain.makePrediction,
    claimPredictionReward: leaguesDomain.claimPredictionReward,
    isLiveMatchWindow: leaguesDomain.isLiveMatchWindow,
    checkInFanTVOrStadium: leaguesDomain.checkInFanTVOrStadium,

    // Notifications
    notifications: leaguesDomain.notifications,
    unreadNotificationsCount: leaguesDomain.unreadNotificationsCount,
    markNotificationsAsRead: leaguesDomain.markNotificationsAsRead,
    dismissNotification: leaguesDomain.dismissNotification,
  };

  return <FantasyContext.Provider value={contextValue}>{children}</FantasyContext.Provider>;
};

export const useFantasy = () => {
  const ctx = useContext(FantasyContext);
  if (!ctx) throw new Error('useFantasy must be used within a FantasyProvider');
  return ctx;
};
