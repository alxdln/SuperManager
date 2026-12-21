import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { Fixture, Player, TacticalFormation, SquadState, UserProfile } from '../../types/football';
import { FORMATIONS } from '../../data/formations';
import { findPlayerFixture, resolvePlayerCurrentMatchdayPoints } from '../../utils/livePoints';
import { STORAGE_KEY, type FrozenMatchdayLineup } from '../types';
import {
  auth,
  db,
  saveLineupServer,
  saveStarterSquadServer,
  subscribeToUserSquad,
} from '../../lib/firebase';

const EMPTY_SQUAD: SquadState = {
  formation: '4-4-2',
  startingSlots: {
    gk: null,
    lb: null,
    lcb: null,
    rcb: null,
    rb: null,
    lm: null,
    lcm: null,
    rcm: null,
    rm: null,
    ls: null,
    rs: null,
  },
  benchPlayerIds: [],
  captainPlayerId: null,
  boosterActive: false,
};

interface UseSquadDomainProps {
  players: Player[];
  allPlayers?: Player[];
  user: UserProfile;
  setUser: React.Dispatch<React.SetStateAction<UserProfile>>;
  sportmonksScores: Map<number, number>;
  fixtures: Fixture[];
  sportmonksActiveMatches: any[];
  currentRound: number | null;
  addNotification: (notif: { title: string; message: string; type: 'transfer' | 'live_event' | 'reward' | 'injury' | 'auction' }) => void;
  addNewsArticle: (art: any) => void;
  refreshSportmonksLiveScores: () => Promise<void>;
}

export function useSquadDomain({
  players,
  allPlayers,
  user,
  setUser,
  sportmonksScores,
  fixtures,
  sportmonksActiveMatches,
  currentRound,
  addNotification,
  addNewsArticle,
  refreshSportmonksLiveScores,
}: UseSquadDomainProps) {
  const sanitizeSquad = useCallback((rawSquad: SquadState): SquadState => {
    const formation = FORMATIONS[rawSquad?.formation] ? rawSquad.formation : '4-3-3';
    const formationConfig = FORMATIONS[formation];
    const validSlotIds = new Set(formationConfig.slots.map((s) => s.slotId));

    const cleanStartingSlots: Record<string, string | null> = {};
    formationConfig.slots.forEach((s) => {
      cleanStartingSlots[s.slotId] = null;
    });

    const strandedPlayerIds: string[] = [];

    Object.entries(rawSquad?.startingSlots || {}).forEach(([slotId, playerId]) => {
      if (playerId) {
        if (validSlotIds.has(slotId)) {
          cleanStartingSlots[slotId] = playerId;
        } else {
          strandedPlayerIds.push(playerId);
        }
      }
    });

    const startersSet = new Set(Object.values(cleanStartingSlots).filter(Boolean) as string[]);

    const combinedBench = [
      ...(Array.isArray(rawSquad?.benchPlayerIds) ? rawSquad.benchPlayerIds : []),
      ...strandedPlayerIds,
    ];

    const cleanBench: string[] = [];
    const seenBench = new Set<string>();
    combinedBench.forEach((id) => {
      if (id && !startersSet.has(id) && !seenBench.has(id)) {
        seenBench.add(id);
        cleanBench.push(id);
      }
    });

    return {
      ...rawSquad,
      formation,
      startingSlots: cleanStartingSlots,
      benchPlayerIds: cleanBench,
      captainPlayerId:
        rawSquad?.captainPlayerId && startersSet.has(rawSquad.captainPlayerId)
          ? rawSquad.captainPlayerId
          : Array.from(startersSet)[0] || null,
      boosterActive: Boolean(rawSquad?.boosterActive),
    };
  }, []);

const countSquadOwnedPlayers = (sq: SquadState): number => {
  const starters = sq?.startingSlots
    ? Object.values(sq.startingSlots).filter((v): v is string => Boolean(v))
    : [];
  const bench = Array.isArray(sq?.benchPlayerIds) ? sq.benchPlayerIds.filter(Boolean) : [];
  return new Set([...starters, ...bench]).size;
};

  const [squad, setSquad] = useState<SquadState>(EMPTY_SQUAD);
  const lastConfirmedServerSquadRef = useRef<SquadState>(EMPTY_SQUAD);
  const pendingLineupSquadRef = useRef<SquadState | null>(null);
  const lineupDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLineupSaveInFlightRef = useRef<boolean>(false);
  const isSavingStarterSquadRef = useRef<boolean>(false);
  const starterAutoHealAttemptedUidRef = useRef<string | null>(null);
  const playersRef = useRef<Player[]>(players);
  playersRef.current = players;
  const starterPackClaimedRef = useRef<boolean>(Boolean(user.starterPackClaimed));
  starterPackClaimedRef.current = Boolean(user.starterPackClaimed);
  const leagueIdRef = useRef<string>(user.leagueId || '');
  leagueIdRef.current = user.leagueId || '';
  const leagueStatusRef = useRef<string>(user.leagueStatus || 'none');
  leagueStatusRef.current = user.leagueStatus || 'none';

  const [seasonLockInfo, setSeasonLockInfo] = useState<{
    currentGameweek: number | null;
    lineupLockAt: string | null;
    lineupLockGameweek: number | null;
  }>({
    currentGameweek: null,
    lineupLockAt: null,
    lineupLockGameweek: null,
  });
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!user.id || !auth.currentUser) {
      setSeasonLockInfo({ currentGameweek: null, lineupLockAt: null, lineupLockGameweek: null });
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, 'app_settings', 'season'),
      (snap) => {
        const data = snap.exists() ? snap.data() : {};
        setSeasonLockInfo({
          currentGameweek:
            typeof data?.currentGameweek === 'number' && Number.isInteger(data.currentGameweek)
              ? data.currentGameweek
              : null,
          lineupLockAt: typeof data?.lineupLockAt === 'string' ? data.lineupLockAt : null,
          lineupLockGameweek:
            typeof data?.lineupLockGameweek === 'number' &&
            Number.isInteger(data.lineupLockGameweek)
              ? data.lineupLockGameweek
              : null,
        });
        setNowTickMs(Date.now());
      },
      (err) => {
        console.warn('[useSquadDomain] Eroare abonare app_settings/season:', err);
      }
    );

    return () => unsubscribe();
  }, [user.id]);

  useEffect(() => {
    if (!seasonLockInfo.lineupLockAt) return;
    const lockMs = Date.parse(seasonLockInfo.lineupLockAt);
    if (!Number.isFinite(lockMs) || lockMs <= Date.now()) return;

    const delayMs = lockMs - Date.now() + 100;
    const timer = setTimeout(() => {
      setNowTickMs(Date.now());
    }, Math.min(delayMs, 2_147_483_647));

    return () => clearTimeout(timer);
  }, [seasonLockInfo.lineupLockAt]);

  const lockAtMs = seasonLockInfo.lineupLockAt ? Date.parse(seasonLockInfo.lineupLockAt) : NaN;
  const isLineupLocked = Boolean(
    Number.isFinite(lockAtMs) && lockAtMs > 0 && nowTickMs >= lockAtMs
  );
  const lockedGameweek =
    seasonLockInfo.lineupLockGameweek ?? seasonLockInfo.currentGameweek ?? null;
  const effectiveGameweek =
    seasonLockInfo.currentGameweek ?? currentRound ?? seasonLockInfo.lineupLockGameweek ?? null;
  const effectiveGw = effectiveGameweek ?? 0;

  const [lockedLineupSnapshotState, setLockedLineupSnapshotState] = useState<{
    gw: number | null;
    exists: boolean;
    isOverdraftAtLock: boolean | null;
    lineup: FrozenMatchdayLineup | null;
  }>({
    gw: null,
    exists: false,
    isOverdraftAtLock: null,
    lineup: null,
  });

  useEffect(() => {
    if (!isLineupLocked || effectiveGw <= 0 || !user.id || !auth.currentUser) {
      setLockedLineupSnapshotState({
        gw: null,
        exists: false,
        isOverdraftAtLock: null,
        lineup: null,
      });
      return;
    }

    const lineupRef = doc(db, 'gameweek_lineups', `gw_${effectiveGw}`, 'lineups', user.id);
    const unsubscribe = onSnapshot(
      lineupRef,
      (snap) => {
        if (!snap.exists()) {
          setLockedLineupSnapshotState({
            gw: effectiveGw,
            exists: false,
            isOverdraftAtLock: null,
            lineup: null,
          });
          return;
        }
        const data = snap.data();
        const rawFormation = typeof data?.formation === 'string' ? data.formation : '4-3-3';
        const formation: TacticalFormation = FORMATIONS[rawFormation as TacticalFormation]
          ? (rawFormation as TacticalFormation)
          : '4-3-3';
        const rawSlots =
          data?.startingSlots &&
          typeof data.startingSlots === 'object' &&
          !Array.isArray(data.startingSlots)
            ? (data.startingSlots as Record<string, unknown>)
            : {};
        const startingSlots: Record<string, string | null> = {};
        for (const [k, v] of Object.entries(rawSlots)) {
          startingSlots[k] = typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
        }
        const captainPlayerId =
          typeof data?.captainPlayerId === 'string' && data.captainPlayerId.trim().length > 0
            ? data.captainPlayerId.trim()
            : null;

        setLockedLineupSnapshotState({
          gw: effectiveGw,
          exists: true,
          isOverdraftAtLock:
            typeof data?.isOverdraftAtLock === 'boolean' ? data.isOverdraftAtLock : null,
          lineup: {
            formation,
            startingSlots,
            captainPlayerId,
          },
        });
      },
      (err) => {
        console.warn('[useSquadDomain] Eroare abonare gameweek_lineups:', err);
      }
    );

    return () => unsubscribe();
  }, [isLineupLocked, effectiveGw, user.id]);

  // Sincronizare lot per utilizator din Firestore (squads/{user.id}) si izolare la schimbarea contului
  useEffect(() => {
    try {
      // Eliminam cheia globala veche care amesteca loturile intre conturi diferite
      localStorage.removeItem(`${STORAGE_KEY}_squad`);
    } catch (e) {
      console.warn('[useSquadDomain] Curățare cheie globală squad:', e);
    }

    if (lineupDebounceTimerRef.current) {
      clearTimeout(lineupDebounceTimerRef.current);
      lineupDebounceTimerRef.current = null;
    }
    pendingLineupSquadRef.current = null;
    isLineupSaveInFlightRef.current = false;

    if (!user.id || !auth.currentUser) {
      starterAutoHealAttemptedUidRef.current = null;
      lastConfirmedServerSquadRef.current = EMPTY_SQUAD;
      setSquad(EMPTY_SQUAD);
      return;
    }
    if (starterAutoHealAttemptedUidRef.current && starterAutoHealAttemptedUidRef.current !== user.id) {
      starterAutoHealAttemptedUidRef.current = null;
    }

    // Cache strict de afisare la pornire (suprascris imediat de snapshot-ul serverului)
    const userSquadKey = `${STORAGE_KEY}_squad_${user.id}`;
    try {
      const cached = localStorage.getItem(userSquadKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed === 'object') {
          const initialSanitized = sanitizeSquad(parsed);
          lastConfirmedServerSquadRef.current = initialSanitized;
          setSquad(initialSanitized);
        }
      } else {
        lastConfirmedServerSquadRef.current = EMPTY_SQUAD;
        setSquad(EMPTY_SQUAD);
      }
    } catch (e) {
      lastConfirmedServerSquadRef.current = EMPTY_SQUAD;
      setSquad(EMPTY_SQUAD);
    }

    let isMounted = true;
    const unsubscribe = subscribeToUserSquad(
      user.id,
      (firestoreSquad) => {
        if (!isMounted) return;
        const starterIds = firestoreSquad?.startingSlots
          ? (Object.values(firestoreSquad.startingSlots).filter(Boolean) as string[])
          : [];
        const benchIds = Array.isArray(firestoreSquad?.benchPlayerIds)
          ? firestoreSquad.benchPlayerIds.filter(Boolean)
          : [];
        const totalOwnedCount = starterIds.length + benchIds.length;

        if (firestoreSquad && totalOwnedCount > 0) {
          const sanitized = sanitizeSquad({
            formation: (firestoreSquad.formation as TacticalFormation) || '4-4-2',
            startingSlots: firestoreSquad.startingSlots,
            benchPlayerIds: benchIds,
            captainPlayerId: firestoreSquad.captainPlayerId ?? null,
            boosterActive: false,
          });
          lastConfirmedServerSquadRef.current = sanitized;
          if (
            !lineupDebounceTimerRef.current &&
            !isLineupSaveInFlightRef.current &&
            !pendingLineupSquadRef.current
          ) {
            setSquad(sanitized);
          }
          try {
            localStorage.setItem(userSquadKey, JSON.stringify(sanitized));
          } catch (e) {
            /* ignore */
          }
        } else if (isSavingStarterSquadRef.current) {
          // Lotul tocmai a fost alocat in allocateStarterSquad si este in curs de salvare pe server;
          // nu suprascriem cu un lot generat aleatoriu cat timp saveStarterSquadServer nu a terminat.
          return;
        } else if (
          totalOwnedCount === 0 &&
          starterPackClaimedRef.current &&
          Boolean(leagueIdRef.current) &&
          leagueStatusRef.current !== 'pending_approval' &&
          !isSavingStarterSquadRef.current &&
          countSquadOwnedPlayers(lastConfirmedServerSquadRef.current) === 0 &&
          starterAutoHealAttemptedUidRef.current !== user.id
        ) {
          starterAutoHealAttemptedUidRef.current = user.id;
          isSavingStarterSquadRef.current = true;
          saveStarterSquadServer()
            .then((res) => {
              const healedSquad = sanitizeSquad({
                formation: (res.formation as TacticalFormation) || '4-4-2',
                startingSlots: res.startingSlots || {},
                benchPlayerIds: Array.isArray(res.benchPlayerIds) ? res.benchPlayerIds : [],
                captainPlayerId: res.captainPlayerId ?? null,
                boosterActive: false,
              });
              lastConfirmedServerSquadRef.current = healedSquad;
              setSquad(healedSquad);
              try {
                localStorage.setItem(userSquadKey, JSON.stringify(healedSquad));
              } catch (e) {
                /* ignore */
              }
            })
            .catch((err: any) => {
              setSquad(lastConfirmedServerSquadRef.current);
              const msg = String(err?.message || '');
              if (err?.code === 'functions/failed-precondition' || /Lotul există deja/i.test(msg)) {
                return;
              }
              addNotification({
                title: 'Eroare la alocarea lotului',
                message: msg || 'Nu s-a putut repara lotul gol pe server.',
                type: 'injury',
              });
            })
            .finally(() => {
              isSavingStarterSquadRef.current = false;
            });
        } else if (!starterPackClaimedRef.current) {
          lastConfirmedServerSquadRef.current = EMPTY_SQUAD;
          setSquad(EMPTY_SQUAD);
        }
      },
      (err) => {
        console.error('[useSquadDomain] Eroare la sincronizarea squads/{userId}:', err);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
      if (lineupDebounceTimerRef.current) {
        clearTimeout(lineupDebounceTimerRef.current);
        lineupDebounceTimerRef.current = null;
      }
    };
  }, [user.id, sanitizeSquad, addNotification]);

  const flushLineupSave = useCallback(async () => {
    if (isLineupSaveInFlightRef.current) return;
    const targetSquad = pendingLineupSquadRef.current;
    if (!targetSquad) return;
    pendingLineupSquadRef.current = null;

    if (!auth.currentUser) return;
    isLineupSaveInFlightRef.current = true;

    try {
      const res = await saveLineupServer({
        formation: targetSquad.formation,
        startingSlots: targetSquad.startingSlots,
        captainPlayerId: targetSquad.captainPlayerId,
      });

      const confirmedSquad = sanitizeSquad({
        formation: (res.formation as TacticalFormation) || targetSquad.formation,
        startingSlots: res.startingSlots || targetSquad.startingSlots,
        benchPlayerIds: Array.isArray(res.benchPlayerIds)
          ? res.benchPlayerIds
          : targetSquad.benchPlayerIds,
        captainPlayerId: res.captainPlayerId ?? null,
        boosterActive: targetSquad.boosterActive,
      });

      lastConfirmedServerSquadRef.current = confirmedSquad;
      if (user.id) {
        try {
          localStorage.setItem(`${STORAGE_KEY}_squad_${user.id}`, JSON.stringify(confirmedSquad));
        } catch (e) {
          /* ignore */
        }
      }
      if (!pendingLineupSquadRef.current && !lineupDebounceTimerRef.current) {
        setSquad(confirmedSquad);
      }
    } catch (err: any) {
      if (lineupDebounceTimerRef.current) {
        clearTimeout(lineupDebounceTimerRef.current);
        lineupDebounceTimerRef.current = null;
      }
      pendingLineupSquadRef.current = null;
      setSquad(lastConfirmedServerSquadRef.current);
      const serverMsg =
        typeof err?.message === 'string' && err.message.trim().length > 0
          ? err.message
          : 'Modificarea echipei a fost respinsă de server.';
      addNotification({
        title: 'Modificare echipă respinsă',
        message: serverMsg,
        type: 'injury',
      });
    } finally {
      isLineupSaveInFlightRef.current = false;
      if (pendingLineupSquadRef.current && !lineupDebounceTimerRef.current) {
        void flushLineupSave();
      }
    }
  }, [user.id, sanitizeSquad, addNotification]);

  const persistSquadToServer = useCallback(
    (nextSquad: SquadState) => {
      if (!auth.currentUser) return;
      pendingLineupSquadRef.current = nextSquad;
      if (lineupDebounceTimerRef.current) {
        clearTimeout(lineupDebounceTimerRef.current);
      }
      lineupDebounceTimerRef.current = setTimeout(() => {
        lineupDebounceTimerRef.current = null;
        void flushLineupSave();
      }, 500);
    },
    [flushLineupSave]
  );

  const emptyStarterSlotsCount = useMemo(() => {
    const currentConfig = FORMATIONS[squad.formation];
    let emptyCount = 0;
    currentConfig.slots.forEach((slot) => {
      if (!squad.startingSlots[slot.slotId]) {
        emptyCount += 1;
      }
    });
    return emptyCount;
  }, [squad.formation, squad.startingSlots]);

  const emptySlotsPenalty = useMemo(() => {
    return emptyStarterSlotsCount * 100;
  }, [emptyStarterSlotsCount]);

  const squadTotalValue = useMemo(() => {
    const playerMap = new Map(players.map((p) => [p.id, p]));
    let total = 0;
    Object.values(squad.startingSlots).forEach((pId) => {
      if (pId && playerMap.has(pId)) total += playerMap.get(pId)!.marketValue;
    });
    squad.benchPlayerIds.forEach((pId) => {
      if (playerMap.has(pId)) total += playerMap.get(pId)!.marketValue;
    });
    return total;
  }, [players, squad]);

  const squadMarketValue = squadTotalValue;
  const maxOverdraftLimit = useMemo(() => Math.round(squadMarketValue * 0.3), [squadMarketValue]);
  const minAllowedBalance = useMemo(() => -maxOverdraftLimit, [maxOverdraftLimit]);
  const frozenMatchdayLineup = useMemo<FrozenMatchdayLineup | null>(() => {
    if (!isLineupLocked) return null;
    if (lockedLineupSnapshotState.gw === effectiveGw && lockedLineupSnapshotState.exists) {
      return lockedLineupSnapshotState.lineup;
    }
    return null;
  }, [isLineupLocked, lockedLineupSnapshotState, effectiveGw]);

  const isBudgetNegative = user.budget < 0;
  const isOverdraftPenalized = useMemo(() => {
    if (!isLineupLocked) {
      return isBudgetNegative;
    }
    if (lockedLineupSnapshotState.gw === effectiveGw && lockedLineupSnapshotState.exists) {
      return typeof lockedLineupSnapshotState.isOverdraftAtLock === 'boolean'
        ? lockedLineupSnapshotState.isOverdraftAtLock
        : false;
    }
    return isBudgetNegative;
  }, [isLineupLocked, isBudgetNegative, lockedLineupSnapshotState, effectiveGw]);

  const rawSquadPointsMatchday = useMemo(() => {
    let pts = 0;
    const playerMap = new Map<string, Player>();
    (allPlayers || players).forEach((p) => playerMap.set(p.id, p));
    players.forEach((p) => playerMap.set(p.id, p));
    const activeLineup = isLineupLocked && frozenMatchdayLineup ? frozenMatchdayLineup : squad;
    const currentConfig = FORMATIONS[activeLineup.formation] || FORMATIONS['4-3-3'];

    let emptySlotsCount = 0;
    currentConfig.slots.forEach((slot) => {
      const pId = activeLineup.startingSlots[slot.slotId];
      if (!pId) {
        emptySlotsCount += 1;
      } else {
        const player = playerMap.get(pId);
        if (player) {
          const fixture = findPlayerFixture(fixtures, player.clubId);
          const playerPts = resolvePlayerCurrentMatchdayPoints({
            player,
            fixture,
            currentSeasonGameweek: effectiveGameweek,
            sportmonksScores,
            sportmonksActiveMatches,
          });
          const isFinishedCaptain =
            activeLineup.captainPlayerId === pId && Boolean(fixture?.isFinished);
          pts += isFinishedCaptain ? playerPts * 2 : playerPts;
        }
      }
    });

    pts -= emptySlotsCount * 100;
    return pts;
  }, [
    players,
    allPlayers,
    squad,
    isLineupLocked,
    frozenMatchdayLineup,
    sportmonksScores,
    fixtures,
    sportmonksActiveMatches,
    effectiveGameweek,
  ]);

  const squadPointsMatchday = useMemo(() => {
    if (isOverdraftPenalized) return 0;
    return rawSquadPointsMatchday;
  }, [isOverdraftPenalized, rawSquadPointsMatchday]);

  const squadCount = useMemo(() => {
    const playerMap = new Map(players.map((p) => [p.id, p]));
    const config = FORMATIONS[squad.formation];
    const validSlotIds = new Set(config ? config.slots.map((s) => s.slotId) : []);
    const starters = Object.entries(squad.startingSlots)
      .filter(([slotId, playerId]) => validSlotIds.has(slotId) && Boolean(playerId) && playerMap.has(playerId as string))
      .map(([_, playerId]) => playerId as string);
    const startersSet = new Set(starters);
    const stranded = Object.entries(squad.startingSlots)
      .filter(([slotId, playerId]) => !validSlotIds.has(slotId) && Boolean(playerId) && playerMap.has(playerId as string))
      .map(([_, playerId]) => playerId as string);
    const allBench = [...squad.benchPlayerIds, ...stranded];
    const cleanBench = Array.from(
      new Set(allBench.filter((id) => Boolean(id) && playerMap.has(id) && !startersSet.has(id)))
    );
    return startersSet.size + cleanBench.length;
  }, [players, squad]);

  const gkCount = useMemo(() => {
    const playerMap = new Map(players.map((p) => [p.id, p]));
    const config = FORMATIONS[squad.formation];
    const validSlotIds = new Set(config ? config.slots.map((s) => s.slotId) : []);
    const starters = Object.entries(squad.startingSlots)
      .filter(([slotId, playerId]) => validSlotIds.has(slotId) && Boolean(playerId))
      .map(([_, playerId]) => playerId as string);
    const stranded = Object.entries(squad.startingSlots)
      .filter(([slotId, playerId]) => !validSlotIds.has(slotId) && Boolean(playerId))
      .map(([_, playerId]) => playerId as string);
    const allIds = Array.from(new Set([...starters, ...squad.benchPlayerIds, ...stranded]));
    return allIds.reduce((acc, id) => {
      const p = playerMap.get(id);
      return acc + (p && p.position === 'GK' ? 1 : 0);
    }, 0);
  }, [players, squad]);

  const isSquadValid = useMemo(() => {
    return squadCount >= 11 && squadCount <= 16 && gkCount >= 1;
  }, [squadCount, gkCount]);

  const squadValidationErrors = useMemo(() => {
    const errors: string[] = [];
    if (squadCount > 16) {
      errors.push(`Ai depășit limita maximă de 16 jucători în lot (ai ${squadCount} jucători).`);
    }
    if (squadCount < 11) {
      errors.push(`Lotul tău are ${squadCount} jucători (minim 11 ceruți obligatoriu conform regulamentului).`);
    }
    if (gkCount < 1) {
      errors.push('Echipa ta nu are niciun portar în lot! Este obligatoriu cel puțin 1 portar.');
    }
    if (emptyStarterSlotsCount > 0) {
      errors.push(`Ai ${emptyStarterSlotsCount} posturi neocupate în primul 11 (-${emptyStarterSlotsCount * 100}p penalizare la startul etapei).`);
    }
    return errors;
  }, [squadCount, gkCount, emptyStarterSlotsCount]);

  const allocateStarterSquad = useCallback(async (): Promise<Player[]> => {
    if (!auth.currentUser) return [];

    const activeUid = auth.currentUser?.uid || user.id;
    if (activeUid) {
      starterAutoHealAttemptedUidRef.current = activeUid;
    }
    isSavingStarterSquadRef.current = true;
    try {
      const res = await saveStarterSquadServer();
      const sanitized = sanitizeSquad({
        formation: (res.formation as TacticalFormation) || '4-4-2',
        startingSlots: res.startingSlots || {},
        benchPlayerIds: Array.isArray(res.benchPlayerIds) ? res.benchPlayerIds : [],
        captainPlayerId: res.captainPlayerId ?? null,
        boosterActive: false,
      });

      setSquad(sanitized);
      lastConfirmedServerSquadRef.current = sanitized;

      if (activeUid) {
        try {
          localStorage.setItem(`${STORAGE_KEY}_squad_${activeUid}`, JSON.stringify(sanitized));
        } catch (e) {
          /* ignore */
        }
      }

      setUser((prev) => ({
        ...prev,
        budget: prev.budget > 0 ? prev.budget : 5000000,
        starterPackClaimed: true,
      }));

      addNewsArticle({
        title: user.teamName,
        summary: `${user.name} · Lot de start alocat (11 jucători)`,
        content: '',
        tag: 'ETAPĂ',
      });

      addNotification({
        title: 'Lot de Debut Alocat!',
        message: 'Cei 11 jucători au fost generați pe server și sincronizați în ligă.',
        type: 'reward',
      });

      const playerMap = new Map(playersRef.current.map((p) => [p.id, p]));
      const orderedIds = Array.from(
        new Set([
          ...(Object.values(sanitized.startingSlots).filter(Boolean) as string[]),
          ...sanitized.benchPlayerIds,
        ])
      );
      return orderedIds.map((id) => playerMap.get(id)).filter((p): p is Player => Boolean(p));
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (err?.code !== 'functions/failed-precondition' && !/Lotul există deja/i.test(msg)) {
        starterAutoHealAttemptedUidRef.current = null;
      }
      addNotification({
        title: 'Alocare lot eșuată',
        message: msg || 'Nu s-a putut genera lotul de debut pe server.',
        type: 'injury',
      });
      throw err;
    } finally {
      isSavingStarterSquadRef.current = false;
    }
  }, [sanitizeSquad, setUser, addNewsArticle, addNotification, user.id, user.name, user.teamName]);

  const notifyLockedSquad = useCallback(() => {
    addNotification({
      title: 'Echipă blocată',
      message: `Echipa este blocată pentru etapa ${lockedGameweek ?? 'curentă'}. Modificările se pot face după finalul etapei.`,
      type: 'injury',
    });
  }, [addNotification, lockedGameweek]);

  const changeFormation = (newFormation: TacticalFormation) => {
    if (isLineupLocked) {
      notifyLockedSquad();
      return;
    }
    const newConfig = FORMATIONS[newFormation];
    const newStartingSlots: Record<string, string | null> = {};
    const playerMap = new Map(players.map((p) => [p.id, p]));

    const currentStarters = Object.values(squad.startingSlots).filter(Boolean) as string[];
    let availableStarters = [...currentStarters];
    let availableBench = [...squad.benchPlayerIds];

    newConfig.slots.forEach((slot) => {
      const starterIdx = availableStarters.findIndex((pId) => {
        const p = playerMap.get(pId);
        return p && p.position === slot.position;
      });

      if (starterIdx !== -1) {
        newStartingSlots[slot.slotId] = availableStarters[starterIdx];
        availableStarters.splice(starterIdx, 1);
      } else {
        const benchIdx = availableBench.findIndex((pId) => {
          const p = playerMap.get(pId);
          return p && p.position === slot.position;
        });

        if (benchIdx !== -1) {
          newStartingSlots[slot.slotId] = availableBench[benchIdx];
          availableBench.splice(benchIdx, 1);
        } else {
          newStartingSlots[slot.slotId] = null;
        }
      }
    });

    const assignedIds = new Set(Object.values(newStartingSlots).filter(Boolean) as string[]);
    const allSquadIds = Array.from(new Set([...currentStarters, ...squad.benchPlayerIds]));
    const newBench = allSquadIds.filter((id) => !assignedIds.has(id));
    const nextCaptain =
      squad.captainPlayerId && assignedIds.has(squad.captainPlayerId)
        ? squad.captainPlayerId
        : Array.from(assignedIds)[0] || null;

    const nextSquad: SquadState = {
      ...squad,
      formation: newFormation,
      startingSlots: newStartingSlots,
      benchPlayerIds: newBench,
      captainPlayerId: nextCaptain,
    };
    setSquad(nextSquad);
    persistSquadToServer(nextSquad);
  };

  const assignPlayerToSlot = (slotId: string, playerId: string) => {
    if (isLineupLocked) {
      notifyLockedSquad();
      return;
    }
    const player = players.find((pl) => pl.id === playerId);
    if (!player) return;

    const currentConfig = FORMATIONS[squad.formation];
    const targetSlot = currentConfig.slots.find((s) => s.slotId === slotId);
    if (!targetSlot) return;

    if (player.position !== targetSlot.position) {
      addNotification({
        title: 'Poziție nepermisă',
        message: `${player.name} (${player.position}) nu poate juca pe postul de ${targetSlot.position}! Jucătorii pot evolua doar pe poziția lor.`,
        type: 'injury',
      });
      return;
    }

    const currentInSlot = squad.startingSlots[slotId];
    const newSlots = { ...squad.startingSlots };

    const prevSlotId =
      Object.keys(newSlots).find((sId) => sId !== slotId && newSlots[sId] === playerId) || null;

    if (prevSlotId) {
      const prevSlot = currentConfig.slots.find((s) => s.slotId === prevSlotId);
      const currentInSlotPlayer = currentInSlot
        ? players.find((pl) => pl.id === currentInSlot)
        : undefined;

      if (
        currentInSlot &&
        currentInSlot !== playerId &&
        prevSlot &&
        currentInSlotPlayer?.position === prevSlot.position
      ) {
        // Swap automat între doi titulari cu poziții compatibile (fără slot gol)
        newSlots[prevSlotId] = currentInSlot;
      } else {
        newSlots[prevSlotId] = null;
      }
    }

    Object.keys(newSlots).forEach((sId) => {
      if (sId !== slotId && sId !== prevSlotId && newSlots[sId] === playerId) {
        newSlots[sId] = null;
      }
    });

    newSlots[slotId] = playerId;

    let newBench = squad.benchPlayerIds.filter((id) => id !== playerId);

    if (currentInSlot && currentInSlot !== playerId) {
      const isStillStarter = Object.values(newSlots).includes(currentInSlot);
      if (!isStillStarter && !newBench.includes(currentInSlot)) {
        newBench.push(currentInSlot);
      }
    }

    const currentStartersSet = new Set(Object.values(newSlots).filter(Boolean) as string[]);
    newBench = Array.from(new Set(newBench.filter((id) => !currentStartersSet.has(id))));
    const nextCaptain =
      squad.captainPlayerId && currentStartersSet.has(squad.captainPlayerId)
        ? squad.captainPlayerId
        : Array.from(currentStartersSet)[0] || null;

    const nextSquad: SquadState = {
      ...squad,
      startingSlots: newSlots,
      benchPlayerIds: newBench,
      captainPlayerId: nextCaptain,
    };
    setSquad(nextSquad);
    persistSquadToServer(nextSquad);
  };

  const removePlayerFromSlot = (slotId: string) => {
    if (isLineupLocked) {
      notifyLockedSquad();
      return;
    }
    const current = squad.startingSlots[slotId];
    if (!current) return;
    const nextStartingSlots = { ...squad.startingSlots, [slotId]: null };
    const nextStartersSet = new Set(Object.values(nextStartingSlots).filter(Boolean) as string[]);
    const nextCaptain =
      squad.captainPlayerId && nextStartersSet.has(squad.captainPlayerId)
        ? squad.captainPlayerId
        : Array.from(nextStartersSet)[0] || null;
    const nextSquad: SquadState = {
      ...squad,
      startingSlots: nextStartingSlots,
      benchPlayerIds: Array.from(new Set([...squad.benchPlayerIds, current])),
      captainPlayerId: nextCaptain,
    };
    setSquad(nextSquad);
    persistSquadToServer(nextSquad);
  };

  const setCaptain = (playerId: string) => {
    if (isLineupLocked) {
      notifyLockedSquad();
      return;
    }
    const nextSquad: SquadState = {
      ...squad,
      captainPlayerId: playerId,
    };
    setSquad(nextSquad);
    persistSquadToServer(nextSquad);
    const p = players.find((pl) => pl.id === playerId);
    if (p) {
      addNotification({
        title: 'Căpitan Desemnat (2x)',
        message: `${p.name} este noul căpitan! Punctajul său se dublează (x2) la fluierul final al meciului.`,
        type: 'live_event',
      });
    }
  };

  const swapPlayers = (slotA: string, slotB: string) => {
    if (isLineupLocked) {
      notifyLockedSquad();
      return;
    }
    const playerA = squad.startingSlots[slotA];
    const playerB = squad.startingSlots[slotB];
    const nextSquad: SquadState = {
      ...squad,
      startingSlots: {
        ...squad.startingSlots,
        [slotA]: playerB,
        [slotB]: playerA,
      },
    };
    setSquad(nextSquad);
    persistSquadToServer(nextSquad);
  };

  const substituteBenchPlayer = (slotId: string, benchPlayerId: string) => {
    assignPlayerToSlot(slotId, benchPlayerId);
  };

  return {
    squad,
    setSquad,
    frozenMatchdayLineup,
    isLineupLocked,
    lineupLockAt: seasonLockInfo.lineupLockAt,
    lockedGameweek,
    sanitizeSquad,
    emptyStarterSlotsCount,
    emptySlotsPenalty,
    squadTotalValue,
    squadMarketValue,
    maxOverdraftLimit,
    minAllowedBalance,
    isBudgetNegative,
    isOverdraftPenalized,
    rawSquadPointsMatchday,
    squadPointsMatchday,
    squadCount,
    gkCount,
    isSquadValid,
    squadValidationErrors,
    allocateStarterSquad,
    changeFormation,
    assignPlayerToSlot,
    removePlayerFromSlot,
    setCaptain,
    swapPlayers,
    substituteBenchPlayer,
  };
}
