import React, { useState, useEffect } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { useFantasy } from '../../context/FantasyContext';
import { db } from '../../lib/firebase';
import { SUPERLIGA_CLUBS } from '../../data/superligaData';
import { PlayerPosition, Player, DynamicMarketValuationReport } from '../../types/football';
import { formatCurrency, formatFullCurrency } from '../../utils/scoringEngine';
import {
  Shield,
  Plus,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  LogOut,
  Sparkles,
  TrendingUp,
  Database,
  ArrowLeft,
  Sliders,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { DatabaseAndApisPanel } from '../admin/DatabaseAndApisPanel';
import { DatabaseNavigatorView } from './DatabaseNavigatorView';

interface CreatorDashboardViewProps {
  onExit: () => void;
}

export const CreatorDashboardView: React.FC<CreatorDashboardViewProps> = ({ onExit }) => {
  const {
    players,
    clubs,
    addNewPlayer,
    recalculateMarketValuesFromWeeklyTrades,
    leagueSettings,
    unifiedMarketItems,
    isAdmin,
  } = useFantasy();

  const availableClubs = clubs.length > 0 ? clubs : SUPERLIGA_CLUBS;

  const [activeTab, setActiveTab] = useState<'navigator' | 'addPlayer' | 'marketEngine' | 'databaseAndApis'>('navigator');

  // Form states for adding new player
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#181b22] text-slate-100 flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mb-4 text-rose-400">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-black text-white mb-2">Acces Interzis</h2>
        <p className="text-sm text-slate-400 max-w-sm mb-6">
          Creator OS este rezervat exclusiv administratorilor verificați în Firestore (<code className="text-amber-400 text-xs">admins/{'{uid}'}</code>).
        </p>
        <button
          onClick={onExit}
          className="py-2.5 px-6 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm transition-colors"
        >
          Înapoi la joc
        </button>
      </div>
    );
  }
  const [clubId, setClubId] = useState('fcsb');
  const [position, setPosition] = useState<PlayerPosition>('MID');
  const [marketValue, setMarketValue] = useState<number>(1500000);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [nationality, setNationality] = useState('România');
  const [successMsg, setSuccessMsg] = useState('');

  const handleCreatePlayer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) {
      alert('Introdu numele și prenumele jucătorului.');
      return;
    }

    const defaultAvatar = avatarUrl.trim()
      ? avatarUrl.trim()
      : `https://ui-avatars.com/api/?name=${encodeURIComponent(firstName + ' ' + lastName)}&background=0f172a&color=05df72&bold=true`;

    addNewPlayer({
      name: `${firstName} ${lastName}`,
      firstName,
      lastName,
      clubId,
      position,
      number: 10,
      marketValue,
      avatar: defaultAvatar,
      nationality,
      age: 24,
      status: 'active',
      stats: {
        matches: 0,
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
    });

    setSuccessMsg(`Jucătorul ${firstName} ${lastName} a fost adăugat oficial cu cota Transfermarkt de ${formatFullCurrency(marketValue)} și listat pe piață!`);
    confetti({ particleCount: 40, spread: 60 });

    setFirstName('');
    setLastName('');
    setAvatarUrl('');
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  const [isRecalculatingMarket, setIsRecalculatingMarket] = useState(false);
  const [lastValuationReport, setLastValuationReport] = useState<DynamicMarketValuationReport | null>(null);

  useEffect(() => {
    if (activeTab !== 'marketEngine' || !isAdmin) return;
    getDoc(doc(db, 'app_settings', 'market_valuation_status'))
      .then((snap) => {
        if (snap.exists()) {
          setLastValuationReport(snap.data() as DynamicMarketValuationReport);
        }
      })
      .catch(() => {});
  }, [activeTab, isAdmin]);

  const handleManualEngineRecalculation = async () => {
    setIsRecalculatingMarket(true);
    try {
      const res = await recalculateMarketValuesFromWeeklyTrades();
      setLastValuationReport(res);
      setSuccessMsg(res.message);
      confetti({ particleCount: 50, spread: 70 });
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err: any) {
      console.error('Eroare la recalcularea cotelor pe server:', err);
      setSuccessMsg(err?.message || 'Recalcularea cotelor pe server a eșuat.');
      setTimeout(() => setSuccessMsg(''), 5000);
    } finally {
      setIsRecalculatingMarket(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06090e] text-slate-100 flex flex-col font-sans">
      {/* Top Standalone Creator Navigation Bar */}
      <header className="bg-slate-900/95 border-b border-indigo-900/60 sticky top-0 z-40 px-4 py-3 shadow-2xl backdrop-blur-md flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-black text-white tracking-tight uppercase">
                Creator &amp; Commissioner OS
              </h1>
              <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">
                ADMIN OFICIAL
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Dashboard de control dedicat creatorului SuperManager România
            </p>
          </div>
        </div>

        <button
          onClick={onExit}
          className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-white transition-all shadow-sm"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Înapoi în Joc</span>
        </button>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-6 space-y-5 pb-20">
        {/* Quick KPI Strip */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-2xl">
            <span className="text-[10px] text-slate-400 font-semibold uppercase block">Fotbaliști Înregistrați</span>
            <span className="font-mono font-black text-xl text-white mt-0.5 block">{players.length}</span>
            <span className="text-[10px] text-emerald-400">Superliga României</span>
          </div>

          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-2xl">
            <span className="text-[10px] text-slate-400 font-semibold uppercase block">Oferte Active Piață</span>
            <span className="font-mono font-black text-xl text-emerald-400 mt-0.5 block">{unifiedMarketItems.length}</span>
            <span className="text-[10px] text-slate-400">Transfermarkt &amp; Ligi</span>
          </div>

          <div className="p-3 bg-slate-900/80 border border-slate-800 rounded-2xl">
            <span className="text-[10px] text-slate-400 font-semibold uppercase block">Motor Recalculare</span>
            <span className="font-mono font-black text-base text-indigo-400 mt-0.5 block">ACTIV (Auto)</span>
            <span className="text-[10px] text-slate-400">Zilnic la ora 00:00</span>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-2xl text-xs font-bold overflow-x-auto scrollbar-none">
          <button
            onClick={() => setActiveTab('navigator')}
            className={`shrink-0 py-2.5 px-3.5 rounded-xl transition-all flex items-center justify-center gap-2 ${
              activeTab === 'navigator'
                ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Navigator Bază de Date &amp; Gestionare Jucători</span>
          </button>

          <button
            onClick={() => setActiveTab('addPlayer')}
            className={`shrink-0 py-2.5 px-3.5 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'addPlayer'
                ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Adaugă Fotbalist Nou</span>
          </button>

          <button
            onClick={() => setActiveTab('marketEngine')}
            className={`shrink-0 py-2.5 px-3.5 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'marketEngine'
                ? 'bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-lg shadow-indigo-600/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Motor Cote</span>
          </button>

          <button
            onClick={() => setActiveTab('databaseAndApis')}
            className={`shrink-0 py-2.5 px-3.5 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'databaseAndApis'
                ? 'bg-emerald-500 text-slate-950 font-black shadow-lg shadow-emerald-500/30'
                : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/30'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Sincronizare Sofascore &amp; Firestore</span>
          </button>
        </div>

        {/* Success Alert */}
        {successMsg && (
          <div className="p-3 rounded-2xl bg-emerald-950/60 border border-emerald-500/60 text-xs text-emerald-300 flex items-center gap-2 animate-in fade-in">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* TAB 1: ADD NEW PLAYER */}
        {activeTab === 'addPlayer' && (
          <form onSubmit={handleCreatePlayer} className="p-5 bg-slate-900 border border-slate-800 rounded-3xl space-y-4 shadow-xl text-xs">
            <div className="border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-indigo-400" />
                Înregistrare Jucător Nou în SuperManager
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Fotbalistul va fi adăugat în baza de date cu cota inițială Transfermarkt și va fi listat automat pe piața de transferuri.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Prenume</label>
                <input
                  type="text"
                  placeholder="ex: Alexandru"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-medium"
                  required
                />
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Nume de Familie</label>
                <input
                  type="text"
                  placeholder="ex: Mitriță"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-medium"
                  required
                />
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Club Superliga</label>
                <select
                  value={clubId}
                  onChange={(e) => setClubId(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-medium"
                >
                  {availableClubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.shortName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Poziție Oficială</label>
                <select
                  value={position}
                  onChange={(e) => setPosition(e.target.value as PlayerPosition)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white font-medium"
                >
                  <option value="GK">Portar (GK)</option>
                  <option value="DEF">Fundaș (DEF)</option>
                  <option value="MID">Mijlocaș (MID)</option>
                  <option value="FWD">Atacant (FWD)</option>
                </select>
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">
                  Cotă Inițială de Piață (Transfermarkt €)
                </label>
                <input
                  type="number"
                  step="50000"
                  min="200000"
                  value={marketValue}
                  onChange={(e) => setMarketValue(Number(e.target.value))}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-emerald-400 font-mono font-bold"
                  required
                />
                <span className="text-[10px] text-slate-400 block mt-1">
                  Cota afișată: {formatFullCurrency(marketValue)}
                </span>
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Naționalitate</label>
                <input
                  type="text"
                  value={nationality}
                  onChange={(e) => setNationality(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="text-slate-300 font-semibold block mb-1">URL Fotografie / Avatar Jucător (Opțional)</label>
                <input
                  type="url"
                  placeholder="https://... (lăsat gol generează automat avatar sportiv)"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  className="w-full p-2.5 bg-slate-800 border border-slate-700 rounded-xl text-white text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg shadow-indigo-600/30 transition-all flex items-center justify-center gap-2 mt-2"
            >
              <Plus className="w-4 h-4" />
              <span>Înregistrează Oficial &amp; Listează pe Piață</span>
            </button>
          </form>
        )}

        {/* TAB 1: MASTER DATABASE NAVIGATOR */}
        {activeTab === 'navigator' && <DatabaseNavigatorView />}

        {/* TAB 3: MARKET & ENGINE CONTROLS */}
        {activeTab === 'marketEngine' && (
          <div className="p-5 bg-slate-900 border border-slate-800 rounded-3xl space-y-4 shadow-xl text-xs">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                Motorul Dinamic de Calcul al Cotelor (Server Cloud Function)
              </h3>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                Cotele pornite de pe Transfermarkt evoluează exclusiv pe server (fără valori aleatorii) pe baza tranzacțiilor reale din toate ligile (<code>transactions</code>) și a evoluțiilor oficiale finalizate din etape, cu rulare automată zilnic la ora 00:00 (ora României):
              </p>
              <ul className="mt-2 space-y-1 text-[11px] text-slate-300 list-disc pl-4">
                <li>
                  <b>Achiziții reale (licitații / clauze):</b> cota converge spre prețul mediu plătit de manageri (+20%..50% pondere) și primește bonus de cerere (+2% per achiziție).
                </li>
                <li>
                  <b>Vânzări directe către Ligă:</b> presiunea de vânzare reduce cota (-3% per vânzare, max 4 pe ciclu).
                </li>
                <li>
                  <b>Performanță etapă FT (opțional, o singură dată per meci finalizat):</b> între -6% și +10% în funcție de punctajul real acumulat.
                </li>
                <li>
                  <b>Plafon anti-manipulare:</b> variația maximă pe ciclu este limitată între -15% și +25%, cu prag minim de €25.000. Jucătorii netranzacționați rămân exacți pe cota lor.
                </li>
              </ul>
            </div>

            <div className="p-4 bg-slate-800/40 border border-slate-700/60 rounded-2xl space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="font-bold text-white block">Recalculare &amp; Sincronizare Globală Firestore</span>
                  <p className="text-slate-400 text-[11px] mt-0.5">
                    Închide licitațiile expirate, procesează tranzacțiile noi din toate ligile și actualizează <code>all_players</code>, <code>transfer_market</code> și <code>squads</code>.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleManualEngineRecalculation}
                  disabled={isRecalculatingMarket}
                  className="py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md transition-all flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRecalculatingMarket ? 'animate-spin' : ''}`} />
                  <span>
                    {isRecalculatingMarket
                      ? 'Se recalculează pe server...'
                      : 'Recalculează Cotele pe Server Acum (Firestore)'}
                  </span>
                </button>
              </div>
            </div>

            {lastValuationReport && (
              <div className="p-4 bg-slate-950/80 border border-indigo-500/30 rounded-2xl space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span>Ultima Recalculare Server ({new Date(lastValuationReport.evaluatedAt).toLocaleString('ro-RO')})</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      +{lastValuationReport.increasedCount} crescuți
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                      -{lastValuationReport.decreasedCount} scăzuți
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                      {lastValuationReport.processedBuysCount} achiziții / {lastValuationReport.processedLeagueSellsCount} vânzări ligă
                    </span>
                  </div>
                </div>

                {lastValuationReport.topMovers && lastValuationReport.topMovers.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-1.5 pr-3">Fotbalist</th>
                          <th className="py-1.5 pr-3">Cotă Veche → Nouă</th>
                          <th className="py-1.5 pr-3">Variație</th>
                          <th className="py-1.5">Motiv</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {lastValuationReport.topMovers.map((m) => (
                          <tr key={m.playerId}>
                            <td className="py-2 pr-3 font-bold text-white">
                              {m.playerName} <span className="text-[10px] text-slate-400 font-mono">({m.position})</span>
                            </td>
                            <td className="py-2 pr-3 font-mono text-slate-300">
                              {formatCurrency(m.previousValue)} → <b className="text-white">{formatCurrency(m.newValue)}</b>
                            </td>
                            <td className={`py-2 pr-3 font-mono font-bold ${m.delta > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {m.delta > 0 ? '+' : ''}
                              {formatCurrency(m.delta)} ({m.delta > 0 ? '+' : ''}
                              {m.deltaPercent}%)
                            </td>
                            <td className="py-2 text-slate-400">{m.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Nu au existat variații noi la ultima rulare ({lastValuationReport.totalActivePlayers} jucători activi verificați).
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: DATABASE & APIS */}
        {activeTab === 'databaseAndApis' && (
          <div className="p-5 bg-slate-900 border border-slate-800 rounded-3xl shadow-xl">
            <DatabaseAndApisPanel />
          </div>
        )}
      </main>
    </div>
  );
};
