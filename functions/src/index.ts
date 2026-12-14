import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';

// Toate functiile Gen 2 ruleaza implicit in regiunea europe-west1 (aproape de Romania si eur3 Firestore)
setGlobalOptions({
  region: 'europe-west1',
  maxInstances: 10,
});

if (getApps().length === 0) {
  initializeApp();
}

export const adminDb = getFirestore();

export interface PingServerResponse {
  ok: boolean;
  region: string;
  runtime: string;
  uid: string | null;
  echo: string | null;
  timestamp: number;
}

/**
 * Functie callable de verificare (health check) pentru Cloud Functions Gen 2.
 * Confirma ca emulatorul/serverul Functions raspunde, primeste contextul Auth si ruleaza pe Node 24.
 */
export const pingServer = onCall<{ message?: string }, Promise<PingServerResponse>>(
  { cors: true },
  async (request) => {
    const echo = typeof request.data?.message === 'string' ? request.data.message : null;
    return {
      ok: true,
      region: 'europe-west1',
      runtime: process.version,
      uid: request.auth?.uid ?? null,
      echo,
      timestamp: Date.now(),
    };
  }
);

export {
  initializeUserAccount,
  createLeague,
  joinLeagueByCode,
  respondLeagueJoinRequest,
  saveStarterSquad,
  updateLeagueSettingsServer,
  updateUserProfileServer,
  deleteUserAccountAdmin,
  removeLeagueMember,
} from './leagues.js';

export {
  createMarketListing,
  placeMarketOffer,
  withdrawMarketOffer,
  acceptMarketOffer,
  refuseMarketOffer,
  delistMarketListing,
  sellPlayerInstantToLeague,
  claimBudgetReward,
  settleExpiredMarketListings,
  scheduledSettleExpiredListings,
  recalculateDynamicMarketValues,
  scheduledDailyMarketValuesSync,
} from './market.js';

export {
  saveLineup,
  scheduledLineupLockSnapshot,
} from './lineup.js';

export {
  getLiveServiceStatus,
  refreshLiveMatches,
  syncSuperligaOverview,
  syncSportmonksPlayerIds,
  importSuperligaMasterDatabase,
  syncTransfermarktMarketValues,
  finalizeMatchdayScores,
  scheduledLiveScoresSync,
} from './liveScoring.js';

export {
  checkDailyLoginReward,
  getPendingUserRewards,
  claimUserReward,
} from './rewards.js';



