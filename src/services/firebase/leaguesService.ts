import {
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  where,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, auth, functions, handleFirestoreError, OperationType } from './app';
import { StoredUserAccount } from './authService';

export interface StoredLeagueData {
  id: string;
  name: string;
  code: string;
  budget: number;
  maxSameClubPlayers: number;
  maxSquadSize?: number;
  allowMemberAuctions?: boolean;
  transferWindowOpen?: boolean;
  requireApproval?: boolean;
  creatorId: string;
  creatorName: string;
  createdAt: string;
}

export interface LeagueJoinRequest {
  id: string;
  leagueId: string;
  leagueCode: string;
  leagueName: string;
  userId: string;
  userName: string;
  userEmail: string;
  teamName: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface StoredLeagueMember {
  id: string;
  leagueId: string;
  leagueCode: string;
  userId: string;
  name: string;
  teamName: string;
  avatar: string;
  role: 'creator' | 'member';
  totalPoints: number;
  matchdayPoints: number;
  matchdayGameweek?: number;
  squadValue: number;
  rank: number;
  formation: string;
  startingLineup: {
    slotLabel: string;
    playerId: string;
    isCaptain?: boolean;
  }[];
  joinedAt: string;
  updatedAt: string;
}

/**
 * Creeaza o liga noua prin Cloud Function `createLeague` (scrie `leagues`, `league_members` si `users`).
 */
export async function createLeagueServer(params: {
  name: string;
  startingBudget: number;
  maxSameClubPlayers: number;
  maxSquadSize?: number;
  requireApproval?: boolean;
  claimStarterPack?: boolean;
}): Promise<{
  ok: boolean;
  league: StoredLeagueData;
  member: StoredLeagueMember;
  user: StoredUserAccount;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      league: StoredLeagueData;
      member: StoredLeagueMember;
      user: StoredUserAccount;
    }
  >(functions, 'createLeague');
  const response = await callable(params);
  return response.data;
}

/**
 * Inscrie utilizatorul curent intr-o liga dupa cod prin Cloud Function `joinLeagueByCode`.
 */
export async function joinLeagueByCodeServer(params: {
  code: string;
  claimStarterPack?: boolean;
}): Promise<{
  ok: boolean;
  isPending: boolean;
  status: 'active' | 'pending_approval';
  league: StoredLeagueData;
  member?: StoredLeagueMember;
  requestId?: string;
  user: StoredUserAccount;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      isPending: boolean;
      status: 'active' | 'pending_approval';
      league: StoredLeagueData;
      member?: StoredLeagueMember;
      requestId?: string;
      user: StoredUserAccount;
    }
  >(functions, 'joinLeagueByCode');
  const response = await callable(params);
  return response.data;
}

/**
 * Aproba sau respinge o cerere de aderare prin Cloud Function `respondLeagueJoinRequest`.
 */
export async function respondLeagueJoinRequestServer(params: {
  requestId: string;
  decision: 'accepted' | 'rejected';
}): Promise<{
  ok: boolean;
  status: 'accepted' | 'rejected';
  member?: StoredLeagueMember;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      status: 'accepted' | 'rejected';
      member?: StoredLeagueMember;
    }
  >(functions, 'respondLeagueJoinRequest');
  const response = await callable(params);
  return response.data;
}

/**
 * Solicita serverului generarea si salvarea lotului de debut in `squads/{uid}` (doar cand lotul e gol).
 */
export async function saveStarterSquadServer(): Promise<{
  ok: boolean;
  leagueId: string;
  formation: string;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
  squadValue: number;
}> {
  const callable = httpsCallable<
    Record<string, never>,
    {
      ok: boolean;
      leagueId: string;
      formation: string;
      startingSlots: Record<string, string | null>;
      benchPlayerIds: string[];
      captainPlayerId: string | null;
      squadValue: number;
    }
  >(functions, 'saveStarterSquad');
  const response = await callable({});
  return response.data;
}

/**
 * Salveaza modificarile tactice ale primului 11 (formatie, titulari, capitan) prin Cloud Function `saveLineup`.
 */
export async function saveLineupServer(params: {
  formation: string;
  startingSlots: Record<string, string | null>;
  captainPlayerId: string | null;
}): Promise<{
  ok: boolean;
  formation: string;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
}> {
  const callable = httpsCallable<
    typeof params,
    {
      ok: boolean;
      formation: string;
      startingSlots: Record<string, string | null>;
      benchPlayerIds: string[];
      captainPlayerId: string | null;
    }
  >(functions, 'saveLineup');
  const response = await callable(params);
  return response.data;
}

/**
 * Actualizeaza setarile unei ligi prin Cloud Function `updateLeagueSettingsServer`.
 */
export async function updateLeagueSettingsCallable(params: {
  leagueId: string;
  name?: string;
  startingBudget?: number;
  maxSquadSize?: number;
  maxSameClubPlayers?: number;
  allowMemberAuctions?: boolean;
  transferWindowOpen?: boolean;
  requireApproval?: boolean;
}): Promise<{ ok: boolean; league: StoredLeagueData }> {
  const callable = httpsCallable<typeof params, { ok: boolean; league: StoredLeagueData }>(
    functions,
    'updateLeagueSettingsServer'
  );
  const response = await callable(params);
  return response.data;
}

/**
 * Elimină un manager dintr-o ligă fără a-i șterge contul, eliberând jucătorii lui.
 */
export async function removeLeagueMemberServer(
  leagueId: string,
  targetUserId: string
): Promise<{ success: boolean; removedUserId: string; releasedPlayersCount: number }> {
  const callable = httpsCallable<
    { leagueId: string; targetUserId: string },
    { success: boolean; removedUserId: string; releasedPlayersCount: number }
  >(functions, 'removeLeagueMember');
  const response = await callable({ leagueId, targetUserId });
  return response.data;
}

/**
 * Citeste o liga din Firestore dupa ID.
 */
export async function getFirestoreLeagueById(leagueId: string): Promise<StoredLeagueData | null> {
  if (!leagueId || !auth.currentUser) return null;
  try {
    const snap = await getDoc(doc(db, 'leagues', leagueId));
    if (snap.exists()) {
      return { ...(snap.data() as StoredLeagueData), id: snap.id };
    }
    return null;
  } catch (err) {
    console.warn('[LeaguesService] Eroare la citirea ligii după ID:', err);
    return null;
  }
}

export async function findFirestoreLeagueByCode(code: string): Promise<StoredLeagueData | null> {
  const norm = code.trim().toUpperCase();
  if (!norm || !auth.currentUser) return null;
  try {
    const q = query(collection(db, 'leagues'), where('code', '==', norm));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      const docSnap = snapshot.docs[0];
      return { ...(docSnap.data() as StoredLeagueData), id: docSnap.id };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'leagues');
  }
  return null;
}

/**
 * Citeste membrii unei ligi din colectia `league_members` din Firestore.
 */
export async function getFirestoreLeagueMembers(leagueId: string): Promise<StoredLeagueMember[]> {
  if (!leagueId || !auth.currentUser) return [];
  try {
    const q = query(collection(db, 'league_members'), where('leagueId', '==', leagueId));
    const snapshot = await getDocs(q);
    const members: StoredLeagueMember[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as StoredLeagueMember;
      members.push({ ...data, id: data.id || docSnap.id });
    });
    return members;
  } catch (err) {
    console.error('[LeaguesService] Eroare la citirea membrilor ligii din Firestore:', err);
    return [];
  }
}

/**
 * Aboneaza aplicatia in timp real la membrii unei ligi din `league_members` (Firestore).
 */
export function subscribeToLeagueMembers(
  leagueId: string,
  onUpdate: (members: StoredLeagueMember[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!leagueId || !auth.currentUser) {
    onUpdate([]);
    return () => {};
  }
  const q = query(collection(db, 'league_members'), where('leagueId', '==', leagueId));
  return onSnapshot(
    q,
    (snapshot) => {
      const members: StoredLeagueMember[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as StoredLeagueMember;
        members.push({ ...data, id: data.id || docSnap.id });
      });
      onUpdate(members);
    },
    (err) => {
      console.error('[LeaguesService] Eroare la abonarea la league_members:', err);
      if (onError) onError(err);
    }
  );
}

/**
 * Citeste cererile de aderare pentru o liga (doar cand utilizatorul curent este creatorul ligii sau admin).
 */
export async function getFirestoreLeagueJoinRequests(
  leagueId?: string,
  creatorId?: string,
  isAdmin?: boolean
): Promise<LeagueJoinRequest[]> {
  if (!auth.currentUser || !leagueId) {
    return [];
  }

  const uid = auth.currentUser.uid;
  if (!isAdmin && creatorId && creatorId !== uid) {
    return [];
  }

  try {
    const q = query(collection(db, 'league_requests'), where('leagueId', '==', leagueId));
    const snapshot = await getDocs(q);
    const list: LeagueJoinRequest[] = [];
    snapshot.forEach((d) => {
      const data = d.data() as LeagueJoinRequest;
      if (data && data.id) {
        list.push(data);
      }
    });
    return list;
  } catch (err: any) {
    if (err?.code === 'permission-denied') {
      console.warn('[LeaguesService] Accesul la league_requests este permis doar creatorului ligii sau administratorilor.');
    } else {
      console.error('[LeaguesService] Eroare la citirea cererilor de aderare:', err);
    }
    return [];
  }
}

// Pastram alias-uri compatibile pentru componente administrative existente, dar directionate prin Cloud Functions
export async function saveFirestoreLeague(league: StoredLeagueData): Promise<boolean> {
  try {
    await createLeagueServer({
      name: league.name,
      startingBudget: league.budget,
      maxSameClubPlayers: league.maxSameClubPlayers,
    });
    return true;
  } catch (err) {
    console.error('[LeaguesService] Eroare la crearea ligii prin Cloud Function:', err);
    return false;
  }
}

export async function createFirestoreLeagueJoinRequest(req: LeagueJoinRequest): Promise<boolean> {
  try {
    await joinLeagueByCodeServer({ code: req.leagueCode });
    return true;
  } catch (err) {
    console.error('[LeaguesService] Eroare la trimiterea cererii de aderare prin Cloud Function:', err);
    return false;
  }
}

export async function respondFirestoreLeagueJoinRequest(
  requestId: string,
  status: 'accepted' | 'rejected'
): Promise<boolean> {
  try {
    await respondLeagueJoinRequestServer({ requestId, decision: status });
    return true;
  } catch (err) {
    console.error('[LeaguesService] Eroare la procesarea cererii de aderare prin Cloud Function:', err);
    return false;
  }
}

export async function getAllFirestoreLeagues(): Promise<StoredLeagueData[]> {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('supermanager_db_leagues');
    }
  } catch {
    // ignore storage cleanup errors
  }

  const leaguesMap: Record<string, StoredLeagueData> = {};

  try {
    const colRef = collection(db, 'leagues');
    const snapshot = await getDocs(colRef);
    snapshot.forEach((d) => {
      const data = d.data() as StoredLeagueData;
      const key = (data.code || d.id).toUpperCase();
      leaguesMap[key] = { ...data, id: data.id || d.id };
    });
  } catch (err) {
    console.warn('[LeaguesService] Citire colecție leagues:', err);
  }

  return Object.values(leaguesMap);
}

export async function updateFirestoreLeague(league: StoredLeagueData): Promise<boolean> {
  try {
    await updateLeagueSettingsCallable({
      leagueId: league.id,
      name: league.name,
      startingBudget: league.budget,
      maxSameClubPlayers: league.maxSameClubPlayers,
      maxSquadSize: league.maxSquadSize,
    });
    return true;
  } catch (err) {
    console.error('[LeaguesService] Eroare la actualizarea ligii prin Cloud Function:', err);
    return false;
  }
}

export async function deleteFirestoreLeague(_leagueId: string, _code: string): Promise<boolean> {
  console.warn('[LeaguesService] Ștergerea ligilor din client este dezactivată conform regulilor de securitate.');
  return false;
}

export interface StoredSquadData {
  userId: string;
  leagueId?: string;
  formation: string;
  startingSlots: Record<string, string | null>;
  benchPlayerIds: string[];
  captainPlayerId: string | null;
  squadValue?: number;
  updatedAt?: string;
}

/**
 * Aboneaza aplicatia in timp real la lotul utilizatorului curent din `squads/{userId}` (Firestore).
 */
export function subscribeToUserSquad(
  userId: string,
  onUpdate: (squadDoc: StoredSquadData | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!userId || !auth.currentUser) {
    onUpdate(null);
    return () => {};
  }
  const docRef = doc(db, 'squads', userId);
  return onSnapshot(
    docRef,
    (snap) => {
      if (snap.exists()) {
        onUpdate(snap.data() as StoredSquadData);
      } else {
        onUpdate(null);
      }
    },
    (err) => {
      console.error('[LeaguesService] Eroare la abonarea la squads/{userId}:', err);
      if (onError) onError(err);
    }
  );
}

