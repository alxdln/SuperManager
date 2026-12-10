import { collection, getDocs } from 'firebase/firestore';
import { db, auth, finalizeMatchdayScoresServer } from '../lib/firebase';

export interface FinalizeFixtureParams {
  fixtureId: string | number;
  gameweek?: number;
  homeClubId: string;
  awayClubId: string;
  homeScore: number;
  awayScore: number;
}

export interface FinalizeResult {
  success: boolean;
  alreadyFinalized?: boolean;
  fixtureId: string;
  gameweek?: number;
  playersCount: number;
  finalizedPlayerPoints?: Record<string, number>;
  scoreCorrected?: { from: [number, number]; to: [number, number] };
  message: string;
}

export class MatchFinalizerService {
  private static finalizedCache: Set<string> = new Set();

  /**
   * Încarcă meciurile deja finalizate din colecția Firestore finalized_matches
   */
  static async loadFinalizedMatchIds(): Promise<string[]> {
    const ids: string[] = [];

    try {
      const snap = await getDocs(collection(db, 'finalized_matches'));
      snap.forEach((d) => {
        const fid = String(d.id);
        const status = d.data()?.status;
        if (status === 'FAILED' || status === 'FINALIZING') {
          this.finalizedCache.delete(fid);
          return;
        }
        if (!ids.includes(fid)) ids.push(fid);
        this.finalizedCache.add(fid);
      });
    } catch (err) {
      console.warn('Note on loading finalized matches:', err);
    }

    return ids;
  }

  static isFixtureFinalized(fixtureId: string | number): boolean {
    return this.finalizedCache.has(String(fixtureId));
  }

  /**
   * Finalizează definitiv meciul în Firestore prin Cloud Function-ul finalizeMatchdayScores.
   * Serverul determină participarea, minutele și punctajul oficial din datele Sportmonks ale meciului.
   */
  static async finalizeMatch(params: FinalizeFixtureParams): Promise<FinalizeResult> {
    const fixtureKey = String(params.fixtureId).trim();

    if (!auth.currentUser) {
      return {
        success: false,
        fixtureId: fixtureKey,
        playersCount: 0,
        message: 'Doar adminul poate finaliza meciuri.',
      };
    }

    try {
      const res = await finalizeMatchdayScoresServer({
        fixtureId: fixtureKey,
        ...(typeof params.gameweek === 'number' && params.gameweek > 0
          ? { gameweek: params.gameweek }
          : {}),
        homeClubId: params.homeClubId,
        awayClubId: params.awayClubId,
        homeScore: params.homeScore,
        awayScore: params.awayScore,
      });

      this.finalizedCache.add(fixtureKey);

      if (res.alreadyFinalized) {
        return {
          success: true,
          alreadyFinalized: true,
          fixtureId: fixtureKey,
          gameweek: res.gameweek,
          playersCount: res.playersCount || 0,
          message:
            res.message || `Meciul #${fixtureKey} este deja marcat ca finalizat în baza de date.`,
        };
      }

      return {
        success: true,
        alreadyFinalized: false,
        fixtureId: fixtureKey,
        gameweek: res.gameweek,
        playersCount: res.playersCount || 0,
        finalizedPlayerPoints: res.finalizedPlayerPoints,
        scoreCorrected: res.scoreCorrected,
        message:
          res.message ||
          `Meciul #${fixtureKey} a fost finalizat cu succes pentru ${res.playersCount || 0} fotbaliști.`,
      };
    } catch (err: any) {
      console.error(`[MatchFinalizer] Eroare apel finalizeMatchdayScores (#${fixtureKey}):`, err);
      const errCode = String(err?.code || '').toLowerCase();
      const friendlyMessage = errCode.includes('permission-denied')
        ? 'Doar adminul poate finaliza meciuri.'
        : err?.message || 'Nu s-a putut finaliza meciul pe server.';
      return {
        success: false,
        fixtureId: fixtureKey,
        playersCount: 0,
        message: friendlyMessage,
      };
    }
  }
}
