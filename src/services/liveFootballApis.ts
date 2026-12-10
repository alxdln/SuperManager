import axios from 'axios';
import { MatchEventType, PlayerPosition, MatchLiveEvent, Player } from '../types/football';
import {
  calculateEventPoints,
  SCORING_RULES,
  calculateLivePointsFromSportmonks,
  SPORTMONKS_ACTION_POINTS,
  calculateContextualPoints,
} from '../utils/scoringEngine';
import {
  saveSportmonksPlayerMappings,
  loadGameweekFinalScores,
  saveGlobalPlayerEdit,
  auth,
  getLiveServiceStatusServer,
  refreshLiveMatchesServer,
  syncSportmonksPlayerIdsServer,
} from '../lib/firebase';
import { LiveActionMinuteTracker } from './liveActionTracker';

export function mapSportmonksTeamToClubId(teamNameOrParticipant: any): string {
  const name = typeof teamNameOrParticipant === 'string'
    ? teamNameOrParticipant
    : teamNameOrParticipant?.name || teamNameOrParticipant?.short_code || '';
  const n = (name || '').toLowerCase();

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

export function createPlayerFromSportmonksLineup(
  entry: any,
  match: any,
  clubId: string
): Player {
  const pId = entry.player_id;
  const pObj = entry.player || {};
  const rawName = pObj.display_name || pObj.name || entry.player_name || pObj.common_name || `Fotbalist #${pId}`;
  const parts = rawName.trim().split(' ');
  const firstName = pObj.firstname || (parts.length > 1 ? parts[0] : 'Jucător');
  const lastName = pObj.lastname || (parts.length > 1 ? parts.slice(1).join(' ') : rawName);

  // Poziție joc
  const posName = (pObj.position?.name || '').toLowerCase();
  let position: PlayerPosition = 'MID';
  if (
    posName.includes('goalkeeper') ||
    entry.position_id === 24 ||
    entry.position_id === 1 ||
    entry.formation_position === 1
  ) {
    position = 'GK';
  } else if (
    posName.includes('defender') ||
    posName.includes('back') ||
    entry.position_id === 25 ||
    entry.position_id === 2 ||
    (entry.formation_position >= 2 && entry.formation_position <= 5)
  ) {
    position = 'DEF';
  } else if (
    posName.includes('midfield') ||
    entry.position_id === 26 ||
    entry.position_id === 3 ||
    (entry.formation_position >= 6 && entry.formation_position <= 8)
  ) {
    position = 'MID';
  } else if (
    posName.includes('forward') ||
    posName.includes('attack') ||
    posName.includes('winger') ||
    posName.includes('striker') ||
    entry.position_id === 27 ||
    entry.position_id === 4 ||
    (entry.formation_position >= 9 && entry.formation_position <= 11)
  ) {
    position = 'FWD';
  }

  // Cotă de piață realistă conform Superliga României
  const baseValues: Record<PlayerPosition, number> = {
    GK: 650000,
    DEF: 750000,
    MID: 900000,
    FWD: 1100000,
  };
  const variance = ((pId % 7) - 3) * 50000;
  const marketValue = Math.max(300000, (baseValues[position] || 750000) + variance);

  // Avatar foto oficială sau avatar generat elegant
  const avatar = pObj.image_path && !pObj.image_path.includes('placeholder')
    ? pObj.image_path
    : `https://ui-avatars.com/api/?name=${encodeURIComponent(rawName)}&background=0f172a&color=05df72&bold=true`;

  let age = 23;
  if (pObj.date_of_birth) {
    const birthYear = new Date(pObj.date_of_birth).getFullYear();
    if (!isNaN(birthYear) && birthYear > 1970 && birthYear < 2015) {
      age = new Date().getFullYear() - birthYear;
    }
  }

  const nationality = pObj.country?.name || pObj.nationality?.name || 'România';
  const number = entry.jersey_number || pObj.jersey_number || (Math.floor(Math.random() * 30) + 1);

  return {
    id: `p_sm_${pId}`,
    sportmonksId: pId,
    name: rawName,
    firstName,
    lastName,
    clubId,
    position,
    nationality,
    avatar,
    marketValue,
    previousMarketValue: marketValue,
    pointsTotal: 0,
    pointsMatchday: 0,
    valueTrend: [marketValue],
    status: 'active',
    number,
    age,
    stats: {
      matches: 1,
      goals: 0,
      assists: 0,
      shotsOnTarget: 0,
      shotsMissed: 0,
      passesCompleted: 0,
      keyPasses: 0,
      crossesCompleted: 0,
      tacklesWon: 0,
      recoveries: 0,
      dribblesCompleted: 0,
      ballsLost: 0,
      foulsCommitted: 0,
      foulsDrawn: 0,
      yellowCards: 0,
      redCards: 0,
      cleanSheets: 0,
      penaltySaves: 0,
      goalsConceded: 0,
    },
    matchHistory: [],
  };
}

export interface RealUpcomingMatch {
  id: string;
  round: number;
  homeClubId: string;
  awayClubId: string;
  homeClubName: string;
  awayClubName: string;
  stadium: string;
  scheduledTime: string;
  sofascoreEventId: number;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED';
  homeScore?: number;
  awayScore?: number;
  minute?: number;
}

export const REAL_UPCOMING_SUPERLIGA_FIXTURES: RealUpcomingMatch[] = [
  {
    id: 'fix_sl_1',
    round: 15,
    homeClubId: 'fcsb',
    awayClubId: 'rapid',
    homeClubName: 'FCSB București',
    awayClubName: 'FC Rapid 1923',
    stadium: 'Arena Națională, București',
    scheduledTime: '2026-10-24 20:30',
    sofascoreEventId: 11849201,
    status: 'LIVE',
    homeScore: 1,
    awayScore: 0,
    minute: 34,
  },
  {
    id: 'fix_sl_2',
    round: 15,
    homeClubId: 'cfr',
    awayClubId: 'dinamo',
    homeClubName: 'CFR 1907 Cluj',
    awayClubName: 'Dinamo București',
    stadium: 'Dr. Constantin Rădulescu, Cluj-Napoca',
    scheduledTime: '2026-10-25 21:00',
    sofascoreEventId: 11849202,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_3',
    round: 15,
    homeClubId: 'craiova',
    awayClubId: 'farul',
    homeClubName: 'Universitatea Craiova',
    awayClubName: 'Farul Constanța',
    stadium: 'Ion Oblemenco, Craiova',
    scheduledTime: '2025-03-02 18:15',
    sofascoreEventId: 11849203,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_4',
    round: 15,
    homeClubId: 'ucluj',
    awayClubId: 'otelul',
    homeClubName: 'Universitatea Cluj',
    awayClubName: 'Oțelul Galați',
    stadium: 'Cluj Arena, Cluj-Napoca',
    scheduledTime: '2025-03-03 16:00',
    sofascoreEventId: 11849204,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_5',
    round: 15,
    homeClubId: 'petrolul',
    awayClubId: 'uta',
    homeClubName: 'Petrolul Ploiești',
    awayClubName: 'UTA Arad',
    stadium: 'Ilie Oană, Ploiești',
    scheduledTime: '2025-03-03 18:30',
    sofascoreEventId: 11849205,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_6',
    round: 15,
    homeClubId: 'sepsi',
    awayClubId: 'hermannstadt',
    homeClubName: 'Sepsi OSK',
    awayClubName: 'FC Hermannstadt',
    stadium: 'Sepsi Arena, Sfântu Gheorghe',
    scheduledTime: '2025-03-04 17:00',
    sofascoreEventId: 11849206,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_7',
    round: 15,
    homeClubId: 'corvinul',
    awayClubId: 'botosani',
    homeClubName: 'CS Corvinul 1921',
    awayClubName: 'FC Botoșani',
    stadium: 'Michael Klein, Hunedoara',
    scheduledTime: '2026-10-26 18:00',
    sofascoreEventId: 11849207,
    status: 'SCHEDULED',
  },
  {
    id: 'fix_sl_8',
    round: 15,
    homeClubId: 'csikszereda',
    awayClubId: 'arges',
    homeClubName: 'FK Csíkszereda',
    awayClubName: 'FC Argeș',
    stadium: 'Municipal Miercurea Ciuc',
    scheduledTime: '2026-10-27 17:30',
    sofascoreEventId: 11849208,
    status: 'SCHEDULED',
  },
];

// Sofascore Incident mapping to Superliga MatchEventType
export function mapSofascoreIncidentToEventType(incidentType: string, subType?: string): MatchEventType | null {
  const norm = (incidentType || '').toLowerCase();
  const sub = (subType || '').toLowerCase();

  if (norm.includes('goal')) {
    return 'goal';
  }
  if (norm.includes('card')) {
    if (sub.includes('red') || norm.includes('red')) return 'red_card';
    return 'yellow_card';
  }
  if (norm.includes('penalty')) {
    if (sub.includes('scored')) return 'goal';
    if (sub.includes('missed')) return 'penalty_missed';
    if (sub.includes('saved')) return 'penalty_save';
    return 'penalty_won';
  }
  if (norm.includes('sub')) {
    return 'substitute_in_bonus';
  }
  if (norm.includes('var') || norm.includes('foul')) {
    return 'foul';
  }
  return null;
}

// Opta F24 Event Qualifier Codes mapping to our exact custom Scoring Engine
export interface OptaRawEvent {
  typeId: number; // Opta Type ID
  optaCode: string;
  description: string;
  playerName: string;
  playerId: string;
  clubId: string;
  minute: number;
  periodId: number;
  qualifiers?: number[];
}

export function mapOptaEventToEngineAction(optaCode: string): { type: MatchEventType; label: string } {
  switch (optaCode.toUpperCase()) {
    case 'PASS_PROGRESSIVE':
    case 'PASS_FORWARD':
      return { type: 'pass_forward', label: 'Pasă în jumătatea adversă' };
    case 'KEY_PASS':
      return { type: 'key_pass', label: 'Pasă Cheie (Key Pass)' };
    case 'ASSIST':
      return { type: 'assist', label: 'Pasă de Gol (Assist)' };
    case 'GOAL':
      return { type: 'goal', label: 'Gol Marcat' };
    case 'SHOT_ON_TARGET':
      return { type: 'shot_on_target', label: 'Șut pe Poartă' };
    case 'SHOT_OFF_TARGET':
      return { type: 'shot_missed', label: 'Șut pe lângă Poartă' };
    case 'BIG_CHANCE_MISSED':
      return { type: 'big_chance_missed', label: 'Ocazie Imensă Ratată' };
    case 'TACKLE':
      return { type: 'tackle', label: 'Deposedare Reușită' };
    case 'INTERCEPTION':
      return { type: 'interception', label: 'Intercepție Minge' };
    case 'CLEARANCE':
      return { type: 'clearance', label: 'Respingere Minge' };
    case 'AERIAL_WON':
      return { type: 'aerial_won', label: 'Duel Aerian Câștigat' };
    case 'DRIBBLE':
      return { type: 'dribble_success', label: 'Dribling Reușit' };
    case 'DISPOSSESSED':
      return { type: 'dispossessed', label: 'Deposedat / Minge Pierdută' };
    case 'FOUL_COMMITTED':
      return { type: 'foul', label: 'Fault Comis' };
    case 'FOUL_DRAWN':
      return { type: 'foul_drawn', label: 'Fault Obținut' };
    case 'YELLOW_CARD':
      return { type: 'yellow_card', label: 'Cartonaș Galben' };
    case 'RED_CARD':
      return { type: 'red_card', label: 'Cartonaș Roșu' };
    case 'KEEPER_SAVE':
      return { type: 'save', label: 'Paradă Portar' };
    case 'KEEPER_SAVE_BOX':
      return { type: 'save_in_box', label: 'Paradă din Careu Portar' };
    case 'PENALTY_SAVE':
      return { type: 'penalty_save', label: 'Penalty Apărat de Portar' };
    case 'CLEAN_SHEET':
      return { type: 'clean_sheet_bonus', label: 'Poartă Intactă (Clean Sheet)' };
    default:
      return { type: 'pass_forward', label: 'Acțiune de Joc' };
  }
}

// Convert Opta/Sofascore action directly into our scoring points
export function calculateApiEventPoints(optaCode: string, position: PlayerPosition = 'MID'): number {
  const mapping = mapOptaEventToEngineAction(optaCode);
  return calculateEventPoints(mapping.type, position);
}

// =========================================================================
// SPORTMONKS SERVICE (CLIENT PROXY & DATA ACCESS)
// All Sportmonks tokens, polling, and scoring calculations run on server.ts
// =========================================================================

// Official competition ID for SuperLiga României in Sportmonks Football v3
export const SUPERLIGA_ID = 474;
export const SUPERLIGA_ROMANIA_ID = 474;
export const SPORTMONKS_SUPERLIGA_ID = 474;

export interface LivePlayerScoreUpdate {
  sportmonksPlayerId: number;
  totalPoints: number;
  minutesPlayed: number;
  details?: Array<{ type_id: number; value: any }>;
  playerName?: string;
  clubName?: string;
}

export interface SportmonksLiveEventItem {
  id: number;
  minute: number;
  type_id: number;
  player_id?: number;
  player_name?: string;
  type?: { name: string; code?: string };
  description?: string;
}

export class SportmonksLiveService {
  public static lastCalculatedScores: Map<number, number> = new Map();
  public static lastPlayerDetailsMap: Map<number, { minutes: number; details: any[]; playerInfo?: any }> = new Map();
  public static lastActiveMatches: any[] = [];
  public static isPollingActive: boolean = false;

  /**
   * Status serviciu live backend (Cloud Function getLiveServiceStatus)
   */
  static async getBackendStatus(): Promise<{
    status: string;
    isPollingActive: boolean;
    hasToken: boolean;
    activeMatchesCount: number;
  } | null> {
    return await getLiveServiceStatusServer();
  }

  /**
   * Declanșare recalculare scoruri live pe server (Cloud Function refreshLiveMatches)
   */
  static async triggerServerLiveRefresh(): Promise<{ success: boolean; message: string }> {
    try {
      const res = await refreshLiveMatchesServer();
      return { success: res.success, message: res.message };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Eroare la apelul Cloud Function refreshLiveMatches' };
    }
  }

  /**
   * Preia meciurile active din snapshot-ul Firestore / starea sincronizată de server
   */
  static async fetchActiveMatches(): Promise<any[]> {
    try {
      const persisted = await loadGameweekFinalScores('gw_current');
      if (persisted && persisted.matches && persisted.matches.length > 0) {
        this.lastActiveMatches = persisted.matches;
        return persisted.matches;
      }
    } catch {
      /* ignore */
    }
    return this.lastActiveMatches;
  }

  /**
   * Scorurile live calculate de server sunt citite automat prin onSnapshot
   */
  static async getLiveCalculatedScores(): Promise<Map<number, number>> {
    try {
      const persisted = await loadGameweekFinalScores('gw_current');
      if (persisted && persisted.scores) {
        const scoresMap = new Map<number, number>();
        for (const [idStr, pts] of Object.entries(persisted.scores)) {
          scoresMap.set(Number(idStr), Number(pts));
        }
        this.lastCalculatedScores = scoresMap;
        return scoresMap;
      }
    } catch {
      /* ignore */
    }
    return this.lastCalculatedScores;
  }

  /**
   * Clientul nu mai face polling direct pe Sportmonks.
   * Toate actualizările sunt distribuite în timp real prin Firestore onSnapshot (/live_matches/current).
   */
  static startPolling(
    _onUpdate?: (
      scores: Map<number, number>,
      rawPlayerStats?: Map<number, any>,
      matches?: any[],
      newPlayers?: Player[]
    ) => void,
    _getKnownPlayers?: () => Player[]
  ) {
    this.isPollingActive = true;
  }

  static stopPolling() {
    this.isPollingActive = false;
  }

  /**
   * Placeholder eliminat: datele reale despre următorul meci vin din Firestore (live_matches/superliga_overview)
   */
  static getNextUpcomingSuperligaMatch(): null {
    return null;
  }

  /**
   * Sincronizare automată ID-uri Sportmonks prin Cloud Function protejată (syncSportmonksPlayerIds)
   */
  static async syncPlayerSportmonksIds(allLocalPlayers: Player[]): Promise<{
    matchedCount: number;
    updatedPlayers: Player[];
    message: string;
  }> {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      throw new Error('Trebuie să fii autentificat ca administrator pentru a sincroniza ID-urile Sportmonks.');
    }

    const mappings: Record<string, number> = {};
    allLocalPlayers.forEach((p) => {
      if (p.id && typeof p.sportmonksId === 'number' && p.sportmonksId > 0) {
        mappings[p.id] = p.sportmonksId;
      }
    });

    const response = await syncSportmonksPlayerIdsServer(mappings);

    return {
      matchedCount: response.matchedCount || 0,
      updatedPlayers: allLocalPlayers,
      message: response.message || 'Sincronizare finalizată cu succes pe server.',
    };
  }
}


