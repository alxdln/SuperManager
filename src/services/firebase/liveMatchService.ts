import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from './app';
import { SuperligaOverviewSnapshot } from '../../types/football';

export interface LiveMatchSnapshotPayload {
  matches: any[];
  scores: Record<string, number>; // sportmonksId -> points
  playerDetails: Record<string, any>; // sportmonksId -> details
  updatedAt: string;
  source: string;
  status: 'INPLAY' | 'FT' | 'STANDBY';
}

export async function getLiveServiceStatusServer(): Promise<{
  status: string;
  isPollingActive: boolean;
  hasToken: boolean;
  activeMatchesCount: number;
  updatedAt: string | null;
} | null> {
  try {
    const fn = httpsCallable<
      Record<string, never>,
      {
        status: string;
        isPollingActive: boolean;
        hasToken: boolean;
        activeMatchesCount: number;
        updatedAt: string | null;
      }
    >(functions, 'getLiveServiceStatus');
    const res = await fn({});
    return res.data;
  } catch (err) {
    console.warn('[liveMatchService] Eroare getLiveServiceStatus:', err);
    return null;
  }
}

export async function refreshLiveMatchesServer(params?: {
  mockMatches?: any[];
  source?: string;
}): Promise<{
  success: boolean;
  message: string;
  matchesCount?: number;
  scoredPlayersCount?: number;
  status?: string;
  scores?: Record<string, number>;
}> {
  const fn = httpsCallable<
    { mockMatches?: any[]; source?: string },
    {
      success: boolean;
      message: string;
      matchesCount?: number;
      scoredPlayersCount?: number;
      status?: string;
      scores?: Record<string, number>;
    }
  >(functions, 'refreshLiveMatches');
  const res = await fn(params || {});
  return res.data;
}

export async function syncSportmonksPlayerIdsServer(
  mappings?: Record<string, number>
): Promise<{
  success: boolean;
  matchedCount: number;
  message: string;
}> {
  const fn = httpsCallable<
    { mappings?: Record<string, number> },
    { success: boolean; matchedCount: number; message: string }
  >(functions, 'syncSportmonksPlayerIds');
  const res = await fn({ mappings });
  return res.data;
}

export async function finalizeMatchdayScoresServer(params: {
  fixtureId: string | number;
  gameweek?: number;
  homeClubId: string;
  awayClubId: string;
  homeScore: number;
  awayScore: number;
  playersData?: any[];
}): Promise<{
  success: boolean;
  alreadyFinalized?: boolean;
  fixtureId: string;
  gameweek?: number;
  playersCount: number;
  finalizedPlayerPoints?: Record<string, number>;
  scoreCorrected?: { from: [number, number]; to: [number, number] };
  message: string;
}> {
  const fn = httpsCallable<
    typeof params,
    {
      success: boolean;
      alreadyFinalized?: boolean;
      fixtureId: string;
      gameweek?: number;
      playersCount: number;
      finalizedPlayerPoints?: Record<string, number>;
      scoreCorrected?: { from: [number, number]; to: [number, number] };
      message: string;
    }
  >(functions, 'finalizeMatchdayScores');
  const res = await fn(params);
  return res.data;
}

async function isCurrentUserAdmin(): Promise<boolean> {
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

/**
 * Trimite un snapshot către Cloud Function-ul refreshLiveMatches (doar admini; nu mai scrie direct din client).
 */
export async function saveLiveMatchesSnapshot(payload: LiveMatchSnapshotPayload): Promise<boolean> {
  if (!(await isCurrentUserAdmin())) {
    return false;
  }
  try {
    const res = await refreshLiveMatchesServer({
      mockMatches: payload.matches,
      source: payload.source || 'client_refresh',
    });
    return Boolean(res.success);
  } catch (err) {
    console.error('[liveMatchService] Eroare la actualizarea live_matches prin Cloud Function:', err);
    return false;
  }
}

/**
 * Ascultă în timp real documentul /live_matches/current prin Firestore onSnapshot
 * Elimină riscul de rate limit (429) per telefon client.
 */
export function subscribeToLiveMatches(
  onUpdate: (payload: LiveMatchSnapshotPayload | null) => void
): () => void {
  try {
    const docRef = doc(db, 'live_matches', 'current');
    const unsubscribe = onSnapshot(
      docRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() as LiveMatchSnapshotPayload;
          onUpdate(data);
        }
      },
      (err) => {
        console.warn('onSnapshot live_matches note:', err);
      }
    );
    return unsubscribe;
  } catch (err) {
    console.warn('Eroare abonare onSnapshot live_matches:', err);
    return () => {};
  }
}

/**
 * Salvează permanent punctajele finale ale etapei prin Cloud Functions.
 */
export async function saveGameweekFinalScores(
  _gwId: string,
  _scores: Record<string, number>,
  matches: any[]
): Promise<boolean> {
  if (!(await isCurrentUserAdmin())) {
    return false;
  }
  try {
    const res = await refreshLiveMatchesServer({
      mockMatches: matches,
      source: 'gameweek_final_scores',
    });
    return Boolean(res.success);
  } catch (err) {
    console.error('[liveMatchService] Eroare la salvarea gameweek_scores prin Cloud Function:', err);
    return false;
  }
}

/**
 * Încarcă punctajele finale ale etapei dacă meciurile nu mai sunt inplay
 */
export async function loadGameweekFinalScores(
  gwId: string = 'gw_current'
): Promise<{ scores: Record<string, number>; matches: any[] } | null> {
  try {
    const docRef = doc(db, 'gameweek_scores', gwId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as any;
    }
  } catch (err) {
    console.warn('[liveMatchService] Eroare la citirea gameweek_scores:', err);
  }

  return null;
}

export async function syncSuperligaOverviewServer(params?: {
  mockOverview?: Partial<SuperligaOverviewSnapshot>;
  source?: string;
}): Promise<{ ok: boolean } & Partial<SuperligaOverviewSnapshot>> {
  const fn = httpsCallable<
    { mockOverview?: Partial<SuperligaOverviewSnapshot>; source?: string },
    { ok: boolean } & Partial<SuperligaOverviewSnapshot>
  >(functions, 'syncSuperligaOverview');
  const res = await fn(params || {});
  return res.data;
}

export function subscribeToSuperligaOverview(
  onUpdate: (payload: SuperligaOverviewSnapshot | null) => void
): () => void {
  try {
    const docRef = doc(db, 'live_matches', 'superliga_overview');
    const unsubscribe = onSnapshot(
      docRef,
      (docSnap) => {
        if (docSnap.exists()) {
          onUpdate(docSnap.data() as SuperligaOverviewSnapshot);
        } else {
          onUpdate(null);
        }
      },
      (err) => {
        console.warn('onSnapshot live_matches/superliga_overview note:', err);
      }
    );
    return unsubscribe;
  } catch (err) {
    console.warn('Eroare abonare onSnapshot superliga_overview:', err);
    return () => {};
  }
}
