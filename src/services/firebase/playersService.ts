import {
  collection,
  getDocs,
  getDoc,
  setDoc,
  doc,
  deleteDoc,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions, handleFirestoreError, OperationType } from './app';
import { Player, Club, MasterDbImportReport, TransfermarktSyncReport } from '../../types/football';
import { StoredLeagueData } from './leaguesService';

// Fetch all custom players from Firestore
export async function loadFirestoreCustomPlayers(): Promise<Player[]> {
  try {
    const colRef = collection(db, 'custom_players');
    const snapshot = await getDocs(colRef);
    const result: Player[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const parts = (data.name || 'Jucător Nou').split(' ');
      const firstName = data.firstName || parts[0] || 'Jucător';
      const lastName = data.lastName || parts.slice(1).join(' ') || '';
      result.push({
        id: data.id || docSnap.id,
        name: data.name || `${firstName} ${lastName}`.trim(),
        firstName,
        lastName,
        number: data.number || 10,
        age: data.age || 24,
        clubId: data.clubId || 'c_fcsb',
        position: data.position || 'MID',
        marketValue: data.marketValue || 1000000,
        previousMarketValue: data.previousMarketValue || data.marketValue || 1000000,
        pointsTotal: data.pointsTotal || 0,
        pointsMatchday: data.pointsMatchday || 0,
        status: data.status === 'injured' || data.status === 'suspended' ? data.status : 'active',
        injuryReason: data.injuryReason,
        avatar: data.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name || 'Jucator')}&background=1e293b&color=05df72&bold=true`,
        nationality: data.nationality || 'România',
        stats: data.stats || {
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
        matchHistory: data.matchHistory || [],
        valueTrend: data.valueTrend || [data.marketValue || 1000000],
      });
    });

    // Merge with localStorage supermanager_custom_players (for zero-latency offline caching)
    try {
      const localCustom: Player[] = JSON.parse(localStorage.getItem('supermanager_custom_players') || '[]');
      const remoteIds = new Set(result.map((p) => p.id));
      localCustom.forEach((p) => {
        if (!remoteIds.has(p.id)) {
          result.push(p);
        }
      });
    } catch (e) {
      /* ignore */
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'custom_players');
    try {
      return JSON.parse(localStorage.getItem('supermanager_custom_players') || '[]');
    } catch (e) {
      return [];
    }
  }
}

// Save or update custom player in Firestore
export async function saveFirestoreCustomPlayer(player: Player): Promise<boolean> {
  try {
    const docRef = doc(db, 'custom_players', player.id);
    await setDoc(docRef, {
      id: player.id,
      name: player.name,
      clubId: player.clubId,
      position: player.position,
      marketValue: player.marketValue,
      pointsTotal: player.pointsTotal,
      pointsMatchday: player.pointsMatchday,
      avatar: player.avatar,
      nationality: player.nationality,
      status: player.status,
      createdAt: new Date().toISOString(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `custom_players/${player.id}`);
    return false;
  }
}

// Delete custom player from Firestore
export async function deleteFirestoreCustomPlayer(playerId: string): Promise<boolean> {
  try {
    const docRef = doc(db, 'custom_players', playerId);
    await deleteDoc(docRef);
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `custom_players/${playerId}`);
    return false;
  }
}

// Bulk seed all 16 clubs players into Firestore using fast atomic batches
export async function seedAll16ClubsPlayersToFirestore(players: Player[]): Promise<number> {
  let count = 0;
  const CHUNK_SIZE = 400;

  for (let i = 0; i < players.length; i += CHUNK_SIZE) {
    const chunk = players.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const p of chunk) {
      const docRef = doc(db, 'all_players', p.id);
      batch.set(
        docRef,
        {
          id: p.id,
          name: p.name,
          firstName: p.firstName || '',
          lastName: p.lastName || '',
          clubId: p.clubId,
          position: p.position,
          number: p.number,
          marketValue: p.marketValue,
          pointsTotal: p.pointsTotal || 0,
          pointsMatchday: p.pointsMatchday || 0,
          status: p.status || 'fit',
          avatar: p.avatar || '',
          nationality: p.nationality || 'RO',
          age: p.age || 25,
          stats: p.stats || {},
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      count++;
    }

    try {
      await batch.commit();
    } catch (e) {
      console.warn('Batch commit error in seedAll16ClubsPlayersToFirestore:', e);
    }
  }

  return count;
}

// Automatically initialize master collections (leagues, clubs, players) directly in Firestore
export async function initializeFirestoreMasterCollections(
  defaultLeague: StoredLeagueData,
  clubs: Club[],
  players: Player[]
): Promise<void> {
  try {
    // 1. Persist official default league
    const leagueDoc = doc(db, 'leagues', defaultLeague.id);
    await setDoc(leagueDoc, defaultLeague, { merge: true });

    // 2. Persist clubs in batch
    if (clubs && clubs.length > 0) {
      const clubBatch = writeBatch(db);
      clubs.forEach((c) => {
        const clubDoc = doc(db, 'clubs', c.id);
        clubBatch.set(
          clubDoc,
          {
            id: c.id,
            name: c.name,
            shortName: c.shortName,
            city: c.city,
            stadium: c.stadium,
            logoColor: c.logoColor,
            secondaryColor: c.secondaryColor,
            badgeText: c.badgeText || '',
            logoUrl: c.logoUrl || '',
            isActive: c.isActive !== false,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      });
      await clubBatch.commit();
    }

    // 3. Persist players in batch if players are provided
    if (players && players.length > 0) {
      await seedAll16ClubsPlayersToFirestore(players);
    }
  } catch (err) {
    console.warn('initializeFirestoreMasterCollections error:', err);
  }
}

export async function importSuperligaMasterDatabaseServer(params?: {
  mockImport?: { seasonName?: string; clubs: any[]; players: any[] };
  preserveRealHistory?: boolean;
}): Promise<MasterDbImportReport> {
  const fn = httpsCallable<
    { mockImport?: { seasonName?: string; clubs: any[]; players: any[] }; preserveRealHistory?: boolean },
    MasterDbImportReport
  >(functions, 'importSuperligaMasterDatabase', { timeout: 300_000 });
  const res = await fn(params || {});
  return res.data;
}

export async function syncTransfermarktMarketValuesServer(params?: {
  mockPlayers?: any[];
  resetUnmatchedYouthTo50k?: boolean;
}): Promise<TransfermarktSyncReport> {
  const fn = httpsCallable<
    { mockPlayers?: any[]; resetUnmatchedYouthTo50k?: boolean },
    TransfermarktSyncReport
  >(functions, 'syncTransfermarktMarketValues', { timeout: 180_000 });
  const res = await fn(params || {});
  return res.data;
}

// Global player editing & persistence across Firestore
export async function saveGlobalPlayerEdit(player: Player): Promise<boolean> {
  const payload: Partial<Player> & { id: string; updatedAt: string } = {
    id: player.id,
    name: player.name,
    clubId: player.clubId,
    position: player.position,
    nationality: player.nationality || 'România',
    avatar: player.avatar || '',
    marketValue: player.marketValue,
    pointsTotal: player.pointsTotal ?? 0,
    isActive: player.isActive !== false,
    updatedAt: new Date().toISOString(),
  };

  if (player.sportmonksId !== undefined && player.sportmonksId !== null) {
    payload.sportmonksId = player.sportmonksId;
  }
  if (player.transfermarktId !== undefined && player.transfermarktId !== null) {
    payload.transfermarktId = player.transfermarktId;
  }

  try {
    const docRef = doc(db, 'all_players', player.id);
    await setDoc(docRef, payload, { merge: true });

    // If player was previously marked deleted, remove tombstone from Firestore
    try {
      await deleteDoc(doc(db, 'deleted_players', player.id));
    } catch (e) {
      /* ignore */
    }

    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `all_players/${player.id}`);
    return false;
  }
}

// Fetch all global player edits from Firestore
export async function loadFirestoreGlobalPlayers(): Promise<Record<string, Partial<Player>>> {
  const result: Record<string, Partial<Player>> = {};
  try {
    const snap = await getDocs(collection(db, 'all_players'));
    snap.forEach((d) => {
      const data = d.data() as Player;
      const docId = data?.id || d.id;
      if (data && docId) {
        result[docId] = {
          ...data,
          id: docId,
          isActive: data.isActive !== false,
        };
      }
    });
  } catch (err) {
    console.warn('Note on loading remote all_players from Firestore:', err);
  }
  return result;
}

// Global delete player with persistent tombstones in Firestore & LocalStorage
export async function deleteGlobalPlayer(playerId: string): Promise<boolean> {
  // 1. Update LocalStorage immediately: add to supermanager_deleted_player_ids and remove from custom/overrides
  try {
    const deletedList: string[] = JSON.parse(localStorage.getItem('supermanager_deleted_player_ids') || '[]');
    if (!deletedList.includes(playerId)) {
      deletedList.push(playerId);
      localStorage.setItem('supermanager_deleted_player_ids', JSON.stringify(deletedList));
    }

    const overrides = JSON.parse(localStorage.getItem('supermanager_player_overrides') || '{}');
    delete overrides[playerId];
    localStorage.setItem('supermanager_player_overrides', JSON.stringify(overrides));

    const customList: Player[] = JSON.parse(localStorage.getItem('supermanager_custom_players') || '[]');
    const nextCustom = customList.filter((p) => p.id !== playerId);
    localStorage.setItem('supermanager_custom_players', JSON.stringify(nextCustom));
  } catch (e) {
    /* ignore */
  }

  // 2. Delete from Firestore all_players & custom_players with safety timeout (max 2000ms)
  try {
    const del1 = deleteDoc(doc(db, 'all_players', playerId)).catch(() => {});
    const del2 = deleteDoc(doc(db, 'custom_players', playerId)).catch(() => {});
    const tombstoneRef = doc(db, 'deleted_players', playerId);
    const writeTombstone = setDoc(tombstoneRef, {
      id: playerId,
      deletedAt: new Date().toISOString(),
    }).catch(() => {});

    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000));
    await Promise.race([Promise.all([del1, del2, writeTombstone]), timeoutPromise]);
  } catch (err) {
    console.warn('Firestore delete player notice:', err);
  }

  return true;
}

// Fetch all deleted player IDs from Firestore (fallback to LocalStorage only if Firestore fails)
export async function loadFirestoreDeletedPlayerIds(): Promise<string[]> {
  const idsSet = new Set<string>();
  let firestoreSucceeded = false;

  // 1. Fetch aggregate doc app_settings/deleted_players
  try {
    const settingsRef = doc(db, 'app_settings', 'deleted_players');
    const snap = await getDoc(settingsRef);
    firestoreSucceeded = true;
    if (snap.exists()) {
      const ids: string[] = snap.data().ids || [];
      ids.forEach((id) => {
        if (id) idsSet.add(id);
      });
    }
  } catch (e) {
    /* ignore */
  }

  // 2. Query collection deleted_players
  try {
    const colSnap = await getDocs(collection(db, 'deleted_players'));
    firestoreSucceeded = true;
    colSnap.forEach((d) => {
      if (d.id) idsSet.add(d.id);
      const data = d.data();
      if (data && data.id) idsSet.add(data.id);
    });
  } catch (e) {
    /* ignore */
  }

  if (!firestoreSucceeded) {
    try {
      const local: string[] = JSON.parse(localStorage.getItem('supermanager_deleted_player_ids') || '[]');
      local.forEach((id) => {
        if (id) idsSet.add(id);
      });
    } catch (e) {
      /* ignore */
    }
  }

  const result = Array.from(idsSet);
  if (firestoreSucceeded) {
    try {
      localStorage.setItem('supermanager_deleted_player_ids', JSON.stringify(result));
    } catch (e) {
      /* ignore */
    }
  }

  return result;
}

// ==========================================
// SUPERLIGA CLUBS MANAGEMENT (Firestore + Local Sync)
// ==========================================

export async function saveFirestoreClub(club: Club): Promise<boolean> {
  try {
    const docRef = doc(db, 'clubs', club.id);
    await setDoc(docRef, { ...club, updatedAt: new Date().toISOString() }, { merge: true });
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clubs/${club.id}`);
    return false;
  }
}

export async function loadFirestoreClubs(): Promise<Club[]> {
  try {
    const colRef = collection(db, 'clubs');
    const snapshot = await getDocs(colRef);
    if (!snapshot.empty) {
      const clubsMap: Record<string, Club> = {};
      snapshot.forEach((d) => {
        const data = d.data() as Club;
        const id = data?.id || d.id;
        if (data && id) {
          clubsMap[id] = {
            ...data,
            id,
            isActive: data.isActive !== false,
          };
        }
      });
      try {
        localStorage.setItem('supermanager_db_clubs', JSON.stringify(clubsMap));
      } catch {
        /* ignore */
      }
      return Object.values(clubsMap);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'clubs');
  }

  // Fallback localStorage doar dacă Firestore `clubs` este gol
  try {
    const local = JSON.parse(localStorage.getItem('supermanager_db_clubs') || '{}');
    return Object.values(local) as Club[];
  } catch {
    return [];
  }
}

export async function updateFirestoreClub(club: Club): Promise<boolean> {
  return saveFirestoreClub(club);
}

export async function toggleFirestoreClubStatus(clubId: string, isActive: boolean): Promise<boolean> {
  try {
    const docRef = doc(db, 'clubs', clubId);
    await setDoc(docRef, { isActive, updatedAt: new Date().toISOString() }, { merge: true });

    const localClubs = JSON.parse(localStorage.getItem('supermanager_db_clubs') || '{}');
    if (localClubs[clubId]) {
      localClubs[clubId].isActive = isActive;
      localStorage.setItem('supermanager_db_clubs', JSON.stringify(localClubs));
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clubs/${clubId}`);
    return false;
  }
}

/**
 * Salvează maparea de ID-uri Sportmonks în Firestore (/all_players/{playerId}) și LocalStorage
 */
export async function saveSportmonksPlayerMappings(
  mappings: Array<{ playerId: string; sportmonksId: number }>
): Promise<number> {
  let count = 0;
  const overrides = JSON.parse(localStorage.getItem('supermanager_player_overrides') || '{}');

  for (const m of mappings) {
    try {
      const docRef = doc(db, 'all_players', m.playerId);
      await setDoc(docRef, { sportmonksId: m.sportmonksId, updatedAt: new Date().toISOString() }, { merge: true });
      count++;
    } catch (err) {
      console.warn(`Nu s-a putut salva sportmonksId pentru ${m.playerId} în Firestore:`, err);
    }
    overrides[m.playerId] = {
      ...(overrides[m.playerId] || {}),
      sportmonksId: m.sportmonksId,
    };
  }

  localStorage.setItem('supermanager_player_overrides', JSON.stringify(overrides));
  return count;
}
