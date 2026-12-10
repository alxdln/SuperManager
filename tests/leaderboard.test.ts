import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfficialLeagueLeaderboard,
  computeSeasonBarHeightPct,
  computeSeasonHistoryKpis,
  sortLeaderboardMembers,
} from '../src/utils/leaderboard.ts';
import type { LeagueMember } from '../src/types/football.ts';

function makeMember(overrides: Partial<LeagueMember> = {}): LeagueMember {
  return {
    id: overrides.id ?? 'u_1',
    name: overrides.name ?? 'Manager 1',
    teamName: overrides.teamName ?? 'Echipa 1',
    avatar: overrides.avatar ?? 'https://example.com/a.png',
    totalPoints: overrides.totalPoints ?? 0,
    matchdayPoints: overrides.matchdayPoints ?? 0,
    matchdayGameweek: overrides.matchdayGameweek ?? 0,
    squadValue: overrides.squadValue ?? 10_000_000,
    rank: overrides.rank ?? 1,
    formation: overrides.formation ?? '4-4-2',
    startingLineup: overrides.startingLineup ?? [],
    ...overrides,
  };
}

describe('Leaderboard & Season KPI Utilities', () => {
  describe('buildOfficialLeagueLeaderboard', () => {
    it('returns empty array when leagueId is empty or whitespace', () => {
      const resEmpty = buildOfficialLeagueLeaderboard({
        leagueId: '',
        firestoreMembers: [makeMember({ id: 'u_1', totalPoints: 200 })],
        currentSeasonGameweek: 5,
      });
      assert.deepEqual(resEmpty, []);

      const resBlank = buildOfficialLeagueLeaderboard({
        leagueId: '   ',
        firestoreMembers: [],
        currentSeasonGameweek: 5,
      });
      assert.deepEqual(resBlank, []);
    });

    it('injects zero fake rivals even for lg_superliga_official_2026', () => {
      const myMember = makeMember({
        id: 'uid_me',
        name: 'Eu',
        teamName: 'Clubul Meu',
        totalPoints: 140,
        matchdayPoints: 35,
        matchdayGameweek: 5,
      });

      const board = buildOfficialLeagueLeaderboard({
        leagueId: 'lg_superliga_official_2026',
        firestoreMembers: [myMember],
        currentSeasonGameweek: 5,
        currentUser: {
          id: 'uid_me',
          name: 'Eu',
          teamName: 'Clubul Meu',
          avatar: 'https://example.com/me.png',
          leagueStatus: 'active',
        },
      });

      assert.equal(board.length, 1);
      assert.equal(board[0].id, 'uid_me');
      assert.equal(board.some((m) => ['usr_2', 'usr_3', 'usr_4', 'usr_5'].includes(m.id)), false);
    });

    it('uses exact Firestore totals without adding live squad points or stale matchday points', () => {
      const members = [
        makeMember({
          id: 'uid_me',
          teamName: 'Alpha FC',
          totalPoints: 310,
          matchdayPoints: 72,
          matchdayGameweek: 4, // Stale gameweek when current is 5
          squadValue: 12_000_000,
        }),
        makeMember({
          id: 'uid_friend',
          teamName: 'Beta FC',
          totalPoints: 310,
          matchdayPoints: 50,
          matchdayGameweek: 5, // Current gameweek
          squadValue: 15_000_000,
        }),
      ];

      const board = buildOfficialLeagueLeaderboard({
        leagueId: 'lg_real_123',
        firestoreMembers: members,
        currentSeasonGameweek: 5,
        currentUser: {
          id: 'uid_me',
          name: 'Eu',
          teamName: 'Alpha FC',
          avatar: '',
          leagueStatus: 'active',
        },
        fallbackSquadValue: 99_000_000,
      });

      assert.equal(board.length, 2);
      // Higher squadValue wins totalPoints tie-break (Beta FC #1, Alpha FC #2)
      assert.equal(board[0].id, 'uid_friend');
      assert.equal(board[0].rank, 1);
      assert.equal(board[0].totalPoints, 310);
      assert.equal(board[0].matchdayPoints, 50);

      assert.equal(board[1].id, 'uid_me');
      assert.equal(board[1].rank, 2);
      assert.equal(board[1].totalPoints, 310);
      assert.equal(board[1].matchdayPoints, 0);
    });

    it('sets matchdayPoints to 0 when currentSeasonGameweek is null and supports active-user pre-snapshot fallback', () => {
      const boardBeforeSnapshot = buildOfficialLeagueLeaderboard({
        leagueId: 'lg_real_123',
        firestoreMembers: [
          makeMember({
            id: 'uid_other',
            teamName: 'Other FC',
            totalPoints: 100,
            matchdayPoints: 40,
            matchdayGameweek: 3,
          }),
        ],
        currentSeasonGameweek: null,
        currentUser: {
          id: 'uid_me',
          name: 'Eu',
          teamName: 'Clubul Meu',
          avatar: '',
          leagueStatus: 'active',
        },
        fallbackSquadValue: 10_000_000,
      });

      assert.equal(boardBeforeSnapshot.length, 2);
      assert.equal(boardBeforeSnapshot[0].id, 'uid_other');
      assert.equal(boardBeforeSnapshot[0].matchdayPoints, 0);
      assert.equal(boardBeforeSnapshot[1].id, 'uid_me');
      assert.equal(boardBeforeSnapshot[1].totalPoints, 0);
      assert.equal(boardBeforeSnapshot[1].matchdayPoints, 0);
    });

    it('sorts matchday view consistently for 1-member, 2-member and N-member leagues', () => {
      const one = sortLeaderboardMembers([makeMember({ id: 'u1', matchdayPoints: 15 })], 'matchday');
      assert.equal(one.length, 1);
      assert.equal(one[0].rank, 1);

      const two = sortLeaderboardMembers(
        [
          makeMember({ id: 'u1', teamName: 'Zebra', matchdayPoints: 20, squadValue: 10_000_000 }),
          makeMember({ id: 'u2', teamName: 'Alpha', matchdayPoints: 20, squadValue: 10_000_000 }),
        ],
        'matchday'
      );
      assert.equal(two[0].id, 'u2');
      assert.equal(two[0].rank, 1);
      assert.equal(two[1].id, 'u1');
      assert.equal(two[1].rank, 2);
    });
  });

  describe('computeSeasonHistoryKpis', () => {
    it('returns finite zeroes with no NaN or Infinity when history is empty', () => {
      const empty = computeSeasonHistoryKpis([]);
      assert.deepEqual(empty, {
        orderedHistory: [],
        count: 0,
        maxPoints: 0,
        minPoints: 0,
        avgPoints: 0,
        bestMatchday: null,
      });
      assert.equal(Number.isFinite(empty.avgPoints), true);
      assert.equal(Number.isFinite(empty.maxPoints), true);
      assert.equal(Number.isFinite(empty.minPoints), true);
      assert.equal(computeSeasonBarHeightPct(0, empty.maxPoints), 18);
    });

    it('orders gameweeks descending and calculates exact KPIs', () => {
      const kpis = computeSeasonHistoryKpis([
        { matchday: 1, points: 40 },
        { matchday: 3, points: 90 },
        { matchday: 2, points: 50 },
      ]);

      assert.equal(kpis.count, 3);
      assert.deepEqual(
        kpis.orderedHistory.map((h) => h.matchday),
        [3, 2, 1]
      );
      assert.equal(kpis.maxPoints, 90);
      assert.equal(kpis.minPoints, 40);
      assert.equal(kpis.avgPoints, 60);
      assert.equal(kpis.bestMatchday?.matchday, 3);
      assert.equal(computeSeasonBarHeightPct(90, kpis.maxPoints), 100);
      assert.equal(computeSeasonBarHeightPct(0, 0), 18);
    });
  });
});
