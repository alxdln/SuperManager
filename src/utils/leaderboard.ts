import type {
  LeagueMember,
  LeagueMemberPlayerSlot,
  MemberGameweekHistoryItem,
  TacticalFormation,
} from '../types/football';

export type LeaderboardViewType = 'general' | 'matchday';

export function compareLeaderboardMembers(
  a: LeagueMember,
  b: LeagueMember,
  viewType: LeaderboardViewType = 'general'
): number {
  const primaryDiff =
    viewType === 'matchday'
      ? (b.matchdayPoints || 0) - (a.matchdayPoints || 0)
      : (b.totalPoints || 0) - (a.totalPoints || 0);
  if (primaryDiff !== 0) return primaryDiff;

  const squadValueDiff = (b.squadValue || 0) - (a.squadValue || 0);
  if (squadValueDiff !== 0) return squadValueDiff;

  const teamNameDiff = (a.teamName || '').localeCompare(b.teamName || '', 'ro');
  if (teamNameDiff !== 0) return teamNameDiff;

  return (a.id || '').localeCompare(b.id || '');
}

export function sortLeaderboardMembers(
  members: LeagueMember[],
  viewType: LeaderboardViewType = 'general'
): LeagueMember[] {
  const sorted = [...members].sort((a, b) => compareLeaderboardMembers(a, b, viewType));
  return sorted.map((m, idx) => ({
    ...m,
    rank: idx + 1,
  }));
}

export function buildOfficialLeagueLeaderboard(params: {
  leagueId?: string;
  firestoreMembers: LeagueMember[];
  currentSeasonGameweek: number | null;
  currentUser?: {
    id: string;
    name: string;
    teamName: string;
    avatar: string;
    leagueStatus?: 'none' | 'pending_approval' | 'active';
  };
  fallbackFormation?: TacticalFormation;
  fallbackSquadValue?: number;
  fallbackStartingLineup?: LeagueMemberPlayerSlot[];
}): LeagueMember[] {
  const activeLeagueId = typeof params.leagueId === 'string' ? params.leagueId.trim() : '';
  if (!activeLeagueId) {
    return [];
  }

  const normalized: LeagueMember[] = params.firestoreMembers.map((m) => {
    const safeTotal =
      typeof m.totalPoints === 'number' && Number.isFinite(m.totalPoints) ? m.totalPoints : 0;
    const safeMatchday =
      params.currentSeasonGameweek !== null &&
      m.matchdayGameweek === params.currentSeasonGameweek &&
      typeof m.matchdayPoints === 'number' &&
      Number.isFinite(m.matchdayPoints)
        ? m.matchdayPoints
        : 0;

    return {
      ...m,
      totalPoints: safeTotal,
      matchdayPoints: safeMatchday,
      squadValue: typeof m.squadValue === 'number' && Number.isFinite(m.squadValue) ? m.squadValue : 0,
      formation: m.formation || '4-4-2',
      startingLineup: Array.isArray(m.startingLineup) ? m.startingLineup : [],
    };
  });

  if (
    params.currentUser?.id &&
    params.currentUser.leagueStatus === 'active' &&
    !normalized.some((m) => m.id === params.currentUser!.id)
  ) {
    normalized.push({
      id: params.currentUser.id,
      name: params.currentUser.name || 'Manager',
      teamName: params.currentUser.teamName || 'Echipa Mea',
      avatar: params.currentUser.avatar || '',
      totalPoints: 0,
      matchdayPoints: 0,
      matchdayGameweek: 0,
      squadValue:
        typeof params.fallbackSquadValue === 'number' && Number.isFinite(params.fallbackSquadValue)
          ? params.fallbackSquadValue
          : 0,
      rank: 1,
      formation: params.fallbackFormation || '4-4-2',
      startingLineup: Array.isArray(params.fallbackStartingLineup)
        ? params.fallbackStartingLineup
        : [],
    });
  }

  return sortLeaderboardMembers(normalized, 'general');
}

export interface SeasonHistoryKpis {
  orderedHistory: MemberGameweekHistoryItem[];
  count: number;
  maxPoints: number;
  minPoints: number;
  avgPoints: number;
  bestMatchday: MemberGameweekHistoryItem | null;
}

export function computeSeasonHistoryKpis(
  history: MemberGameweekHistoryItem[]
): SeasonHistoryKpis {
  const normalized = (Array.isArray(history) ? history : [])
    .filter((item) => item && typeof item.matchday === 'number' && Number.isFinite(item.matchday))
    .map((item) => ({
      ...item,
      points: typeof item.points === 'number' && Number.isFinite(item.points) ? item.points : 0,
    }))
    .sort((a, b) => b.matchday - a.matchday);

  if (normalized.length === 0) {
    return {
      orderedHistory: [],
      count: 0,
      maxPoints: 0,
      minPoints: 0,
      avgPoints: 0,
      bestMatchday: null,
    };
  }

  let maxPoints = normalized[0].points;
  let minPoints = normalized[0].points;
  let sum = 0;
  let bestMatchday = normalized[0];

  for (const item of normalized) {
    sum += item.points;
    if (item.points > maxPoints) {
      maxPoints = item.points;
      bestMatchday = item;
    }
    if (item.points < minPoints) {
      minPoints = item.points;
    }
  }

  return {
    orderedHistory: normalized,
    count: normalized.length,
    maxPoints,
    minPoints,
    avgPoints: Math.round(sum / normalized.length),
    bestMatchday,
  };
}

export function computeSeasonBarHeightPct(points: number, maxPoints: number): number {
  if (!Number.isFinite(points) || !Number.isFinite(maxPoints) || maxPoints <= 0) {
    return 18;
  }
  return Math.max(18, Math.min(100, Math.round((Math.max(0, points) / maxPoints) * 100)));
}
