import React, { useState, useRef, useEffect } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import {
  X,
  User,
  Lock,
  Mail,
  Shield,
  LogOut,
  CheckCircle2,
  Apple,
  Globe,
  Sliders,
  KeyRound,
  ArrowRight,
  RefreshCw,
  Camera,
  UserMinus,
} from 'lucide-react';
import { sendPasswordResetLink, removeLeagueMemberServer } from '../../lib/firebase';
import { BETA_FEATURES } from '../../config/betaFlags';

interface AuthAndSettingsModalProps {
  onClose: () => void;
  onOpenCreatorMode?: () => void;
}

export const AuthAndSettingsModal: React.FC<AuthAndSettingsModalProps> = ({
  onClose,
  onOpenCreatorMode,
}) => {
  const {
    user,
    isAuthenticated,
    login,
    loginWithProvider,
    logout,
    isAdmin,
    updateUserProfileNames,
    updateUserAvatar,
    updateUserPassword,
    updateUserEmail,
    leagueSettings,
    leagueMembers,
    updateLeagueSettings,
  } = useFantasy();

  const [activeTab, setActiveTab] = useState<'profile' | 'leagueAdmin' | 'creatorAuth' | 'auth'>('profile');
  const [managerName, setManagerName] = useState(user.name);
  const [teamName, setTeamName] = useState(user.teamName);
  const [profileSaveStatus, setProfileSaveStatus] = useState<{ error?: string; success?: string } | null>(null);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordChangeStatus, setPasswordChangeStatus] = useState<{ error?: string; success?: string } | null>(null);
  const [newEmail, setNewEmail] = useState(user.email || '');
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [emailChangeStatus, setEmailChangeStatus] = useState<{ error?: string; success?: string } | null>(null);
  const [isChangingEmail, setIsChangingEmail] = useState(false);

  // League admin form state (Moved to top settings)
  const [adminLeagueName, setAdminLeagueName] = useState(leagueSettings.leagueName);
  const [adminMaxSquadSize, setAdminMaxSquadSize] = useState(leagueSettings.maxSquadSize || 16);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');

  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Action loading states
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isSavingLeagueSettings, setIsSavingLeagueSettings] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [avatarStatus, setAvatarStatus] = useState<{ error?: string; success?: string } | null>(null);

  // League member removal state
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);
  const [isRemovingMemberId, setIsRemovingMemberId] = useState<string | null>(null);
  const [memberRemoveStatus, setMemberRemoveStatus] = useState<{ error?: string; success?: string } | null>(null);

  useEffect(() => {
    setManagerName(user.name);
  }, [user.name]);

  useEffect(() => {
    setTeamName(user.teamName);
  }, [user.teamName]);

  const resizeImageFileToDataUrl = (file: File, size = 256): Promise<string> => {
    if (!file.type.startsWith('image/')) {
      return Promise.reject(new Error('Selectează o imagine validă din galerie (JPG, PNG, WebP).'));
    }
    if (file.size > 10 * 1024 * 1024) {
      return Promise.reject(new Error('Imaginea este prea mare (maxim 10 MB).'));
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Nu am putut citi fișierul selectat.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Imaginea selectată nu a putut fi procesată.'));
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Browserul nu suportă procesarea imaginii.'));
            return;
          }
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, size, size);
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsUploadingAvatar(true);
    setAvatarStatus(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 256);
      const res = await updateUserAvatar(dataUrl);
      setAvatarStatus(res.success ? { success: res.message } : { error: res.message });
    } catch (err: any) {
      setAvatarStatus({ error: err?.message || 'Eroare la încărcarea pozei de profil.' });
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaveStatus(null);
    const cleanManager = managerName.trim();
    const cleanTeam = teamName.trim();
    if (cleanManager.length < 2 || cleanManager.length > 50) {
      setProfileSaveStatus({ error: 'Numele managerului trebuie să aibă între 2 și 50 de caractere.' });
      return;
    }
    if (cleanTeam.length < 2 || cleanTeam.length > 50) {
      setProfileSaveStatus({ error: 'Numele echipei trebuie să aibă între 2 și 50 de caractere.' });
      return;
    }
    setIsSavingProfile(true);
    try {
      const res = await updateUserProfileNames(cleanManager, cleanTeam);
      if (res.success) {
        setProfileSaveStatus({ success: res.message });
      } else {
        setProfileSaveStatus({ error: res.message });
      }
    } catch (err: any) {
      setProfileSaveStatus({ error: err?.message || 'Eroare la actualizarea profilului.' });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSaveLeagueSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingLeagueSettings(true);
    try {
      await updateLeagueSettings({
        leagueName: adminLeagueName,
        maxSquadSize: adminMaxSquadSize,
      });
      onClose();
    } catch (err) {
      console.error(err);
    } finally {
      setIsSavingLeagueSettings(false);
    }
  };

  const handleConfirmRemoveMember = async (memberId: string, memberName: string) => {
    if (!user.leagueId || isRemovingMemberId) return;
    setIsRemovingMemberId(memberId);
    setMemberRemoveStatus(null);
    try {
      const res = await removeLeagueMemberServer(user.leagueId, memberId);
      setConfirmRemoveMemberId(null);
      setMemberRemoveStatus({
        success: `${memberName} a fost eliminat din ligă (${res.releasedPlayersCount} jucători eliberați).`,
      });
    } catch (err: any) {
      setMemberRemoveStatus({
        error: err?.message || 'Nu am putut elimina managerul din ligă.',
      });
    } finally {
      setIsRemovingMemberId(null);
    }
  };

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailChangeStatus(null);
    if (!newEmail.trim() || !newEmail.includes('@')) {
      setEmailChangeStatus({ error: 'Te rugăm să introduci o adresă de email validă.' });
      return;
    }
    if (!emailChangePassword) {
      setEmailChangeStatus({ error: 'Te rugăm să introduci parola curentă pentru confirmare.' });
      return;
    }
    setIsChangingEmail(true);
    try {
      const res = await updateUserEmail(newEmail.trim(), emailChangePassword);
      if (res.success) {
        setEmailChangeStatus({ success: res.message });
        setEmailChangePassword('');
      } else {
        setEmailChangeStatus({ error: res.message });
      }
    } catch {
      setEmailChangeStatus({ error: 'A apărut o eroare la actualizarea emailului.' });
    } finally {
      setIsChangingEmail(false);
    }
  };


  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordChangeStatus(null);

    if (!oldPassword) {
      setPasswordChangeStatus({ error: 'Te rugăm să introduci parola curentă.' });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordChangeStatus({ error: 'Noua parolă trebuie să conțină cel puțin 8 caractere.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordChangeStatus({ error: 'Parolele noi nu coincid!' });
      return;
    }

    setIsChangingPassword(true);
    try {
      const res = await updateUserPassword(newPassword, oldPassword);
      if (res.success) {
        setPasswordChangeStatus({ success: res.message || 'Parola ta a fost actualizată cu succes!' });
        setOldPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setTimeout(() => {
          setPasswordChangeStatus(null);
          onClose();
        }, 1500);
      } else {
        setPasswordChangeStatus({ error: res.message });
      }
    } catch (err) {
      console.error(err);
      setPasswordChangeStatus({ error: 'A apărut o eroare la actualizarea parolei.' });
    } finally {
      setIsChangingPassword(false);
    }
  };

  const handleForgotModalPassword = async () => {
    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setStatusMessage('Introdu adresa de email în câmpul de mai sus pentru a primi link-ul de resetare.');
      return;
    }
    setStatusMessage('Se transmite link-ul de resetare...');
    const res = await sendPasswordResetLink(cleanEmail);
    setStatusMessage(res.message);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = loginEmail.trim().toLowerCase();
    const cleanPass = loginPass.trim();

    if (!cleanEmail || !cleanPass) {
      setStatusMessage('Te rugăm să completezi emailul și parola.');
      return;
    }

    if (cleanPass.length < 8) {
      setStatusMessage('Parola trebuie să conțină minim 8 caractere.');
      return;
    }

    setIsLoggingIn(true);
    setStatusMessage('Se verifică autentificarea...');
    try {
      const res = await login(cleanEmail, cleanPass);
      if (res.success) {
        setStatusMessage('Autentificat cu succes în contul tău!');
        setTimeout(() => {
          setStatusMessage(null);
          onClose();
        }, 800);
      } else {
        setStatusMessage(res.message || 'Date de conectare incorecte.');
      }
    } catch {
      setStatusMessage('Eroare neașteptată la autentificare.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSocialLogin = async (provider: 'google' | 'apple') => {
    setIsLoggingIn(true);
    setStatusMessage(`Conectare cu ${provider === 'google' ? 'Google' : 'Apple'}...`);
    try {
      const res = await loginWithProvider(provider);
      if (res.success) {
        setStatusMessage('Conectat cu succes!');
        setTimeout(() => {
          setStatusMessage(null);
          onClose();
        }, 1200);
      } else {
        setStatusMessage(res.message || 'Eroare la autentificare.');
      }
    } catch {
      setStatusMessage('Eroare neașteptată.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-3xl p-5 text-slate-100 shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <User className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold text-white">Setări &amp; Administrare</h3>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab pills */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-800 rounded-2xl text-[11px] font-bold overflow-x-auto scrollbar-none">
          <button
            onClick={() => setActiveTab('profile')}
            className={`py-1.5 px-2.5 rounded-xl transition-all shrink-0 ${
              activeTab === 'profile' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
            }`}
          >
            Profil
          </button>

          <button
            onClick={() => setActiveTab('leagueAdmin')}
            className={`py-1.5 px-2.5 rounded-xl transition-all shrink-0 ${
              activeTab === 'leagueAdmin' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
            }`}
          >
            Admin Ligă
          </button>

          {isAdmin && (
            <button
              onClick={() => setActiveTab('creatorAuth')}
              className={`py-1.5 px-2.5 rounded-xl transition-all shrink-0 ${
                activeTab === 'creatorAuth' ? 'bg-indigo-600 text-white shadow' : 'text-indigo-400 hover:text-white'
              }`}
            >
              Creator Hub
            </button>
          )}

          <button
            onClick={() => setActiveTab('auth')}
            className={`py-1.5 px-2.5 rounded-xl transition-all shrink-0 ${
              activeTab === 'auth' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
            }`}
          >
            Cont
          </button>
        </div>

        {statusMessage && (
          <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/50 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {/* TAB 1: PROFILE */}
        {activeTab === 'profile' && (
          <form onSubmit={handleSaveProfile} className="space-y-3.5 text-xs">
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              onChange={handleAvatarFileChange}
              className="hidden"
            />

            <div className="p-3 bg-slate-800/60 rounded-2xl border border-slate-700/60 space-y-2.5">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={isUploadingAvatar}
                  className="relative group shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:opacity-60"
                  title="Schimbă poza de profil din galerie"
                >
                  <img
                    src={user.avatar}
                    alt={user.name}
                    className="w-14 h-14 rounded-full object-cover border-2 border-emerald-400"
                  />
                  <span className="absolute inset-0 rounded-full bg-slate-950/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <Camera className="w-4 h-4 text-white" />
                  </span>
                  {isUploadingAvatar ? (
                    <span className="absolute inset-0 rounded-full bg-slate-950/75 flex items-center justify-center">
                      <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />
                    </span>
                  ) : (
                    <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 border-2 border-slate-900 flex items-center justify-center shadow">
                      <Camera className="w-3 h-3" />
                    </span>
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white">{user.name}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                        user.membership === 'creator'
                          ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30'
                          : user.membership === 'admin'
                          ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                          : user.membership === 'pro'
                          ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                          : 'bg-slate-700/50 text-slate-300 border-slate-600'
                      }`}
                    >
                      Nivel: {user.membership || 'gratuit'}
                    </span>
                  </div>
                  <span className="text-slate-400 block text-[11px] truncate">{user.email}</span>
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={isUploadingAvatar}
                    className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-700/70 hover:bg-slate-700 text-emerald-300 font-semibold text-[11px] border border-slate-600/80 transition-colors disabled:opacity-50"
                  >
                    <Camera className="w-3 h-3" />
                    <span>{isUploadingAvatar ? 'Se încarcă...' : 'Încarcă poză din galerie'}</span>
                  </button>
                </div>
              </div>

              <p className="text-[10px] text-slate-400 italic">
                {user.membership === 'pro'
                  ? '★ Cont PRO activ: Poze reale ale jucătorilor și acces la flux live în timp real.'
                  : user.membership === 'creator'
                  ? '★ Cont Creator: Acces total la Master Database și unelte commissioner.'
                  : user.membership === 'admin'
                  ? '★ Cont Admin: Poți gestiona setările ligii tale și membrii.'
                  : BETA_FEATURES.unlockLivePlayerDetailsForAll
                  ? 'Acces Beta activ: Scoruri și acțiuni live deblocate pentru toți jucătorii.'
                  : 'Cont Gratuit: Avatare gri și puncte afișate la finalul etapei.'}
              </p>

              {avatarStatus?.error && (
                <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[11px] font-semibold">
                  {avatarStatus.error}
                </div>
              )}
              {avatarStatus?.success && (
                <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                  {avatarStatus.success}
                </div>
              )}
            </div>

            <div>
              <label className="text-slate-300 font-semibold block mb-1">Numele Managerului</label>
              <input
                type="text"
                value={managerName}
                onChange={(e) => setManagerName(e.target.value)}
                minLength={2}
                maxLength={50}
                className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-bold"
                required
              />
            </div>

            <div>
              <label className="text-slate-300 font-semibold block mb-1">Numele Echipei Tale Fantasy</label>
              <input
                type="text"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                minLength={2}
                maxLength={50}
                className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-bold"
                required
              />
            </div>

            {profileSaveStatus?.error && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[11px] font-semibold">
                {profileSaveStatus.error}
              </div>
            )}
            {profileSaveStatus?.success && (
              <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                {profileSaveStatus.success}
              </div>
            )}

            <button
              type="submit"
              disabled={isSavingProfile}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSavingProfile && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
              <span>Salvează Profilul</span>
            </button>
          </form>
        )}

        {/* TAB 2: LEAGUE ADMIN SETTINGS (Mutat sus la setări) */}
        {activeTab === 'leagueAdmin' && (
          <div className="space-y-4 text-xs">
            <form onSubmit={handleSaveLeagueSettings} className="space-y-3">
              <div className="border-b border-slate-800 pb-2">
                <span className="text-slate-300 font-bold block">Setări Administrative Ligă</span>
                <p className="text-slate-400 text-[11px]">
                  Gestionează regulile de transfer și parametrii financiari ai ligii tale private.
                </p>
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Numele Ligii</label>
                <input
                  type="text"
                  value={adminLeagueName}
                  onChange={(e) => setAdminLeagueName(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-bold"
                  required
                />
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Număr Maxim Jucători în Lot</label>
                <input
                  type="number"
                  min="11"
                  max="25"
                  value={adminMaxSquadSize}
                  onChange={(e) => setAdminMaxSquadSize(Number(e.target.value))}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-mono font-bold"
                  required
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  Standard regulament: 16 jucători (minim 11, minim 1 portar).
                </span>
              </div>

              <button
                type="submit"
                disabled={isSavingLeagueSettings}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-all shadow-md mt-2 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSavingLeagueSettings && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
                <span>Salvează Setările Ligii</span>
              </button>
            </form>

            {(leagueSettings.creatorId === user.id || isAdmin) && user.leagueId && (
              <div className="pt-3 border-t border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-bold">
                    Membri Ligă ({leagueMembers.length})
                  </span>
                </div>

                {memberRemoveStatus?.error && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[11px] font-semibold">
                    {memberRemoveStatus.error}
                  </div>
                )}
                {memberRemoveStatus?.success && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
                    {memberRemoveStatus.success}
                  </div>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                  {leagueMembers.map((m) => {
                    const isMemberCreator = m.id === leagueSettings.creatorId;
                    const canRemove = m.id !== user.id && !isMemberCreator;
                    const isConfirming = confirmRemoveMemberId === m.id;
                    const isRemovingThis = isRemovingMemberId === m.id;

                    return (
                      <div
                        key={m.id}
                        className="p-2.5 rounded-2xl bg-slate-800/50 border border-slate-800 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <img
                              src={
                                m.avatar ||
                                `https://ui-avatars.com/api/?name=${encodeURIComponent(m.name || 'M')}&background=1e293b&color=ffffff`
                              }
                              alt={m.name}
                              className="w-8 h-8 rounded-full object-cover bg-slate-700 border border-slate-700 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-white font-bold truncate">
                                  {m.teamName || m.name}
                                </span>
                                {isMemberCreator && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-extrabold uppercase shrink-0">
                                    Creator
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-400 truncate">{m.name}</p>
                            </div>
                          </div>

                          {canRemove && !isConfirming && (
                            <button
                              type="button"
                              onClick={() => {
                                setMemberRemoveStatus(null);
                                setConfirmRemoveMemberId(m.id);
                              }}
                              disabled={Boolean(isRemovingMemberId)}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/30 hover:bg-rose-500/20 font-bold text-[11px] flex items-center gap-1 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              <span>Elimină</span>
                            </button>
                          )}
                        </div>

                        {canRemove && isConfirming && (
                          <div className="pt-2 border-t border-slate-700/70 space-y-2">
                            <p className="text-[11px] text-rose-200 leading-snug">
                              Elimini pe <span className="font-bold text-white">{m.name}</span> din ligă? Jucătorii lui devin liberi, contul rămâne activ.
                            </p>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveMemberId(null)}
                                disabled={isRemovingThis}
                                className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 font-bold text-[11px] transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Anulează
                              </button>
                              <button
                                type="button"
                                onClick={() => handleConfirmRemoveMember(m.id, m.name)}
                                disabled={isRemovingThis}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {isRemovingThis && <RefreshCw className="w-3 h-3 animate-spin" />}
                                <span>Confirmă</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: CREATOR HUB ACCESS (Securizat exclusiv prin document admins/{uid} în Firestore) */}
        {activeTab === 'creatorAuth' && isAdmin && (
          <div className="space-y-3.5 text-xs">
            <div className="p-3 bg-indigo-950/40 border border-indigo-700/60 rounded-2xl space-y-1.5">
              <span className="text-indigo-300 font-bold flex items-center gap-1.5 text-sm">
                <Shield className="w-4 h-4 text-indigo-400" />
                Acces Panou Commissioner &amp; Creator
              </span>
              <p className="text-slate-300 text-[11px] leading-relaxed">
                Ești autentificat cu rol de administrator confirmat în Firestore (<span className="font-mono text-indigo-300">admins/{user.id}</span>). Ai acces deplin la panoul Creator OS, actualizarea cotelor și gestionarea bazei de date.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                if (onOpenCreatorMode) {
                  onOpenCreatorMode();
                }
                onClose();
              }}
              className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/30 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Deschide Creator OS Dashboard</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* TAB 4: ACCOUNT (EMAIL, PASSWORD & LOGOUT WHEN AUTHENTICATED; LOGIN OTHERWISE) */}
        {activeTab === 'auth' && (
          isAuthenticated ? (
            <div className="space-y-4 text-xs">
              {/* Change Email */}
              {BETA_FEATURES.emailChangeEnabled ? (
                <form onSubmit={handleChangeEmail} className="space-y-2.5 p-3 bg-slate-800/40 border border-slate-800 rounded-2xl">
                  <span className="text-slate-200 font-bold flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Schimbă Adresa de Email</span>
                  </span>

                  {emailChangeStatus?.error && (
                    <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 font-semibold">
                      {emailChangeStatus.error}
                    </div>
                  )}
                  {emailChangeStatus?.success && (
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-semibold">
                      {emailChangeStatus.success}
                    </div>
                  )}

                  <div>
                    <label className="text-slate-300 font-semibold block mb-1">Noua Adresă Email</label>
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="email@exemplu.ro"
                      className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-slate-300 font-semibold block mb-1">Parola Curentă</label>
                    <input
                      type="password"
                      value={emailChangePassword}
                      onChange={(e) => setEmailChangePassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isChangingEmail}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isChangingEmail && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
                    <span>Actualizează Emailul</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-1.5 p-3 bg-slate-800/40 border border-slate-800 rounded-2xl">
                  <span className="text-slate-200 font-bold flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Adresă de Email Cont</span>
                  </span>
                  <div className="p-2.5 bg-slate-900/70 border border-slate-800 rounded-xl text-slate-200 font-mono text-xs truncate">
                    {user.email || '—'}
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Adresa de email a contului este blocată pe durata versiunii Beta.
                  </p>
                </div>
              )}

              {/* Change Password */}
              <form onSubmit={handleChangePassword} className="space-y-2.5 p-3 bg-slate-800/40 border border-slate-800 rounded-2xl">
                <span className="text-slate-200 font-bold flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Schimbă Parola</span>
                </span>

                {passwordChangeStatus?.error && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 font-semibold">
                    {passwordChangeStatus.error}
                  </div>
                )}
                {passwordChangeStatus?.success && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-semibold">
                    {passwordChangeStatus.success}
                  </div>
                )}

                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Parola Curentă</label>
                  <input
                    type="password"
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                    required
                  />
                </div>

                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Noua Parolă (minim 8 caractere)</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minim 8 caractere"
                    className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                    required
                  />
                </div>

                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Confirmă Noua Parolă</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Reintroduce noua parolă"
                    className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={isChangingPassword}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isChangingPassword && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
                  <span>Actualizează Parola</span>
                </button>
              </form>

              {/* Logout */}
              <div className="pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={logout}
                  className="w-full py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 hover:text-rose-300 font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Deconectare Cont</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="text-slate-400">
                Conectează-te pentru a sincroniza lotul și clasamentele pe toate dispozitivele tale iOS și desktop.
              </p>

              <div className="space-y-2">
                {BETA_FEATURES.appleSignInEnabled && (
                  <button
                    type="button"
                    disabled={isLoggingIn}
                    onClick={() => handleSocialLogin('apple')}
                    className="w-full py-2.5 px-4 rounded-xl bg-white text-slate-950 font-bold flex items-center justify-center gap-2 hover:bg-slate-100 transition-colors shadow-sm disabled:opacity-50"
                  >
                    <Apple className="w-4 h-4 fill-current" />
                    <span>Continuă cu Apple ID</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isLoggingIn}
                  onClick={() => handleSocialLogin('google')}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 text-white border border-slate-700 font-bold flex items-center justify-center gap-2 hover:bg-slate-700 transition-colors disabled:opacity-50"
                >
                  <Globe className="w-4 h-4 text-rose-400" />
                  <span>Continuă cu Google</span>
                </button>
              </div>

              <div className="relative my-3 text-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-800"></div>
                </div>
                <span className="relative bg-slate-900 px-2 text-[10px] text-slate-500 uppercase">
                  sau autentificare email
                </span>
              </div>

              <form onSubmit={handleLoginSubmit} className="space-y-2.5">
                <input
                  type="email"
                  placeholder="Adresă email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                  required
                />
                <input
                  type="password"
                  placeholder="Parolă (minim 8 caractere)"
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                  required
                />

                <div className="flex justify-end pt-0.5">
                  <button
                    type="button"
                    onClick={handleForgotModalPassword}
                    className="text-[11px] text-slate-400 hover:text-emerald-400 transition-colors font-medium"
                  >
                    Ai uitat parola?
                  </button>
                </div>

                {statusMessage && (
                  <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 text-xs">
                    {statusMessage}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoggingIn}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isLoggingIn && <RefreshCw className="w-4 h-4 animate-spin text-current" />}
                  <span>Intră în Cont</span>
                </button>
              </form>
            </div>
          )
        )}
      </div>
    </div>
  );
};
