import { httpsCallable } from 'firebase/functions';
import { functions } from './app';

export type UserRewardType =
  | 'gw_winner'
  | 'gw_mvp'
  | 'daily_streak'
  | 'transfer_milestone'
  | 'sale_profit';

export interface UserRewardItem {
  id: string;
  userId: string;
  leagueId?: string | null;
  type: UserRewardType;
  title: string;
  subtitle: string;
  amount: number;
  meta?: Record<string, any>;
  status: 'pending' | 'claimed';
  createdAt: string;
  claimedAt?: string | null;
}

export async function checkDailyLoginRewardServer(): Promise<{
  success: boolean;
  dailyStreakCount: number;
  pendingRewards: UserRewardItem[];
}> {
  const callable = httpsCallable<
    Record<string, never>,
    {
      success: boolean;
      dailyStreakCount: number;
      pendingRewards: UserRewardItem[];
    }
  >(functions, 'checkDailyLoginReward');
  const res = await callable({});
  return res.data;
}

export async function getPendingUserRewardsServer(): Promise<{
  success: boolean;
  pendingRewards: UserRewardItem[];
}> {
  const callable = httpsCallable<
    Record<string, never>,
    {
      success: boolean;
      pendingRewards: UserRewardItem[];
    }
  >(functions, 'getPendingUserRewards');
  const res = await callable({});
  return res.data;
}

export async function claimUserRewardServer(rewardId: string): Promise<{
  success: boolean;
  alreadyClaimed: boolean;
  amount: number;
  newBudget: number;
}> {
  const callable = httpsCallable<
    { rewardId: string },
    {
      success: boolean;
      alreadyClaimed: boolean;
      amount: number;
      newBudget: number;
    }
  >(functions, 'claimUserReward');
  const res = await callable({ rewardId });
  return res.data;
}
