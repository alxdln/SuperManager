import { useState, useEffect, useCallback, useMemo } from 'react';
import { UserProfile, UserMembership, LeagueMember } from '../../types/football';
import { INITIAL_GUEST_USER, STORAGE_KEY } from '../types';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  checkIfUserIsAdmin,
  getFirestoreUser,
  saveFirestoreUserAccount,
  initializeUserAccountServer,
  registerWithEmailPassword,
  loginWithEmailPassword,
  signInWithGooglePopup,
  signInWithApplePopup,
  updateFirestoreUserAccount,
  logoutUser,
  changeUserPassword,
  changeUserEmail,
  updateUserProfileOnServer,
  StoredUserAccount,
} from '../../lib/firebase';

interface UseAuthDomainProps {
  addNotification: (notif: { title: string; message: string; type: 'transfer' | 'live_event' | 'reward' | 'injury' | 'auction' }) => void;
  setLeagueSettings: React.Dispatch<React.SetStateAction<any>>;
  setAcceptedExtraMembers: React.Dispatch<React.SetStateAction<LeagueMember[]>>;
}

const MAX_SHORTLIST_PLAYERS = 100;

function sanitizeShortlistIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const clean = entry.trim();
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        if (seen.size >= MAX_SHORTLIST_PLAYERS) break;
      }
    }
  }
  return Array.from(seen);
}

function getShortlistStorageKey(uid?: string): string {
  return `${STORAGE_KEY}_shortlist_${uid || 'guest'}`;
}

function readShortlistFallback(uid?: string): string[] {
  try {
    const raw = localStorage.getItem(getShortlistStorageKey(uid));
    if (!raw) return [];
    return sanitizeShortlistIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeShortlistFallback(uid: string | undefined, ids: string[]): void {
  try {
    localStorage.setItem(getShortlistStorageKey(uid), JSON.stringify(ids));
  } catch {
    /* ignore */
  }
}

export function useAuthDomain({ addNotification, setLeagueSettings, setAcceptedExtraMembers }: UseAuthDomainProps) {
  const [user, setUser] = useState<UserProfile>(INITIAL_GUEST_USER);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [authInitError, setAuthInitError] = useState<string | null>(null);

  const initAuthenticatedUser = useCallback(async (fbUser: FirebaseUser) => {
    setAuthInitError(null);
    checkIfUserIsAdmin(fbUser.uid)
      .then((adminStatus) => {
        setIsAdmin(adminStatus);
      })
      .catch((err) => {
        console.warn('[useAuthDomain] Eroare la verificarea rolului admin:', err);
      });

    try {
      let stored = await getFirestoreUser(fbUser.uid);

      // Daca documentul nu are inca bugetul initializat de server, apelam Cloud Function initializeUserAccount
      // (deduplicat automat in initializeUserAccountServer daca registerWithEmailPassword este deja in curs)
      if (!stored || typeof stored.budget !== 'number') {
        const fallbackName = stored?.name || fbUser.displayName || 'Manager SuperLiga';
        const fallbackTeam = stored?.teamName || `${fallbackName} FC`;
        const fallbackAvatar =
          stored?.avatar ||
          fbUser.photoURL ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(fallbackName)}&background=05df72&color=0b0e14&bold=true`;

        stored = await initializeUserAccountServer({
          email: fbUser.email || stored?.email || '',
          name: fallbackName,
          teamName: fallbackTeam,
          avatar: fallbackAvatar,
        });
      }

      const hasLeague = Boolean(stored?.leagueId || stored?.leagueCode);
      const resolvedLeagueId = stored?.leagueId || '';
      const resolvedLeagueCode = stored?.leagueCode || '';
      const resolvedLeagueName = stored?.leagueName || '';
      const resolvedLeagueStatus = stored?.leagueStatus || (hasLeague ? 'active' : 'none');
      const resolvedStarterPack =
        typeof stored?.starterPackClaimed === 'boolean'
          ? stored.starterPackClaimed
          : hasLeague;

      const resolvedShortlist = Array.isArray(stored?.shortlistPlayerIds)
        ? sanitizeShortlistIds(stored.shortlistPlayerIds)
        : readShortlistFallback(fbUser.uid);
      writeShortlistFallback(fbUser.uid, resolvedShortlist);

      const userProfile: UserProfile = {
        id: stored?.id || fbUser.uid,
        name: stored?.name || fbUser.displayName || 'Manager SuperLiga',
        email: stored?.email || fbUser.email || '',
        teamName: stored?.teamName || `${stored?.name || fbUser.displayName || 'Manager'} FC`,
        avatar:
          stored?.avatar ||
          fbUser.photoURL ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(stored?.name || fbUser.displayName || 'M')}&background=05df72&color=0b0e14&bold=true`,
        favoriteClubId: stored?.favoriteClubId || 'c_fcsb',
        budget: typeof stored?.budget === 'number' ? stored.budget : 5000000,
        fanCoins: stored?.fanCoins ?? 0,
        checkinsCount: stored?.checkinsCount ?? 0,
        leagueId: resolvedLeagueId,
        leagueCode: resolvedLeagueCode,
        leagueStatus: resolvedLeagueStatus,
        starterPackClaimed: resolvedStarterPack,
        membership: stored?.membership || 'gratuit',
        shortlistPlayerIds: resolvedShortlist,
      };

      setUser(userProfile);
      setIsAuthenticated(true);
      if (resolvedLeagueCode) {
        setLeagueSettings((prev: any) => ({
          ...prev,
          leagueCode: resolvedLeagueCode,
          leagueName: resolvedLeagueName,
        }));
      }
    } catch (e: any) {
      console.error('[useAuthDomain] Eroare la încărcarea profilului la onAuthStateChanged:', e);
      setAuthInitError(
        e?.message || 'Contul nu a putut fi inițializat pe server. Verifică conexiunea și încearcă din nou.'
      );
    }
  }, [setLeagueSettings]);

  const retryAuthInit = useCallback(async () => {
    if (!auth.currentUser) {
      setAuthInitError(null);
      return;
    }
    await initAuthenticatedUser(auth.currentUser);
  }, [initAuthenticatedUser]);

  useEffect(() => {
    try {
      localStorage.removeItem(`${STORAGE_KEY}_user`);
      localStorage.removeItem(`${STORAGE_KEY}_auth`);
      localStorage.removeItem('supermanager_db_users');
    } catch (e) {
      console.warn('[useAuthDomain] Curățare cache localStorage:', e);
    }

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      try {
        if (fbUser) {
          await initAuthenticatedUser(fbUser);
        } else {
          setAuthInitError(null);
          setUser(INITIAL_GUEST_USER);
          setIsAuthenticated(false);
          setIsAdmin(false);
        }
      } finally {
        setIsAuthLoading(false);
      }
    });

    return () => unsubscribe();
  }, [initAuthenticatedUser]);

  // Sincronizare reactivă a bugetului și câmpurilor autoritative din `users/{uid}`
  useEffect(() => {
    if (!isAuthenticated || !user.id || user.id === 'usr_guest' || !auth.currentUser) {
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, 'users', user.id),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Partial<StoredUserAccount>;
        const nextShortlist = Array.isArray(data.shortlistPlayerIds)
          ? sanitizeShortlistIds(data.shortlistPlayerIds)
          : undefined;
        if (nextShortlist) {
          writeShortlistFallback(user.id, nextShortlist);
        }
        setUser((prev) => ({
          ...prev,
          name: data.name || prev.name,
          email: data.email || prev.email,
          teamName: data.teamName || prev.teamName,
          avatar: data.avatar || prev.avatar,
          favoriteClubId: data.favoriteClubId || prev.favoriteClubId,
          budget: typeof data.budget === 'number' ? data.budget : prev.budget,
          fanCoins: typeof data.fanCoins === 'number' ? data.fanCoins : prev.fanCoins,
          checkinsCount: typeof data.checkinsCount === 'number' ? data.checkinsCount : prev.checkinsCount,
          leagueId: typeof data.leagueId === 'string' ? data.leagueId : prev.leagueId,
          leagueCode: typeof data.leagueCode === 'string' ? data.leagueCode : prev.leagueCode,
          leagueStatus: data.leagueStatus || prev.leagueStatus,
          starterPackClaimed:
            typeof data.starterPackClaimed === 'boolean'
              ? data.starterPackClaimed
              : prev.starterPackClaimed,
          membership: data.membership || prev.membership,
          shortlistPlayerIds: nextShortlist ?? prev.shortlistPlayerIds ?? [],
        }));
      },
      (err) => {
        console.warn('[useAuthDomain] Eroare abonare users/{uid}:', err);
      }
    );

    return () => unsubscribe();
  }, [isAuthenticated, user.id, setUser]);

  const registerUserAccount = async (accountData: {
    email: string;
    password?: string;
    name: string;
    teamName: string;
  }): Promise<{ success: boolean; message: string }> => {
    if (!accountData.email || !accountData.email.includes('@')) {
      return { success: false, message: 'Te rugăm să introduci o adresă de email validă.' };
    }
    if (!accountData.password || accountData.password.length < 8) {
      return { success: false, message: 'Parola trebuie să conțină cel puțin 8 caractere.' };
    }

    const res = await registerWithEmailPassword(
      accountData.email,
      accountData.password,
      accountData.name,
      accountData.teamName
    );

    if (res.success && res.user) {
      const stored = res.user;
      setAuthInitError(null);
      setUser({
        id: stored.id,
        name: stored.name,
        email: stored.email,
        teamName: stored.teamName,
        avatar: stored.avatar,
        favoriteClubId: stored.favoriteClubId || 'c_fcsb',
        budget: stored.budget || 5000000,
        fanCoins: stored.fanCoins ?? 0,
        checkinsCount: stored.checkinsCount ?? 0,
        leagueId: stored.leagueId || '',
        leagueCode: stored.leagueCode || '',
        leagueStatus: stored.leagueStatus || 'none',
        starterPackClaimed: Boolean(stored.starterPackClaimed),
        membership: stored.membership || 'gratuit',
      });
      setIsAuthenticated(true);

      addNotification({
        title: 'Cont creat cu succes',
        message: `Bun venit în SuperManager, ${res.user.name}! Creează o ligă sau intră cu un cod de invitație.`,
        type: 'reward',
      });
      return { success: true, message: 'Cont creat cu succes!' };
    }

    return { success: false, message: res.error || 'Eroare la crearea contului.' };
  };

  const login = async (
    email: string,
    pass: string
  ): Promise<{ success: boolean; hasLeague: boolean; isCreator?: boolean; isPendingApproval?: boolean; starterPackClaimed?: boolean; message?: string }> => {
    try {
      const cleanEmail = email.trim().toLowerCase();
      const cleanPass = pass.trim();

      if (!cleanEmail || !cleanPass) {
        return {
          success: false,
          hasLeague: false,
          message: 'Te rugăm să introduci emailul și parola.',
        };
      }

      if (cleanPass.length < 8) {
        return {
          success: false,
          hasLeague: false,
          message: 'Parola trebuie să conțină cel puțin 8 caractere.',
        };
      }

      const res = await loginWithEmailPassword(cleanEmail, cleanPass);
      if (!res.success || !res.user) {
        return {
          success: false,
          hasLeague: false,
          message: res.error || 'Date de conectare incorecte.',
        };
      }

      const stored = res.user;
      const hasLeague = Boolean(stored.leagueId || stored.leagueCode);
      const isPending = stored.leagueStatus === 'pending_approval';
      const hasActiveLeague = hasLeague && !isPending;
      const isStarterPackClaimed =
        typeof stored.starterPackClaimed === 'boolean' ? stored.starterPackClaimed : hasActiveLeague;

      const updatedProfile: UserProfile = {
        id: stored.id,
        name: stored.name || 'Manager SuperLiga',
        email: stored.email,
        teamName: stored.teamName || 'Echipa Mea FC',
        avatar:
          stored.avatar ||
          `https://ui-avatars.com/api/?name=${encodeURIComponent(stored.name || 'M')}&background=05df72&color=0b0e14&bold=true`,
        favoriteClubId: stored.favoriteClubId || 'c_fcsb',
        budget: stored.budget || 5000000,
        fanCoins: stored.fanCoins ?? 0,
        checkinsCount: stored.checkinsCount ?? 0,
        leagueId: stored.leagueId || '',
        leagueCode: stored.leagueCode || '',
        leagueStatus: stored.leagueStatus || (hasActiveLeague ? 'active' : 'none'),
        starterPackClaimed: isStarterPackClaimed,
        membership: stored.membership || 'gratuit',
      };

      setAuthInitError(null);
      setUser(updatedProfile);
      setIsAuthenticated(true);

      if (stored.leagueCode) {
        setLeagueSettings((prev: any) => ({
          ...prev,
          leagueCode: stored.leagueCode || prev.leagueCode,
          leagueName: stored.leagueName || prev.leagueName,
        }));
      }

      addNotification({
        title: 'Autentificare reușită',
        message: `Bun venit înapoi, ${stored.name}!`,
        type: 'reward',
      });

      const isUserAdmin = await checkIfUserIsAdmin(stored.id);
      setIsAdmin(isUserAdmin);

      return {
        success: true,
        hasLeague: hasActiveLeague,
        isCreator: isUserAdmin,
        isPendingApproval: isPending,
        starterPackClaimed: isStarterPackClaimed,
      };
    } catch (err) {
      console.error('Login error:', err);
      return { success: false, hasLeague: false, message: 'Eroare la autentificare.' };
    }
  };

  const loginWithProvider = async (
    provider: 'apple' | 'google'
  ): Promise<{ success: boolean; hasLeague: boolean; isCreator?: boolean; isPendingApproval?: boolean; starterPackClaimed?: boolean; message?: string }> => {
    try {
      const res = provider === 'google' ? await signInWithGooglePopup() : await signInWithApplePopup();
      if (res.success && res.user) {
        const stored = res.user;
        const hasActiveLeague =
          Boolean(stored.leagueCode || stored.leagueId) && stored.leagueStatus !== 'pending_approval';
        const isStarterPackClaimed =
          stored.starterPackClaimed !== undefined
            ? stored.starterPackClaimed
            : hasActiveLeague;

        const updatedProfile: UserProfile = {
          id: stored.id,
          name: stored.name,
          email: stored.email,
          teamName: stored.teamName || `${stored.name} FC`,
          avatar: stored.avatar,
          favoriteClubId: stored.favoriteClubId || 'c_fcsb',
          budget: stored.budget || 5000000,
          fanCoins: stored.fanCoins ?? 0,
          checkinsCount: stored.checkinsCount ?? 0,
          leagueId: stored.leagueId,
          leagueCode: stored.leagueCode,
          leagueStatus: stored.leagueStatus || (hasActiveLeague ? 'active' : 'none'),
          starterPackClaimed: isStarterPackClaimed,
          membership: stored.membership || 'gratuit',
        };

        setAuthInitError(null);
        setUser(updatedProfile);
        if (stored.leagueCode) {
          setLeagueSettings((prev: any) => ({
            ...prev,
            leagueCode: stored.leagueCode || prev.leagueCode,
            leagueName: stored.leagueName || prev.leagueName,
          }));
        }

        setIsAuthenticated(true);

        addNotification({
          title: `Conectat cu ${provider === 'apple' ? 'Apple ID' : 'Google'}`,
          message: `Bun venit în SuperManager, ${stored.name}!`,
          type: 'reward',
        });

        const isUserAdmin = await checkIfUserIsAdmin(stored.id);
        setIsAdmin(isUserAdmin);

        return {
          success: true,
          hasLeague: hasActiveLeague,
          isCreator: isUserAdmin,
          isPendingApproval: stored.leagueStatus === 'pending_approval',
          starterPackClaimed: isStarterPackClaimed,
        };
      }
      return { success: false, hasLeague: false, message: res.error || 'Eroare la autentificare.' };
    } catch (e) {
      console.error('loginWithProvider error:', e);
      return { success: false, hasLeague: false, message: 'A apărut o problemă la conectare.' };
    }
  };

  const updateManagerProfileGlobal = async (
    updatedAccount: StoredUserAccount,
    previousEmail?: string
  ): Promise<boolean> => {
    try {
      await updateFirestoreUserAccount(updatedAccount, previousEmail);

      const isCurrent =
        user.id === updatedAccount.id ||
        user.email.toLowerCase() === (previousEmail?.toLowerCase() || updatedAccount.email.toLowerCase()) ||
        Boolean(previousEmail && user.email.toLowerCase() === previousEmail.toLowerCase()) ||
        updatedAccount.id === 'usr_me';

      if (isCurrent) {
        setUser((prev) => ({
          ...prev,
          name: updatedAccount.name,
          email: updatedAccount.email,
          teamName: updatedAccount.teamName,
          budget: updatedAccount.budget,
          membership: updatedAccount.membership || prev.membership,
          avatar: updatedAccount.avatar || prev.avatar,
          leagueId: updatedAccount.leagueId || prev.leagueId,
          leagueCode: updatedAccount.leagueCode || prev.leagueCode,
        }));
      }

      setAcceptedExtraMembers((prev) =>
        prev.map((m) =>
          m.id === updatedAccount.id || (previousEmail && m.name.toLowerCase() === updatedAccount.name.toLowerCase())
            ? { ...m, name: updatedAccount.name, teamName: updatedAccount.teamName }
            : m
        )
      );

      addNotification({
        title: '✅ Manager Actualizat Global',
        message: `Datele pentru ${updatedAccount.name} (${updatedAccount.email}) au fost salvate cu succes în Firestore!`,
        type: 'reward',
      });

      return true;
    } catch (err) {
      console.error('updateManagerProfileGlobal error:', err);
      return false;
    }
  };

  const logout = async () => {
    try {
      await logoutUser();
    } catch (e) {
      console.warn('Logout error:', e);
    }
    setAuthInitError(null);
    setIsAuthenticated(false);
    setIsAdmin(false);
    setUser(INITIAL_GUEST_USER);
    setAcceptedExtraMembers([]);
    try {
      localStorage.removeItem(`${STORAGE_KEY}_auth`);
      localStorage.removeItem(`${STORAGE_KEY}_user`);
      localStorage.removeItem(`${STORAGE_KEY}_squad`);
      localStorage.removeItem('supermanager_db_users');
    } catch (e) {
      console.warn('[useAuthDomain] Eroare la ștergerea cheilor la deconectare:', e);
    }
  };

  const updateUserProfileNames = async (
    newManagerName: string,
    newTeamName: string
  ): Promise<{ success: boolean; message: string }> => {
    const cleanName = newManagerName.trim();
    const cleanTeamName = newTeamName.trim();
    if (cleanName.length < 2 || cleanName.length > 50) {
      return {
        success: false,
        message: 'Numele managerului trebuie să aibă între 2 și 50 de caractere.',
      };
    }
    if (cleanTeamName.length < 2 || cleanTeamName.length > 50) {
      return {
        success: false,
        message: 'Numele echipei trebuie să aibă între 2 și 50 de caractere.',
      };
    }

    const previousName = user.name;
    const previousTeamName = user.teamName;
    const targetUid = auth.currentUser?.uid || user.id;

    setUser((prev) => ({ ...prev, name: cleanName, teamName: cleanTeamName }));
    setAcceptedExtraMembers((prev) =>
      prev.map((m) => (m.id === targetUid ? { ...m, name: cleanName, teamName: cleanTeamName } : m))
    );

    if (auth.currentUser) {
      try {
        const res = await updateUserProfileOnServer({
          name: cleanName,
          teamName: cleanTeamName,
        });
        if (!res?.ok) {
          throw new Error('Profilul nu a putut fi salvat în baza de date.');
        }
      } catch (err: any) {
        setUser((prev) => ({ ...prev, name: previousName, teamName: previousTeamName }));
        setAcceptedExtraMembers((prev) =>
          prev.map((m) =>
            m.id === targetUid ? { ...m, name: previousName, teamName: previousTeamName } : m
          )
        );
        return {
          success: false,
          message: err?.message || 'Profilul nu a putut fi salvat în baza de date.',
        };
      }
    }

    return {
      success: true,
      message: 'Profilul managerului și numele echipei au fost actualizate!',
    };
  };

  const updateUserTeamName = async (newName: string) => {
    const clean = newName.trim();
    if (!clean) return;
    setUser((prev) => ({ ...prev, teamName: clean }));
    if (auth.currentUser) {
      const targetUid = auth.currentUser.uid;
      setAcceptedExtraMembers((prev) =>
        prev.map((m) => (m.id === targetUid ? { ...m, teamName: clean } : m))
      );
      let ok = false;
      try {
        const res = await updateUserProfileOnServer({ teamName: clean });
        ok = Boolean(res?.ok);
      } catch {
        ok = await saveFirestoreUserAccount({
          id: targetUid,
          email: user.email,
          name: user.name,
          teamName: clean,
          avatar: user.avatar,
          favoriteClubId: user.favoriteClubId,
          budget: user.budget,
          createdAt: new Date().toISOString(),
        });
      }
      if (!ok) {
        addNotification({
          title: 'Eroare la salvarea profilului',
          message: 'Numele echipei nu a putut fi salvat în baza de date.',
          type: 'injury',
        });
      }
    }
  };

  const updateUserAvatar = async (
    avatarDataUrl: string
  ): Promise<{ success: boolean; message: string }> => {
    const cleanAvatar = typeof avatarDataUrl === 'string' ? avatarDataUrl.trim() : '';
    const isValidScheme =
      cleanAvatar.startsWith('data:image/') ||
      cleanAvatar.startsWith('https://') ||
      cleanAvatar.startsWith('http://');
    if (!cleanAvatar || !isValidScheme || cleanAvatar.length > 350_000) {
      return {
        success: false,
        message: 'Imaginea selectată nu este validă sau depășește dimensiunea permisă.',
      };
    }

    const previousAvatar = user.avatar;
    const targetUid = auth.currentUser?.uid || user.id;

    setUser((prev) => ({ ...prev, avatar: cleanAvatar }));
    setAcceptedExtraMembers((prev) =>
      prev.map((m) => (m.id === targetUid ? { ...m, avatar: cleanAvatar } : m))
    );

    if (auth.currentUser) {
      let ok = false;
      try {
        const res = await updateUserProfileOnServer({ avatar: cleanAvatar });
        ok = Boolean(res?.ok);
      } catch {
        ok = await saveFirestoreUserAccount({
          id: auth.currentUser.uid,
          email: user.email,
          name: user.name,
          teamName: user.teamName,
          avatar: cleanAvatar,
          favoriteClubId: user.favoriteClubId,
          budget: user.budget,
          createdAt: new Date().toISOString(),
        });
      }

      if (!ok) {
        setUser((prev) => ({ ...prev, avatar: previousAvatar }));
        setAcceptedExtraMembers((prev) =>
          prev.map((m) => (m.id === targetUid ? { ...m, avatar: previousAvatar } : m))
        );
        return {
          success: false,
          message: 'Poza de profil nu a putut fi salvată în baza de date.',
        };
      }
    }

    addNotification({
      title: 'Poză de profil actualizată',
      message: 'Noua ta poză de profil a fost salvată!',
      type: 'reward',
    });
    return {
      success: true,
      message: 'Poza de profil a fost actualizată cu succes!',
    };
  };

  const updateUserPassword = async (newPassword: string, oldPassword?: string): Promise<{ success: boolean; message: string }> => {
    if (!oldPassword) {
      return { success: false, message: 'Te rugăm să introduci parola curentă.' };
    }
    if (newPassword.length < 8) {
      return { success: false, message: 'Noua parolă trebuie să conțină cel puțin 8 caractere.' };
    }

    const res = await changeUserPassword(oldPassword, newPassword);
    if (res.success) {
      addNotification({
        title: 'Parolă actualizată',
        message: res.message,
        type: 'reward',
      });
    }
    return res;
  };

  const updateUserEmail = async (newEmail: string, currentPassword: string): Promise<{ success: boolean; message: string }> => {
    if (!currentPassword) {
      return { success: false, message: 'Te rugăm să introduci parola curentă.' };
    }
    const res = await changeUserEmail(currentPassword, newEmail);
    if (res.success && res.email) {
      setUser((prev) => ({ ...prev, email: res.email! }));
      addNotification({
        title: 'Email actualizat',
        message: res.message,
        type: 'reward',
      });
    }
    return { success: res.success, message: res.message };
  };

  const shortlistPlayerIds = useMemo(
    () => sanitizeShortlistIds(user.shortlistPlayerIds),
    [user.shortlistPlayerIds]
  );

  const toggleShortlistPlayer = useCallback(
    async (playerId: string) => {
      const cleanId = typeof playerId === 'string' ? playerId.trim() : '';
      if (!cleanId) return;

      const prevList = sanitizeShortlistIds(user.shortlistPlayerIds);
      const isAlreadyShortlisted = prevList.includes(cleanId);

      if (!isAlreadyShortlisted && prevList.length >= MAX_SHORTLIST_PLAYERS) {
        addNotification({
          title: 'Shortlist complet',
          message: `Poți urmări maximum ${MAX_SHORTLIST_PLAYERS} de jucători în Shortlist.`,
          type: 'transfer',
        });
        return;
      }

      const nextList = isAlreadyShortlisted
        ? prevList.filter((id) => id !== cleanId)
        : [cleanId, ...prevList];

      setUser((prev) => ({ ...prev, shortlistPlayerIds: nextList }));
      writeShortlistFallback(user.id, nextList);

      if (auth.currentUser && user.id) {
        try {
          await updateDoc(doc(db, 'users', user.id), { shortlistPlayerIds: nextList });
        } catch (err) {
          console.error('[useAuthDomain] Eroare la actualizarea shortlistPlayerIds:', err);
          setUser((prev) => ({ ...prev, shortlistPlayerIds: prevList }));
          writeShortlistFallback(user.id, prevList);
          addNotification({
            title: 'Eroare Shortlist',
            message: 'Nu am putut salva modificarea în Shortlist.',
            type: 'injury',
          });
        }
      }
    },
    [user.shortlistPlayerIds, user.id, addNotification]
  );

  const updateUserMembership = (membership: UserMembership) => {
    setUser((prev) => ({ ...prev, membership }));
  };

  return {
    user,
    setUser,
    isAuthenticated,
    setIsAuthenticated,
    isAuthLoading,
    isAdmin,
    setIsAdmin,
    authInitError,
    retryAuthInit,
    registerUserAccount,
    login,
    loginWithProvider,
    logout,
    shortlistPlayerIds,
    toggleShortlistPlayer,
    updateUserProfileNames,
    updateUserTeamName,
    updateUserAvatar,
    updateUserPassword,
    updateUserEmail,
    updateUserMembership,
    updateManagerProfileGlobal,
  };
}
