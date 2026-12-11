import type { Fixture, Player } from '../types/football';
import { CORVINUL_SPORTMONKS_PLAYER_MAP } from '../data/superligaAll16ClubsPlayers';

const NON_LIVE_MATCH_STATES = new Set([
  'FT',
  'ENDED',
  'AET',
  'FT_PEN',
  'FTP',
  'FINISHED',
  'NS',
  'TBA',
  'POSTP',
  'CANC',
  'ABAN',
  'SUSP',
  'DELAYED',
  'AWARDED',
  'WO',
]);

function mapParticipantToClubId(participant: any): string {
  if (typeof participant?.clubId === 'string' && participant.clubId.trim()) {
    return participant.clubId.trim();
  }
  const name =
    typeof participant === 'string'
      ? participant
      : participant?.name || participant?.short_code || '';
  const n = String(name || '').toLowerCase();

  if (n.includes('universitatea cluj') || n.includes('u cluj') || n.includes('ucluj')) return 'ucluj';
  if (n.includes('cfr') || n.includes('cluj')) return 'cfr';
  if (n.includes('fcsb') || n.includes('steaua')) return 'fcsb';
  if (n.includes('rapid') || n.includes('fc r')) return 'rapid';
  if (n.includes('craiova') || n.includes('ucv')) return 'craiova';
  if (n.includes('botosani') || n.includes('botoșani') || n.includes('botoşani') || n.includes('bot')) return 'botosani';
  if (n.includes('dinamo') || n.includes('din')) return 'dinamo';
  if (n.includes('petrolul') || n.includes('pet')) return 'petrolul';
  if (n.includes('farul') || n.includes('viitorul')) return 'farul';
  if (n.includes('otelul') || n.includes('oțelul') || n.includes('oţelul') || n.includes('ote')) return 'otelul';
  if (n.includes('sepsi') || n.includes('sep')) return 'sepsi';
  if (n.includes('hermannstadt') || n.includes('sibiu') || n.includes('fch')) return 'hermannstadt';
  if (n.includes('uta') || n.includes('arad')) return 'uta';
  if (n.includes('iasi') || n.includes('iași') || n.includes('poli iasi')) return 'iasi';
  if (n.includes('buzau') || n.includes('buzău') || n.includes('gloria')) return 'buzau';
  if (n.includes('slobozia') || n.includes('unirea')) return 'slobozia';
  if (n.includes('corvinul')) return 'corvinul';
  if (n.includes('arges') || n.includes('argeș') || n.includes('argeş')) return 'arges';
  if (n.includes('csikszereda') || n.includes('miercurea')) return 'csikszereda';
  if (n.includes('metaloglobus')) return 'metaloglobus';

  return n.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'club';
}

export function resolvePlayerSportmonksId(
  player: Pick<Player, 'id' | 'sportmonksId'>
): number | undefined {
  const numericSmId = player.sportmonksId ? Number(player.sportmonksId) : undefined;
  if (typeof numericSmId === 'number' && Number.isFinite(numericSmId) && numericSmId > 0) {
    return numericSmId;
  }
  return CORVINUL_SPORTMONKS_PLAYER_MAP[player.id];
}

export function findPlayerFixture(
  fixtures: readonly Fixture[] | null | undefined,
  clubId: string | undefined
): Fixture | undefined {
  if (!clubId || !Array.isArray(fixtures)) return undefined;
  return fixtures.find((f) => f.homeClubId === clubId || f.awayClubId === clubId);
}

function isPlayerInActiveLiveMatch(
  player: Pick<Player, 'id' | 'clubId' | 'sportmonksId'>,
  smId: number | undefined,
  fixture: Pick<Fixture, 'id'> | null | undefined,
  sportmonksActiveMatches: readonly any[] | null | undefined
): boolean {
  if (!Array.isArray(sportmonksActiveMatches) || sportmonksActiveMatches.length === 0) {
    return false;
  }

  return sportmonksActiveMatches.some((match: any) => {
    if (!match) return false;
    const rawState = String(
      match.state?.state || match.state?.short_name || match.status || ''
    )
      .trim()
      .toUpperCase();
    if (rawState && NON_LIVE_MATCH_STATES.has(rawState)) {
      return false;
    }

    if (fixture && (fixture.id === String(match.id) || fixture.id === `fix_${match.id}`)) {
      return true;
    }
    if (match.homeTeamId === player.clubId || match.awayTeamId === player.clubId) {
      return true;
    }
    if (
      smId &&
      Array.isArray(match.lineups) &&
      match.lineups.some((l: any) => Number(l?.player_id) === smId)
    ) {
      return true;
    }
    if (
      player.clubId &&
      Array.isArray(match.participants) &&
      match.participants.some((p: any) => mapParticipantToClubId(p) === player.clubId)
    ) {
      return true;
    }
    return false;
  });
}

export interface ResolvePlayerMatchdayPointsParams {
  player: Pick<Player, 'id' | 'clubId' | 'sportmonksId' | 'pointsMatchday' | 'lastMatchDetails'>;
  fixture?: Pick<Fixture, 'id' | 'round' | 'homeClubId' | 'awayClubId' | 'isLive' | 'isFinished'> | null;
  currentSeasonGameweek?: number | null;
  sportmonksScores?: ReadonlyMap<number, number> | null;
  provisionalFinishedScores?: ReadonlyMap<number, number> | null;
  sportmonksActiveMatches?: readonly any[] | null;
}

/**
 * Calculează punctajul strict al etapei curente pentru un jucător.
 * Regula principală: un meci neînceput încă în etapa curentă întoarce întotdeauna 0,
 * ignorând orice scor vechi rămas în `player.pointsMatchday` sau `sportmonksScores`.
 */
export function resolvePlayerCurrentMatchdayPoints({
  player,
  fixture,
  currentSeasonGameweek,
  sportmonksScores,
  provisionalFinishedScores,
  sportmonksActiveMatches,
}: ResolvePlayerMatchdayPointsParams): number {
  const smId = resolvePlayerSportmonksId(player);
  const inActiveLiveMatch = isPlayerInActiveLiveMatch(
    player,
    smId,
    fixture,
    sportmonksActiveMatches
  );

  // Cazul A: Meci LIVE în desfășurare
  if (Boolean(fixture?.isLive) || inActiveLiveMatch) {
    if (smId && sportmonksScores && sportmonksScores.has(smId)) {
      return Number(sportmonksScores.get(smId)) || 0;
    }
    return 0;
  }

  // Cazul B: Meci programat în etapa curentă care NU a început încă
  if (fixture && !fixture.isLive && !fixture.isFinished) {
    return 0;
  }

  // Cazul C: Meci terminat în etapa curentă (1. rezultat oficial -> 2. scor provizoriu fixture_player_stats -> 3. fallback 0)
  if (fixture?.isFinished) {
    const targetGw =
      typeof currentSeasonGameweek === 'number' && currentSeasonGameweek > 0
        ? currentSeasonGameweek
        : typeof fixture.round === 'number' && fixture.round > 0
          ? fixture.round
          : null;

    if (
      targetGw !== null &&
      player.lastMatchDetails &&
      player.lastMatchDetails.gameweek === targetGw
    ) {
      return Number(player.lastMatchDetails.points) || 0;
    }

    if (smId && provisionalFinishedScores && provisionalFinishedScores.has(smId)) {
      return Number(provisionalFinishedScores.get(smId)) || 0;
    }

    if (smId && sportmonksScores && sportmonksScores.has(smId)) {
      return Number(sportmonksScores.get(smId)) || 0;
    }

    return 0;
  }

  // Cazul D: Nu există fixture mapat încă -> folosim doar rezultatul oficial din etapa curentă (dacă există)
  if (
    typeof currentSeasonGameweek === 'number' &&
    currentSeasonGameweek > 0 &&
    player.lastMatchDetails &&
    player.lastMatchDetails.gameweek === currentSeasonGameweek
  ) {
    return Number(player.lastMatchDetails.points) || 0;
  }

  return 0;
}
