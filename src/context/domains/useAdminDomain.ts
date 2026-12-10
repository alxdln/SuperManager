import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Player, Club, MasterDbImportReport, TransfermarktSyncReport } from '../../types/football';
import {
  ALL_16_SUPERLIGA_PLAYERS,
  ALL_16_SUPERLIGA_CLUBS,
  CORVINUL_SPORTMONKS_PLAYER_MAP,
} from '../../data/superligaAll16ClubsPlayers';
import { STORAGE_KEY } from '../types';
import {
  USING_EMULATORS,
  loadFirestoreGlobalPlayers,
  loadFirestoreCustomPlayers,
  loadFirestoreDeletedPlayerIds,
  loadFirestoreClubs,
  saveFirestoreClub,
  updateFirestoreClub,
  toggleFirestoreClubStatus,
  saveGlobalPlayerEdit,
  deleteGlobalPlayer,
  saveFirestoreCustomPlayer,
  importSuperligaMasterDatabaseServer,
  syncTransfermarktMarketValuesServer,
} from '../../lib/firebase';
import { formatFullCurrency } from '../../utils/scoringEngine';

const CATALOG_SYNC_TTL_MS = 30 * 60 * 1000;
const CATALOG_SYNCED_AT_KEY = `${STORAGE_KEY}_catalog_synced_at`;

function scheduleIdleStorageWrite(fn: () => void): void {
  if (typeof window === 'undefined') return;
  const ric = (window as any).requestIdleCallback as
    | ((cb: () => void, opts?: { timeout: number }) => number)
    | undefined;
  if (typeof ric === 'function') {
    ric(fn, { timeout: 2000 });
  } else {
    setTimeout(fn, 0);
  }
}

function persistPlayersCatalogAsync(
  list: Player[],
  options?: { markSyncedAt?: boolean; clearOverrides?: boolean }
): void {
  scheduleIdleStorageWrite(() => {
    try {
      localStorage.setItem(`${STORAGE_KEY}_players_v2`, JSON.stringify(list));
      if (options?.clearOverrides) {
        localStorage.removeItem('supermanager_player_overrides');
      }
      if (options?.markSyncedAt) {
        localStorage.setItem(CATALOG_SYNCED_AT_KEY, String(Date.now()));
      }
    } catch {
      /* ignore */
    }
  });
}

function hasFreshCachedCatalog(currentPlayersCount: number): boolean {
  if (USING_EMULATORS || currentPlayersCount <= 50) return false;
  try {
    const rawSyncedAt = Number(localStorage.getItem(CATALOG_SYNCED_AT_KEY) || '0');
    if (!Number.isFinite(rawSyncedAt) || rawSyncedAt <= 0) return false;
    if (Date.now() - rawSyncedAt >= CATALOG_SYNC_TTL_MS) return false;
    const saved = localStorage.getItem(`${STORAGE_KEY}_players_v2`);
    if (!saved) return false;
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) && parsed.length > 50;
  } catch {
    return false;
  }
}

interface UseAdminDomainProps {
  addNotification: (notif: { title: string; message: string; type: 'transfer' | 'live_event' | 'reward' | 'injury' | 'auction' }) => void;
  addNewsArticle: (art: any) => void;
  setUnifiedMarketItems: React.Dispatch<React.SetStateAction<any[]>>;
  isAuthenticated: boolean;
  userId?: string;
}

export function useAdminDomain({
  addNotification,
  addNewsArticle,
  setUnifiedMarketItems,
  isAuthenticated,
  userId,
}: UseAdminDomainProps) {
  // Clubs Master State
  const [clubs, setClubs] = useState<Club[]>(() => {
    const local = (() => {
      try {
        const stored = localStorage.getItem('supermanager_db_clubs');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (typeof parsed === 'object' && parsed !== null) {
            return Object.values(parsed) as Club[];
          }
        }
      } catch (e) { /* ignore */ }
      return [];
    })();

    const clubMap = new Map<string, Club>();
    if (local.length > 0) {
      local.forEach((c) => {
        if (c && c.id) {
          clubMap.set(c.id, { ...c, isActive: c.isActive !== false });
        }
      });
    } else {
      ALL_16_SUPERLIGA_CLUBS.forEach((c) => {
        clubMap.set(c.id, { ...c, isActive: true });
      });
    }
    return Array.from(clubMap.values());
  });

  const activeClubs = useMemo(() => clubs.filter((c) => c.isActive !== false), [clubs]);
  const activeClubIds = useMemo(() => new Set(activeClubs.map((c) => c.id)), [activeClubs]);

  // All Players Master List
  const [masterPlayers, setMasterPlayers] = useState<Player[]>(() => {
    const localDeleted = (() => {
      try {
        return new Set<string>(JSON.parse(localStorage.getItem('supermanager_deleted_player_ids') || '[]'));
      } catch (e) {
        return new Set<string>();
      }
    })();

    const localCustom: Player[] = (() => {
      try {
        return JSON.parse(localStorage.getItem('supermanager_custom_players') || '[]');
      } catch (e) {
        return [];
      }
    })();

    const overrides: Record<string, Partial<Player>> = (() => {
      try {
        return JSON.parse(localStorage.getItem('supermanager_player_overrides') || '{}');
      } catch (e) {
        return {};
      }
    })();

    const map = new Map<string, Player>();
    const sanitizeDemoPlayer = (p: Player): Player => ({
      ...p,
      pointsMatchday: 0,
      pointsTotal: 0,
      totalSeasonPoints: 0,
      lastMatchPoints: 0,
      lastMatchDetails: null,
      matchHistory: [],
    });

    ALL_16_SUPERLIGA_PLAYERS.forEach((p) => {
      if (p && p.id) map.set(p.id, sanitizeDemoPlayer(p));
    });

    try {
      localStorage.removeItem(`${STORAGE_KEY}_players`);
    } catch { /* ignore */ }

    const saved = localStorage.getItem(`${STORAGE_KEY}_players_v2`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length >= 20) {
          parsed.forEach((p) => {
            if (p && p.id) {
              const exist = map.get(p.id);
              const hasRealFinalizedMatch = Boolean(p.lastMatchDetails?.finalizedAt);
              const safePointsMatchday = hasRealFinalizedMatch ? p.pointsMatchday ?? 0 : 0;
              const safePointsTotal = hasRealFinalizedMatch ? p.pointsTotal ?? 0 : 0;
              if (exist) {
                map.set(p.id, {
                  ...exist,
                  ...p,
                  pointsMatchday: safePointsMatchday,
                  pointsTotal: safePointsTotal,
                  sportmonksId: exist.sportmonksId || CORVINUL_SPORTMONKS_PLAYER_MAP[p.id] || p.sportmonksId,
                  clubId: exist.clubId || p.clubId,
                  name: exist.name || p.name,
                  position: exist.position || p.position,
                });
              } else {
                map.set(p.id, {
                  ...p,
                  pointsMatchday: safePointsMatchday,
                  pointsTotal: safePointsTotal,
                });
              }
            }
          });
        }
      } catch (e) { /* ignore */ }
    }

    localCustom.forEach((p) => {
      if (p && p.id) {
        const exist = map.get(p.id);
        map.set(p.id, exist ? { ...exist, ...p } : p);
      }
    });

    const result: Player[] = [];
    map.forEach((p) => {
      if (localDeleted.has(p.id)) return;
      const merged = overrides[p.id] ? { ...p, ...overrides[p.id] } : p;
      const smId = (merged.sportmonksId ? Number(merged.sportmonksId) : undefined) || CORVINUL_SPORTMONKS_PLAYER_MAP[merged.id];
      const hasRealFinalized = Boolean(merged.lastMatchDetails?.finalizedAt);
      result.push({
        ...merged,
        sportmonksId: smId || merged.sportmonksId,
        isActive: merged.isActive !== false,
        pointsMatchday: hasRealFinalized ? (overrides[p.id]?.pointsMatchday ?? merged.pointsMatchday ?? 0) : 0,
        pointsTotal: hasRealFinalized ? (merged.pointsTotal ?? 0) : 0,
      });
    });

    return result;
  });

  const players = useMemo(() => {
    return masterPlayers.filter((p) => activeClubIds.has(p.clubId) && p.isActive !== false);
  }, [masterPlayers, activeClubIds]);

  const allPlayers = masterPlayers;
  const playersCountRef = useRef<number>(players.length);
  playersCountRef.current = players.length;

  // Persist clubs to localStorage asynchronously
  useEffect(() => {
    scheduleIdleStorageWrite(() => {
      try {
        const map: Record<string, Club> = {};
        clubs.forEach((c) => {
          map[c.id] = c;
        });
        localStorage.setItem('supermanager_db_clubs', JSON.stringify(map));
      } catch (e) { /* ignore */ }
    });
  }, [clubs]);

  const reloadMasterDataFromFirestore = useCallback(async (force = true) => {
    if (!force && hasFreshCachedCatalog(playersCountRef.current)) {
      return;
    }
    try {
      const [remotePlayers, remoteCustom, remoteDeleted, remoteClubs] = await Promise.all([
        loadFirestoreGlobalPlayers(),
        loadFirestoreCustomPlayers(),
        loadFirestoreDeletedPlayerIds(),
        loadFirestoreClubs(),
      ]);

      if (remoteClubs && remoteClubs.length > 0) {
        setClubs(remoteClubs);
      }

      const deletedSet = new Set(remoteDeleted);
      const hasRemoteMasterPlayers = Object.keys(remotePlayers).length > 0;

      setMasterPlayers((prev) => {
        const map = new Map<string, Player>();
        const seenSmIds = new Set<number>();
        const sanitizeDemoPlayer = (p: Player): Player => ({
          ...p,
          isActive: p.isActive !== false,
          pointsMatchday: 0,
          pointsTotal: 0,
          totalSeasonPoints: 0,
          lastMatchPoints: 0,
          lastMatchDetails: null,
          matchHistory: [],
        });

        if (hasRemoteMasterPlayers) {
          // Firestore `all_players` este sursa de adevăr: nu reintroducem loturi statice vechi
          Object.values(remotePlayers).forEach((p) => {
            if (!p || !p.id || deletedSet.has(p.id)) return;
            const smId = Number(p.sportmonksId || 0);
            if (smId > 0) {
              if (seenSmIds.has(smId)) return;
              seenSmIds.add(smId);
            }
            const hasReal = Boolean(p.lastMatchDetails?.finalizedAt);
            if (p.name && p.clubId && p.position) {
              map.set(p.id, {
                ...(p as Player),
                isActive: p.isActive !== false,
                pointsMatchday: hasReal ? (p.pointsMatchday ?? 0) : 0,
                pointsTotal: hasReal ? (p.pointsTotal ?? 0) : 0,
              });
            }
          });

          remoteCustom.forEach((p) => {
            if (!p || !p.id || deletedSet.has(p.id) || map.has(p.id)) return;
            const smId = Number(p.sportmonksId || 0);
            if (smId > 0 && seenSmIds.has(smId)) return;
            if (smId > 0) seenSmIds.add(smId);
            const hasReal = Boolean(p.lastMatchDetails?.finalizedAt);
            map.set(p.id, {
              ...p,
              isActive: p.isActive !== false,
              pointsMatchday: hasReal ? (p.pointsMatchday ?? 0) : 0,
              pointsTotal: hasReal ? (p.pointsTotal ?? 0) : 0,
            });
          });
        } else {
          ALL_16_SUPERLIGA_PLAYERS.forEach((p) => {
            if (p && p.id && !deletedSet.has(p.id)) {
              map.set(p.id, sanitizeDemoPlayer(p));
            }
          });

          prev.forEach((p) => {
            if (p && p.id && !deletedSet.has(p.id)) {
              const existing = map.get(p.id);
              const hasReal = Boolean(p.lastMatchDetails?.finalizedAt);
              map.set(
                p.id,
                existing
                  ? {
                      ...existing,
                      ...p,
                      isActive: p.isActive !== false,
                      pointsMatchday: hasReal ? p.pointsMatchday : 0,
                      pointsTotal: hasReal ? p.pointsTotal : 0,
                    }
                  : { ...p, isActive: p.isActive !== false }
              );
            }
          });

          remoteCustom.forEach((p) => {
            if (p && p.id && !deletedSet.has(p.id)) {
              const hasReal = Boolean(p.lastMatchDetails?.finalizedAt);
              map.set(p.id, {
                ...p,
                isActive: p.isActive !== false,
                pointsMatchday: hasReal ? p.pointsMatchday : 0,
                pointsTotal: hasReal ? p.pointsTotal : 0,
              });
            }
          });
        }

        const finalList = Array.from(map.values());
        persistPlayersCatalogAsync(finalList, {
          markSyncedAt: hasRemoteMasterPlayers,
          clearOverrides: hasRemoteMasterPlayers,
        });
        return finalList;
      });

      setUnifiedMarketItems((prev) => prev.filter((item) => !deletedSet.has(item.playerId)));
    } catch (e) {
      console.warn('Sync global players note:', e);
    }
  }, [setUnifiedMarketItems]);

  // Sync global players and clubs from Firestore (DOAR după autentificare, cu TTL 30 min în producție)
  useEffect(() => {
    if (!isAuthenticated || !userId || userId === 'usr_guest') {
      return;
    }
    void reloadMasterDataFromFirestore(false);
  }, [isAuthenticated, userId, reloadMasterDataFromFirestore]);

  const updateClub = async (updatedClub: Club): Promise<boolean> => {
    setClubs((prev) => prev.map((c) => (c.id === updatedClub.id ? updatedClub : c)));
    await updateFirestoreClub(updatedClub);
    addNotification({
      title: '🛡️ Club Actualizat',
      message: `Datele clubului ${updatedClub.name} au fost salvate în Master Database.`,
      type: 'reward',
    });
    return true;
  };

  const addNewClub = async (clubData: Omit<Club, 'id'> & { id?: string }): Promise<boolean> => {
    const newClubId = clubData.id || `club_${Date.now()}`;
    const newClub: Club = {
      ...clubData,
      id: newClubId,
      isActive: true,
      logoColor: clubData.logoColor || '#10b981',
      secondaryColor: clubData.secondaryColor || '#ffffff',
      badgeText: clubData.badgeText || clubData.shortName || 'CLB',
    };
    setClubs((prev) => [...prev, newClub]);
    await saveFirestoreClub(newClub);
    addNotification({
      title: '🌟 Club Nou Adăugat',
      message: `Clubul ${newClub.name} a fost înregistrat cu succes în Superliga României!`,
      type: 'reward',
    });
    return true;
  };

  const toggleClubStatus = async (clubId: string, isActive: boolean): Promise<boolean> => {
    setClubs((prev) => prev.map((c) => (c.id === clubId ? { ...c, isActive } : c)));
    await toggleFirestoreClubStatus(clubId, isActive);
    addNotification({
      title: isActive ? '🟢 Club Reactivat' : '🔴 Club Dezactivat',
      message: isActive
        ? 'Clubul și jucătorii săi au fost reactivați în joc.'
        : 'Clubul a fost dezactivat. Fotbaliștii asociați sunt ascunși din tot jocul.',
      type: 'transfer',
    });
    return true;
  };

  const addNewPlayer = (playerData: Omit<Player, 'id' | 'pointsTotal' | 'pointsMatchday' | 'matchHistory' | 'valueTrend' | 'previousMarketValue'>) => {
    const newPlayerId = `p_custom_${Date.now()}`;
    const newP: Player = {
      ...playerData,
      id: newPlayerId,
      pointsTotal: 0,
      pointsMatchday: 0,
      previousMarketValue: playerData.marketValue,
      valueTrend: [playerData.marketValue],
      matchHistory: [],
    };

    setMasterPlayers((prev) => {
      const next = [newP, ...prev];
      persistPlayersCatalogAsync(next);
      return next;
    });

    try {
      const customList: Player[] = JSON.parse(localStorage.getItem('supermanager_custom_players') || '[]');
      customList.unshift(newP);
      localStorage.setItem('supermanager_custom_players', JSON.stringify(customList));
    } catch (e) { /* ignore */ }

    saveGlobalPlayerEdit(newP).catch((err) => {
      console.warn('Eroare la salvarea în Firestore:', err);
    });
    saveFirestoreCustomPlayer(newP).catch((err) => {
      console.warn('Eroare la salvarea custom player:', err);
    });

    const newListing = {
      id: `mkt_${Date.now()}`,
      playerId: newPlayerId,
      isLeagueListing: true,
      sellerId: 'superliga_lpf',
      sellerName: 'Superliga României',
      currentBid: newP.marketValue,
      highestBidderId: null,
      highestBidderName: null,
      minAskingPrice: Math.round(newP.marketValue * 1.25),
      leagueBaseOffer: newP.marketValue,
      expiresAt: Date.now() + 1000 * 60 * 180,
      bidHistory: [],
    };

    setUnifiedMarketItems((prev) => [newListing, ...prev]);

    addNewsArticle({
      title: `NOU TRANSFER ÎN SUPERLIGA: ${newP.name} a fost înregistrat oficial!`,
      summary: `Fotbalistul a fost introdus în joc și este disponibil imediat pentru oferte pe piața de transferuri.`,
      content: `Comisia SuperManager a validat legitimarea lui ${newP.name} pe poziția de ${newP.position}. Cota sa de pornire pe piață a fost stabilită la ${formatFullCurrency(newP.marketValue)}.`,
      tag: 'TRANSFER',
      amount: newP.marketValue,
      playerName: newP.name,
      avatar: newP.avatar,
    });

    addNotification({
      title: 'Jucător nou adăugat în Superliga!',
      message: `${newP.name} a fost înregistrat oficial și listat pe piața de transferuri.`,
      type: 'transfer',
    });
  };

  const updatePlayerStatus = (playerId: string, status: 'active' | 'injured' | 'suspended', reason?: string) => {
    setMasterPlayers((prev) => {
      const next = prev.map((p) => {
        if (p.id === playerId) {
          return { ...p, status, injuryReason: reason };
        }
        return p;
      });
      persistPlayersCatalogAsync(next);
      return next;
    });

    const player = masterPlayers.find((p) => p.id === playerId);
    if (player && (status === 'injured' || status === 'suspended')) {
      addNotification({
        title: status === 'injured' ? 'Alertă Accidentare' : 'Alertă Suspendare',
        message: `${player.name} este acum ${status === 'injured' ? 'accidentat' : 'suspendat'}${reason ? `: ${reason}` : '.'}`,
        type: 'injury',
      });
    }
  };

  const updatePlayerMarketValue = (playerId: string, newValue: number) => {
    setMasterPlayers((prev) => {
      const next = prev.map((p) => {
        if (p.id === playerId) {
          return {
            ...p,
            previousMarketValue: p.marketValue,
            marketValue: newValue,
            valueTrend: [...p.valueTrend.slice(-4), newValue],
          };
        }
        return p;
      });
      persistPlayersCatalogAsync(next);
      return next;
    });
  };

  const updateGlobalPlayerData = async (updatedPlayer: Player): Promise<boolean> => {
    setMasterPlayers((prev) => {
      const next = prev.map((p) => (p.id === updatedPlayer.id ? { ...p, ...updatedPlayer } : p));
      persistPlayersCatalogAsync(next);
      return next;
    });

    await saveGlobalPlayerEdit(updatedPlayer);

    setUnifiedMarketItems((prev) =>
      prev.map((item) => {
        if (item.playerId === updatedPlayer.id) {
          return {
            ...item,
            leagueBaseOffer: updatedPlayer.marketValue,
            minAskingPrice: Math.round(updatedPlayer.marketValue * 1.25),
          };
        }
        return item;
      })
    );

    addNotification({
      title: '✅ Modificări Publicate Global',
      message: `Datele pentru ${updatedPlayer.name} au fost salvate și sincronizate în toată aplicația!`,
      type: 'reward',
    });

    return true;
  };

  const togglePlayerActiveStatus = async (playerId: string, isActive: boolean): Promise<boolean> => {
    const target = masterPlayers.find((p) => p.id === playerId);
    if (!target) return false;

    const updatedPlayer: Player = {
      ...target,
      isActive,
    };

    setMasterPlayers((prev) => {
      const next = prev.map((p) => (p.id === playerId ? { ...p, isActive } : p));
      persistPlayersCatalogAsync(next);
      return next;
    });

    if (!isActive) {
      setUnifiedMarketItems((prev) =>
        prev.filter((item) => !(item.playerId === playerId && item.isLeagueListing))
      );
    }

    const ok = await saveGlobalPlayerEdit(updatedPlayer);
    if (!ok) {
      // Revert optimistic update on write failure
      setMasterPlayers((prev) => {
        const next = prev.map((p) => (p.id === playerId ? target : p));
        persistPlayersCatalogAsync(next);
        return next;
      });
      return false;
    }

    addNotification({
      title: isActive ? '🟢 Jucător Reactivat în Joc' : '⛔ Jucător Dezactivat (Plecat din Ligă)',
      message: isActive
        ? `${target.name} este din nou disponibil în SuperManager cu toate punctele și istoricul păstrate (${target.pointsTotal} pct).`
        : `${target.name} a devenit indisponibil în joc. Istoricul său real (${target.pointsTotal} pct) a fost păstrat intact pentru o eventuală reactivare.`,
      type: 'transfer',
    });

    return true;
  };

  const importMasterDatabaseFromSportmonks = async (): Promise<MasterDbImportReport> => {
    const report = await importSuperligaMasterDatabaseServer();
    try {
      localStorage.removeItem('supermanager_db_clubs');
      localStorage.removeItem('supermanager_custom_players');
      localStorage.removeItem('supermanager_deleted_player_ids');
      localStorage.removeItem('supermanager_player_overrides');
      localStorage.removeItem(`${STORAGE_KEY}_players_v2`);
      localStorage.removeItem(CATALOG_SYNCED_AT_KEY);
      localStorage.removeItem(`${STORAGE_KEY}_unified_market`);
    } catch {
      /* ignore */
    }

    setUnifiedMarketItems((prev) => prev.filter((item) => !item.isLeagueListing));
    await reloadMasterDataFromFirestore(true);

    addNotification({
      title: '🔄 Import Sportmonks Finalizat',
      message: report.message,
      type: 'reward',
    });

    return report;
  };

  const syncMarketValuesFromTransfermarkt = async (): Promise<TransfermarktSyncReport> => {
    const report = await syncTransfermarktMarketValuesServer();
    try {
      localStorage.removeItem('supermanager_player_overrides');
      localStorage.removeItem(`${STORAGE_KEY}_players_v2`);
      localStorage.removeItem(CATALOG_SYNCED_AT_KEY);
      localStorage.removeItem(`${STORAGE_KEY}_unified_market`);
    } catch {
      /* ignore */
    }

    setUnifiedMarketItems((prev) => prev.filter((item) => !item.isLeagueListing));
    await reloadMasterDataFromFirestore(true);

    addNotification({
      title: '💶 Cote Transfermarkt Actualizate',
      message: report.message,
      type: 'reward',
    });

    return report;
  };

  const deletePlayerGlobal = async (playerId: string): Promise<boolean> => {
    setMasterPlayers((prev) => {
      const next = prev.filter((p) => p.id !== playerId);
      persistPlayersCatalogAsync(next);
      return next;
    });
    setUnifiedMarketItems((prev) => prev.filter((item) => item.playerId !== playerId));
    await deleteGlobalPlayer(playerId);

    addNotification({
      title: '🗑️ Jucător Șters',
      message: `Jucătorul a fost eliminat definitiv din baza de date globală.`,
      type: 'transfer',
    });

    return true;
  };

  return {
    clubs,
    setClubs,
    activeClubs,
    activeClubIds,
    masterPlayers,
    setMasterPlayers,
    players,
    allPlayers,
    updateClub,
    addNewClub,
    toggleClubStatus,
    addNewPlayer,
    updatePlayerStatus,
    updatePlayerMarketValue,
    updateGlobalPlayerData,
    togglePlayerActiveStatus,
    deletePlayerGlobal,
    importMasterDatabaseFromSportmonks,
    syncMarketValuesFromTransfermarkt,
    reloadMasterDataFromFirestore,
  };
}
