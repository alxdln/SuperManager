import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlayerCurrentMatchdayPoints } from '../src/utils/livePoints';
import type { Fixture } from '../src/types/football';

describe('resolvePlayerCurrentMatchdayPoints', () => {
  it('întoarce 0 pentru jucător cu meci programat în viitor, chiar dacă are pointsMatchday vechi (ex. Yeboah 75p) și scor în map', () => {
    const yeboah = {
      id: 'sl_p_corvinul_eyeboah_11b3',
      clubId: 'corvinul',
      sportmonksId: 37580629,
      pointsMatchday: 75,
      lastMatchDetails: {
        fixtureId: '19729649',
        gameweek: 18,
        opponentClubId: 'fcsb',
        points: 75,
        minutesPlayed: 90,
        contextualPoints: { cleanSheet: 0, starter: 5, minutes: 9, result: 15 },
        breakdownPoints: {},
        finalizedAt: '2026-12-06T20:00:00.000Z',
      },
    };

    const saturdayFixture: Fixture = {
      id: 'fix_19999001',
      round: 19,
      homeClubId: 'corvinul',
      awayClubId: 'rapid',
      homeScore: 0,
      awayScore: 0,
      minute: 0,
      isLive: false,
      isFinished: false,
      scheduledTime: 'Sâmbătă, 17:00',
      stadium: 'Corvinul Arena',
      events: [],
    };

    const staleScoresMap = new Map<number, number>([[37580629, 75]]);

    const pts = resolvePlayerCurrentMatchdayPoints({
      player: yeboah,
      fixture: saturdayFixture,
      currentSeasonGameweek: 19,
      sportmonksScores: staleScoresMap,
      sportmonksActiveMatches: [],
    });

    assert.equal(pts, 0);
  });

  it('întoarce 0 fără fixture mapat când lastMatchDetails aparține unei etape anterioare', () => {
    const pts = resolvePlayerCurrentMatchdayPoints({
      player: {
        id: 'sl_p_corvinul_eyeboah_11b3',
        clubId: 'corvinul',
        sportmonksId: 37580629,
        pointsMatchday: 75,
        lastMatchDetails: {
          fixtureId: '19729649',
          gameweek: 18,
          opponentClubId: 'fcsb',
          points: 75,
          minutesPlayed: 90,
          contextualPoints: { cleanSheet: 0, starter: 5, minutes: 9, result: 15 },
          breakdownPoints: {},
          finalizedAt: '2026-12-06T20:00:00.000Z',
        },
      },
      fixture: null,
      currentSeasonGameweek: 19,
      sportmonksScores: new Map<number, number>([[37580629, 75]]),
      sportmonksActiveMatches: [],
    });

    assert.equal(pts, 0);
  });

  it('întoarce scorul live din sportmonksScores când meciul este LIVE (isLive: true)', () => {
    const liveFixture: Fixture = {
      id: 'fix_19999002',
      round: 19,
      homeClubId: 'corvinul',
      awayClubId: 'fcsb',
      homeScore: 1,
      awayScore: 0,
      minute: 54,
      isLive: true,
      isFinished: false,
      scheduledTime: 'LIVE',
      stadium: 'Arena',
      events: [],
    };

    const liveScores = new Map<number, number>([[37580629, 42]]);

    const withLiveScore = resolvePlayerCurrentMatchdayPoints({
      player: {
        id: 'sl_p_corvinul_eyeboah_11b3',
        clubId: 'corvinul',
        sportmonksId: 37580629,
        pointsMatchday: 75,
        lastMatchDetails: null,
      },
      fixture: liveFixture,
      currentSeasonGameweek: 19,
      sportmonksScores: liveScores,
      sportmonksActiveMatches: [{ id: 19999002, state: { short_name: '2ND_HALF' } }],
    });

    assert.equal(withLiveScore, 42);

    const withoutLiveEntry = resolvePlayerCurrentMatchdayPoints({
      player: {
        id: 'sl_p_corvinul_fabry_22',
        clubId: 'corvinul',
        sportmonksId: 182268,
        pointsMatchday: 80,
        lastMatchDetails: null,
      },
      fixture: liveFixture,
      currentSeasonGameweek: 19,
      sportmonksScores: liveScores,
      sportmonksActiveMatches: [{ id: 19999002, state: { short_name: '2ND_HALF' } }],
    });

    assert.equal(withoutLiveEntry, 0);
  });

  it('întoarce punctele oficiale din lastMatchDetails când meciul s-a terminat în etapa curentă', () => {
    const finishedFixture: Fixture = {
      id: 'fix_19999003',
      round: 19,
      homeClubId: 'corvinul',
      awayClubId: 'cfr',
      homeScore: 2,
      awayScore: 1,
      minute: 90,
      isLive: false,
      isFinished: true,
      scheduledTime: 'FT',
      stadium: 'Arena',
      events: [],
    };

    const pts = resolvePlayerCurrentMatchdayPoints({
      player: {
        id: 'sl_p_corvinul_eyeboah_11b3',
        clubId: 'corvinul',
        sportmonksId: 37580629,
        pointsMatchday: 75,
        lastMatchDetails: {
          fixtureId: '19999003',
          gameweek: 19,
          opponentClubId: 'cfr',
          points: 64,
          minutesPlayed: 90,
          contextualPoints: { cleanSheet: 0, starter: 5, minutes: 9, result: 15 },
          breakdownPoints: {},
          finalizedAt: '2026-12-11T21:00:00.000Z',
        },
      },
      fixture: finishedFixture,
      currentSeasonGameweek: 19,
      sportmonksScores: new Map<number, number>(),
      sportmonksActiveMatches: [],
    });

    assert.equal(pts, 64);
  });

  it('păstrează scorul provizoriu din fixture_player_stats când meciul este FT (isFinished: true) și nu e încă finalizat oficial', () => {
    const finishedFixture: Fixture = {
      id: 'fix_19999004',
      round: 19,
      homeClubId: 'corvinul',
      awayClubId: 'cfr',
      homeScore: 2,
      awayScore: 1,
      minute: 90,
      isLive: false,
      isFinished: true,
      scheduledTime: 'FT',
      stadium: 'Arena',
      events: [],
    };

    const provisionalScores = new Map<number, number>([[37580629, 88]]);

    const pts = resolvePlayerCurrentMatchdayPoints({
      player: {
        id: 'sl_p_corvinul_eyeboah_11b3',
        clubId: 'corvinul',
        sportmonksId: 37580629,
        pointsMatchday: 12,
        lastMatchDetails: {
          fixtureId: '19729649',
          gameweek: 18, // etapa anterioara, NU etapa 19
          opponentClubId: 'fcsb',
          points: 12,
          minutesPlayed: 90,
          contextualPoints: { cleanSheet: 0, starter: 5, minutes: 9, result: 15 },
          breakdownPoints: {},
          finalizedAt: '2026-12-06T20:00:00.000Z',
        },
      },
      fixture: finishedFixture,
      currentSeasonGameweek: 19,
      sportmonksScores: new Map<number, number>(),
      provisionalFinishedScores: provisionalScores,
      sportmonksActiveMatches: [],
    });

    assert.equal(pts, 88);
  });
});
