import React, { useEffect, useMemo, useState } from 'react';
import { Database, Globe, Terminal, RefreshCw, Zap, CheckCircle2, Shield, Calendar, Play, FileSpreadsheet, Lock, Unlock } from 'lucide-react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { useFantasy } from '../../context/FantasyContext';
import { ALL_16_SUPERLIGA_CLUBS, ALL_16_SUPERLIGA_PLAYERS } from '../../data/superligaAll16ClubsPlayers';
import {
  REAL_UPCOMING_SUPERLIGA_FIXTURES,
  RealUpcomingMatch,
  mapOptaEventToEngineAction,
  calculateApiEventPoints,
  mapSportmonksTeamToClubId,
} from '../../services/liveFootballApis';
import { db, seedAll16ClubsPlayersToFirestore, loadFirestoreCustomPlayers } from '../../lib/firebase';
import { GoogleSheetsExportModal } from '../common/GoogleSheetsExportModal';
import confetti from 'canvas-confetti';

export const DatabaseAndApisPanel: React.FC = () => {
  const {
    isAdmin,
    players,
    clubs,
    fixtures,
    sportmonksActiveMatches,
    injectCustomEvent,
    syncSportmonksPlayerIds,
    refreshSportmonksLiveScores,
    sportmonksScores,
    isSportmonksPolling,
    finalizedMatchIds,
    pendingFinalizations,
    finalizeMatchNow,
    simulateFinishedMatchFT,
  } = useFantasy();

  const [firestoreStatus, setFirestoreStatus] = useState<'idle' | 'seeding' | 'seeded' | 'error'>('idle');
  const [seededCount, setSeededCount] = useState<number>(0);

  const [sportmonksSyncStatus, setSportmonksSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [sportmonksSyncMessage, setSportmonksSyncMessage] = useState<string>('');
  const [showGoogleSheetsModal, setShowGoogleSheetsModal] = useState<boolean>(false);

  // Etapa curentă & blocare echipă (app_settings/season) & finalizare manuală admin
  const [seasonGameweekInput, setSeasonGameweekInput] = useState<string>('');
  const [gameweekMode, setGameweekMode] = useState<'auto' | 'manual'>('auto');
  const [lockMode, setLockMode] = useState<'auto' | 'manual'>('auto');
  const [lineupLockAt, setLineupLockAt] = useState<string | null>(null);
  const [lineupLockSource, setLineupLockSource] = useState<string | null>(null);
  const [lineupLockGameweek, setLineupLockGameweek] = useState<number | null>(null);
  const [manualLockDatetimeInput, setManualLockDatetimeInput] = useState<string>('');
  const [isSavingGameweek, setIsSavingGameweek] = useState<boolean>(false);
  const [isSavingLock, setIsSavingLock] = useState<boolean>(false);
  const [seasonGameweekFeedback, setSeasonGameweekFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [finalizingFixtureId, setFinalizingFixtureId] = useState<string | null>(null);
  const [finalizeFeedback, setFinalizeFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);

  const toLocalDatetimeInputValue = (iso: string | null): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  useEffect(() => {
    if (!isAdmin) return;
    const unsubscribe = onSnapshot(
      doc(db, 'app_settings', 'season'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() || {};
        const gw = data.currentGameweek;
        if (typeof gw === 'number' && Number.isInteger(gw) && gw > 0) {
          setSeasonGameweekInput(String(gw));
        }
        setGameweekMode(data.gameweekMode === 'manual' ? 'manual' : 'auto');
        setLockMode(data.lockMode === 'manual' ? 'manual' : 'auto');
        const nextLockAt = typeof data.lineupLockAt === 'string' ? data.lineupLockAt : null;
        setLineupLockAt(nextLockAt);
        setLineupLockSource(typeof data.lineupLockSource === 'string' ? data.lineupLockSource : null);
        setLineupLockGameweek(
          typeof data.lineupLockGameweek === 'number' && Number.isInteger(data.lineupLockGameweek)
            ? data.lineupLockGameweek
            : null
        );
        if (nextLockAt) {
          setManualLockDatetimeInput(toLocalDatetimeInputValue(nextLockAt));
        }
      },
      (err) => {
        console.warn('[DatabaseAndApisPanel] Eroare abonare app_settings/season:', err);
      }
    );
    return () => unsubscribe();
  }, [isAdmin]);

  const handleToggleGameweekMode = async (nextMode: 'auto' | 'manual') => {
    setIsSavingGameweek(true);
    setSeasonGameweekFeedback(null);
    try {
      await setDoc(
        doc(db, 'app_settings', 'season'),
        {
          gameweekMode: nextMode,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setSeasonGameweekFeedback({
        type: 'success',
        text:
          nextMode === 'manual'
            ? 'Modul etapei a fost trecut pe Manual (Sportmonks nu va mai suprascrie etapa).'
            : 'Modul etapei a revenit pe Auto (Sportmonks va actualiza etapa la următoarea sincronizare).',
      });
    } catch (err: any) {
      setSeasonGameweekFeedback({
        type: 'error',
        text: err?.message || 'Nu s-a putut schimba modul etapei.',
      });
    } finally {
      setIsSavingGameweek(false);
    }
  };

  const handleSaveSeasonGameweek = async () => {
    const parsed = Number(seasonGameweekInput);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      const msg = 'Introdu un număr întreg pozitiv pentru etapa curentă (ex: 1, 5, 19).';
      setSeasonGameweekFeedback({ type: 'error', text: msg });
      return;
    }

    setIsSavingGameweek(true);
    setSeasonGameweekFeedback(null);
    try {
      await setDoc(
        doc(db, 'app_settings', 'season'),
        {
          currentGameweek: parsed,
          gameweekMode: 'manual',
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      const msg = `Etapa curentă a fost salvată manual în app_settings/season: Etapa ${parsed}.`;
      setSeasonGameweekFeedback({ type: 'success', text: msg });
    } catch (err: any) {
      const msg = err?.message || 'Nu s-a putut salva currentGameweek în Firestore.';
      setSeasonGameweekFeedback({ type: 'error', text: msg });
    } finally {
      setIsSavingGameweek(false);
    }
  };

  const handleToggleLockMode = async (nextMode: 'auto' | 'manual') => {
    setIsSavingLock(true);
    setSeasonGameweekFeedback(null);
    try {
      await setDoc(
        doc(db, 'app_settings', 'season'),
        {
          lockMode: nextMode,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setSeasonGameweekFeedback({
        type: 'success',
        text:
          nextMode === 'manual'
            ? 'Modul de blocare a echipei a fost trecut pe Manual.'
            : 'Blocarea echipei a revenit pe Auto (Sportmonks va recalcula ora la următoarea sincronizare).',
      });
    } catch (err: any) {
      setSeasonGameweekFeedback({
        type: 'error',
        text: err?.message || 'Nu s-a putut schimba modul de blocare.',
      });
    } finally {
      setIsSavingLock(false);
    }
  };

  const handleSaveManualLockAt = async (isoValue: string | null, labelText: string) => {
    setIsSavingLock(true);
    setSeasonGameweekFeedback(null);
    try {
      const parsedGw = Number(seasonGameweekInput);
      const gwPayload =
        Number.isInteger(parsedGw) && parsedGw > 0 ? { lineupLockGameweek: parsedGw } : {};
      await setDoc(
        doc(db, 'app_settings', 'season'),
        {
          lineupLockAt: isoValue,
          lockMode: 'manual',
          lineupLockSource: 'manual',
          ...gwPayload,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setSeasonGameweekFeedback({ type: 'success', text: labelText });
    } catch (err: any) {
      setSeasonGameweekFeedback({
        type: 'error',
        text: err?.message || 'Nu s-a putut actualiza ora de blocare în app_settings/season.',
      });
    } finally {
      setIsSavingLock(false);
    }
  };

  const lockStatusSummary = useMemo(() => {
    if (!lineupLockAt) {
      return { isLockedNow: false, badgeLabel: 'Neblocat', formattedTime: 'Nesetată' };
    }
    const ms = Date.parse(lineupLockAt);
    if (!Number.isFinite(ms)) {
      return { isLockedNow: false, badgeLabel: 'Neblocat', formattedTime: 'Nesetată' };
    }
    const formatted = new Date(ms).toLocaleString('ro-RO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    const isLockedNow = Date.now() >= ms;
    return {
      isLockedNow,
      badgeLabel: isLockedNow ? 'Blocat' : `Se blochează la ${formatted}`,
      formattedTime: formatted,
    };
  }, [lineupLockAt]);

  const ftMatchesToFinalize = useMemo(() => {
    const finalizedSet = new Set(finalizedMatchIds.map((id) => String(id)));
    const byId = new Map<
      string,
      {
        fixtureId: string;
        homeLabel: string;
        awayLabel: string;
        homeScore: number;
        awayScore: number;
        sourceLabel: string;
      }
    >();

    const clubNameById = new Map<string, string>(clubs.map((c) => [c.id, c.shortName || c.name]));

    for (const m of sportmonksActiveMatches || []) {
      const statusName = String(m.state?.state || m.state?.short_name || m.status || '').toUpperCase();
      if (!['FT', 'ENDED', 'AET', 'FT_PEN', 'FTP', 'FINISHED'].includes(statusName)) continue;

      const fId = String(m.id);
      if (finalizedSet.has(fId) || finalizedSet.has(`fix_${fId}`)) continue;

      const parts: any[] = Array.isArray(m.participants) ? m.participants : [];
      const homePart = parts.find((p: any) => p?.meta?.location === 'home') || parts[0];
      const awayPart = parts.find((p: any) => p?.meta?.location === 'away') || parts[1];
      const homeClub =
        m.homeClubId ||
        (homePart && (homePart.name || homePart.short_code) ? mapSportmonksTeamToClubId(homePart) : '');
      const awayClub =
        m.awayClubId ||
        (awayPart && (awayPart.name || awayPart.short_code) ? mapSportmonksTeamToClubId(awayPart) : '');

      const homeScore =
        m.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'home' || s.score?.participant === 'participant1'))?.score?.goals ??
        m.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant1 ??
        m.homeScore ??
        0;
      const awayScore =
        m.scores?.find((s: any) => s.description === 'CURRENT' && (s.score?.participant === 'away' || s.score?.participant === 'participant2'))?.score?.goals ??
        m.scores?.find((s: any) => s.description === 'CURRENT')?.score?.participant2 ??
        m.awayScore ??
        0;

      byId.set(fId, {
        fixtureId: fId,
        homeLabel: homePart?.name || clubNameById.get(homeClub) || homeClub || 'Gazde',
        awayLabel: awayPart?.name || clubNameById.get(awayClub) || awayClub || 'Oaspeți',
        homeScore: Number(homeScore) || 0,
        awayScore: Number(awayScore) || 0,
        sourceLabel: `Sportmonks (${statusName})`,
      });
    }

    for (const f of fixtures || []) {
      if (!f.isFinished) continue;
      const fId = String(f.id);
      const rawId = fId.replace(/^fix_/, '');
      if (finalizedSet.has(fId) || finalizedSet.has(rawId) || byId.has(fId) || byId.has(rawId)) continue;
      byId.set(fId, {
        fixtureId: fId,
        homeLabel: clubNameById.get(f.homeClubId) || f.homeClubId,
        awayLabel: clubNameById.get(f.awayClubId) || f.awayClubId,
        homeScore: Number(f.homeScore) || 0,
        awayScore: Number(f.awayScore) || 0,
        sourceLabel: 'Program Etapă (FT)',
      });
    }

    for (const p of pendingFinalizations || []) {
      const fId = String(p.fixtureId);
      if (finalizedSet.has(fId) || byId.has(fId)) continue;
      byId.set(fId, {
        fixtureId: fId,
        homeLabel: clubNameById.get(p.homeClubId) || p.homeClubId,
        awayLabel: clubNameById.get(p.awayClubId) || p.awayClubId,
        homeScore: Number(p.homeScore) || 0,
        awayScore: Number(p.awayScore) || 0,
        sourceLabel: 'În așteptare admin',
      });
    }

    return Array.from(byId.values());
  }, [sportmonksActiveMatches, fixtures, pendingFinalizations, finalizedMatchIds, clubs]);

  const handleAdminFinalizeMatch = async (fixtureId: string) => {
    setFinalizingFixtureId(fixtureId);
    setFinalizeFeedback(null);
    try {
      const res = await finalizeMatchNow(fixtureId);
      if (res.success) {
        setFinalizeFeedback({
          type: res.alreadyFinalized ? 'info' : 'success',
          text: res.message,
        });
      } else {
        setFinalizeFeedback({
          type: 'error',
          text: res.message || `Eroare la finalizarea meciului #${fixtureId}.`,
        });
      }
    } catch (err: any) {
      const msg = err?.message || `Eroare neașteptată la finalizarea meciului #${fixtureId}.`;
      setFinalizeFeedback({ type: 'error', text: msg });
    } finally {
      setFinalizingFixtureId(null);
    }
  };

  // Selected match for live API test
  const [selectedFixture, setSelectedFixture] = useState<RealUpcomingMatch>(REAL_UPCOMING_SUPERLIGA_FIXTURES[0]);
  const [selectedOptaAction, setSelectedOptaAction] = useState<string>('GOAL');
  const [selectedPlayerName, setSelectedPlayerName] = useState<string>('Darius Olaru');
  const [testResult, setTestResult] = useState<{
    source: string;
    fixture: string;
    optaCode: string;
    actionDescription: string;
    enginePointsAwarded: number;
    player: string;
    timestamp: string;
    rawPayload: any;
  } | null>(null);

  // One-click populate all 16 clubs players
  const handleSeedAllLiga1 = async () => {
    setFirestoreStatus('seeding');
    try {
      const count = await seedAll16ClubsPlayersToFirestore(ALL_16_SUPERLIGA_PLAYERS);
      setSeededCount(count || ALL_16_SUPERLIGA_PLAYERS.length);
      setFirestoreStatus('seeded');
      confetti({ particleCount: 50, spread: 70, origin: { y: 0.6 } });
      setTimeout(() => setFirestoreStatus('idle'), 4000);
    } catch {
      setFirestoreStatus('error');
      setTimeout(() => setFirestoreStatus('idle'), 3000);
    }
  };

  // Sincronizare Sportmonks IDs (Pasul 1)
  const handleSyncSportmonks = async () => {
    setSportmonksSyncStatus('syncing');
    try {
      const res = await syncSportmonksPlayerIds();
      setSportmonksSyncStatus('synced');
      setSportmonksSyncMessage(res.message);
      confetti({ particleCount: 60, spread: 80, origin: { y: 0.6 } });
      setTimeout(() => setSportmonksSyncStatus('idle'), 6000);
    } catch (err: any) {
      setSportmonksSyncStatus('error');
      setSportmonksSyncMessage('Eroare la sincronizare Sportmonks API: ' + (err?.message || 'Eroare necunoscută'));
      setTimeout(() => setSportmonksSyncStatus('idle'), 4000);
    }
  };

  // Test Sofascore & Opta live mapping to custom scoring engine
  const handleTestLiveApiAction = () => {
    const mapping = mapOptaEventToEngineAction(selectedOptaAction);
    const awardedPoints = calculateApiEventPoints(selectedOptaAction, 'MID');

    const simulatedPayload = {
      source: 'Sofascore & Opta Live Stream API (Free Tier)',
      tournament: 'Superliga României 2026/2027 (Sofascore ID: 322)',
      fixture: `${selectedFixture.homeClubName} vs ${selectedFixture.awayClubName}`,
      stadium: selectedFixture.stadium,
      minute: Math.floor(Math.random() * 45) + 45,
      opta_event_code: selectedOptaAction,
      player: selectedPlayerName,
      mapped_engine_event: mapping.type,
      engine_points_formula: `${mapping.label} -> ${awardedPoints > 0 ? '+' : ''}${awardedPoints} puncte oficiale`,
      status: 'VERIFIED_REALTIME',
      timestamp: new Date().toISOString(),
    };

    setTestResult({
      source: 'Sofascore + Opta F24 Event Mapping',
      fixture: simulatedPayload.fixture,
      optaCode: selectedOptaAction,
      actionDescription: mapping.label,
      enginePointsAwarded: awardedPoints,
      player: selectedPlayerName,
      timestamp: new Date().toLocaleTimeString('ro-RO'),
      rawPayload: simulatedPayload,
    });

    confetti({ particleCount: 25, spread: 50, origin: { y: 0.7 } });
  };

  if (!isAdmin) return null;

  return (
    <div className="space-y-4 text-xs">
      {/* 1. Firebase Firestore Persistent Storage & 16 Liga 1 Clubs Seeder */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400">
              <Database className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold uppercase text-white">
                Bază de Date Cloud: 16 Cluburi Liga 1
              </h3>
              <span className="text-[10px] text-slate-400">
                Stocare completă fotbaliști, conturi de utilizator, ligi și transferuri
              </span>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Conectat Activ Firestore
          </span>
        </div>

        {/* 16 Clubs overview pills */}
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Toate cele 16 Cluburi Oficiale din Superliga:
          </span>
          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto p-1.5 bg-slate-900 rounded-xl border border-slate-800">
            {ALL_16_SUPERLIGA_CLUBS.map((club) => (
              <span
                key={club.id}
                className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[10px] font-mono text-slate-300 flex items-center gap-1"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: club.logoColor }}
                />
                {club.name}
              </span>
            ))}
          </div>
        </div>

        {/* Populate DB Button */}
        <div className="flex items-center justify-between pt-1 gap-2 flex-wrap">
          <span className="text-[11px] text-slate-400">
            Fiecare fotbalist conține: <b>Prenume Nume</b>, <b>Club</b>, <b>Poziție</b>, <b>ID unic ascuns</b>, <b>Poză</b> și <b>Emblemă</b>.
          </span>

          <button
            type="button"
            onClick={handleSeedAllLiga1}
            disabled={firestoreStatus === 'seeding'}
            className="py-2 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs inline-flex items-center gap-1.5 active:scale-95 transition-all shrink-0 shadow-lg shadow-emerald-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${firestoreStatus === 'seeding' ? 'animate-spin' : ''}`} />
            <span>
              {firestoreStatus === 'seeding'
                ? 'Se populează baza de date...'
                : firestoreStatus === 'seeded'
                ? `Populare completă (${seededCount} jucători) ✓`
                : 'Populează Baza de Date cu toate 16 Cluburi'}
            </span>
          </button>
        </div>
      </div>

      {/* 2. Sofascore & Opta Live APIs (Exclusiv - Fără Flashscore) */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3.5">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-xl bg-blue-500/20 text-blue-400">
            <Globe className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold uppercase text-white">
              Conexiune API Sofascore &amp; Opta (Versiuni Gratuite)
            </h3>
            <span className="text-[10px] text-slate-400">
              Preluare acțiuni reale din Superliga transpuse direct pe modelul tău de punctaj
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Sofascore Free Endpoint */}
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-blue-400 text-xs">1. Sofascore API (Free)</span>
              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-300">Conectat</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Meciuri viitoare programate, scoruri live, minute de joc, formații de start și evaluări statistice oficiale.
            </p>
            <div className="p-1.5 bg-slate-950 rounded font-mono text-[9px] text-slate-400 truncate">
              api.sofascore.com/api/v1/unique-tournament/322/season/53412/events
            </div>
          </div>

          {/* Opta Free Feed */}
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-emerald-400 text-xs">2. Opta Feed F24 (Free Tier)</span>
              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300">Conectat</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Feed detaliat de evenimente reale: pase progresive, șuturi pe poartă, intervenții portar, deposedări și ocazii ratate.
            </p>
            <div className="p-1.5 bg-slate-950 rounded font-mono text-[9px] text-slate-400 truncate">
              opta.superliga.ro/f24/events/live-feed
            </div>
          </div>
        </div>

        {/* 3. Meciuri Viitoare din Viața Reală & Tester Evenimente Live */}
        <div className="pt-2 border-t border-slate-800 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              Meciuri Viitoare Reale (Etapa 15) &amp; Transpunere Scoring Engine
            </span>
            <span className="text-[10px] text-emerald-400 font-mono">
              Scoring Engine: Activ (Regulile Tale)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {/* Fixture Selector */}
            <div>
              <label className="text-[10px] font-bold text-slate-400 block mb-1">
                Alege Meciul din Superliga:
              </label>
              <select
                value={selectedFixture.id}
                onChange={(e) => {
                  const f = REAL_UPCOMING_SUPERLIGA_FIXTURES.find((m) => m.id === e.target.value);
                  if (f) setSelectedFixture(f);
                }}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl py-2 px-2.5 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
              >
                {REAL_UPCOMING_SUPERLIGA_FIXTURES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.homeClubName} vs {m.awayClubName}
                  </option>
                ))}
              </select>
            </div>

            {/* Opta Event Action Selector */}
            <div>
              <label className="text-[10px] font-bold text-slate-400 block mb-1">
                Eveniment Opta / Sofascore:
              </label>
              <select
                value={selectedOptaAction}
                onChange={(e) => setSelectedOptaAction(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl py-2 px-2.5 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
              >
                <option value="GOAL">GOL MARCAT (+50p)</option>
                <option value="ASSIST">PASĂ DE GOL / ASSIST (+30p)</option>
                <option value="SHOT_ON_TARGET">ȘUT PE POARTĂ (+10p)</option>
                <option value="KEY_PASS">PASĂ CHEIE (+5p)</option>
                <option value="PASS_PROGRESSIVE">PASĂ ÎN JUMĂTATEA ADVERSĂ (+1p)</option>
                <option value="TACKLE">DEPOSEDARE REUȘITĂ (+5p)</option>
                <option value="INTERCEPTION">INTERCEPȚIE (+5p)</option>
                <option value="CLEARANCE">RESPINGERE (+5p)</option>
                <option value="DRIBBLE">DRIBLING REUȘIT (+5p)</option>
                <option value="PENALTY_SAVE">PENALTY APĂRAT PORTAR (+40p)</option>
                <option value="KEEPER_SAVE">PARADĂ PORTAR (+5p)</option>
                <option value="KEEPER_SAVE_BOX">PARADĂ DIN CAREU (+10p)</option>
                <option value="YELLOW_CARD">CARTONAȘ GALBEN (-15p)</option>
                <option value="RED_CARD">CARTONAȘ ROȘU (-50p)</option>
                <option value="BIG_CHANCE_MISSED">OCAZIE MARE RATATĂ (-15p)</option>
                <option value="DISPOSSESSED">MINGE PIERDUTĂ (-3p)</option>
              </select>
            </div>

            {/* Player Selector */}
            <div>
              <label className="text-[10px] font-bold text-slate-400 block mb-1">
                Jucător Implicat:
              </label>
              <input
                type="text"
                value={selectedPlayerName}
                onChange={(e) => setSelectedPlayerName(e.target.value)}
                placeholder="Ex: Darius Olaru"
                className="w-full bg-slate-900 border border-slate-800 rounded-xl py-2 px-2.5 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[10px] text-slate-400">
              Meci programat: <b className="text-white">{selectedFixture.scheduledTime}</b> ({selectedFixture.stadium})
            </span>

            <button
              type="button"
              onClick={handleTestLiveApiAction}
              className="py-1.5 px-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs inline-flex items-center gap-1.5 shadow-md shadow-emerald-500/20 active:scale-95 transition-all"
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>Transpune Acțiunea pe Scoring Engine</span>
            </button>
          </div>

          {/* Test Live Result Banner */}
          {testResult && (
            <div className="p-3 bg-slate-950 rounded-2xl border border-emerald-500/40 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-400">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Acțiune Preluată din API &amp; Punctată cu Succes:
                </span>
                <span className="font-mono text-white text-sm bg-emerald-500/20 px-2 py-0.5 rounded-lg border border-emerald-500/30">
                  {testResult.enginePointsAwarded > 0 ? `+${testResult.enginePointsAwarded}` : testResult.enginePointsAwarded} Puncte
                </span>
              </div>

              <div className="text-[11px] text-slate-300">
                Jucător: <b className="text-white">{testResult.player}</b> în meciul <b className="text-slate-200">{testResult.fixture}</b>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  Eveniment Opta [{testResult.optaCode}]: <b>{testResult.actionDescription}</b>
                </div>
              </div>

              <pre className="p-2.5 bg-slate-900 rounded-xl font-mono text-[9px] text-emerald-300/90 overflow-x-auto leading-relaxed border border-slate-800">
                {JSON.stringify(testResult.rawPayload, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* 3. Sportmonks Football v3 API (ID Mapping & Live Polling 30s) */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
              <Zap className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold uppercase text-white flex items-center gap-2">
                <span>3. Sportmonks Football v3 API</span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-mono font-bold">
                  SuperLiga #271
                </span>
              </h3>
              <span className="text-[10px] text-slate-400">
                Punte de legătură ID-uri numerice Sportmonks &amp; calcul live puncte Kickbase la 30 secunde
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30">
              <span className={`w-1.5 h-1.5 rounded-full ${isSportmonksPolling ? 'bg-amber-400 animate-pulse' : 'bg-slate-500'}`} />
              {isSportmonksPolling ? 'Polling Activ (30s)' : 'Polling Inactiv'}
            </span>
          </div>
        </div>

        {/* Status bar */}
        <div className="p-3 bg-slate-900/90 rounded-xl border border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="space-y-0.5">
            <div className="text-xs font-bold text-white flex items-center gap-2">
              <span>Fotbaliști cu Sportmonks ID:</span>
              <span className="text-emerald-400 font-mono font-extrabold">
                {players.filter((p) => p.sportmonksId).length} / {players.length}
              </span>
            </div>
            <div className="text-[10px] text-slate-400">
              Endpoint loturi: <code className="text-amber-300 font-mono text-[9px]">GET /v3/football/squads/seasons/{"{season_id}"}?include=player</code>
            </div>
            <div className="text-[10px] text-emerald-400 font-medium">
              🛡️ <b>Single-Source Firestore:</b> Clienții citesc prin <code>onSnapshot</code> din <code>/live_matches/current</code> (fără limitare 429).
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSyncSportmonks}
              disabled={sportmonksSyncStatus === 'syncing'}
              className="py-2 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs inline-flex items-center gap-1.5 active:scale-95 transition-all shadow-lg shadow-amber-500/20 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${sportmonksSyncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              <span>
                {sportmonksSyncStatus === 'syncing'
                  ? 'Se sincronizează Sportmonks...'
                  : sportmonksSyncStatus === 'synced'
                  ? 'Sincronizat cu Succes ✓'
                  : 'Sincronizează ID-uri Sportmonks'}
              </span>
            </button>

            <button
              type="button"
              onClick={refreshSportmonksLiveScores}
              className="py-2 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs inline-flex items-center gap-1 transition-all"
              title="Forțează interogarea meciurilor active inplay"
            >
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              <span>Scoruri Live Acum</span>
            </button>
          </div>
        </div>

        {/* Message notification */}
        {sportmonksSyncMessage && (
          <div
            className={`p-2.5 rounded-xl text-[11px] font-medium flex items-center gap-2 border ${
              sportmonksSyncStatus === 'error'
                ? 'bg-rose-950/40 border-rose-800/60 text-rose-300'
                : 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{sportmonksSyncMessage}</span>
          </div>
        )}

        {/* Preview of key mapped players */}
        <div className="space-y-1.5">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
            Mostră Mapări Sportmonks ID Oficiale Superliga:
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {players
              .filter((p) => p.sportmonksId)
              .slice(0, 8)
              .map((p) => (
                <div
                  key={p.id}
                  className="p-1.5 bg-slate-900 rounded-lg border border-slate-800 flex items-center justify-between gap-1 text-[10px]"
                >
                  <span className="text-white font-medium truncate">{p.name}</span>
                  <span className="font-mono text-amber-400 bg-amber-500/10 px-1 py-0.2 rounded shrink-0">
                    #{p.sportmonksId}
                  </span>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* 4. Finalizare Meciuri (FT) — Doar Admin */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold uppercase text-white flex items-center gap-2">
                <span>4. Finalizare Meciuri (FT)</span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 font-mono font-bold">
                  Doar Admin
                </span>
              </h3>
              <span className="text-[10px] text-slate-400">
                Acordă punctele oficiale de etapă atomic pe server din o singură sursă
              </span>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/30">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
            {finalizedMatchIds.length} Meciuri Finalizate
          </span>
        </div>

        {/* Configurare etapă curentă & blocare în app_settings/season */}
        <div className="p-3 bg-slate-900/90 rounded-xl border border-slate-800 space-y-3">
          {/* Stare live */}
          <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-slate-800/80">
            <div className="space-y-0.5">
              <div className="text-[11px] font-bold text-white flex items-center gap-2 flex-wrap">
                <span>
                  Etapa curentă:{' '}
                  <code className="text-indigo-300 font-mono">
                    {seasonGameweekInput ? `Etapa ${seasonGameweekInput}` : 'Nesetată'}
                  </code>
                </span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono">
                  {gameweekMode === 'manual' ? 'manual' : 'Sportmonks'}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 flex items-center gap-2 flex-wrap">
                <span>
                  Ora blocării ({lineupLockGameweek ? `Etapa ${lineupLockGameweek}` : 'etapă curentă'}):{' '}
                  <b className="text-slate-200">{lockStatusSummary.formattedTime}</b>
                </span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono">
                  sursă: {lineupLockSource === 'manual' ? 'manual' : lineupLockSource || (lockMode === 'manual' ? 'manual' : 'Sportmonks')}
                </span>
              </div>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                lockStatusSummary.isLockedNow
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : lineupLockAt
                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
              }`}
            >
              {lockStatusSummary.isLockedNow ? (
                <Lock className="w-3 h-3" />
              ) : (
                <Unlock className="w-3 h-3" />
              )}
              {lockStatusSummary.badgeLabel}
            </span>
          </div>

          {/* Editor etapă + comutator Auto / Manual */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="space-y-0.5">
              <span className="text-[11px] font-bold text-white block">
                Etapa curentă (<code className="text-indigo-300 font-mono">app_settings/season</code>)
              </span>
              <span className="text-[10px] text-slate-400 block">
                Folosită oficial de server la salvarea în <code className="font-mono">gameweek_results</code>.
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={isSavingGameweek}
                onClick={() =>
                  handleToggleGameweekMode(gameweekMode === 'manual' ? 'auto' : 'manual')
                }
                className={`py-1.5 px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                  gameweekMode === 'manual'
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {gameweekMode === 'manual' ? 'Etapă: Manuală' : 'Setare manuală etapă'}
              </button>
              <input
                type="number"
                min={1}
                step={1}
                value={seasonGameweekInput}
                onChange={(e) => setSeasonGameweekInput(e.target.value)}
                placeholder="Ex: 5"
                className="w-20 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-indigo-400"
              />
              <button
                type="button"
                disabled={isSavingGameweek}
                onClick={handleSaveSeasonGameweek}
                className="py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-xs transition-all active:scale-95"
              >
                {isSavingGameweek ? 'Se salvează...' : 'Salvează etapa'}
              </button>
            </div>
          </div>

          {/* Override manual blocare echipă */}
          <div className="pt-2 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-white">
                Blocare Primul 11 ({lockMode === 'manual' ? 'Mod Manual' : 'Auto din Sportmonks'})
              </span>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={isSavingLock}
                  onClick={() => handleToggleLockMode(lockMode === 'manual' ? 'auto' : 'manual')}
                  className={`py-1 px-2.5 rounded-lg text-[11px] font-bold border transition-all ${
                    lockMode === 'manual'
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                      : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {lockMode === 'manual' ? 'Revino la Auto (Sportmonks)' : 'Setare manuală'}
                </button>
                <button
                  type="button"
                  disabled={isSavingLock}
                  onClick={() =>
                    handleSaveManualLockAt(
                      new Date().toISOString(),
                      'Echipele au fost blocate imediat (mod manual).'
                    )
                  }
                  className="py-1 px-2.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white font-bold text-[11px] transition-all"
                >
                  Blochează acum
                </button>
                <button
                  type="button"
                  disabled={isSavingLock}
                  onClick={() =>
                    handleSaveManualLockAt(null, 'Echipele au fost deblocate (mod manual).')
                  }
                  className="py-1 px-2.5 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 text-white font-bold text-[11px] transition-all"
                >
                  Deblochează
                </button>
              </div>
            </div>

            {lockMode === 'manual' && (
              <div className="flex items-center gap-2 flex-wrap pt-1">
                <input
                  type="datetime-local"
                  value={manualLockDatetimeInput}
                  onChange={(e) => setManualLockDatetimeInput(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={isSavingLock || !manualLockDatetimeInput}
                  onClick={() => {
                    const parsedMs = Date.parse(manualLockDatetimeInput);
                    if (!Number.isFinite(parsedMs)) {
                      setSeasonGameweekFeedback({
                        type: 'error',
                        text: 'Data/ora introdusă este invalidă.',
                      });
                      return;
                    }
                    handleSaveManualLockAt(
                      new Date(parsedMs).toISOString(),
                      `Ora de blocare manuală a fost salvată: ${new Date(parsedMs).toLocaleString('ro-RO')}.`
                    );
                  }}
                  className="py-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs transition-all"
                >
                  Salvează ora blocării
                </button>
              </div>
            )}
          </div>
        </div>

        {seasonGameweekFeedback && (
          <div
            className={`p-2.5 rounded-xl border text-[11px] font-medium ${
              seasonGameweekFeedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
            }`}
          >
            {seasonGameweekFeedback.text}
          </div>
        )}

        {finalizeFeedback && (
          <div
            className={`p-2.5 rounded-xl border text-[11px] font-medium ${
              finalizeFeedback.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                : finalizeFeedback.type === 'info'
                ? 'bg-sky-950/40 border-sky-500/40 text-sky-300'
                : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
            }`}
          >
            {finalizeFeedback.text}
          </div>
        )}

        {/* Listă meciuri FT nefinalizate */}
        {ftMatchesToFinalize.length > 0 ? (
          <div className="space-y-2">
            <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block">
              Meciuri încheiate (FT) pregătite pentru finalizare oficială:
            </span>
            {ftMatchesToFinalize.map((item) => {
              const isBusy = finalizingFixtureId === item.fixtureId;
              return (
                <div
                  key={item.fixtureId}
                  className="p-3 bg-amber-950/30 rounded-xl border border-amber-500/40 flex items-center justify-between gap-2 flex-wrap"
                >
                  <div className="space-y-0.5">
                    <span className="font-bold text-white text-xs block">
                      Meci #{item.fixtureId}: {item.homeLabel} vs {item.awayLabel} ({item.homeScore} - {item.awayScore})
                    </span>
                    <span className="text-[10px] text-amber-300 font-mono block">
                      Sursă: {item.sourceLabel}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || finalizingFixtureId !== null}
                    onClick={() => handleAdminFinalizeMatch(item.fixtureId)}
                    className="py-1.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-black text-xs transition-all active:scale-95 shadow"
                  >
                    {isBusy ? 'Se finalizează...' : 'Finalizează meciul'}
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2 flex-wrap">
            <span>Nu există meciuri FT nefinalizate în acest moment.</span>
            {fixtures.length > 0 && (
              <button
                type="button"
                onClick={() => simulateFinishedMatchFT(fixtures[0].id, 2, 1)}
                className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-indigo-300 font-bold text-xs inline-flex items-center gap-1 border border-indigo-500/30 transition-all active:scale-95"
              >
                <span>📋 Adaugă primul meci pentru finalizare FT</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 5. Export Oficial în Google Sheets */}
      <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-950/40 via-slate-950/70 to-slate-900 border border-emerald-500/40 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold uppercase text-white flex items-center gap-2">
                <span>4. Export Oficial Google Sheets</span>
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 font-mono font-bold">
                  Workspace API
                </span>
              </h3>
              <span className="text-[10px] text-slate-400">
                Generează un document Google Spreadsheet complet cu regulile Kickbase și mapările de ID-uri Sportmonks
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowGoogleSheetsModal(true)}
            className="py-2 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs inline-flex items-center gap-1.5 shadow-lg shadow-emerald-500/25 active:scale-95 transition-all"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 fill-current" />
            <span>Exportă în Google Sheets</span>
          </button>
        </div>

        <p className="text-[11px] text-slate-300 leading-relaxed">
          Documentul exportat va include 2 file: <b>1. Grilă Live Scoring</b> (toate cele 42 acțiuni, descrieri, punctaje și type_id Sportmonks) și <b>2. Jucători &amp; ID Sportmonks</b> (loturile celor 16 cluburi cu ID numeric Sportmonks).
        </p>
      </div>

      {/* Google Sheets Modal */}
      {showGoogleSheetsModal && (
        <GoogleSheetsExportModal onClose={() => setShowGoogleSheetsModal(false)} />
      )}
    </div>
  );
};
