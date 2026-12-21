import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCORING_RULES,
  SPORTMONKS_OWN_GOAL_TYPE_ID,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID,
  calculateEventPoints,
  calculateContextualPoints,
  calculateLivePointsFromSportmonks,
  formatCurrency,
  formatFullCurrency,
  calculatePlayerRating,
} from '../src/utils/scoringEngine.ts';
import { getPointsTierColor } from '../src/components/common/AnimatedScoreBadge.tsx';
import {
  calculateLivePointsFromSportmonksServer,
  calculateContextualPointsServer,
  computeTeamGoalsOnPitch,
  filterInWindowRoundFixtures,
  getRoundCloseTimestampMs,
  shouldKeepRoundActive,
  selectCandidateRound,
  computeUpdatedActionTimeline,
  SPORTMONKS_OWN_GOAL_TYPE_ID as SERVER_OWN_GOAL_TYPE_ID,
  SPORTMONKS_PENALTY_MISSED_TYPE_ID as SERVER_PENALTY_MISSED_TYPE_ID,
  SPORTMONKS_PASS_ERROR_TYPE_ID as SERVER_PASS_ERROR_TYPE_ID,
  SPORTMONKS_CROSS_ERROR_TYPE_ID as SERVER_CROSS_ERROR_TYPE_ID,
} from '../functions/src/sportmonksScoring.ts';
import {
  generateRandomStarterSquad,
  resolveStarterFormationAndSlots,
  STARTER_SQUAD_TARGET_VALUE,
} from '../src/data/superligaAll16ClubsPlayers.ts';

describe('SuperManager Scoring Engine Tests', () => {
  describe('Event Points Calculation', () => {
    it('should award correct points for attacking events', () => {
      assert.equal(calculateEventPoints('goal'), 50);
      assert.equal(calculateEventPoints('penalty_goal'), 40);
      assert.equal(calculateEventPoints('assist'), 25);
      assert.equal(calculateEventPoints('shot_on_target'), 10);
      assert.equal(calculateEventPoints('key_pass'), 5);
      assert.equal(calculateEventPoints('dribble_success'), 5);
      assert.equal(calculateEventPoints('penalty_won'), 15);
      assert.equal(calculateEventPoints('pass_forward'), 1);
      assert.equal(calculateEventPoints('long_pass'), 3);
      assert.equal(calculateEventPoints('cross_successful'), 3);
    });

    it('should deduct correct points for attacking mistakes', () => {
      assert.equal(calculateEventPoints('pass_error'), -1);
      assert.equal(calculateEventPoints('cross_error'), -2);
      assert.equal(calculateEventPoints('dispossessed'), -3);
      assert.equal(calculateEventPoints('offside'), -3);
      assert.equal(calculateEventPoints('shot_missed'), -3);
      assert.equal(calculateEventPoints('big_chance_missed'), -25);
      assert.equal(calculateEventPoints('penalty_missed'), -30);
    });

    it('should award correct points for defensive events', () => {
      assert.equal(calculateEventPoints('tackle'), 3);
      assert.equal(calculateEventPoints('last_man_tackle'), 10);
      assert.equal(calculateEventPoints('clearance'), 1);
      assert.equal(calculateEventPoints('interception'), 3);
      assert.equal(calculateEventPoints('duel_won'), 3);
      assert.equal(calculateEventPoints('aerial_won'), 3);
      assert.equal(calculateEventPoints('shot_blocked'), 1);
      assert.equal(calculateEventPoints('goal_line_clearance'), 25);
    });

    it('should deduct correct points for defensive mistakes and discipline', () => {
      assert.equal(calculateEventPoints('duel_lost'), -3);
      assert.equal(calculateEventPoints('aerial_lost'), -3);
      assert.equal(calculateEventPoints('dribbled_past'), -3);
      assert.equal(calculateEventPoints('error_lead_to_shot'), -10);
      assert.equal(calculateEventPoints('error_lead_to_goal'), -25);
      assert.equal(calculateEventPoints('foul'), -3);
      assert.equal(calculateEventPoints('yellow_card'), -15);
      assert.equal(calculateEventPoints('red_card'), -50);
      assert.equal(calculateEventPoints('penalty_conceded'), -15);
    });

    it('should award correct points for goalkeeper actions', () => {
      assert.equal(calculateEventPoints('penalty_save'), 50);
      assert.equal(calculateEventPoints('save'), 5);
      assert.equal(calculateEventPoints('save_in_box'), 10);
      assert.equal(calculateEventPoints('punch'), 3);
      assert.equal(calculateEventPoints('keeper_sweeper'), 5);
      assert.equal(calculateEventPoints('high_claim'), 3);
      assert.equal(calculateEventPoints('team_goal_conceded', 'GK'), -10);
      assert.equal(calculateEventPoints('team_goal_conceded', 'DEF'), -5);
    });
  });

  describe('Contextual Points Calculation', () => {
    it('should award starter bonus and minutes bonus for 90 minutes played', () => {
      const result = calculateContextualPoints({
        position: 'MID',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 2,
        teamGoalsAgainst: 1,
        isFinished: true,
      });

      assert.equal(result.starterBonus, 5);
      assert.equal(result.minutesBonus, 9); // Math.floor(90 / 10) * 1 = 9p
      assert.equal(result.matchResultBonus, 15); // Win (+15p)
    });

    it('should award substitute bonus (+1p) when entering from bench', () => {
      const result = calculateContextualPoints({
        position: 'FWD',
        minutesPlayed: 20,
        isStarter: false,
        teamGoalsFor: 1,
        teamGoalsAgainst: 1,
        isFinished: true,
      });

      assert.equal(result.starterBonus, 1); // substitute bonus = +1p
      assert.equal(result.subOutPenalty, 0);
      assert.equal(result.minutesBonus, 2); // Math.floor(20 / 10) = 2p
      assert.equal(result.matchResultBonus, 0); // Draw (0p)

      const serverResult = calculateContextualPointsServer({
        position: 'FWD',
        minutesPlayed: 20,
        isStarter: false,
        teamGoalsFor: 1,
        teamGoalsAgainst: 1,
        isFinished: true,
      });
      assert.equal(serverResult.starterBonus, 1);
      assert.equal(serverResult.subOutPenalty, 0);
      assert.equal(serverResult.totalContextualPoints, result.totalContextualPoints);
    });

    it('should apply -1p penalty when a starter is substituted out (client & server parity)', () => {
      const result = calculateContextualPoints({
        position: 'MID',
        minutesPlayed: 70,
        isStarter: true,
        wasSubstitutedOut: true,
        teamGoalsFor: 2,
        teamGoalsAgainst: 0,
        isFinished: true,
      });

      assert.equal(result.starterBonus, 5);
      assert.equal(result.subOutPenalty, -1);
      assert.equal(result.minutesBonus, 7);
      assert.equal(result.matchResultBonus, 15);
      // 5 (titular) - 1 (schimbat) + 10 (2 goluri echipa) + 7 (70') + 15 (victorie) = 36p
      assert.equal(result.totalContextualPoints, 36);

      const serverResult = calculateContextualPointsServer({
        position: 'MID',
        minutesPlayed: 70,
        isStarter: true,
        wasSubstitutedOut: true,
        teamGoalsFor: 2,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(serverResult.starterBonus, 5);
      assert.equal(serverResult.subOutPenalty, -1);
      assert.equal(serverResult.totalContextualPoints, 36);
    });

    it('should award clean sheet bonus only to GK and DEF when conceded is 0 and >= 60 min', () => {
      const gkResult = calculateContextualPoints({
        position: 'GK',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(gkResult.cleanSheetPoints, 30);

      const defResult = calculateContextualPoints({
        position: 'DEF',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(defResult.cleanSheetPoints, 15);

      const midResult = calculateContextualPoints({
        position: 'MID',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(midResult.cleanSheetPoints, 0);

      const shortDefResult = calculateContextualPoints({
        position: 'DEF',
        minutesPlayed: 45,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(shortDefResult.cleanSheetPoints, 0); // Under 60 min = 0p clean sheet
    });

    it('should handle match results correctly (Win, Draw, Loss)', () => {
      const win = calculateContextualPoints({
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 3,
        teamGoalsAgainst: 0,
        isFinished: true,
      });
      assert.equal(win.matchResultBonus, 15);

      const draw = calculateContextualPoints({
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 1,
        isFinished: true,
      });
      assert.equal(draw.matchResultBonus, 0);
      assert.ok(!draw.breakdown.some((b) => b.includes('Egal')));

      const serverDraw = calculateContextualPointsServer({
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 1,
        teamGoalsAgainst: 1,
        isFinished: true,
      });
      assert.equal(serverDraw.matchResultBonus, 0);

      const loss = calculateContextualPoints({
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 0,
        teamGoalsAgainst: 2,
        isFinished: true,
      });
      assert.equal(loss.matchResultBonus, -15);
    });

    it('should deduct -10p per goal conceded for GK (-20p for 2 goals) vs -5p for DEF (-10p for 2 goals)', () => {
      const gkRes = calculateContextualPoints({
        position: 'GK',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 0,
        teamGoalsAgainst: 2,
        isFinished: false,
      });
      assert.equal(gkRes.teamConcededPoints, -20);
      assert.ok(gkRes.breakdown.includes('Gol primit: 2 × (-10p)'));
      assert.ok(!gkRes.breakdown.some((b) => b.includes('Gol primit de echipă')));
      // +5 (titular) - 20 (2 goluri primite portar) = -15
      assert.equal(gkRes.totalContextualPoints, -15);

      const gkServer = calculateContextualPointsServer({
        position: 'GK',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 0,
        teamGoalsAgainst: 2,
        isFinished: false,
      });
      assert.equal(gkServer.teamConcededPoints, -20);
      assert.equal(gkServer.totalContextualPoints, -15);

      const defRes = calculateContextualPoints({
        position: 'DEF',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 0,
        teamGoalsAgainst: 2,
        isFinished: false,
      });
      assert.equal(defRes.teamConcededPoints, -10);
      assert.ok(defRes.breakdown.includes('Gol primit de echipă: 2 × (-5p)'));
      assert.equal(defRes.totalContextualPoints, -5);

      const defServer = calculateContextualPointsServer({
        position: 'DEF',
        minutesPlayed: 90,
        isStarter: true,
        teamGoalsFor: 0,
        teamGoalsAgainst: 2,
        isFinished: false,
      });
      assert.equal(defServer.teamConcededPoints, -10);
      assert.equal(defServer.totalContextualPoints, -5);
    });

    it('should return 0 contextual points when minutesPlayed is 0 for every position and result', () => {
      for (const position of ['GK', 'DEF', 'MID', 'FWD'] as const) {
        for (const isStarter of [false, true]) {
          for (const [teamGoalsFor, teamGoalsAgainst] of [
            [2, 0],
            [1, 1],
            [0, 3],
          ]) {
            const res = calculateContextualPoints({
              position,
              minutesPlayed: 0,
              isStarter,
              wasSubstitutedOut: true,
              teamGoalsFor,
              teamGoalsAgainst,
              isFinished: true,
            });
            assert.equal(res.totalContextualPoints, 0);
            assert.equal(res.cleanSheetPoints, 0);
            assert.equal(res.starterBonus, 0);
            assert.equal(res.subOutPenalty, 0);
            assert.equal(res.minutesBonus, 0);
            assert.equal(res.matchResultBonus, 0);
            assert.equal(res.teamScoredPoints, 0);
            assert.equal(res.teamConcededPoints, 0);
          }
        }
      }
    });
  });

  describe('Sportmonks Actions Points Calculation', () => {
    it('should correctly sum action points from Sportmonks feed items', () => {
      const details = [
        { type_id: 52, value: 1 }, // Goal: +50p
        { type_id: 79, value: 1 }, // Assist: +25p
        { type_id: 86, value: 2 }, // Shots on target: 2 * 10 = +20p
        { type_id: 116, value: 30 }, // Accurate passes: 30 * 1 = +30p
        { type_id: 84, value: 1 }, // Yellow card: -15p
      ];

      const points = calculateLivePointsFromSportmonks(details);
      // 50 + 25 + 20 + 30 - 15 = 110
      assert.equal(points, 110);
    });

    it('should apply red card penalty of -50p without double counting', () => {
      const details = [
        { type_id: 52, value: 1 }, // Goal: +50p
        { type_id: 83, value: 1 }, // Red card: -50p
      ];
      const points = calculateLivePointsFromSportmonks(details);
      assert.equal(points, 0);
    });

    it('should maintain 100% client vs server parity on deduplicated Sportmonks v3 rules & own goals', () => {
      assert.equal(SPORTMONKS_OWN_GOAL_TYPE_ID, SERVER_OWN_GOAL_TYPE_ID);
      assert.equal(SCORING_RULES.OWN_GOAL, -25);
      assert.equal(calculateEventPoints('own_goal'), -25);

      const assertParity = (
        label: string,
        details: Array<{ type_id: number; value?: number; data?: { value?: number } }>,
        expected: number
      ) => {
        const clientPts = calculateLivePointsFromSportmonks(details);
        const serverPts = calculateLivePointsFromSportmonksServer(details);
        assert.equal(clientPts, expected, `${label} (client=${clientPts}, expected=${expected})`);
        assert.equal(serverPts, expected, `${label} (server=${serverPts}, expected=${expected})`);
        assert.equal(clientPts, serverPts, `${label} parity mismatch`);
      };

      // Parade portar: 57 include si 104 => (3 - 1)*5 + 1*10 = 20p (nu 25p)
      assertParity(
        'GK saves deduplication (57 + 104)',
        [
          { type_id: 57, value: 3 },
          { type_id: 104, value: 1 },
        ],
        20
      );

      // Pase: 116=10, 27269=3 => 7*1 + 3*2 = 13p (nu 16p); fara 116 => 3*2 = 6p
      assertParity(
        'Passes overlap (116 + 27269)',
        [
          { type_id: 116, value: 10 },
          { type_id: 27269, value: 3 },
        ],
        13
      );
      assertParity(
        'Final third passes without 116',
        [{ type_id: 27269, value: 3 }],
        6
      );

      // Aliasuri duplicate
      assertParity(
        'Tackles duplicate (27267 overrides 78)',
        [
          { type_id: 78, value: 4 },
          { type_id: 27267, value: 2 },
        ],
        6
      );
      assertParity('Tackles fallback 78 without 27267', [{ type_id: 78, value: 4 }], 12);

      assertParity(
        'Interceptions duplicate (100 overrides 66)',
        [
          { type_id: 100, value: 2 },
          { type_id: 66, value: 2 },
        ],
        6
      );
      assertParity('Interceptions fallback 66 without 100', [{ type_id: 66, value: 2 }], 6);

      assertParity(
        'Long passes duplicate (123 overrides 27264)',
        [
          { type_id: 123, value: 2 },
          { type_id: 27264, value: 2 },
        ],
        6
      );
      assertParity('Long passes fallback 27264 without 123', [{ type_id: 27264, value: 2 }], 6);

      // ID-uri eliminate vs ID-uri active pastrate
      assertParity(
        'Removed IDs yield 0p',
        [
          { type_id: 58, value: 3 },
          { type_id: 102, value: 2 },
          { type_id: 89, value: 4 },
          { type_id: 62, value: 5 },
          { type_id: 126, value: 1 },
        ],
        0
      );
      assertParity('Blocked shot 97 active (+1p)', [{ type_id: 97, value: 1 }], 1);
      assertParity('Clearance 101 active (+1p)', [{ type_id: 101, value: 1 }], 1);
      assertParity('Last man tackle 583 active (+10p)', [{ type_id: 583, value: 1 }], 10);
      assertParity('Aerial lost 27266 active (-3p)', [{ type_id: 27266, value: 1 }], -3);
      assertParity('Offside 51 active (-3p)', [{ type_id: 51, value: 1 }], -3);
      assertParity('Error lead to shot 48997 active (-10p)', [{ type_id: 48997, value: 1 }], -10);
      assertParity('Foul 56 active', [{ type_id: 56, value: 1 }], -3);
      assertParity('Penalty saved 113 active (+50p)', [{ type_id: 113, value: 1 }], 50);

      // Autogol -25p & Penalty ratat -30p
      assertParity('Own goal synthetic detail', [{ type_id: SPORTMONKS_OWN_GOAL_TYPE_ID, value: 1 }], -25);
      assert.equal(SPORTMONKS_PENALTY_MISSED_TYPE_ID, SERVER_PENALTY_MISSED_TYPE_ID);
      assertParity('Penalty missed synthetic detail (-30p)', [{ type_id: SPORTMONKS_PENALTY_MISSED_TYPE_ID, value: 1 }], -30);

      // Gol din actiune vs gol din penalty (deduplicare 52 + 111)
      assertParity(
        'Open-play + penalty goal deduplication (52:2, 111:1 => 1x50 + 1x40 = 90p)',
        [
          { type_id: 52, value: 2 },
          { type_id: 111, value: 1 },
        ],
        90
      );

      // Sportmonks v3: 115 = Penalty Won (+15p), 114 = Penalty Committed (-15p), 85 = Yellow-Red (-50p anuleaza 84)
      assert.equal(SPORTMONKS_PASS_ERROR_TYPE_ID, SERVER_PASS_ERROR_TYPE_ID);
      assert.equal(SPORTMONKS_CROSS_ERROR_TYPE_ID, SERVER_CROSS_ERROR_TYPE_ID);
      assertParity('Penalty won 115 (+15p)', [{ type_id: 115, value: 1 }], 15);
      assertParity('Penalty committed 114 (-15p)', [{ type_id: 114, value: 1 }], -15);
      assertParity('Second yellow 85 (-50p) cancels yellow 84', [{ type_id: 84, value: 1 }, { type_id: 85, value: 1 }], -50);
      assertParity('Invalid legacy ID 82 ignored (0p)', [{ type_id: 82, value: 1 }], 0);
      assertParity('Goals conceded 88 ignored in action points (handled contextually)', [{ type_id: 88, value: 2 }], 0);
      assertParity(
        'Pass errors (80:10, 116:7) + penalty committed 114 (-11p)',
        [
          { type_id: 80, value: 10 },
          { type_id: 116, value: 7 },
          { type_id: 114, value: 1 },
        ],
        -11
      );
      assertParity(
        'Cross errors (98:4, 99:1 => +3 - 6 = -3p)',
        [
          { type_id: 98, value: 4 },
          { type_id: 99, value: 1 },
        ],
        -3
      );
    });
  });

  describe('Currency and Rating Utilities', () => {
    it('should format currency values with thousand separators in Romanian format', () => {
      assert.equal(formatCurrency(5000000), '€5.000.000');
      assert.equal(formatCurrency(1250000), '€1.250.000');
      assert.equal(formatFullCurrency(750000), '€750.000');
    });

    it('should compute player rating scale from matchday points', () => {
      assert.equal(calculatePlayerRating({ pointsMatchday: -5 } as any), 5.5);
      assert.equal(calculatePlayerRating({ pointsMatchday: 10 } as any), 6.2);
      assert.equal(calculatePlayerRating({ pointsMatchday: 20 } as any), 7.4);
      assert.equal(calculatePlayerRating({ pointsMatchday: 30 } as any), 8.3);
      assert.equal(calculatePlayerRating({ pointsMatchday: 40 } as any), 9.1);
      assert.equal(calculatePlayerRating({ pointsMatchday: 55 } as any), 9.8);
    });
  });

  describe('Starter Squad Generator (11 jucători / 10M EUR)', () => {
    it('should always generate 11 players (1 GK, 3-4 DEF, 3-5 MID, 1-3 FWD) valued ~10M EUR', () => {
      for (let i = 0; i < 15; i++) {
        const squad = generateRandomStarterSquad(undefined, { maxSameClubPlayers: 3 });
        assert.equal(squad.length, 11);

        const gks = squad.filter((p) => p.position === 'GK').length;
        const defs = squad.filter((p) => p.position === 'DEF').length;
        const mids = squad.filter((p) => p.position === 'MID').length;
        const fwds = squad.filter((p) => p.position === 'FWD').length;

        assert.equal(gks, 1);
        assert.ok(defs >= 3 && defs <= 4, `Expected 3-4 DEF, got ${defs}`);
        assert.ok(mids >= 3 && mids <= 5, `Expected 3-5 MID, got ${mids}`);
        assert.ok(fwds >= 1 && fwds <= 3, `Expected 1-3 FWD, got ${fwds}`);
        assert.equal(defs + mids + fwds, 10);

        const totalValue = squad.reduce((sum, p) => sum + p.marketValue, 0);
        assert.ok(
          Math.abs(totalValue - STARTER_SQUAD_TARGET_VALUE) <= 1_500_000,
          `Expected starter value ~10M EUR, got ${totalValue}`
        );

        const resolved = resolveStarterFormationAndSlots(squad);
        const filledSlots = Object.values(resolved.startingSlots).filter(Boolean);
        assert.equal(filledSlots.length, 11);
      }
    });
  });

  describe('computeUpdatedActionTimeline (Server 1-Min Granular Diff)', () => {
    it('records type_id 41 (0 -> 1) at minute 24 as { minute: 24, typeId: 41, pts: -3 }', () => {
      const timeline = computeUpdatedActionTimeline(
        [],
        [{ type_id: 41, value: 1 }],
        [],
        24
      );
      assert.deepEqual(timeline, [{ minute: 24, typeId: 41, pts: -3 }]);
    });

    it('deduplicates 116 + 27269 at minute 26 (+1p and +2p) and adds incremental actions at minute 27', () => {
      const tick1 = computeUpdatedActionTimeline(
        [],
        [
          { type_id: 116, value: 3 },
          { type_id: 27269, value: 1 },
        ],
        [],
        26
      );
      assert.deepEqual(tick1, [
        { minute: 26, typeId: 116, pts: 1 },
        { minute: 26, typeId: 116, pts: 1 },
        { minute: 26, typeId: 27269, pts: 2 },
      ]);

      // În minutul 27 apare încă o pasă în treimea adversă (116: 4, 27269: 2 -> delta 116 = 0, delta 27269 = +1)
      const tick2 = computeUpdatedActionTimeline(
        [
          { type_id: 116, value: 3 },
          { type_id: 27269, value: 1 },
        ],
        [
          { type_id: 116, value: 4 },
          { type_id: 27269, value: 2 },
        ],
        tick1,
        27
      );
      assert.deepEqual(tick2, [
        { minute: 26, typeId: 116, pts: 1 },
        { minute: 26, typeId: 116, pts: 1 },
        { minute: 26, typeId: 27269, pts: 2 },
        { minute: 27, typeId: 27269, pts: 2 },
      ]);
    });

    it('removes the last matching entry when a counter decreases (2 -> 1)', () => {
      const prevTimeline = [
        { minute: 12, typeId: 41, pts: -3 },
        { minute: 24, typeId: 116, pts: 1 },
        { minute: 31, typeId: 41, pts: -3 },
      ];
      const nextTimeline = computeUpdatedActionTimeline(
        [
          { type_id: 41, value: 2 },
          { type_id: 116, value: 1 },
        ],
        [
          { type_id: 41, value: 1 },
          { type_id: 116, value: 1 },
        ],
        prevTimeline,
        32
      );
      assert.deepEqual(nextTimeline, [
        { minute: 12, typeId: 41, pts: -3 },
        { minute: 24, typeId: 116, pts: 1 },
      ]);
    });

    it('excludes protocol/meta types (52, 79, 83, 84, own goal, 119) and derives pass errors (80 - 116)', () => {
      const timeline = computeUpdatedActionTimeline(
        [],
        [
          { type_id: 119, value: 40 },
          { type_id: 52, value: 1 },
          { type_id: 79, value: 1 },
          { type_id: 84, value: 1 },
          { type_id: 83, value: 1 },
          { type_id: SERVER_OWN_GOAL_TYPE_ID, value: 1 },
          { type_id: 80, value: 5 },
          { type_id: 116, value: 3 },
        ],
        [],
        40
      );
      assert.deepEqual(timeline, [
        { minute: 40, typeId: 116, pts: 1 },
        { minute: 40, typeId: 116, pts: 1 },
        { minute: 40, typeId: 116, pts: 1 },
        { minute: 40, typeId: SERVER_PASS_ERROR_TYPE_ID, pts: -1 },
        { minute: 40, typeId: SERVER_PASS_ERROR_TYPE_ID, pts: -1 },
      ]);
    });

    it('records 115 (+15p), 114 (-15p) and cross errors (98 - 99 -> 999098 -2p) in actionTimeline', () => {
      const timeline = computeUpdatedActionTimeline(
        [],
        [
          { type_id: 115, value: 1 },
          { type_id: 114, value: 1 },
          { type_id: 98, value: 2 },
          { type_id: 99, value: 1 },
        ],
        [],
        55
      );
      assert.deepEqual(timeline, [
        { minute: 55, typeId: 99, pts: 3 },
        { minute: 55, typeId: SERVER_CROSS_ERROR_TYPE_ID, pts: -2 },
        { minute: 55, typeId: 115, pts: 15 },
        { minute: 55, typeId: 114, pts: -15 },
      ]);
    });
  });

  describe('computeTeamGoalsOnPitch (Team Goal Interval for Substitutes)', () => {
    it('awards 0 team goal points to a half-time substitute when all 3 goals happened in the 1st half (10, 25, 40)', () => {
      const firstHalfGoals = [
        { id: 1, type_id: 14, minute: 10, participant_id: 501 },
        { id: 2, type_id: 14, minute: 25, participant_id: 501 },
        { id: 3, type_id: 16, minute: 40, participant_id: 501 },
      ];
      const res = computeTeamGoalsOnPitch(firstHalfGoals, 501, false, 46, null, 3, 0);
      assert.deepEqual(res, { scoredOnPitch: 0, concededOnPitch: 0 });

      const ctx = calculateContextualPointsServer({
        position: 'MID',
        minutesPlayed: 45,
        isStarter: false,
        teamGoalsFor: 3,
        teamGoalsAgainst: 0,
        isFinished: false,
        teamGoalsScoredOnPitch: res.scoredOnPitch,
        teamGoalsConcededOnPitch: res.concededOnPitch,
      });
      // Doar +1p intrat de pe bancă (fără +15p din cele 3 goluri din prima repriză)
      assert.equal(ctx.starterBonus, 1);
      assert.equal(ctx.teamScoredPoints, 0);
      assert.equal(ctx.totalContextualPoints, 1);
    });

    it('awards +5p for a goal scored after sub-in (min 60) and ignores 1st half goals', () => {
      const events = [
        { id: 1, type_id: 14, minute: 10, participant_id: 501 },
        { id: 2, type_id: 14, minute: 25, participant_id: 501 },
        { id: 3, type_id: 14, minute: 40, participant_id: 501 },
        { id: 4, type_id: 14, minute: 60, participant_id: 501 },
        { id: 5, type_id: 15, minute: 72, participant_id: 501 }, // autogol propriu -> gol primit de echipa 501
      ];
      const res = computeTeamGoalsOnPitch(events, 501, false, 46, null, 4, 1);
      assert.deepEqual(res, { scoredOnPitch: 1, concededOnPitch: 1 });
    });

    it('excludes goals scored after a starter is substituted out (min 85 > subOut 70)', () => {
      const events = [
        { id: 1, type_id: 14, minute: 22, participant_id: 501 },
        { id: 2, type_id: 14, minute: 85, participant_id: 501 },
        { id: 3, type_id: 17, minute: 88, participant_id: 501 }, // penalty ratat - nu e gol
      ];
      const res = computeTeamGoalsOnPitch(events, 501, true, null, 70, 2, 0);
      assert.deepEqual(res, { scoredOnPitch: 1, concededOnPitch: 0 });
    });

    it('returns 0/0 for substitute with known subInMinute when events lack goal details', () => {
      const res = computeTeamGoalsOnPitch([], 501, false, 46, null, 3, 0);
      assert.deepEqual(res, { scoredOnPitch: 0, concededOnPitch: 0 });
    });
  });

  describe('shouldKeepRoundActive & getRoundCloseTimestampMs (05:00 Europe/Bucharest)', () => {
    const HOUR_MS = 60 * 60 * 1000;
    const monday2000Eet = Date.UTC(2026, 11, 14, 18, 0, 0); // Luni 20:00 EET (UTC+2)
    const monday2330Eet = Date.UTC(2026, 11, 14, 21, 30, 0); // Luni 23:30 EET
    const tuesday0459Eet = Date.UTC(2026, 11, 15, 2, 59, 0); // Marti 04:59 EET
    const tuesday0500Eet = Date.UTC(2026, 11, 15, 3, 0, 0); // Marti 05:00 EET

    it('keeps Round 19 active when 6 matches are FT, 1 is postponed (POSTP), and 1 is scheduled Monday evening (NS)', () => {
      const checkNow = Date.UTC(2026, 11, 14, 16, 0, 0); // Luni 18:00 EET
      const fixtures = [
        ...Array.from({ length: 6 }, (_, i) => ({
          isFinished: true,
          isLive: false,
          _isCancelledOrPostponed: false,
          kickoffTimestamp: checkNow - (48 - i * 4) * HOUR_MS,
        })),
        {
          isFinished: false,
          isLive: false,
          _isCancelledOrPostponed: true, // Arges vs Craiova amanat
          kickoffTimestamp: checkNow - 24 * HOUR_MS,
        },
        {
          isFinished: false,
          isLive: false,
          _isCancelledOrPostponed: false, // Otelul vs Petrolul luni 20:00 EET
          kickoffTimestamp: monday2000Eet,
        },
      ];
      assert.equal(shouldKeepRoundActive(fixtures, checkNow), true);
    });

    it('keeps Round 19 active on Monday 23:30 EET and Tuesday 04:59 EET after Monday 20:00 EET kickoff', () => {
      const fixtures = [
        ...Array.from({ length: 6 }, (_, i) => ({
          isFinished: true,
          isLive: false,
          _isCancelledOrPostponed: false,
          kickoffTimestamp: monday2000Eet - (24 + i * 3) * HOUR_MS,
        })),
        {
          isFinished: true,
          isLive: false,
          _isCancelledOrPostponed: false,
          kickoffTimestamp: monday2000Eet,
        },
        {
          isFinished: false,
          isLive: false,
          isPostponed: true,
          kickoffTimestamp: monday2000Eet + 24 * HOUR_MS,
        },
      ];

      assert.equal(getRoundCloseTimestampMs(fixtures), tuesday0500Eet);
      assert.equal(shouldKeepRoundActive(fixtures, monday2330Eet), true);
      assert.equal(shouldKeepRoundActive(fixtures, tuesday0459Eet), true);
    });

    it('closes Round 19 and advances to Round 20 at Tuesday 05:00 EET, ignoring postponed matches', () => {
      const fixtures = [
        ...Array.from({ length: 7 }, (_, i) => ({
          isFinished: true,
          isLive: false,
          _isCancelledOrPostponed: false,
          kickoffTimestamp: i === 6 ? monday2000Eet : monday2000Eet - (12 + i * 3) * HOUR_MS,
        })),
        {
          isFinished: false,
          isLive: false,
          _isCancelledOrPostponed: true, // POSTP nu blocheaza inchiderea la 05:00
          kickoffTimestamp: monday2000Eet + 48 * HOUR_MS,
        },
      ];

      assert.equal(shouldKeepRoundActive(fixtures, tuesday0500Eet), false);
    });

    it('handles EEST (+03:00) summer time accurately for 05:00 Europe/Bucharest', () => {
      const summerSunday2100Eest = Date.UTC(2026, 7, 9, 18, 0, 0); // Duminica 21:00 EEST
      const summerMonday0500Eest = Date.UTC(2026, 7, 10, 2, 0, 0); // Luni 05:00 EEST
      assert.equal(
        getRoundCloseTimestampMs([{ kickoffTimestamp: summerSunday2100Eest }]),
        summerMonday0500Eest
      );
    });

    it('Etapa 19 real scenario: excludes NS match rescheduled to 2027-01-28 (isPostponed: false) from close time and active check', () => {
      const fridayDec11 = Date.UTC(2026, 11, 11, 18, 0, 0);
      const saturdayDec12 = Date.UTC(2026, 11, 12, 15, 0, 0);
      const sundayDec13 = Date.UTC(2026, 11, 13, 18, 30, 0);
      const mondayDec14Latest = Date.UTC(2026, 11, 14, 17, 30, 0); // Ultimul meci FT (19:30 EET)
      const rescheduledJan28 = Date.UTC(2027, 0, 28, 0, 0, 0); // Arges vs Craiova NS
      const expectedCloseTue0500Eet = Date.UTC(2026, 11, 15, 3, 0, 0); // 2026-12-15 05:00 EET
      const tuesday1645Eet = Date.UTC(2026, 11, 15, 14, 45, 0); // 2026-12-15 16:45 EET
      const round20Start = Date.UTC(2026, 11, 18, 18, 0, 0);

      const round19Fixtures = [
        { id: 'f1', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: fridayDec11 },
        { id: 'f2', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: saturdayDec12 },
        { id: 'f3', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: saturdayDec12 + 3 * HOUR_MS },
        { id: 'f4', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: saturdayDec12 + 6 * HOUR_MS },
        { id: 'f5', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: sundayDec13 - 3 * HOUR_MS },
        { id: 'f6', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: sundayDec13 },
        { id: 'f7', isFinished: true, isLive: false, isPostponed: false, kickoffTimestamp: mondayDec14Latest },
        { id: 'arges_craiova', isFinished: false, isLive: false, isPostponed: false, kickoffTimestamp: rescheduledJan28 },
      ];

      // 1. Chiar si fara optiuni de runda (>7 zile de la primul meci), meciul din 28 ian este exclus
      const filteredNoOpts = filterInWindowRoundFixtures(round19Fixtures);
      assert.equal(filteredNoOpts.length, 7);
      assert.equal(filteredNoOpts.some((f) => f.id === 'arges_craiova'), false);

      // 2. Cu optiuni de runda (nextRoundFirstKickoffMs), rezultatul e identic
      const filteredWithOpts = filterInWindowRoundFixtures(round19Fixtures, {
        nextRoundFirstKickoffMs: round20Start,
        roundEndMs: Date.UTC(2027, 0, 28, 23, 59, 59),
      });
      assert.equal(filteredWithOpts.length, 7);

      // 3. Ora de inchidere e 2026-12-15 05:00 EET (NU ianuarie 2027)
      assert.equal(getRoundCloseTimestampMs(round19Fixtures), expectedCloseTue0500Eet);

      // 4. La 2026-12-15 16:45 EET etapa 19 nu mai e tinuta activa
      assert.equal(shouldKeepRoundActive(round19Fixtures, tuesday1645Eet), false);
      assert.equal(
        shouldKeepRoundActive(round19Fixtures, tuesday1645Eet, { nextRoundFirstKickoffMs: round20Start }),
        false
      );
    });

    it('selectCandidateRound: pe 2026-12-21 alege Etapa 20 (NU Etapa 19) chiar dacă Sportmonks scoate is_current și ambele au finished: false', () => {
      const dec21_1600Utc = Date.UTC(2026, 11, 21, 16, 0, 0);
      const rounds = [
        {
          id: 19,
          name: '19',
          starting_at: '2026-12-11',
          ending_at: '2026-12-14',
          finished: false,
          is_current: false,
        },
        {
          id: 20,
          name: '20',
          starting_at: '2026-12-18',
          ending_at: '2026-12-21',
          finished: false,
          is_current: false,
        },
        {
          id: 21,
          name: '21',
          starting_at: '2027-01-16',
          ending_at: '2027-01-19',
          finished: false,
          is_current: false,
        },
      ];

      // Chiar dacă existingAutoMinRound a apucat să fie 19 sau lipsește, fereastra calendaristică alege Etapa 20
      const selectedNoMin = selectCandidateRound(rounds, dec21_1600Utc);
      assert.equal(selectedNoMin?.name, '20');

      const selectedFrom19 = selectCandidateRound(rounds, dec21_1600Utc, 19);
      assert.equal(selectedFrom19?.name, '20');
    });

    it('selectCandidateRound: anti-regresie — cu minRoundNumber = 20 nu regresează niciodată la Etapa 19 chiar cu is_current: true', () => {
      const dec21_1600Utc = Date.UTC(2026, 11, 21, 16, 0, 0);
      const rounds = [
        {
          id: 19,
          name: '19',
          starting_at: '2026-12-11',
          ending_at: '2026-12-14',
          finished: false,
          is_current: true,
        },
        {
          id: 20,
          name: '20',
          starting_at: '2026-12-18',
          ending_at: '2026-12-21',
          finished: false,
          is_current: false,
        },
        {
          id: 21,
          name: '21',
          starting_at: '2027-01-16',
          ending_at: '2027-01-19',
          finished: false,
          is_current: false,
        },
      ];

      const selected = selectCandidateRound(rounds, dec21_1600Utc, 20);
      assert.equal(selected?.name, '20');
    });
  });

  describe('getPointsTierColor (Score Tier Thresholds)', () => {
    it('returns the expected color classes for <0, <25, <100, <150 and >=150', () => {
      assert.ok(getPointsTierColor(-5).includes('text-orange-600'));
      assert.ok(getPointsTierColor(0).includes('text-yellow-400'));
      assert.ok(getPointsTierColor(24).includes('text-yellow-400'));
      assert.ok(getPointsTierColor(25).includes('text-white'));
      assert.ok(getPointsTierColor(99).includes('text-white'));
      assert.ok(getPointsTierColor(100).includes('text-green-500'));
      assert.ok(getPointsTierColor(149).includes('text-green-500'));
      assert.ok(getPointsTierColor(150).includes('text-[#39ff14]'));
      assert.ok(getPointsTierColor(180).includes('text-[#39ff14]'));
    });
  });
});
