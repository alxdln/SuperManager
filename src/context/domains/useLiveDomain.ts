import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { collection, doc, getDoc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import {
  Player,
  Fixture,
  MatchLiveEvent,
  MatchEventType,
  PlayerStats,
  SquadState,
  PlayerLastMatchDetails,
  GranularActionEntry,
  SuperligaStanding,
  SuperligaNextMatch,
  SuperligaUpcomingScheduleItem,
} from '../../types/football';
import { CORVINUL_SPORTMONKS_PLAYER_MAP } from '../../data/superligaAll16ClubsPlayers';
import {
  calculateContextualPoints,
  calculateEventPoints,
  calculateLivePointsFromSportmonks,
} from '../../utils/scoringEngine';
import { resolvePlayerSportmonksId } from '../../utils/livePoints';
import { DemoCompletedMatchData } from '../../components/live/DemoMatchSaveModal';
import { STORAGE_KEY } from '../types';
import {
  auth,
  db,
  subscribeToLiveMatches,
  subscribeToSuperligaOverview,
  syncSuperligaOverviewServer,
} from '../../lib/firebase';
import { SportmonksLiveService, mapSportmonksTeamToClubId } from '../../services/liveFootballApis';
import { MatchFinalizerService } from '../../services/matchFinalizer';

interface UseLiveDomainProps {
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  getSquad: () => SquadState;
  addNotification: (notif: { title: string; message: string; type: 'transfer' | 'live_event' | 'reward' | 'injury' | 'auction' }) => void;
  setMasterPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  isAdmin: boolean;
  isAuthenticated: boolean;
  userId?: string;
}

export function useLiveDomain({
  players,
  setPlayers,
  getSquad,
  addNotification,
  setMasterPlayers,
  isAdmin,
  isAuthenticated,
  userId,
}: UseLiveDomainProps) {
  // Fixtures (populat exclusiv din Sportmonks / Firestore `live_matches/superliga_overview`)
  const [fixtures, setFixtures] = useState<Fixture[]>(() => {
    try {
      localStorage.removeItem(`${STORAGE_KEY}_fixtures`);
    } catch { /* ignore */ }
    return [];
  });

  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simulationSpeed, setSimulationSpeed] = useState<number>(1);

  // Superliga overview from Sportmonks v3
  const [standings, setStandings] = useState<SuperligaStanding[]>([]);
  const [currentRound, setCurrentRound] = useState<number | null>(null);
  const [seasonName, setSeasonName] = useState<string>('');
  const [nextMatch, setNextMatch] = useState<SuperligaNextMatch | null>(null);
  const [rawUpcomingSchedule, setRawUpcomingSchedule] = useState<SuperligaUpcomingScheduleItem[]>([]);
  const [hasSportmonksToken, setHasSportmonksToken] = useState<boolean>(true);
  const [isSyncingOverview, setIsSyncingOverview] = useState<boolean>(false);

  // 1-Minute Demo Match State
  const [isDemoMatchActive, setIsDemoMatchActive] = useState<boolean>(false);
  const [demoTimeRemaining, setDemoTimeRemaining] = useState<number>(60);
  const [demoMinute, setDemoMinute] = useState<number>(0);
  const [demoHomeScore, setDemoHomeScore] = useState<number>(0);
  const [demoAwayScore, setDemoAwayScore] = useState<number>(0);
  const [demoEvents, setDemoEvents] = useState<MatchLiveEvent[]>([]);
  const [demoEventsByPlayer, setDemoEventsByPlayer] = useState<Record<string, MatchLiveEvent[]>>({});
  const [pendingDemoMatchSave, setPendingDemoMatchSave] = useState<DemoCompletedMatchData | null>(null);
  const [showDemoSaveModal, setShowDemoSaveModal] = useState<boolean>(false);

  // Sportmonks live states (pornesc goale — fără punctaje demo preîncărcate)
  const [sportmonksScores, setSportmonksScores] = useState<Map<number, number>>(() => new Map());
  const [provisionalFtScores, setProvisionalFtScores] = useState<Map<number, number>>(() => new Map());
  const [provisionalFtPlayerDetails, setProvisionalFtPlayerDetails] = useState<
    Map<
      number,
      {
        minutes: number;
        isStarter?: boolean;
        wasSubstitutedOut?: boolean;
        subInMinute?: number | null;
        subOutMinute?: number | null;
        details: any[];
        actionTimeline?: GranularActionEntry[];
        contextual?: any;
        playerInfo?: any;
      }
    >
  >(() => new Map());
  const [sportmonksPlayerDetails, setSportmonksPlayerDetails] = useState<
    Map<
      number,
      {
        minutes: number;
        isStarter?: boolean;
        wasSubstitutedOut?: boolean;
        subInMinute?: number | null;
        subOutMinute?: number | null;
        details: any[];
        actionTimeline?: GranularActionEntry[];
        contextual?: any;
        playerInfo?: any;
      }
    >
  >(new Map());
  const [sportmonksActiveMatches, setSportmonksActiveMatches] = useState<any[]>([]);
  const [isSportmonksPolling, setIsSportmonksPolling] = useState<boolean>(false);

  const playersRef = useRef<Player[]>(players);
  playersRef.current = players;

  // Delayed FT Match Finalization
  const [finalizedMatchIds, setFinalizedMatchIds] = useState<string[]>([]);
  const [pendingFinalizations, setPendingFinalizations] = useState<
    Array<{
      fixtureId: string;
      homeClubId: string;
      awayClubId: string;
      homeScore: number;
      awayScore: number;
      scheduledTime: number;
      secondsRemaining: number;
    }>
  >([]);

  const initialFinalizedLoadedRef = useRef<boolean>(false);
  const seenFinalizedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isAuthenticated || !auth.currentUser) {
      setFinalizedMatchIds([]);
      initialFinalizedLoadedRef.current = false;
      seenFinalizedIdsRef.current = new Set();
      return;
    }

    const unsubscribe = onSnapshot(
      collection(db, 'finalized_matches'),
      (snap) => {
        const ids: string[] = [];
        const newlyFinalizedClubs = new Set<string>();

        snap.forEach((d) => {
          const fid = String(d.id);
          const data = d.data() || {};
          const status = data.status;
          if (status === 'FAILED' || status === 'FINALIZING') {
            return;
          }
          if (!ids.includes(fid)) ids.push(fid);
          if (initialFinalizedLoadedRef.current && !seenFinalizedIdsRef.current.has(fid)) {
            if (typeof data.homeClubId === 'string' && data.homeClubId) {
              newlyFinalizedClubs.add(data.homeClubId);
            }
            if (typeof data.awayClubId === 'string' && data.awayClubId) {
              newlyFinalizedClubs.add(data.awayClubId);
            }
          }
        });

        seenFinalizedIdsRef.current = new Set(ids);
        initialFinalizedLoadedRef.current = true;
        setFinalizedMatchIds(ids);

        if (newlyFinalizedClubs.size > 0) {
          const clubList = Array.from(newlyFinalizedClubs).slice(0, 10);
          getDocs(query(collection(db, 'all_players'), where('clubId', 'in', clubList)))
            .then((playersSnap) => {
              if (playersSnap.empty) return;
              const updatedById = new Map<string, Partial<Player>>();
              playersSnap.forEach((pDoc) => {
                updatedById.set(pDoc.id, pDoc.data() as Partial<Player>);
              });
              setMasterPlayers((prev) =>
                prev.map((p) => {
                  const fresh = updatedById.get(p.id);
                  if (!fresh) return p;
                  return {
                    ...p,
                    pointsTotal: fresh.pointsTotal ?? p.pointsTotal,
                    pointsMatchday: fresh.pointsMatchday ?? p.pointsMatchday,
                    lastMatchDetails: fresh.lastMatchDetails ?? p.lastMatchDetails,
                    matchHistory: fresh.matchHistory ?? p.matchHistory,
                  };
                })
              );
            })
            .catch((err) => {
              console.warn('[useLiveDomain] Refresh players after finalize note:', err);
            });
        }
      },
      (err) => {
        console.warn('[useLiveDomain] onSnapshot finalized_matches note:', err);
        MatchFinalizerService.loadFinalizedMatchIds().then((ids) => {
          setFinalizedMatchIds(ids);
        });
      }
    );

    return () => unsubscribe();
  }, [isAuthenticated, userId, setMasterPlayers]);

  // Păstrăm acțiunile și detaliile jucătorilor din fixture_player_stats pentru TOATE meciurile
  // finalizate ale etapei curente (pe toată durata etapei, indiferent de finalizarea clasamentului)
  const finishedFixtures = useMemo(() => {
    return (fixtures || []).filter((f) => Boolean(f && f.isFinished));
  }, [fixtures]);

  const finishedFixturesKey = useMemo(
    () => {
      const finalizedSet = new Set(finalizedMatchIds.map((id) => String(id)));
      return finishedFixtures
        .map((f) => {
          const fid = String(f.id);
          const rawId = fid.replace(/^fix_/, '');
          const isFinalized = finalizedSet.has(fid) || finalizedSet.has(rawId) ? '1' : '0';
          return `${fid}:${f.homeScore}-${f.awayScore}:${isFinalized}`;
        })
        .join('|');
    },
    [finishedFixtures, finalizedMatchIds]
  );

  useEffect(() => {
    if (!isAuthenticated || !auth.currentUser || finishedFixtures.length === 0) {
      setProvisionalFtScores(new Map());
      setProvisionalFtPlayerDetails(new Map());
      return;
    }

    let cancelled = false;
    const loadProvisionalScores = async () => {
      const nextScores = new Map<number, number>();
      const nextDetails = new Map<
        number,
        {
          minutes: number;
          isStarter?: boolean;
          wasSubstitutedOut?: boolean;
          subInMinute?: number | null;
          subOutMinute?: number | null;
          details: any[];
          actionTimeline?: GranularActionEntry[];
          contextual?: any;
          playerInfo?: any;
        }
      >();

      const playerBySmId = new Map<number, Player>();
      for (const p of playersRef.current) {
        const smId = resolvePlayerSportmonksId(p);
        if (smId) playerBySmId.set(smId, p);
      }

      await Promise.all(
        finishedFixtures.map(async (f) => {
          const fid = String(f.id).trim();
          const rawId = fid.replace(/^fix_/, '');
          try {
            let snap = await getDoc(doc(db, 'fixture_player_stats', rawId));
            if (!snap.exists() && fid !== rawId) {
              snap = await getDoc(doc(db, 'fixture_player_stats', fid));
            }
            if (!snap.exists()) return;
            const data = snap.data() || {};

            if (data.liveScores && typeof data.liveScores === 'object') {
              Object.entries(data.liveScores).forEach(([idStr, pts]) => {
                const smId = Number(idStr);
                if (Number.isFinite(smId) && smId > 0) {
                  nextScores.set(smId, Number(pts) || 0);
                }
              });
            }

            if (data.players && typeof data.players === 'object') {
              Object.entries(data.players).forEach(([idStr, rawEntry]) => {
                const smId = Number(idStr);
                if (!Number.isFinite(smId) || smId <= 0 || !rawEntry || typeof rawEntry !== 'object') {
                  return;
                }
                const entry = rawEntry as {
                  minutes?: number;
                  isStarter?: boolean;
                  wasSubstitutedOut?: boolean;
                  subInMinute?: number | null;
                  subOutMinute?: number | null;
                  teamGoalsScoredOnPitch?: number;
                  teamGoalsConcededOnPitch?: number;
                  details?: any[];
                  actionTimeline?: GranularActionEntry[];
                  teamId?: number | string | null;
                };
                const details = Array.isArray(entry.details) ? entry.details : [];
                const actionTimeline = Array.isArray(entry.actionTimeline)
                  ? entry.actionTimeline
                  : undefined;
                const minutes = typeof entry.minutes === 'number' ? entry.minutes : 0;
                const isStarter = Boolean(entry.isStarter);
                const wasSubstitutedOut = Boolean(entry.wasSubstitutedOut);
                const subInMinute = typeof entry.subInMinute === 'number' ? entry.subInMinute : null;
                const subOutMinute = typeof entry.subOutMinute === 'number' ? entry.subOutMinute : null;
                const knownPlayer = playerBySmId.get(smId);
                const isHome = knownPlayer ? knownPlayer.clubId === f.homeClubId : true;
                const teamGoalsFor = isHome ? Number(f.homeScore) || 0 : Number(f.awayScore) || 0;
                const teamGoalsAgainst = isHome ? Number(f.awayScore) || 0 : Number(f.homeScore) || 0;

                const contextual = calculateContextualPoints({
                  position: knownPlayer?.position,
                  minutesPlayed: minutes,
                  isStarter,
                  wasSubstitutedOut,
                  teamGoalsFor,
                  teamGoalsAgainst,
                  isFinished: true,
                  ...(typeof entry.teamGoalsScoredOnPitch === 'number'
                    ? { teamGoalsScoredOnPitch: entry.teamGoalsScoredOnPitch }
                    : {}),
                  ...(typeof entry.teamGoalsConcededOnPitch === 'number'
                    ? { teamGoalsConcededOnPitch: entry.teamGoalsConcededOnPitch }
                    : {}),
                });

                if (!nextScores.has(smId)) {
                  const actionPts = minutes > 0 ? calculateLivePointsFromSportmonks(details) : 0;
                  nextScores.set(smId, minutes > 0 ? actionPts + contextual.totalContextualPoints : 0);
                }

                nextDetails.set(smId, {
                  minutes,
                  isStarter,
                  wasSubstitutedOut,
                  subInMinute,
                  subOutMinute,
                  details,
                  ...(actionTimeline ? { actionTimeline } : {}),
                  contextual,
                  playerInfo: knownPlayer
                    ? { name: knownPlayer.name, position: knownPlayer.position }
                    : undefined,
                });
              });
            }
          } catch (err) {
            console.warn('[useLiveDomain] Eroare încărcare scoruri provizorii FT:', err);
          }
        })
      );

      if (!cancelled) {
        setProvisionalFtScores(nextScores);
        setProvisionalFtPlayerDetails(nextDetails);
      }
    };

    loadProvisionalScores();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, userId, finishedFixturesKey]);

  const effectiveSportmonksScores = useMemo(() => {
    const merged = new Map<number, number>(provisionalFtScores);
    sportmonksScores.forEach((v, k) => merged.set(k, v));
    return merged;
  }, [provisionalFtScores, sportmonksScores]);

  const effectiveSportmonksPlayerDetails = useMemo(() => {
    const merged = new Map(provisionalFtPlayerDetails);
    sportmonksPlayerDetails.forEach((v, k) => merged.set(k, v));
    return merged;
  }, [provisionalFtPlayerDetails, sportmonksPlayerDetails]);

  const [testFixturesEnabled, setTestFixturesEnabled] = useState<boolean>(() => {
    return typeof window !== 'undefined' && localStorage.getItem('supermanager_force_test_fixtures') === 'true';
  });

  const refreshSportmonksLiveScores = useCallback(async () => {
    setIsSyncingOverview(true);
    try {
      const [overviewRes] = await Promise.allSettled([
        syncSuperligaOverviewServer(),
        SportmonksLiveService.triggerServerLiveRefresh(),
      ]);
      if (overviewRes.status === 'fulfilled' && overviewRes.value) {
        const snap = overviewRes.value;
        if (Array.isArray(snap.standings)) setStandings(snap.standings);
        if (Array.isArray(snap.fixtures)) setFixtures(snap.fixtures);
        if (snap.currentRound !== undefined) setCurrentRound(snap.currentRound ?? null);
        if (typeof snap.seasonName === 'string') setSeasonName(snap.seasonName);
        if (snap.nextMatch !== undefined) setNextMatch(snap.nextMatch ?? null);
        if (typeof snap.hasToken === 'boolean') setHasSportmonksToken(snap.hasToken);
      }
    } catch (err) {
      console.error('[Sportmonks Server] Manual refresh error:', err);
    } finally {
      setIsSyncingOverview(false);
    }
  }, []);

  const toggleTestFixtures = useCallback(() => {
    setTestFixturesEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        localStorage.setItem('supermanager_force_test_fixtures', next ? 'true' : 'false');
      }
      setTimeout(() => {
        refreshSportmonksLiveScores();
      }, 50);
      return next;
    });
  }, [refreshSportmonksLiveScores]);

  const syncSportmonksPlayerIds = useCallback(async () => {
    const res = await SportmonksLiveService.syncPlayerSportmonksIds(players);
    if (res.updatedPlayers && res.updatedPlayers.length > 0) {
      setMasterPlayers(res.updatedPlayers);
    }
    return { matchedCount: res.matchedCount, message: res.message };
  }, [players, setMasterPlayers]);

  // Universal Real-Time Listeners via Firestore onSnapshot (re-attached on auth changes)
  useEffect(() => {
    let unsubLive: (() => void) | null = null;
    let unsubOverview: (() => void) | null = null;

    const attachListeners = () => {
      if (unsubLive) {
        unsubLive();
        unsubLive = null;
      }
      if (unsubOverview) {
        unsubOverview();
        unsubOverview = null;
      }
      if (!auth.currentUser) {
        setSportmonksActiveMatches([]);
        setSportmonksScores(new Map());
        setSportmonksPlayerDetails(new Map());
        setIsSportmonksPolling(false);
        setFixtures([]);
        setStandings([]);
        setCurrentRound(null);
        setSeasonName('');
        setNextMatch(null);
        setRawUpcomingSchedule([]);
        return;
      }

      SportmonksLiveService.getBackendStatus().then((status) => {
        if (status) {
          setIsSportmonksPolling(status.isPollingActive);
          setHasSportmonksToken(status.hasToken);
        }
      });

      unsubOverview = subscribeToSuperligaOverview((overviewSnap) => {
        if (!overviewSnap) return;
        setStandings(Array.isArray(overviewSnap.standings) ? overviewSnap.standings : []);
        setFixtures(Array.isArray(overviewSnap.fixtures) ? overviewSnap.fixtures : []);
        setCurrentRound(overviewSnap.currentRound ?? null);
        setSeasonName(overviewSnap.seasonName || '');
        setNextMatch(overviewSnap.nextMatch || null);
        setRawUpcomingSchedule(
          Array.isArray(overviewSnap.upcomingSchedule) ? overviewSnap.upcomingSchedule : []
        );
        setHasSportmonksToken(overviewSnap.hasToken !== false);
      });

      unsubLive = subscribeToLiveMatches((snapshot) => {
        if (!snapshot) return;

        const hasMatches = Array.isArray(snapshot.matches) && snapshot.matches.length > 0;
        if (!hasMatches) {
          setSportmonksActiveMatches([]);
          setSportmonksScores(new Map());
          setSportmonksPlayerDetails(new Map());
          setIsSportmonksPolling(false);
          return;
        }

        if (snapshot.scores) {
          const scoresMap = new Map<number, number>();
          Object.entries(snapshot.scores).forEach(([idStr, pts]) => {
            scoresMap.set(Number(idStr), Number(pts));
          });
          setSportmonksScores(scoresMap);

          setMasterPlayers((prev) =>
            prev.map((player) => {
              const smId = (player.sportmonksId ? Number(player.sportmonksId) : undefined) || CORVINUL_SPORTMONKS_PLAYER_MAP[player.id];
              if (smId && scoresMap.has(smId)) {
                return { ...player, sportmonksId: smId, pointsMatchday: scoresMap.get(smId)! };
              }
              return player;
            })
          );
        }

        if (snapshot.playerDetails) {
          const detailsMap = new Map<number, any>();
          Object.entries(snapshot.playerDetails).forEach(([idStr, det]) => {
            detailsMap.set(Number(idStr), det);
          });
          setSportmonksPlayerDetails(detailsMap);
        }

        if (snapshot.matches && Array.isArray(snapshot.matches)) {
          setSportmonksActiveMatches(snapshot.matches);
          setIsSportmonksPolling(snapshot.matches.length > 0);

          snapshot.matches.forEach((smFixture: any) => {
            const homeGoals = smFixture.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'home' || s.score?.participant === 'participant1'))?.score?.goals ??
              smFixture.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
              smFixture.homeScore ?? 0;
            const awayGoals = smFixture.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'away' || s.score?.participant === 'participant2'))?.score?.goals ??
              smFixture.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
              smFixture.awayScore ?? 0;
            const minute = smFixture.minute || (smFixture.state?.short_name === 'HT' ? 45 : 45);
            const isFT = ['FT', 'ENDED', 'AET', 'FT_PEN', 'FTP', 'FINISHED'].includes((smFixture.state?.state || smFixture.state?.short_name || smFixture.status || '').toUpperCase());

            setFixtures((prev) =>
              prev.map((f) => {
                if (
                  f.id === `fix_${smFixture.id}` ||
                  f.id === String(smFixture.id)
                ) {
                  return {
                    ...f,
                    homeScore: homeGoals,
                    awayScore: awayGoals,
                    minute,
                    isLive: !isFT,
                    isFinished: isFT,
                  };
                }
                return f;
              })
            );
          });
        }
      });
    };

    const unsubAuth = auth.onAuthStateChanged(() => {
      attachListeners();
    });

    return () => {
      unsubAuth();
      if (unsubLive) unsubLive();
      if (unsubOverview) unsubOverview();
    };
  }, [setMasterPlayers]);

  const finalizeMatchNow = useCallback(async (fixtureId: string | number) => {
    const fixKey = String(fixtureId || '').trim();
    if (!fixKey) {
      const msg = 'ID-ul meciului lipsește.';
      addNotification({ title: '❌ Eroare Finalizare Meci', message: msg, type: 'injury' });
      return { success: false, message: msg };
    }

    const targetPending = pendingFinalizations.find((p) => String(p.fixtureId) === fixKey);
    const fixture = fixtures.find(
      (f) => String(f.id) === fixKey || String(f.id) === `fix_${fixKey}` || `fix_${String(f.id)}` === fixKey
    );
    const smMatch = sportmonksActiveMatches?.find(
      (m: any) => String(m.id) === fixKey || `fix_${String(m.id)}` === fixKey
    );

    if (!fixture && !targetPending && !smMatch) {
      const msg = `Meciul #${fixKey} nu a fost găsit în programul etapei sau în fluxul Sportmonks.`;
      addNotification({ title: '❌ Meci Negăsit', message: msg, type: 'injury' });
      return { success: false, message: msg };
    }

    const smParticipants: any[] = Array.isArray(smMatch?.participants) ? smMatch.participants : [];
    const smHomePart = smParticipants.find((p: any) => p?.meta?.location === 'home') || smParticipants[0];
    const smAwayPart = smParticipants.find((p: any) => p?.meta?.location === 'away') || smParticipants[1];
    const mappedSmHome =
      smHomePart && (smHomePart.name || smHomePart.short_code)
        ? mapSportmonksTeamToClubId(smHomePart)
        : '';
    const mappedSmAway =
      smAwayPart && (smAwayPart.name || smAwayPart.short_code)
        ? mapSportmonksTeamToClubId(smAwayPart)
        : '';

    const resolvedHomeClubId = String(
      fixture?.homeClubId ||
        targetPending?.homeClubId ||
        smMatch?.homeClubId ||
        (mappedSmHome && mappedSmHome !== 'club' ? mappedSmHome : '')
    ).trim();
    const resolvedAwayClubId = String(
      fixture?.awayClubId ||
        targetPending?.awayClubId ||
        smMatch?.awayClubId ||
        (mappedSmAway && mappedSmAway !== 'club' ? mappedSmAway : '')
    ).trim();

    if (!resolvedHomeClubId || !resolvedAwayClubId || resolvedHomeClubId === resolvedAwayClubId) {
      const msg = `Nu s-au putut identifica cluburile reale (home/away) pentru meciul #${fixKey}.`;
      addNotification({ title: '❌ Date Meci Incomplete', message: msg, type: 'injury' });
      return { success: false, message: msg };
    }

    const rawSmHomeGoals =
      smMatch?.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'home' || s.score?.participant === 'participant1'))?.score?.goals ??
      smMatch?.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
      smMatch?.homeScore;
    const rawSmAwayGoals =
      smMatch?.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'away' || s.score?.participant === 'participant2'))?.score?.goals ??
      smMatch?.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
      smMatch?.awayScore;

    const finalHomeScore =
      typeof rawSmHomeGoals === 'number'
        ? rawSmHomeGoals
        : typeof fixture?.homeScore === 'number'
        ? fixture.homeScore
        : targetPending?.homeScore;
    const finalAwayScore =
      typeof rawSmAwayGoals === 'number'
        ? rawSmAwayGoals
        : typeof fixture?.awayScore === 'number'
        ? fixture.awayScore
        : targetPending?.awayScore;

    if (
      typeof finalHomeScore !== 'number' ||
      !Number.isInteger(finalHomeScore) ||
      finalHomeScore < 0 ||
      typeof finalAwayScore !== 'number' ||
      !Number.isInteger(finalAwayScore) ||
      finalAwayScore < 0
    ) {
      const msg = `Scorul final pentru meciul #${fixKey} lipsește sau este invalid.`;
      addNotification({ title: '❌ Scor Invalid', message: msg, type: 'injury' });
      return { success: false, message: msg };
    }

    let configuredGameweek: number | undefined = undefined;
    try {
      const seasonSnap = await getDoc(doc(db, 'app_settings', 'season'));
      const cfgGw = seasonSnap.data()?.currentGameweek;
      if (typeof cfgGw === 'number' && Number.isInteger(cfgGw) && cfgGw > 0) {
        configuredGameweek = cfgGw;
      }
    } catch {
      // Serverul validează și rezolvă etapa din app_settings/season
    }

    const result = await MatchFinalizerService.finalizeMatch({
      fixtureId: fixKey,
      ...(configuredGameweek ? { gameweek: configuredGameweek } : {}),
      homeClubId: resolvedHomeClubId,
      awayClubId: resolvedAwayClubId,
      homeScore: finalHomeScore,
      awayScore: finalAwayScore,
    });

    const finalMessage = result.scoreCorrected
      ? `${result.message} (Scor corectat automat Sportmonks: ${result.scoreCorrected.from[0]}-${result.scoreCorrected.from[1]} → ${result.scoreCorrected.to[0]}-${result.scoreCorrected.to[1]})`
      : result.message;

    if (result.success) {
      setFinalizedMatchIds((prev) => Array.from(new Set([...prev, fixKey])));
      setPendingFinalizations((prev) => prev.filter((p) => String(p.fixtureId) !== fixKey));
      if (!result.alreadyFinalized && result.finalizedPlayerPoints) {
        const ptsMap = result.finalizedPlayerPoints;
        setPlayers((prev) =>
          prev.map((p) => {
            if (ptsMap[p.id] === undefined) return p;
            const serverPts = ptsMap[p.id];
            return {
              ...p,
              pointsMatchday: serverPts,
              lastMatchPoints: serverPts,
            };
          })
        );
      }
      addNotification({
        title: result.alreadyFinalized
          ? 'ℹ️ Meci Deja Finalizat'
          : '🏁 Meci Finalizat & Puncte Salvate Definitiv',
        message: finalMessage,
        type: 'reward',
      });
    } else {
      addNotification({
        title: '❌ Eroare Finalizare Meci',
        message: finalMessage,
        type: 'injury',
      });
    }

    return {
      success: result.success,
      alreadyFinalized: result.alreadyFinalized,
      message: finalMessage,
    };
  }, [pendingFinalizations, fixtures, sportmonksActiveMatches, setPlayers, addNotification]);

  const simulateFinishedMatchFT = useCallback((fixtureId?: string, homeScore: number = 2, awayScore: number = 1) => {
    if (!isAdmin) return;
    const targetFixture = fixtureId
      ? fixtures.find((f) => f.id === fixtureId) || fixtures[0]
      : fixtures[0];

    if (!targetFixture || !targetFixture.homeClubId || !targetFixture.awayClubId) {
      addNotification({
        title: '⚠️ Niciun Meci Real Disponibil',
        message: 'Nu există niciun meci real sincronizat pentru a fi adăugat în lista de finalizare manuală.',
        type: 'injury',
      });
      return;
    }

    const resolvedId = String(targetFixture.id);
    setPendingFinalizations((prev) => {
      if (prev.some((p) => String(p.fixtureId) === resolvedId)) return prev;
      return [
        ...prev,
        {
          fixtureId: resolvedId,
          homeClubId: targetFixture.homeClubId,
          awayClubId: targetFixture.awayClubId,
          homeScore,
          awayScore,
          scheduledTime: Date.now(),
          secondsRemaining: 0,
        },
      ];
    });

    addNotification({
      title: '📋 Meci Adăugat pentru Finalizare Manuală',
      message: `${targetFixture.homeClubId} vs ${targetFixture.awayClubId} (${homeScore}-${awayScore}) poate fi finalizat acum manual din panoul de admin.`,
      type: 'live_event',
    });
  }, [isAdmin, fixtures, addNotification]);

  const injectCustomEvent = (fixtureId: string, eventData: Omit<MatchLiveEvent, 'id'>) => {
    const newEvent: MatchLiveEvent = {
      ...eventData,
      id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    };

    setFixtures((prev) =>
      prev.map((fix) => {
        if (fix.id !== fixtureId) return fix;

        let newHomeScore = fix.homeScore;
        let newAwayScore = fix.awayScore;

        if (newEvent.type === 'goal') {
          if (newEvent.clubId === fix.homeClubId) newHomeScore += 1;
          else newAwayScore += 1;
        }

        return {
          ...fix,
          homeScore: newHomeScore,
          awayScore: newAwayScore,
          events: [newEvent, ...fix.events],
        };
      })
    );

    setPlayers((prev) =>
      prev.map((pl) => {
        if (pl.id === newEvent.playerId) {
          const addedPoints = newEvent.pointsChange;
          return {
            ...pl,
            pointsMatchday: pl.pointsMatchday + addedPoints,
            pointsTotal: pl.pointsTotal + addedPoints,
          };
        }
        return pl;
      })
    );

    const currentSquad = getSquad();
    const isStarter = Object.values(currentSquad?.startingSlots || {}).includes(newEvent.playerId);
    const isCaptain = currentSquad?.captainPlayerId === newEvent.playerId;

    if (isStarter) {
      addNotification({
        title: `⚡ Live: ${newEvent.playerName}`,
        message: `${newEvent.description} (${newEvent.pointsChange > 0 ? '+' : ''}${newEvent.pointsChange * (isCaptain ? 2 : 1)}p)`,
        type: 'live_event',
      });
    }
  };

  const toggleSimulation = () => setIsSimulating(false);

  // Demo match start/reset
  const startDemoMatch = useCallback(() => {
    setIsDemoMatchActive(true);
    setDemoTimeRemaining(60);
    setDemoMinute(1);
    setDemoHomeScore(0);
    setDemoAwayScore(0);
    setDemoEvents([]);
    setDemoEventsByPlayer({});
    setPendingDemoMatchSave(null);
    setShowDemoSaveModal(false);
    setPlayers((prev) => prev.map((p) => ({ ...p, pointsMatchday: 0 })));
    addNotification({
      title: '🎮 Meci Demo Pornit (1 Minut)!',
      message: 'Meciul simulat rulează accelerat (1 minut = 90 min de joc real) cu fotbaliștii din lotul tău.',
      type: 'live_event',
    });
  }, [addNotification, setPlayers]);

  const resetDemoMatch = useCallback(() => {
    setIsDemoMatchActive(false);
    setDemoTimeRemaining(60);
    setDemoMinute(0);
    setDemoHomeScore(0);
    setDemoAwayScore(0);
    setDemoEvents([]);
    setDemoEventsByPlayer({});
    setPendingDemoMatchSave(null);
    setShowDemoSaveModal(false);
    setPlayers((prev) => prev.map((p) => ({ ...p, pointsMatchday: 0 })));
  }, [setPlayers]);

  // 1-minute demo match loop
  useEffect(() => {
    if (!isDemoMatchActive) return;

    const interval = setInterval(() => {
      setDemoTimeRemaining((prevRemaining) => {
        if (prevRemaining <= 1) {
          clearInterval(interval);
          setIsDemoMatchActive(false);
          setDemoMinute(90);

          let finalHome = 0;
          let finalAway = 0;
          setDemoHomeScore((h) => {
            finalHome = h;
            return h;
          });
          setDemoAwayScore((a) => {
            finalAway = a;
            return a;
          });

          const resultPts = finalHome > finalAway ? 15 : finalHome === finalAway ? 5 : -15;
          const resultLabel = finalHome > finalAway ? 'Meci câștigat' : finalHome === finalAway ? 'Meci egal' : 'Meci pierdut';
          const isCleanSheet = finalAway === 0;

          const currentSquad = getSquad();
          const starters = Object.values(currentSquad?.startingSlots || {}).filter(Boolean) as string[];
          const squadIds = starters.length > 0 ? starters : (currentSquad?.benchPlayerIds || []);
          const squadPool = players.filter((p) => squadIds.includes(p.id));

          const playerBonusesMap: Record<
            string,
            {
              totalBonus: number;
              starterBonus: number;
              minutesBonus: number;
              cleanSheetBonus: number;
              resultPts: number;
              finalPoints: number;
            }
          > = {};

          squadPool.forEach((p) => {
            const isStarter = starters.includes(p.id);
            const starterBonus = isStarter ? 5 : 3;
            const minutesBonus = 2;
            const cleanSheetBonus = isCleanSheet ? (p.position === 'GK' ? 30 : p.position === 'DEF' ? 15 : 0) : 0;
            const totalBonus = starterBonus + minutesBonus + resultPts + cleanSheetBonus;

            playerBonusesMap[p.id] = {
              totalBonus,
              starterBonus,
              minutesBonus,
              cleanSheetBonus,
              resultPts,
              finalPoints: p.pointsMatchday + totalBonus,
            };
          });

          setPendingDemoMatchSave({
            homeScore: finalHome,
            awayScore: finalAway,
            resultPts,
            resultLabel,
            isCleanSheet,
            playerBonuses: playerBonusesMap,
            timestamp: Date.now(),
          });

          setShowDemoSaveModal(true);

          addNotification({
            title: '🏁 Fluier Final în Meciul Demo!',
            message: `Scor ${finalHome}-${finalAway}. Alege dacă dorești să salvezi datele în Firestore sau să anulezi testul.`,
            type: 'reward',
          });

          return 0;
        }

        const nextRemaining = prevRemaining - 1;
        const elapsed = 60 - nextRemaining;
        const currentMatchMin = Math.min(90, Math.max(1, Math.floor((elapsed / 60) * 90)));
        setDemoMinute(currentMatchMin);

        if (Math.random() < 0.70) {
          const currentSquad = getSquad();
          const starters = Object.values(currentSquad?.startingSlots || {}).filter(Boolean) as string[];
          const squadIds = starters.length > 0 ? starters : (currentSquad?.benchPlayerIds || []);
          const squadPool = players.filter((p) => squadIds.includes(p.id));
          const targetPlayer = squadPool.length > 0
            ? squadPool[Math.floor(Math.random() * squadPool.length)]
            : players[0];

          if (targetPlayer) {
            type DemoAction = {
              type: MatchEventType;
              label: string;
              points: number;
              statKey?: keyof PlayerStats;
              isHomeGoal?: boolean;
              isAwayGoal?: boolean;
            };

            const options: DemoAction[] = [];
            const pos = targetPlayer.position;

            if (pos === 'GK') {
              options.push(
                { type: 'save', label: 'Paradă', points: 5, statKey: 'cleanSheets' },
                { type: 'save_in_box', label: 'Paradă șut din careu', points: 10, statKey: 'cleanSheets' },
                { type: 'keeper_sweeper', label: 'Ieșire din poartă', points: 5 },
                { type: 'high_claim', label: 'Minge înaltă prinsă', points: 3 },
                { type: 'punch', label: 'Minge boxată', points: 3 },
                { type: 'pass_forward', label: 'Pasă în teren advers', points: 1, statKey: 'passesCompleted' }
              );
              if (Math.random() < 0.15) {
                options.push({ type: 'penalty_save', label: 'Paradă penalty', points: 25, statKey: 'penaltySaves' });
              }
              options.push(
                { type: 'pass_error', label: 'Pasă greșită', points: -1 },
                { type: 'foul', label: 'Fault comis', points: -3, statKey: 'foulsCommitted' }
              );
              if (Math.random() < 0.08) {
                options.push({ type: 'yellow_card', label: 'Cartonaș galben', points: -15, statKey: 'yellowCards' });
              }
              if (Math.random() < 0.05) {
                options.push({ type: 'penalty_conceded', label: 'Penalty comis', points: -25 });
              }
            } else if (pos === 'DEF') {
              options.push(
                { type: 'tackle', label: 'Deposedare reușită', points: 5, statKey: 'tacklesWon' },
                { type: 'clearance', label: 'Respingere', points: 5 },
                { type: 'interception', label: 'Intercepție', points: 5, statKey: 'recoveries' },
                { type: 'duel_won', label: 'Duel câștigat', points: 3 },
                { type: 'aerial_won', label: 'Duel aerian câștigat', points: 3 },
                { type: 'shot_blocked', label: 'Șut blocat', points: 3 },
                { type: 'pass_forward', label: 'Pasă în teren advers', points: 1, statKey: 'passesCompleted' },
                { type: 'long_pass', label: 'Pasă lungă', points: 3 },
                { type: 'foul_drawn', label: 'Fault obținut', points: 1, statKey: 'foulsDrawn' }
              );
              if (Math.random() < 0.08) {
                options.push({ type: 'goal_line_clearance', label: 'Respingere pe linia porții', points: 25 });
              }
              if (Math.random() < 0.08) {
                options.push({ type: 'goal', label: 'Gol marcat', points: 50, statKey: 'goals', isHomeGoal: true });
              }
              options.push(
                { type: 'duel_lost', label: 'Duel pierdut', points: -1 },
                { type: 'aerial_lost', label: 'Duel aerian pierdut', points: -1 },
                { type: 'dribbled_past', label: 'Driblat de adversar', points: -3 },
                { type: 'pass_error', label: 'Pasă greșită', points: -1 },
                { type: 'foul', label: 'Fault comis', points: -3, statKey: 'foulsCommitted' }
              );
              if (Math.random() < 0.09) {
                options.push({ type: 'yellow_card', label: 'Cartonaș galben', points: -15, statKey: 'yellowCards' });
              }
              if (Math.random() < 0.04) {
                options.push({ type: 'penalty_conceded', label: 'Penalty comis', points: -25 });
              }
            } else if (pos === 'MID') {
              options.push(
                { type: 'pass_forward', label: 'Pasă în teren advers', points: 1, statKey: 'passesCompleted' },
                { type: 'key_pass', label: 'Pasă cheie', points: 5, statKey: 'keyPasses' },
                { type: 'long_pass', label: 'Pasă lungă', points: 3 },
                { type: 'cross_successful', label: 'Centrare reușită', points: 3 },
                { type: 'dribble_success', label: 'Dribling reușit', points: 5 },
                { type: 'shot_on_target', label: 'Șut pe poartă', points: 10, statKey: 'shotsOnTarget' },
                { type: 'tackle', label: 'Deposedare reușită', points: 5, statKey: 'tacklesWon' },
                { type: 'interception', label: 'Intercepție', points: 5, statKey: 'recoveries' },
                { type: 'duel_won', label: 'Duel câștigat', points: 3 },
                { type: 'foul_drawn', label: 'Fault obținut', points: 1, statKey: 'foulsDrawn' }
              );
              if (Math.random() < 0.12) {
                options.push({ type: 'assist', label: 'Pasă de gol', points: 30, statKey: 'assists', isHomeGoal: true });
              }
              if (Math.random() < 0.09) {
                options.push({ type: 'goal', label: 'Gol marcat', points: 50, statKey: 'goals', isHomeGoal: true });
              }
              options.push(
                { type: 'pass_error', label: 'Pasă greșită', points: -1 },
                { type: 'dispossessed', label: 'Deposedat de minge', points: -3 },
                { type: 'shot_missed', label: 'Șut ratat', points: -3 },
                { type: 'duel_lost', label: 'Duel pierdut', points: -1 },
                { type: 'dribbled_past', label: 'Driblat de adversar', points: -3 },
                { type: 'foul', label: 'Fault comis', points: -3, statKey: 'foulsCommitted' }
              );
              if (Math.random() < 0.08) {
                options.push({ type: 'yellow_card', label: 'Cartonaș galben', points: -15, statKey: 'yellowCards' });
              }
            } else {
              options.push(
                { type: 'shot_on_target', label: 'Șut pe poartă', points: 10, statKey: 'shotsOnTarget' },
                { type: 'key_pass', label: 'Pasă cheie', points: 5, statKey: 'keyPasses' },
                { type: 'dribble_success', label: 'Dribling reușit', points: 5 },
                { type: 'duel_won', label: 'Duel câștigat', points: 3 },
                { type: 'aerial_won', label: 'Duel aerian câștigat', points: 3 },
                { type: 'pass_forward', label: 'Pasă în teren advers', points: 1, statKey: 'passesCompleted' },
                { type: 'foul_drawn', label: 'Fault obținut', points: 1, statKey: 'foulsDrawn' }
              );
              if (Math.random() < 0.14) {
                options.push({ type: 'goal', label: 'Gol marcat', points: 50, statKey: 'goals', isHomeGoal: true });
              }
              if (Math.random() < 0.10) {
                options.push({ type: 'assist', label: 'Pasă de gol', points: 30, statKey: 'assists', isHomeGoal: true });
              }
              if (Math.random() < 0.08) {
                options.push({ type: 'penalty_won', label: 'Penalty obținut', points: 25 });
              }
              options.push(
                { type: 'shot_missed', label: 'Șut ratat', points: -3 },
                { type: 'dispossessed', label: 'Deposedat de minge', points: -3 },
                { type: 'duel_lost', label: 'Duel pierdut', points: -1 },
                { type: 'pass_error', label: 'Pasă greșită', points: -1 },
                { type: 'foul', label: 'Fault comis', points: -3, statKey: 'foulsCommitted' }
              );
              if (Math.random() < 0.10) {
                options.push({ type: 'big_chance_missed', label: 'Ocazie mare ratată', points: -15 });
              }
              if (Math.random() < 0.07) {
                options.push({ type: 'yellow_card', label: 'Cartonaș galben', points: -15, statKey: 'yellowCards' });
              }
            }

            if (Math.random() < 0.07) {
              options.push({
                type: 'goal',
                label: 'Gol marcat',
                points: -10,
                isAwayGoal: true,
              });
            }

            const chosen = options[Math.floor(Math.random() * options.length)];

            if (chosen.isHomeGoal) setDemoHomeScore((s) => s + 1);
            if (chosen.isAwayGoal) setDemoAwayScore((s) => s + 1);

            const isAway = Boolean(chosen.isAwayGoal);
            const pName = isAway ? 'Oponenți' : targetPlayer.name;
            const pId = isAway ? 'opp_rival' : targetPlayer.id;
            const cId = isAway ? 'c_opp' : targetPlayer.clubId;

            const evDescription = `${pName} – ${chosen.label}`;

            const ev: MatchLiveEvent = {
              id: `demo_ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              minute: currentMatchMin,
              type: chosen.type,
              playerId: pId,
              playerName: pName,
              clubId: cId,
              pointsChange: chosen.points,
              description: evDescription,
            };

            setDemoEvents((prev) => [ev, ...prev]);

            if (!isAway) {
              setDemoEventsByPlayer((prev) => ({
                ...prev,
                [targetPlayer.id]: [ev, ...(prev[targetPlayer.id] || [])],
              }));

              setPlayers((prev) =>
                prev.map((p) => {
                  if (p.id === targetPlayer.id) {
                    const updatedStats: PlayerStats = { ...p.stats };
                    if (chosen.statKey && typeof (updatedStats as Record<string, any>)[chosen.statKey] === 'number') {
                      ((updatedStats as Record<string, any>)[chosen.statKey] as number) += 1;
                    }
                    return {
                      ...p,
                      pointsMatchday: p.pointsMatchday + chosen.points,
                      pointsTotal: p.pointsTotal + chosen.points,
                      stats: updatedStats,
                    };
                  }
                  return p;
                })
              );
            }
          }
        }

        return nextRemaining;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isDemoMatchActive, getSquad, players, addNotification, setPlayers]);

  const confirmSaveDemoMatch = useCallback(async () => {
    if (!pendingDemoMatchSave) return;

    const { resultPts, resultLabel, playerBonuses } = pendingDemoMatchSave;
    const currentSquad = getSquad();
    const starters = Object.values(currentSquad?.startingSlots || {}).filter(Boolean) as string[];

    const postEvents: MatchLiveEvent[] = [];
    const newPlayerEventsMap = { ...demoEventsByPlayer };

    Object.entries(playerBonuses).forEach(([pId, bonusData]) => {
      const p = players.find((pl) => pl.id === pId);
      if (!p) return;
      const isStarter = starters.includes(pId);
      const starterLabel = isStarter ? 'Titular în meci' : 'Intrat de pe bancă';

      const pEvents: MatchLiveEvent[] = [
        {
          id: `demo_post_start_${pId}_${Date.now()}`,
          minute: 90,
          type: isStarter ? 'starter_bonus' : 'substitute_in_bonus',
          playerId: pId,
          playerName: p.name,
          clubId: p.clubId,
          pointsChange: bonusData.starterBonus,
          description: `${p.name} – ${starterLabel}`,
        },
        {
          id: `demo_post_min_${pId}_${Date.now()}`,
          minute: 90,
          type: 'minutes_bonus',
          playerId: pId,
          playerName: p.name,
          clubId: p.clubId,
          pointsChange: bonusData.minutesBonus,
          description: `${p.name} – Minute jucate (90')`,
        },
      ];

      if (bonusData.cleanSheetBonus > 0) {
        pEvents.push({
          id: `demo_post_cs_${pId}_${Date.now()}`,
          minute: 90,
          type: 'clean_sheet_bonus',
          playerId: pId,
          playerName: p.name,
          clubId: p.clubId,
          pointsChange: bonusData.cleanSheetBonus,
          description: `${p.name} – Poartă intactă (Clean Sheet)`,
        });
      }

      pEvents.push({
        id: `demo_post_res_${pId}_${Date.now()}`,
        minute: 90,
        type: resultPts > 0 ? 'match_won' : resultPts === 5 ? 'match_draw' : 'match_lost',
        playerId: pId,
        playerName: p.name,
        clubId: p.clubId,
        pointsChange: resultPts,
        description: `${p.name} – ${resultLabel}`,
      });

      postEvents.push(...pEvents);
      newPlayerEventsMap[pId] = [...pEvents, ...(newPlayerEventsMap[pId] || [])];
    });

    setDemoEvents((prev) => [...postEvents, ...prev]);
    setDemoEventsByPlayer(newPlayerEventsMap);

    setPlayers((prev) =>
      prev.map((p) => {
        const bonus = playerBonuses[p.id];
        if (bonus) {
          const finalPts = bonus.finalPoints;

          const newHistory = [...(p.matchHistory || [])];
          if (p.lastMatchDetails) {
            const prevDetails = p.lastMatchDetails;
            newHistory.unshift({
              matchday: prevDetails.gameweek,
              opponentClubId: prevDetails.opponentClubId,
              result: prevDetails.contextualPoints.result > 0 ? 'V' : prevDetails.contextualPoints.result === 0 ? 'E' : 'Î',
              minutesPlayed: prevDetails.minutesPlayed,
              points: prevDetails.points,
              goals: Number(prevDetails.detailedStats?.goals || 0),
              assists: Number(prevDetails.detailedStats?.assists || 0),
              rating: prevDetails.points > 30 ? 8.5 : prevDetails.points > 15 ? 7.5 : 6.0,
              eventsSummary: `Puncte: ${prevDetails.points}p (${prevDetails.minutesPlayed}')`,
            });
          }

          const updatedLastDetails: PlayerLastMatchDetails = {
            fixtureId: 'demo_match',
            opponentClubId: 'c_superliga_allstars',
            gameweek: 15,
            points: finalPts,
            minutesPlayed: 90,
            contextualPoints: {
              starter: bonus.starterBonus,
              minutes: bonus.minutesBonus,
              cleanSheet: bonus.cleanSheetBonus,
              result: bonus.resultPts,
            },
            detailedStats: {
              goals: Number(p.stats?.goals || 0),
              assists: Number(p.stats?.assists || 0),
              shotsOnTarget: Number(p.stats?.shotsOnTarget || 0),
              tacklesWon: Number(p.stats?.tacklesWon || 0),
              recoveries: Number(p.stats?.recoveries || 0),
              passesCompleted: Number(p.stats?.passesCompleted || 0),
            },
            breakdownPoints: {
              actionPoints: Math.max(0, p.pointsMatchday),
              cleanSheet: bonus.cleanSheetBonus,
              starter: bonus.starterBonus,
              minutes: bonus.minutesBonus,
              result: bonus.resultPts,
            },
            finalizedAt: new Date().toISOString(),
          };

          return {
            ...p,
            pointsMatchday: finalPts,
            pointsTotal: p.pointsTotal + bonus.totalBonus,
            lastMatchPoints: finalPts,
            lastMatchDetails: updatedLastDetails,
            matchHistory: newHistory.slice(0, 10),
          };
        }
        return p;
      })
    );

    setShowDemoSaveModal(false);
    setPendingDemoMatchSave(null);

    addNotification({
      title: '💾 Date Demo Salvate Local',
      message: 'Punctele fotbaliștilor din meciul demo au fost salvate în sesiunea curentă!',
      type: 'reward',
    });
  }, [pendingDemoMatchSave, getSquad, demoEventsByPlayer, players, addNotification, setPlayers]);

  const cancelDemoMatch = useCallback(() => {
    setPlayers((prev) =>
      prev.map((p) => ({
        ...p,
        pointsMatchday: 0,
      }))
    );
    setDemoEvents([]);
    setDemoEventsByPlayer({});
    setDemoHomeScore(0);
    setDemoAwayScore(0);
    setDemoMinute(0);
    setPendingDemoMatchSave(null);
    setShowDemoSaveModal(false);

    addNotification({
      title: '❌ Test Anulat & Puncte Resetate',
      message: 'Datele meciului demo nu au fost salvate în baza de date. Punctele au revenit la zero pentru un nou test.',
      type: 'reward',
    });
  }, [addNotification, setPlayers]);

  const resetMatchdayDataToZero = useCallback(() => {
    setFixtures((prev) =>
      prev.map((f) => ({
        ...f,
        homeScore: 0,
        awayScore: 0,
        minute: 0,
        isLive: false,
        isFinished: false,
        events: [],
      }))
    );

    setMasterPlayers((prev) =>
      prev.map((p) => ({
        ...p,
        pointsMatchday: 0,
      }))
    );

    setIsDemoMatchActive(false);
    setDemoTimeRemaining(60);
    setDemoMinute(0);
    setDemoHomeScore(0);
    setDemoAwayScore(0);
    setDemoEvents([]);
    setDemoEventsByPlayer({});
    setPendingDemoMatchSave(null);
    setShowDemoSaveModal(false);

    try {
      localStorage.removeItem(`${STORAGE_KEY}_fixtures`);
      localStorage.removeItem('supermanager_player_overrides');
    } catch (e) { /* ignore */ }

    addNotification({
      title: '🧹 Date Etapă Resetate la Zero',
      message: 'Toate scorurile meciurilor au fost resetate la 0-0, iar punctele fotbaliștilor sunt 0.',
      type: 'reward',
    });
  }, [addNotification, setMasterPlayers]);

  const upcomingSchedule = useMemo<SuperligaUpcomingScheduleItem[]>(() => {
    if (rawUpcomingSchedule.length > 0) {
      return [...rawUpcomingSchedule].sort((a, b) => {
        const ka = a.kickoffTimestamp > 0 ? a.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
        const kb = b.kickoffTimestamp > 0 ? b.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
        if (ka !== kb) return ka - kb;
        return (a.round || 0) - (b.round || 0);
      });
    }
    return fixtures
      .filter((f) => !f.isFinished && !f.isLive && !f.isPostponed && !f.isRescheduled)
      .map((f) => ({
        fixtureId: String(f.id),
        round: Number(f.round) || (currentRound ?? 0),
        homeClubId: f.homeClubId,
        awayClubId: f.awayClubId,
        homeClubShort: f.homeClubShort || f.homeClubId.toUpperCase(),
        awayClubShort: f.awayClubShort || f.awayClubId.toUpperCase(),
        kickoffTimestamp: Number(f.kickoffTimestamp) || 0,
      }))
      .sort((a, b) => {
        const ka = a.kickoffTimestamp > 0 ? a.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
        const kb = b.kickoffTimestamp > 0 ? b.kickoffTimestamp : Number.MAX_SAFE_INTEGER;
        if (ka !== kb) return ka - kb;
        return (a.round || 0) - (b.round || 0);
      });
  }, [rawUpcomingSchedule, fixtures, currentRound]);

  return {
    fixtures,
    setFixtures,
    isSimulating,
    setIsSimulating,
    simulationSpeed,
    setSimulationSpeed,
    toggleSimulation,
    injectCustomEvent,
    isDemoMatchActive,
    demoTimeRemaining,
    demoMinute,
    demoHomeScore,
    demoAwayScore,
    demoEvents,
    demoEventsByPlayer,
    pendingDemoMatchSave,
    showDemoSaveModal,
    setShowDemoSaveModal,
    startDemoMatch,
    resetDemoMatch,
    confirmSaveDemoMatch,
    cancelDemoMatch,
    resetMatchdayDataToZero,
    sportmonksScores: effectiveSportmonksScores,
    sportmonksPlayerDetails: effectiveSportmonksPlayerDetails,
    sportmonksActiveMatches,
    isSportmonksPolling,
    standings,
    currentRound,
    seasonName,
    nextMatch,
    upcomingSchedule,
    hasSportmonksToken,
    isSyncingOverview,
    syncSportmonksPlayerIds,
    refreshSportmonksLiveScores,
    testFixturesEnabled,
    toggleTestFixtures,
    finalizedMatchIds,
    pendingFinalizations,
    finalizeMatchNow,
    simulateFinishedMatchFT,
  };
}
