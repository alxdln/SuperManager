import React, { useState, useMemo, useEffect, useRef } from 'react';
import type { Player } from '../../types/football';
import { useFantasy } from '../../context/FantasyContext';
import { StarterSquadRevealView } from '../onboarding/StarterSquadRevealView';
import { getFirestoreUser, sendPasswordResetLink } from '../../lib/firebase';
import { BETA_FEATURES } from '../../config/betaFlags';
import {
  buildLeagueInviteLink,
  extractInviteCodeFromSearch,
  stripInviteCodeFromUrl,
} from '../../utils/inviteLink';
import {
  Shield,
  Trophy,
  Copy,
  Check,
  ArrowRight,
  Lock,
  Mail,
  User,
  PlusCircle,
  Search,
  Clock,
  RefreshCw,
  AlertTriangle,
  LogOut,
} from 'lucide-react';
import confetti from 'canvas-confetti';

interface GameAuthAndOnboardingFlowProps {
  onComplete: () => void;
  onStartReveal?: () => void;
  onCreatorLogin?: () => void;
}

export const GameAuthAndOnboardingFlow: React.FC<GameAuthAndOnboardingFlowProps> = ({
  onComplete,
  onStartReveal,
  onCreatorLogin,
}) => {
  const {
    user,
    setUser,
    isAuthenticated,
    authInitError,
    retryAuthInit,
    logout,
    login,
    loginWithProvider,
    registerUserAccount,
    createNewLeague,
    joinLeagueByCode,
    leagueSettings,
    players,
    squad,
    allocateStarterSquad,
  } = useFantasy();

  // Internal Step: 1 = Auth, 2 = Create/Join League, 3 = Invite Friends, 4 = Starter Squad Reveal (11 Players)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(() => {
    if (!isAuthenticated) return 1;
    if (!user.leagueId || user.leagueStatus === 'none' || user.leagueStatus === 'pending_approval') return 2;
    if (!user.starterPackClaimed) return 4;
    return 2;
  });

  // Advance automatically from Step 1 when Firebase Auth restores or completes session asynchronously
  useEffect(() => {
    if (!isAuthenticated) {
      setStep(1);
      return;
    }
    if (step === 1) {
      if (!user.leagueId || user.leagueStatus === 'none' || user.leagueStatus === 'pending_approval') {
        setStep(2);
      } else if (!user.starterPackClaimed) {
        setStep(4);
      }
    }
  }, [isAuthenticated, step, user.leagueId, user.leagueStatus, user.starterPackClaimed]);

  // Step 2: League mode state
  const [leagueMode, setLeagueMode] = useState<'create' | 'join'>('create');
  const [virtualLeagueName, setVirtualLeagueName] = useState('Liga Prietenilor Superliga');
  const STARTING_TRANSFER_BUDGET = 5000000; // 5M EUR fix pentru toate ligile și echipele
  const [maxSameClubPlayers, setMaxSameClubPlayers] = useState<number>(3);
  const [requireApprovalOnJoin, setRequireApprovalOnJoin] = useState<boolean>(false);
  const [joinLeagueCodeInput, setJoinLeagueCodeInput] = useState('');
  const [leagueError, setLeagueError] = useState<string | null>(null);
  const [approvalInfoMessage, setApprovalInfoMessage] = useState<string | null>(null);
  const [approvalErrorMessage, setApprovalErrorMessage] = useState<string | null>(null);
  const [isChangingLeagueCode, setIsChangingLeagueCode] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlCode = extractInviteCodeFromSearch(window.location.search);
    if (urlCode) {
      setJoinLeagueCodeInput(urlCode);
      setLeagueMode('join');
    }
  }, []);

  const prevLeagueStatusRef = useRef(user.leagueStatus);
  useEffect(() => {
    const prev = prevLeagueStatusRef.current;
    const curr = user.leagueStatus;
    if (prev === 'pending_approval' && curr === 'none') {
      setIsChangingLeagueCode(false);
      setLeagueMode('join');
      setApprovalInfoMessage(null);
      setApprovalErrorMessage(
        'Cererea ta de aderare a fost respinsă. Poți introduce un alt cod de ligă sau crea propria ligă.'
      );
    } else if (prev === 'pending_approval' && curr === 'active' && step === 2) {
      setIsChangingLeagueCode(false);
      onStartReveal?.();
      setStep(4);
    }
    prevLeagueStatusRef.current = curr;
  }, [user.leagueStatus, step, onStartReveal]);

  const [starterSquadSeed, setStarterSquadSeed] = useState<Player[] | null>(null);
  const [starterAllocating, setStarterAllocating] = useState(false);
  const [starterAllocError, setStarterAllocError] = useState<string | null>(null);
  const starterRequestedRef = useRef(false);

  useEffect(() => {
    setStarterSquadSeed(null);
    setStarterAllocError(null);
    setStarterAllocating(false);
    starterRequestedRef.current = false;
  }, [user.id]);

  const allocatedPlayersFromSquad = useMemo(() => {
    const ids = Array.from(
      new Set([
        ...(Object.values(squad.startingSlots).filter(Boolean) as string[]),
        ...squad.benchPlayerIds,
      ])
    );
    const pMap = new Map(players.map((p) => [p.id, p]));
    const mappedFromSquad = ids.map((id) => pMap.get(id)).filter((p): p is Player => Boolean(p));

    if (mappedFromSquad.length > 0 && mappedFromSquad.length >= (starterSquadSeed?.length || 0)) {
      return mappedFromSquad;
    }
    if (starterSquadSeed && starterSquadSeed.length > 0) {
      return starterSquadSeed;
    }
    return mappedFromSquad;
  }, [starterSquadSeed, squad, players]);

  useEffect(() => {
    if (
      step !== 4 ||
      user.starterPackClaimed ||
      allocatedPlayersFromSquad.length > 0 ||
      starterRequestedRef.current
    ) {
      return;
    }
    starterRequestedRef.current = true;
    onStartReveal?.();
    setStarterAllocating(true);
    setStarterAllocError(null);
    allocateStarterSquad()
      .then((allocated) => {
        if (allocated.length > 0) {
          setStarterSquadSeed(allocated);
        }
      })
      .catch((err: any) => {
        starterRequestedRef.current = false;
        setStarterAllocError(err?.message || 'Eroare la generarea lotului de debut pe server.');
      })
      .finally(() => {
        setStarterAllocating(false);
      });
  }, [step, user.starterPackClaimed, allocatedPlayersFromSquad.length, allocateStarterSquad, onStartReveal]);

  // Step 1: Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [managerName, setManagerName] = useState('');
  const [teamName, setTeamName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);

  // Step 3: Invite state
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const activeLeagueCode = user.leagueCode || leagueSettings?.leagueCode || '';
  const inviteLink = buildLeagueInviteLink(activeLeagueCode);

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setAuthError('Te rugăm să introduci adresa de email în câmpul de mai sus pentru a primi link-ul de resetare.');
      return;
    }
    setAuthError(null);
    setResetMessage(null);
    setIsResetting(true);
    try {
      const res = await sendPasswordResetLink(cleanEmail);
      if (res.success) {
        setResetMessage(res.message);
      } else {
        setAuthError(res.message);
      }
    } catch {
      setAuthError('Eroare la trimiterea link-ului de resetare a parolei.');
    } finally {
      setIsResetting(false);
    }
  };

  // State for form submission loading
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Handle Step 1 Auth submit
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setResetMessage(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setAuthError('Te rugăm să completezi emailul și parola.');
      return;
    }

    if (password.length < 8) {
      setAuthError('Parola trebuie să conțină cel puțin 8 caractere.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (authMode === 'register') {
        const res = await registerUserAccount({
          email: cleanEmail,
          password,
          name: managerName || 'Manager Superliga',
          teamName: teamName || 'Clubul Meu FC',
        });
        if (res.success) {
          confetti({ particleCount: 35, spread: 60, origin: { y: 0.7 } });
          setStep(2);
        } else {
          setAuthError(res.message);
        }
      } else {
        const res = await login(email, password);
        if (res.success) {
          if (res.isCreator) {
            if (!res.hasLeague || res.isPendingApproval) {
              setStep(2);
            }
            if (onCreatorLogin) {
              onCreatorLogin();
            } else {
              onComplete();
            }
            return;
          }
          if (!res.hasLeague || res.isPendingApproval) {
            setStep(2);
            return;
          }
          if (res.starterPackClaimed === false) {
            onStartReveal?.();
            setStep(4);
            return;
          }
          // After login, immediately proceed to the dashboard / club page
          onComplete();
        } else {
          setAuthError(res.message || 'Date de conectare incorecte.');
        }
      }
    } catch {
      setAuthError('Eroare neașteptată la autentificare. Te rugăm să încerci din nou.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle Social Providers
  const [isSocialLoading, setIsSocialLoading] = useState(false);
  const handleSocialAuth = async (provider: 'google' | 'apple') => {
    setAuthError(null);
    setIsSocialLoading(true);
    try {
      const res = await loginWithProvider(provider);
      if (res.success) {
        confetti({ particleCount: 40, spread: 70, origin: { y: 0.6 } });
        if (res.isCreator) {
          if (!res.hasLeague) {
            setStep(2);
          }
          if (onCreatorLogin) {
            onCreatorLogin();
          } else {
            onComplete();
          }
          return;
        }
        if (!res.hasLeague || res.isPendingApproval) {
          setStep(2);
          return;
        }
        if (res.starterPackClaimed === false) {
          onStartReveal?.();
          setStep(4);
          return;
        }
        onComplete();
      } else {
        setAuthError(res.message || 'Eroare la autentificarea cu furnizorul selectat.');
      }
    } catch {
      setAuthError('Eroare neașteptată la autentificare.');
    } finally {
      setIsSocialLoading(false);
    }
  };

  // Handle Step 2 League submit
  const handleLeagueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeagueError(null);
    setApprovalInfoMessage(null);
    setApprovalErrorMessage(null);

    if (leagueMode === 'create') {
      if (!virtualLeagueName.trim()) {
        setLeagueError('Te rugăm să alegi un nume pentru ligă.');
        return;
      }
      const res = await createNewLeague({
        name: virtualLeagueName,
        startingBudget: STARTING_TRANSFER_BUDGET,
        maxSameClubPlayers,
        requireApproval: requireApprovalOnJoin,
      });
      if (res.success) {
        setIsChangingLeagueCode(false);
        if (typeof window !== 'undefined' && extractInviteCodeFromSearch(window.location.search)) {
          window.history.replaceState({}, '', stripInviteCodeFromUrl(window.location.href));
        }
        confetti({ particleCount: 60, spread: 80, origin: { y: 0.6 } });
        setStep(3);
      } else {
        setLeagueError(res.message);
      }
    } else {
      if (!joinLeagueCodeInput.trim()) {
        setLeagueError('Te rugăm să introduci codul sau linkul ligii.');
        return;
      }
      const res = await joinLeagueByCode(joinLeagueCodeInput.trim());
      if (res.success) {
        setIsChangingLeagueCode(false);
        if (typeof window !== 'undefined' && extractInviteCodeFromSearch(window.location.search)) {
          window.history.replaceState({}, '', stripInviteCodeFromUrl(window.location.href));
        }
        confetti({ particleCount: 60, spread: 80, origin: { y: 0.6 } });
        if (!res.isPendingApproval) {
          setStep(3);
        }
      } else {
        setLeagueError(res.message);
      }
    }
  };

  const [isCheckingApproval, setIsCheckingApproval] = useState(false);
  const handleCheckApproval = async () => {
    setApprovalInfoMessage(null);
    setApprovalErrorMessage(null);

    if (!user.id) {
      setApprovalErrorMessage('Contul nu este autentificat. Te rugăm să te conectezi din nou.');
      return;
    }

    setIsCheckingApproval(true);
    try {
      const liveUser = await getFirestoreUser(user.id);
      if (!liveUser) {
        setApprovalErrorMessage(
          'Nu s-a putut verifica starea contului în baza de date. Te rugăm să încerci din nou.'
        );
        return;
      }

      if (liveUser.leagueStatus === 'active') {
        setUser((prev) => ({
          ...prev,
          leagueId: liveUser.leagueId || prev.leagueId,
          leagueCode: liveUser.leagueCode || prev.leagueCode,
          leagueStatus: 'active',
          starterPackClaimed: Boolean(liveUser.starterPackClaimed),
          budget: typeof liveUser.budget === 'number' ? liveUser.budget : prev.budget,
        }));
        setIsChangingLeagueCode(false);
        confetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });
        onStartReveal?.();
        setStep(4);
      } else if (!liveUser.leagueId || liveUser.leagueStatus === 'none') {
        setUser((prev) => ({
          ...prev,
          leagueId: '',
          leagueCode: '',
          leagueStatus: 'none',
        }));
        setIsChangingLeagueCode(false);
        setLeagueMode('join');
        setApprovalErrorMessage(
          'Cererea ta de aderare a fost respinsă. Poți introduce un alt cod de ligă sau crea propria ligă.'
        );
      } else {
        setApprovalInfoMessage(
          'Cererea ta este încă în așteptarea aprobării administratorului ligii.'
        );
      }
    } catch (err: any) {
      setApprovalErrorMessage(
        err?.message || 'Eroare la verificarea stării aprobării. Te rugăm să încerci din nou.'
      );
    } finally {
      setIsCheckingApproval(false);
    }
  };

  // Copy helpers
  const handleCopyCode = () => {
    navigator.clipboard?.writeText(activeLeagueCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(inviteLink);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // STEP 4: STARTER SQUAD ALLOCATION (11 PLAYERS / SERVER GENERATED)
  if (step === 4) {
    if (allocatedPlayersFromSquad.length === 0) {
      return (
        <div className="fixed inset-0 z-50 bg-[#0B0E14] text-white flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
            <RefreshCw className={`w-7 h-7 text-emerald-400 ${starterAllocating ? 'animate-spin' : ''}`} />
          </div>
          <h2 className="text-lg font-black">
            {user.starterPackClaimed && !starterAllocating
              ? 'Se încarcă lotul tău de debut...'
              : 'Se generează lotul tău de debut pe server...'}
          </h2>
          {starterAllocError && (
            <div className="space-y-3 max-w-sm">
              <p className="text-xs text-rose-400">{starterAllocError}</p>
              <button
                type="button"
                onClick={() => {
                  starterRequestedRef.current = false;
                  setStarterAllocError(null);
                  setStarterAllocating(true);
                  allocateStarterSquad()
                    .then((allocated) => {
                      if (allocated.length > 0) setStarterSquadSeed(allocated);
                    })
                    .catch((err: any) => {
                      setStarterAllocError(err?.message || 'Eroare la generarea lotului.');
                    })
                    .finally(() => setStarterAllocating(false));
                }}
                className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-black uppercase"
              >
                Reîncearcă
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-50 bg-[#0B0E14] text-white overflow-y-auto">
        <StarterSquadRevealView
          allocatedSquad={allocatedPlayersFromSquad}
          onCompleteSquad={() => {
            onComplete();
          }}
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0E14] text-white flex flex-col justify-between overflow-y-auto px-4 py-6 sm:py-10">
      <div className="max-w-md w-full mx-auto space-y-6">
        {/* Top Branding Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 p-3 shadow-lg shadow-emerald-500/20 mb-1">
            <Shield className="w-8 h-8 text-slate-950 stroke-[2.5]" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black uppercase tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
            SuperManager <span className="text-emerald-400">Liga 1</span>
          </h1>
          <p className="text-xs text-slate-400 max-w-xs mx-auto">
            Singurul fantasy game oficial cu reguli live, acțiuni din meciuri reale și ligă privată cu prietenii.
          </p>

          {/* Stepper Progress Bar (4 Pasi: Cont -> Liga -> Invitatie -> Lot 11 Jucatori) */}
          <div className="flex items-center justify-center gap-2 pt-3">
            <div className={`h-1.5 rounded-full transition-all ${step === 1 ? 'w-10 bg-emerald-400' : 'w-4 bg-emerald-400/50'}`} />
            <div className={`h-1.5 rounded-full transition-all ${step === 2 ? 'w-10 bg-emerald-400' : step > 2 ? 'w-4 bg-emerald-400/50' : 'w-4 bg-slate-800'}`} />
            <div className={`h-1.5 rounded-full transition-all ${step === 3 ? 'w-10 bg-emerald-400' : 'w-4 bg-slate-800'}`} />
            <div className="h-1.5 rounded-full transition-all w-4 bg-slate-800" />
          </div>
        </div>

        {authInitError && (
          <div className="bg-rose-950/50 border border-rose-500/40 rounded-2xl p-4 space-y-3 text-left shadow-lg">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <span className="text-xs font-black text-rose-300 block">
                  Eroare la inițializarea contului
                </span>
                <p className="text-xs text-rose-200/90 leading-relaxed">{authInitError}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void retryAuthInit()}
                className="flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition-all"
              >
                Reîncearcă
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition-all"
              >
                Deconectare
              </button>
            </div>
          </div>
        )}

        {/* ================= STEP 1: AUTHENTICATION / REGISTRATION ================= */}
        {step === 1 && (
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex p-1 bg-slate-950/70 rounded-2xl border border-slate-800 text-xs font-bold">
              <button
                type="button"
                onClick={() => setAuthMode('register')}
                className={`flex-1 py-2 rounded-xl transition-all ${
                  authMode === 'register' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                Înregistrare Cont Nou
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`flex-1 py-2 rounded-xl transition-all ${
                  authMode === 'login' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                Conectare
              </button>
            </div>

            {/* Social 1-Click Auth Buttons */}
            <div className={`grid gap-2.5 pt-1 ${BETA_FEATURES.appleSignInEnabled ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={() => handleSocialAuth('google')}
                disabled={isSubmitting || isSocialLoading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-xs font-bold text-slate-200 transition-all shadow-sm active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#EA4335"
                    d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.3 0-.8.1-1.6.4-2.3L1.9 7.3C.7 9.7 0 12.3 0 15s.7 5.3 1.9 7.7l3.7-2.9z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2-6.4-4.8L1.9 16.4C3.7 20.4 7.5 23 12 23z"
                  />
                </svg>
                <span>{BETA_FEATURES.appleSignInEnabled ? 'Google' : 'Continuă cu Google'}</span>
              </button>

              {BETA_FEATURES.appleSignInEnabled && (
                <button
                  type="button"
                  onClick={() => handleSocialAuth('apple')}
                  disabled={isSubmitting || isSocialLoading}
                  className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-xs font-bold text-slate-200 transition-all shadow-sm active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.61-.75 1.04-1.8 0.92-2.87-.93.04-2.02.63-2.66 1.38-.56.65-1.06 1.7-0.93 2.74 1.05.08 2.07-.5 2.67-1.25z" />
                  </svg>
                  <span>Apple ID</span>
                </button>
              )}
            </div>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-slate-800"></div>
              <span className="flex-shrink mx-3 text-[10px] text-slate-500 uppercase tracking-widest font-bold">
                sau cu email &amp; parolă
              </span>
              <div className="flex-grow border-t border-slate-800"></div>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              {authMode === 'register' && (
                <>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Nume Manager
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        value={managerName}
                        onChange={(e) => setManagerName(e.target.value)}
                        placeholder="Ex: Andrei Popa"
                        disabled={isSubmitting}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Nume Virtual Club / Echipă
                    </label>
                    <div className="relative">
                      <Shield className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <input
                        type="text"
                        value={teamName}
                        onChange={(e) => setTeamName(e.target.value)}
                        placeholder="Ex: Tricolorii FC"
                        disabled={isSubmitting}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                        required
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">
                  Adresă de Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="manager@superliga.ro"
                    disabled={isSubmitting}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-300 block mb-1">
                  Parolă
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    disabled={isSubmitting}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                    required
                  />
                </div>
              </div>

              {authMode === 'login' && (
                <div className="flex justify-end pt-0.5">
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={isResetting}
                    className="text-[11px] text-slate-400 hover:text-emerald-400 transition-colors font-medium disabled:opacity-50"
                  >
                    {isResetting ? 'Se trimite email...' : 'Ai uitat parola?'}
                  </button>
                </div>
              )}

              {resetMessage && (
                <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold">
                  {resetMessage}
                </div>
              )}

              {authError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isSocialLoading}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-95 transition-all mt-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                    <span>
                      {authMode === 'register' ? 'Se creează contul...' : 'Se verifică datele și se conectează...'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>{authMode === 'register' ? 'Creează Contul & Intră în Joc' : 'Intră în Joc'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>
          </div>
        )}

        {/* ================= STEP 2: CREATE OR JOIN LEAGUE ================= */}
        {step === 2 && (
          user.leagueStatus === 'pending_approval' && !isChangingLeagueCode ? (
            <div className="bg-slate-900/90 border border-amber-500/30 rounded-3xl p-6 shadow-2xl space-y-4 text-center">
              <div className="inline-flex p-3 rounded-2xl bg-amber-500/20 text-amber-400 mx-auto">
                <Clock className="w-8 h-8 animate-pulse" />
              </div>
              <div className="space-y-1">
                <span className="text-[10px] font-extrabold uppercase tracking-widest text-amber-400">
                  Cerere de Aderare Trimisă
                </span>
                <h2 className="text-xl font-black text-white">
                  În Așteptarea Aprobării Adminului
                </h2>
                <p className="text-xs text-slate-300 max-w-sm mx-auto leading-relaxed">
                  Cererea ta de înscriere în liga cu codul <span className="font-mono font-bold text-amber-300">{user.leagueCode || leagueSettings?.leagueCode || '—'}</span> a fost transmisă administratorului ligii. De îndată ce este aprobată în joc, vei primi automat lotul oficial de 11 jucători și acces deplin!
                </p>
              </div>

              <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 text-left text-xs space-y-2">
                <div className="flex justify-between text-slate-400 text-[11px]">
                  <span>Manager:</span>
                  <span className="font-bold text-white">{user.name}</span>
                </div>
                <div className="flex justify-between text-slate-400 text-[11px]">
                  <span>Club:</span>
                  <span className="font-bold text-white">{user.teamName}</span>
                </div>
                <div className="flex justify-between text-slate-400 text-[11px]">
                  <span>Stare cerere:</span>
                  <span className="font-bold text-amber-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
                    În evaluare de către admin
                  </span>
                </div>
              </div>

              {approvalInfoMessage && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold text-left">
                  {approvalInfoMessage}
                </div>
              )}

              {approvalErrorMessage && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold text-left">
                  {approvalErrorMessage}
                </div>
              )}

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleCheckApproval}
                  disabled={isCheckingApproval}
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-95 transition-all"
                >
                  <RefreshCw className={`w-4 h-4 ${isCheckingApproval ? 'animate-spin' : ''}`} />
                  <span>{isCheckingApproval ? 'Se verifică baza de date...' : 'Verifică Stare Aprobare'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setApprovalInfoMessage(null);
                    setApprovalErrorMessage(null);
                    setLeagueError(null);
                    setLeagueMode('join');
                    setIsChangingLeagueCode(true);
                  }}
                  className="w-full py-2 text-xs text-slate-400 hover:text-white transition-colors"
                >
                  Introdu alt cod de ligă
                </button>
              </div>

              <div className="pt-2 border-t border-slate-800/80 text-center">
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Deconectare / Schimbă contul</span>
                </button>
              </div>
            </div>
          ) : (
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="text-center space-y-1">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-400">
                Pasul 2 din 3: Configurarea Ligii
              </span>
              <h2 className="text-lg font-black text-white">
                Intră într-o Ligă sau Creează Una Nouă
              </h2>
              <p className="text-xs text-slate-400">
                Toate transferurile, clasamentul și licitațiile se desfășoară în interiorul ligii tale.
              </p>
            </div>

            {approvalErrorMessage && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold">
                {approvalErrorMessage}
              </div>
            )}

            {user.leagueStatus === 'pending_approval' && isChangingLeagueCode && (
              <button
                type="button"
                onClick={() => {
                  setIsChangingLeagueCode(false);
                  setLeagueError(null);
                }}
                className="text-xs text-amber-400 hover:text-amber-300 font-semibold transition-colors"
              >
                ← Înapoi la cererea în așteptare
              </button>
            )}

            <div className="flex p-1 bg-slate-950/70 rounded-2xl border border-slate-800 text-xs font-bold">
              <button
                type="button"
                onClick={() => setLeagueMode('create')}
                className={`flex-1 py-2 rounded-xl transition-all ${
                  leagueMode === 'create' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                <PlusCircle className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                Creează Ligă Nouă
              </button>
              <button
                type="button"
                onClick={() => setLeagueMode('join')}
                className={`flex-1 py-2 rounded-xl transition-all ${
                  leagueMode === 'join' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Search className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                Introdu Cod / Link
              </button>
            </div>

            <form onSubmit={handleLeagueSubmit} className="space-y-4">
              {leagueMode === 'create' ? (
                <>
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Nume Virtual Ligă
                    </label>
                    <input
                      type="text"
                      value={virtualLeagueName}
                      onChange={(e) => setVirtualLeagueName(e.target.value)}
                      placeholder="Ex: Liga Prietenilor 2026"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 px-3 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500"
                      required
                    />
                  </div>

                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-300">
                      Buget Inițial de Transferuri per Echipă
                    </span>
                    <span className="text-xs font-mono font-black text-emerald-400">
                      €5.00M (fix)
                    </span>
                  </div>

                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[11px] font-bold text-slate-300">
                        Număr Maxim Jucători de la Același Club
                      </label>
                      <span className="text-xs font-mono font-black text-amber-400">
                        {maxSameClubPlayers} jucători
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {[2, 3, 4, 5].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setMaxSameClubPlayers(num)}
                          className={`py-2 rounded-xl text-xs font-mono font-bold border transition-all ${
                            maxSameClubPlayers === num
                              ? 'bg-amber-500/20 border-amber-500 text-amber-400'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                          }`}
                        >
                          Max {num}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
                    <div className="text-left">
                      <span className="text-[11px] font-bold text-slate-200 block">
                        Intrarea în ligă necesită aprobarea mea
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Când e activat, managerii noi așteaptă acceptul tău înainte de a primi lotul.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={requireApprovalOnJoin}
                      onChange={(e) => setRequireApprovalOnJoin(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500 rounded cursor-pointer shrink-0"
                    />
                  </label>
                </>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-300 block mb-1">
                      Cod Ligă sau Link de Invitație
                    </label>
                    <input
                      type="text"
                      value={joinLeagueCodeInput}
                      onChange={(e) => setJoinLeagueCodeInput(e.target.value)}
                      placeholder="Ex: SUP-A1B2 sau link de invitație"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl py-2.5 px-3 text-xs font-mono text-white placeholder-slate-600 focus:outline-none focus:border-emerald-500 uppercase"
                      required
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Introdu codul ligii (ex: SUP-XXXX) sau lipește linkul primit de la creatorul ligii.
                    </span>
                  </div>
                </div>
              )}

              {leagueError && (
                <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold">
                  {leagueError}
                </div>
              )}

              <button
                type="submit"
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 active:scale-95 transition-all"
              >
                <span>{leagueMode === 'create' ? 'Creează Liga & Mergi la Invitații' : 'Alătură-te Ligii'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="pt-2 border-t border-slate-800/80 text-center">
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800/60 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Deconectare / Schimbă contul</span>
              </button>
            </div>
          </div>
          )
        )}

        {/* ================= STEP 3: INVITE FRIENDS VIA LINK OR CODE ================= */}
        {step === 3 && (
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 text-center">
            <div className="inline-flex p-3 rounded-2xl bg-emerald-500/20 text-emerald-400 mx-auto">
              <Trophy className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-400">
                Pasul 3 din 3: Invitație Prieteni
              </span>
              <h2 className="text-xl font-black text-white">
                Liga Ta Este Gata!
              </h2>
              <p className="text-xs text-slate-400 max-w-xs mx-auto">
                Trimite codul sau linkul de mai jos prietenilor tăi pentru a intra în aceeași ligă și a concura la transferuri.
              </p>
            </div>

            {/* Code Box */}
            <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 flex items-center justify-between">
              <div className="text-left">
                <span className="text-[10px] font-bold text-slate-500 block uppercase">Cod Unic Ligă</span>
                <span className="text-base font-black font-mono text-emerald-400 tracking-wider">
                  {activeLeagueCode}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition-all"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Copiat!' : 'Copiază Cod'}</span>
              </button>
            </div>

            {/* Invite Link Box */}
            <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 flex items-center justify-between gap-2">
              <div className="text-left min-w-0">
                <span className="text-[10px] font-bold text-slate-500 block uppercase">Link de Invitație</span>
                <span className="text-xs font-mono text-slate-300 truncate block">
                  {inviteLink}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="py-1.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-all shrink-0 shadow"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copiat!' : 'Copiază Link'}</span>
              </button>
            </div>

            {/* Continue to Starter Squad Allocation (Step 4) */}
            <button
              type="button"
              onClick={() => {
                onStartReveal?.();
                setStep(4);
              }}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-xl shadow-emerald-500/25 active:scale-95 transition-all mt-4"
            >
              <span>Pasul Următor: Primire Lot de Debut (11 Jucători)</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      <div className="text-center pt-6 text-[11px] text-slate-500">
        SuperManager România &copy; 2025 · Toate datele sunt salvate în baza de date persistentă
      </div>
    </div>
  );
};
