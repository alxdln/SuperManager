import { useState, useEffect, useMemo, useCallback } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  LeagueSettings,
  LeagueMember,
  LeagueNewsArticle,
  Prediction,
  AppNotification,
  UserProfile,
  Transaction,
  Player,
  Club,
  SquadState,
  Fixture,
  TacticalFormation,
} from '../../types/football';
import { STORAGE_KEY } from '../types';
import { BETA_FEATURES } from '../../config/betaFlags';
import { buildOfficialLeagueLeaderboard } from '../../utils/leaderboard';
import { formatCurrency } from '../../utils/scoringEngine';
import {
  auth,
  db,
  LeagueJoinRequest,
  getFirestoreLeagueById,
  getFirestoreLeagueJoinRequests,
  subscribeToLeagueMembers,
  createLeagueServer,
  joinLeagueByCodeServer,
  respondLeagueJoinRequestServer,
  updateLeagueSettingsCallable,
  claimBudgetRewardServer,
} from '../../lib/firebase';

interface UseLeaguesDomainProps {
  user: UserProfile;
  setUser: React.Dispatch<React.SetStateAction<UserProfile>>;
  isAdmin: boolean;
  players: Player[];
  activeClubs: Club[];
  squad: SquadState;
  squadPointsMatchday: number;
  squadTotalValue: number;
  fixtures: Fixture[];
  allocateStarterSquad: () => Promise<Player[]>;
  setTransactions: React.Dispatch<React.SetStateAction<Transaction[]>>;
  setSquad: React.Dispatch<React.SetStateAction<SquadState>>;
}

export function useLeaguesDomain({
  user,
  setUser,
  isAdmin,
  players,
  activeClubs,
  squad,
  squadPointsMatchday: _squadPointsMatchday,
  squadTotalValue,
  fixtures,
  allocateStarterSquad,
  setTransactions,
  setSquad,
}: UseLeaguesDomainProps) {
  // League Settings
  const [leagueSettings, setLeagueSettings] = useState<LeagueSettings>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_settings`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.leagueCode && parsed.creatorId) {
          return parsed;
        }
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la parsarea setărilor ligii din cache:', e);
      }
    }
    return {
      leagueName: '',
      leagueCode: '',
      startingBudget: 5000000,
      maxSquadSize: 16,
      allowMemberAuctions: true,
      transferWindowOpen: true,
      requireApproval: false,
    };
  });

  useEffect(() => {
    localStorage.setItem(`${STORAGE_KEY}_settings`, JSON.stringify(leagueSettings));
  }, [leagueSettings]);

  // Pending League Join Requests
  const [pendingLeagueRequests, setPendingLeagueRequests] = useState<LeagueJoinRequest[]>([]);

  // Membrii ligii cititi din colectia `league_members` din Firestore (nu din localStorage)
  const [acceptedExtraMembers, setAcceptedExtraMembers] = useState<LeagueMember[]>([]);
  const [currentSeasonGameweek, setCurrentSeasonGameweek] = useState<number | null>(null);

  useEffect(() => {
    if (!auth.currentUser) {
      setCurrentSeasonGameweek(null);
      return;
    }
    const unsubscribe = onSnapshot(
      doc(db, 'app_settings', 'season'),
      (snap) => {
        const gw = snap.exists() ? snap.data()?.currentGameweek : null;
        if (typeof gw === 'number' && Number.isInteger(gw) && gw > 0) {
          setCurrentSeasonGameweek(gw);
        } else {
          setCurrentSeasonGameweek(null);
        }
      },
      (err) => {
        console.warn('[useLeaguesDomain] Eroare abonare app_settings/season:', err);
      }
    );
    return () => unsubscribe();
  }, [user.id]);

  // Sincronizare setari liga + abonare in timp real la `league_members` din Firestore
  useEffect(() => {
    try {
      localStorage.removeItem('supermanager_extra_league_members');
    } catch (e) {
      console.warn('[useLeaguesDomain] Curățare cheie veche supermanager_extra_league_members:', e);
    }

    const activeLeagueId = user.leagueId;
    if (!activeLeagueId || !auth.currentUser) {
      setAcceptedExtraMembers([]);
      if (!activeLeagueId) {
        setLeagueSettings((prev) => ({
          ...prev,
          leagueName: '',
          leagueCode: '',
          creatorId: undefined,
          requireApproval: false,
        }));
      }
      return;
    }

    let isMounted = true;
    getFirestoreLeagueById(activeLeagueId)
      .then((leagueDoc) => {
        if (isMounted && leagueDoc) {
          setLeagueSettings((prev) => ({
            ...prev,
            leagueName: leagueDoc.name || prev.leagueName,
            leagueCode: leagueDoc.code || prev.leagueCode,
            startingBudget: leagueDoc.budget || prev.startingBudget,
            maxSameClubPlayers: leagueDoc.maxSameClubPlayers || prev.maxSameClubPlayers,
            maxSquadSize: leagueDoc.maxSquadSize || prev.maxSquadSize || 16,
            allowMemberAuctions: leagueDoc.allowMemberAuctions ?? prev.allowMemberAuctions,
            transferWindowOpen: leagueDoc.transferWindowOpen ?? prev.transferWindowOpen,
            requireApproval: Boolean(leagueDoc.requireApproval),
            creatorId: leagueDoc.creatorId,
          }));
        }
      })
      .catch((err) => {
        console.error('[useLeaguesDomain] Eroare la încărcarea detaliilor ligii:', err);
      });

    const unsubscribe = subscribeToLeagueMembers(
      activeLeagueId,
      (firestoreMembers) => {
        if (!isMounted) return;
        const mapped: LeagueMember[] = firestoreMembers.map((m, idx) => ({
          id: m.userId || m.id,
          name: m.name,
          teamName: m.teamName,
          avatar: m.avatar,
          totalPoints: typeof m.totalPoints === 'number' ? m.totalPoints : 0,
          matchdayPoints: typeof m.matchdayPoints === 'number' ? m.matchdayPoints : 0,
          matchdayGameweek: typeof m.matchdayGameweek === 'number' ? m.matchdayGameweek : 0,
          squadValue: typeof m.squadValue === 'number' ? m.squadValue : 0,
          rank: typeof m.rank === 'number' ? m.rank : idx + 1,
          formation: (m.formation as TacticalFormation) || '4-4-2',
          startingLineup: Array.isArray(m.startingLineup) ? m.startingLineup : [],
        }));
        setAcceptedExtraMembers(mapped);
      },
      (err) => {
        console.error('[useLeaguesDomain] Eroare la sincronizarea league_members:', err);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [user.leagueId, user.id]);

  // News Articles: locale + sincronizare în timp real din `league_news` (per user.leagueId)
  const [localNewsArticles, setLocalNewsArticles] = useState<LeagueNewsArticle[]>(() => {
    if (!user.leagueId) return [];
    const saved = localStorage.getItem(`${STORAGE_KEY}_news_${user.leagueId}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed)
          ? parsed.filter((art: LeagueNewsArticle) => !art.leagueId || art.leagueId === user.leagueId)
          : [];
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la citirea știrilor locale:', e);
      }
    }
    return [];
  });
  const [serverNewsArticles, setServerNewsArticles] = useState<LeagueNewsArticle[]>([]);

  useEffect(() => {
    if (!user.leagueId) {
      setLocalNewsArticles([]);
      return;
    }
    const saved = localStorage.getItem(`${STORAGE_KEY}_news_${user.leagueId}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setLocalNewsArticles(
          Array.isArray(parsed)
            ? parsed.filter((art: LeagueNewsArticle) => !art.leagueId || art.leagueId === user.leagueId)
            : []
        );
        return;
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la citirea știrilor locale:', e);
      }
    }
    setLocalNewsArticles([]);
  }, [user.leagueId]);

  useEffect(() => {
    if (!user.leagueId) return;
    localStorage.setItem(`${STORAGE_KEY}_news_${user.leagueId}`, JSON.stringify(localNewsArticles));
  }, [localNewsArticles, user.leagueId]);

  useEffect(() => {
    if (!user.leagueId || !auth.currentUser) {
      setServerNewsArticles([]);
      return;
    }
    const qNews = query(collection(db, 'league_news'), where('leagueId', '==', user.leagueId));
    const unsubscribe = onSnapshot(
      qNews,
      (snap) => {
        const rows: LeagueNewsArticle[] = [];
        snap.forEach((d) => {
          const data = d.data() || {};
          rows.push({
            id: String(data.id || d.id),
            leagueId: typeof data.leagueId === 'string' ? data.leagueId : user.leagueId,
            timestamp: typeof data.timestamp === 'number' ? data.timestamp : 0,
            title: String(data.title || ''),
            summary: String(data.summary || ''),
            content: String(data.content || ''),
            date: String(data.date || 'azi'),
            tag: data.tag || 'ETAPĂ',
            ...(typeof data.userId === 'string' ? { userId: data.userId } : {}),
            ...(typeof data.amount === 'number' ? { amount: data.amount } : {}),
            ...(typeof data.playerName === 'string' ? { playerName: data.playerName } : {}),
            ...(typeof data.buyerName === 'string' ? { buyerName: data.buyerName } : {}),
            ...(typeof data.sellerName === 'string' ? { sellerName: data.sellerName } : {}),
            ...(typeof data.avatar === 'string' ? { avatar: data.avatar } : {}),
          });
        });
        setServerNewsArticles(rows);
      },
      (err) => {
        console.warn('[useLeaguesDomain] onSnapshot league_news note:', err);
      }
    );
    return () => unsubscribe();
  }, [user.leagueId, user.id]);

  const newsArticles = useMemo(() => {
    const byId = new Map<string, LeagueNewsArticle>();
    for (const s of serverNewsArticles) {
      byId.set(s.id, s);
    }
    const mergedLocal = localNewsArticles.filter((loc) => {
      if (byId.has(loc.id)) return false;
      const locTs = loc.timestamp ?? 0;
      const duplicateServer = serverNewsArticles.some((srv) => {
        if (
          srv.tag === 'ETAPĂ' &&
          loc.tag === 'ETAPĂ' &&
          srv.userId &&
          loc.userId &&
          srv.userId === loc.userId
        ) {
          return true;
        }
        return (
          srv.tag === loc.tag &&
          srv.playerName &&
          loc.playerName &&
          srv.playerName === loc.playerName &&
          srv.amount === loc.amount &&
          Math.abs((srv.timestamp ?? 0) - locTs) < 120_000
        );
      });
      return !duplicateServer;
    });
    return [...serverNewsArticles, ...mergedLocal].sort(
      (a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)
    );
  }, [serverNewsArticles, localNewsArticles]);

  // Predictions (dezactivate în Beta)
  const [predictions, setPredictions] = useState<Record<string, Prediction>>(() => {
    if (!BETA_FEATURES.rewardsAndPredictorEnabled) {
      try {
        localStorage.removeItem(`${STORAGE_KEY}_predictions`);
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la ștergerea predicțiilor locale:', e);
      }
      return {};
    }
    const saved = localStorage.getItem(`${STORAGE_KEY}_predictions`);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la citirea predicțiilor locale:', e);
      }
    }
    return {};
  });

  useEffect(() => {
    if (!BETA_FEATURES.rewardsAndPredictorEnabled) {
      try {
        localStorage.removeItem(`${STORAGE_KEY}_predictions`);
      } catch (e) {
        console.warn('[useLeaguesDomain] Eroare la curățarea predicțiilor locale:', e);
      }
      return;
    }
    localStorage.setItem(`${STORAGE_KEY}_predictions`, JSON.stringify(predictions));
  }, [predictions]);

  // Notifications
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const unreadNotificationsCount = useMemo(() => {
    return notifications.filter((n) => !n.read).length;
  }, [notifications]);

  const markNotificationsAsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const addNotification = useCallback((notif: Omit<AppNotification, 'id' | 'time' | 'read'>) => {
    const newNotif: AppNotification = {
      ...notif,
      id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      time: 'chiar acum',
      read: false,
    };
    setNotifications((prev) => [newNotif, ...prev]);
  }, []);

  const addNewsArticle = useCallback(
    (article: Omit<LeagueNewsArticle, 'id' | 'date'>) => {
      if (!user.leagueId) return;
      const newArt: LeagueNewsArticle = {
        ...article,
        leagueId: article.leagueId || user.leagueId,
        timestamp: article.timestamp ?? Date.now(),
        id: `news_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
        date: 'chiar acum',
      };
      setLocalNewsArticles((prev) => [newArt, ...prev]);
    },
    [user.leagueId]
  );

  // Polling requests for current league (doar pentru creatorul ligii sau admin)
  useEffect(() => {
    let isMounted = true;
    const isCreatorOrAdmin = isAdmin || (Boolean(leagueSettings.creatorId) && leagueSettings.creatorId === user.id);
    if (!user.leagueId || !isCreatorOrAdmin) {
      setPendingLeagueRequests([]);
      return;
    }

    const fetchRequests = async () => {
      try {
        const list = await getFirestoreLeagueJoinRequests(user.leagueId, leagueSettings.creatorId, isAdmin);
        if (isMounted) {
          setPendingLeagueRequests(list.filter((r) => r.status === 'pending'));
        }
      } catch (e) {
        console.error('[useLeaguesDomain] Eroare la interogarea cererilor de aderare:', e);
      }
    };
    fetchRequests();
    const interval = setInterval(fetchRequests, 8000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [user.leagueId, user.id, leagueSettings.creatorId, isAdmin]);

  const createNewLeague = async (data: {
    name: string;
    startingBudget: number;
    maxSameClubPlayers: number;
    requireApproval?: boolean;
  }): Promise<{ success: boolean; message: string }> => {
    try {
      const response = await createLeagueServer({
        name: data.name,
        startingBudget: data.startingBudget,
        maxSameClubPlayers: data.maxSameClubPlayers,
        requireApproval: Boolean(data.requireApproval),
        claimStarterPack: Boolean(user.starterPackClaimed),
      });

      const createdLeague = response.league;

      setLeagueSettings({
        leagueName: createdLeague.name,
        leagueCode: createdLeague.code,
        startingBudget: createdLeague.budget,
        maxSameClubPlayers: createdLeague.maxSameClubPlayers,
        maxSquadSize: createdLeague.maxSquadSize || 16,
        allowMemberAuctions: createdLeague.allowMemberAuctions ?? true,
        transferWindowOpen: createdLeague.transferWindowOpen ?? true,
        requireApproval: Boolean(createdLeague.requireApproval),
        creatorId: createdLeague.creatorId,
      });

      setUser((prev) => ({
        ...prev,
        budget: createdLeague.budget,
        leagueId: createdLeague.id,
        leagueCode: createdLeague.code,
        leagueStatus: 'active',
        starterPackClaimed: Boolean(response.user.starterPackClaimed),
      }));

      addNewsArticle({
        userId: user.id,
        title: user.teamName || createdLeague.name,
        summary: `${user.name} · A fondat liga ${createdLeague.name}`,
        content: '',
        tag: 'ETAPĂ',
      });

      return { success: true, message: 'Ligă creată cu succes!' };
    } catch (err: any) {
      console.error('[useLeaguesDomain] Eroare la crearea ligii prin Cloud Function:', err);
      const msg =
        err?.message || 'Eroare: Nu s-a putut crea liga pe server. Te rugăm să încerci din nou.';
      addNotification({
        title: 'Eroare la crearea ligii',
        message: msg,
        type: 'injury',
      });
      return {
        success: false,
        message: msg,
      };
    }
  };

  const joinLeagueByCode = async (
    code: string
  ): Promise<{ success: boolean; isPending?: boolean; isPendingApproval?: boolean; message: string }> => {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return { success: false, message: 'Codul de ligă este obligatoriu.' };

    try {
      const response = await joinLeagueByCodeServer({
        code: cleanCode,
        claimStarterPack: Boolean(user.starterPackClaimed),
      });

      const joinedLeague = response.league;

      setLeagueSettings((prev) => ({
        ...prev,
        leagueName: joinedLeague.name,
        leagueCode: joinedLeague.code,
        startingBudget: joinedLeague.budget || prev.startingBudget,
        maxSameClubPlayers: joinedLeague.maxSameClubPlayers || prev.maxSameClubPlayers,
        maxSquadSize: joinedLeague.maxSquadSize || prev.maxSquadSize || 16,
        requireApproval: Boolean(joinedLeague.requireApproval),
        creatorId: joinedLeague.creatorId,
      }));

      setUser((prev) => ({
        ...prev,
        budget: response.user.budget || joinedLeague.budget || prev.budget,
        leagueId: joinedLeague.id,
        leagueCode: joinedLeague.code,
        leagueStatus: response.status,
        starterPackClaimed: Boolean(response.user.starterPackClaimed),
      }));

      if (response.isPending) {
        addNotification({
          title: '📋 Cerere de Înscriere Trimisă',
          message: `Cererea ta de aderare la liga "${joinedLeague.name}" a fost trimisă administratorului.`,
          type: 'reward',
        });

        return {
          success: true,
          isPending: true,
          isPendingApproval: true,
          message: `Cererea ta de aderare la liga "${joinedLeague.name}" a fost trimisă spre aprobare.`,
        };
      }

      addNewsArticle({
        userId: user.id,
        title: user.teamName,
        summary: `${user.name} · A intrat în ligă`,
        content: '',
        tag: 'ETAPĂ',
      });

      addNotification({
        title: '🏆 Ai intrat în ligă!',
        message: `Te-ai alăturat cu succes ligii "${joinedLeague.name}" (${joinedLeague.code}).`,
        type: 'reward',
      });

      return {
        success: true,
        isPending: false,
        isPendingApproval: false,
        message: `Te-ai alăturat cu succes ligii ${joinedLeague.name}!`,
      };
    } catch (err: any) {
      console.error('[useLeaguesDomain] Eroare la aderarea la ligă prin Cloud Function:', err);
      const msg =
        err?.message || 'Nu s-a putut realiza înscrierea în ligă. Verifică codul introdus.';
      addNotification({
        title: 'Eroare la înscrierea în ligă',
        message: msg,
        type: 'injury',
      });
      return {
        success: false,
        message: msg,
      };
    }
  };

  const approveLeagueJoinRequest = async (requestId: string): Promise<boolean> => {
    const targetReq = pendingLeagueRequests.find((r) => r.id === requestId);
    if (!targetReq) return false;

    try {
      await respondLeagueJoinRequestServer({
        requestId,
        decision: 'accepted',
      });

      if (user.id === targetReq.userId || user.email.toLowerCase() === targetReq.userEmail.toLowerCase()) {
        setUser((prev) => ({
          ...prev,
          leagueId: targetReq.leagueId,
          leagueCode: targetReq.leagueCode,
          leagueStatus: 'active',
          starterPackClaimed: true,
        }));
      }

      setPendingLeagueRequests((prev) => prev.filter((r) => r.id !== requestId));

      addNewsArticle({
        userId: targetReq.userId,
        title: targetReq.teamName,
        summary: `${targetReq.userName} · A intrat în ligă`,
        content: '',
        tag: 'ETAPĂ',
      });

      addNotification({
        title: '✅ Manager Acceptat în Ligă!',
        message: `${targetReq.userName} (${targetReq.teamName}) a fost integrat oficial în ligă!`,
        type: 'reward',
      });

      return true;
    } catch (err: any) {
      console.error('[useLeaguesDomain] Eroare la aprobarea cererii de aderare:', err);
      addNotification({
        title: 'Eroare la aprobarea cererii',
        message: err?.message || 'Cererea nu a putut fi aprobată.',
        type: 'injury',
      });
      return false;
    }
  };

  const rejectLeagueJoinRequest = async (requestId: string): Promise<boolean> => {
    try {
      await respondLeagueJoinRequestServer({ requestId, decision: 'rejected' });
      setPendingLeagueRequests((prev) => prev.filter((r) => r.id !== requestId));
      addNotification({
        title: '❌ Cerere Respinsă',
        message: 'Cererea de înscriere a fost respinsă.',
        type: 'injury',
      });
      return true;
    } catch (err: any) {
      console.error('[useLeaguesDomain] Eroare la respingerea cererii de aderare:', err);
      addNotification({
        title: 'Eroare la respingerea cererii',
        message: err?.message || 'Cererea nu a putut fi respinsă.',
        type: 'injury',
      });
      return false;
    }
  };

  const updateLeagueSettings = async (newSettings: Partial<LeagueSettings>) => {
    setLeagueSettings((prev) => ({ ...prev, ...newSettings }));
    if (user.leagueId && auth.currentUser) {
      try {
        await updateLeagueSettingsCallable({
          leagueId: user.leagueId,
          name: newSettings.leagueName,
          startingBudget: newSettings.startingBudget,
          maxSquadSize: newSettings.maxSquadSize,
          maxSameClubPlayers: newSettings.maxSameClubPlayers,
          allowMemberAuctions: newSettings.allowMemberAuctions,
          transferWindowOpen: newSettings.transferWindowOpen,
          requireApproval: newSettings.requireApproval,
        });
      } catch (err: any) {
        console.error('[useLeaguesDomain] Eroare la salvarea setărilor ligii pe server:', err);
        addNotification({
          title: 'Eroare la salvarea setărilor ligii',
          message: err?.message || 'Setările ligii nu au putut fi salvate pe server.',
          type: 'injury',
        });
        return;
      }
    }
    addNotification({
      title: 'Setări ligă actualizate',
      message: 'Regulile ligii au fost modificate cu succes de către administrator.',
      type: 'reward',
    });
  };

  const makePrediction = (fixtureId: string, homeScore: number, awayScore: number) => {
    setPredictions((prev) => ({
      ...prev,
      [fixtureId]: {
        fixtureId,
        homeScore,
        awayScore,
        status: 'pending',
        rewardClaimed: false,
        rewardAmount: 250000,
      },
    }));

    addNotification({
      title: 'Predicție salvată',
      message: `Ai prezis scorul ${homeScore}-${awayScore}. Dacă ghicești scorul exact, câștigi €250.000 la buget!`,
      type: 'reward',
    });
  };

  const claimPredictionReward = async (fixtureId: string) => {
    if (!BETA_FEATURES.rewardsAndPredictorEnabled) {
      addNotification({
        title: 'Funcție dezactivată în Beta',
        message: 'SuperPredictor și Fan Check-in sunt dezactivate în versiunea Beta.',
        type: 'injury',
      });
      return;
    }

    const pred = predictions[fixtureId];
    if (!pred || pred.rewardClaimed) return;

    if (!auth.currentUser) {
      addNotification({
        title: 'Autentificare necesară',
        message: 'Trebuie să fii autentificat pentru a revendica recompensa.',
        type: 'injury',
      });
      return;
    }

    try {
      const res = await claimBudgetRewardServer({
        rewardType: 'prediction_win',
        fixtureId,
      });
      setUser((prev) => ({ ...prev, budget: res.newBudget }));
      setPredictions((prev) => ({
        ...prev,
        [fixtureId]: { ...pred, rewardClaimed: true },
      }));
      setTransactions((prev) => [res.transaction, ...prev]);

      addNotification({
        title: '🏆 Recompensă revendicată!',
        message: `Ai încasat €${res.rewardAmount.toLocaleString('ro-RO')} în bugetul echipei!`,
        type: 'reward',
      });
    } catch (err: any) {
      console.error('[useLeaguesDomain] Eroare la revendicarea recompensei SuperPredictor:', err);
      addNotification({
        title: 'Eroare la revendicarea recompensei',
        message: err?.message || 'Recompensa nu a putut fi revendicată.',
        type: 'injury',
      });
    }
  };

  const isLiveMatchWindow = useMemo(() => {
    return fixtures.some((f) => f.isLive);
  }, [fixtures]);

  const checkInFanTVOrStadium = async (type: 'tv' | 'stadium') => {
    if (!BETA_FEATURES.rewardsAndPredictorEnabled) {
      const msg = 'SuperPredictor și Fan Check-in sunt dezactivate în versiunea Beta.';
      addNotification({
        title: 'Funcție dezactivată în Beta',
        message: msg,
        type: 'injury',
      });
      return {
        success: false,
        reward: 0,
        message: msg,
      };
    }

    const bonusCoins = type === 'stadium' ? 100 : 50;

    if (auth.currentUser) {
      try {
        const res = await claimBudgetRewardServer({
          rewardType: type === 'stadium' ? 'fan_checkin_stadium' : 'fan_checkin_tv',
        });
        setUser((prev) => ({
          ...prev,
          budget: res.newBudget,
          fanCoins: res.fanCoins,
          checkinsCount: res.checkinsCount,
        }));
        setSquad((prev) => ({ ...prev, boosterActive: true }));
        setTransactions((prev) => [res.transaction, ...prev]);

        addNotification({
          title: type === 'stadium' ? '🏟️ Check-in Stadion Validat!' : '📺 Check-in TV Confirmat!',
          message: `Ai primit €${res.rewardAmount.toLocaleString('ro-RO')} + ${bonusCoins} Fan Coins și un Booster de +20% puncte în etapă!`,
          type: 'reward',
        });

        return {
          success: true,
          reward: res.rewardAmount,
          message: `Felicitări! Ai primit €${res.rewardAmount.toLocaleString('ro-RO')} și boosterul de puncte x1.2!`,
        };
      } catch (err: any) {
        console.error('[useLeaguesDomain] Eroare la validarea Check-in pe server:', err);
        const msg = err?.message || 'Check-in-ul nu a putut fi validat pe server.';
        addNotification({
          title: 'Eroare la Check-in',
          message: msg,
          type: 'injury',
        });
        return {
          success: false,
          reward: 0,
          message: msg,
        };
      }
    }

    return {
      success: false,
      reward: 0,
      message: 'Trebuie să fii autentificat pentru a valida check-in-ul.',
    };
  };

  const leagueMembers: LeagueMember[] = useMemo(() => {
    const myStartingLineup = Object.entries(squad.startingSlots)
      .filter(([_, pId]) => Boolean(pId))
      .map(([slotLabel, pId]) => ({
        slotLabel: slotLabel.toUpperCase(),
        playerId: pId!,
        isCaptain: squad.captainPlayerId === pId,
      }));

    return buildOfficialLeagueLeaderboard({
      leagueId: user.leagueId,
      firestoreMembers: acceptedExtraMembers,
      currentSeasonGameweek,
      currentUser: {
        id: user.id,
        name: user.name,
        teamName: user.teamName,
        avatar: user.avatar,
        leagueStatus: user.leagueStatus,
      },
      fallbackFormation: squad.formation,
      fallbackSquadValue: squadTotalValue,
      fallbackStartingLineup: myStartingLineup,
    });
  }, [user, squad, squadTotalValue, acceptedExtraMembers, currentSeasonGameweek]);

  return {
    leagueSettings,
    setLeagueSettings,
    updateLeagueSettings,
    pendingLeagueRequests,
    acceptedExtraMembers,
    setAcceptedExtraMembers,
    approveLeagueJoinRequest,
    rejectLeagueJoinRequest,
    newsArticles,
    addNewsArticle,
    predictions,
    makePrediction,
    claimPredictionReward,
    notifications,
    unreadNotificationsCount,
    markNotificationsAsRead,
    dismissNotification,
    addNotification,
    createNewLeague,
    joinLeagueByCode,
    isLiveMatchWindow,
    checkInFanTVOrStadium,
    currentSeasonGameweek,
    leagueMembers,
  };
}
