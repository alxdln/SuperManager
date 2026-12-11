import React, { useState, useMemo } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { LeagueNewsArticle } from '../../types/football';
import { formatCurrency } from '../../utils/scoringEngine';
import {
  Shield,
  Users,
  UserPlus,
  UserMinus,
  Copy,
  Check,
  DollarSign,
  Trophy,
} from 'lucide-react';

function cleanPartyName(raw?: string): string {
  return String(raw || '')
    .replace(/^Superliga României$/i, 'Superliga')
    .trim();
}

function isStarterSquadNotice(item: LeagueNewsArticle): boolean {
  const titleLower = (item.title || '').toLowerCase();
  const summaryLower = (item.summary || '').toLowerCase();
  return (
    titleLower.includes('pachet de debut') ||
    titleLower.includes('lot de debut') ||
    summaryLower.includes('lot de start') ||
    summaryLower.includes('lotul de start')
  );
}

function isTransferNewsItem(item: LeagueNewsArticle): boolean {
  if (isStarterSquadNotice(item)) return false;
  return (
    item.tag === 'TRANSFER' ||
    item.tag === 'RECORD' ||
    item.tag === 'CLAUZĂ ACTIVATĂ' ||
    item.tag === 'LICITAȚIE'
  );
}

function parseTransferFeedCard(item: LeagueNewsArticle): {
  playerName: string;
  teamDirection: string;
  shortType: string;
} {
  const title = String(item.title || '').trim();
  const summary = String(item.summary || '').trim();
  const combined = `${title} ${summary}`.toLowerCase();

  let shortType = 'Transfer';
  if (item.tag === 'CLAUZĂ ACTIVATĂ' || combined.includes('clauz')) {
    shortType = 'Clauză';
  } else if (item.tag === 'LICITAȚIE' || combined.includes('licita')) {
    shortType = 'Licitație';
  } else if (
    (combined.includes('scos pe piața') || combined.includes('listat de') || combined.includes('listat pe piață')) &&
    !item.buyerName
  ) {
    shortType = 'Listat';
  } else if (
    cleanPartyName(item.buyerName).toLowerCase() === 'superliga' ||
    combined.includes('către ligă') ||
    combined.includes('→ superliga')
  ) {
    shortType = 'Vânzare Ligă';
  }

  let playerName = String(item.playerName || '').trim();
  if (!playerName) {
    const clauseMatch = title.match(/^CLAUZĂ ACTIVATĂ:\s*(.+?)\s+semnează cu/i);
    const soldMatch = title.match(/^TRANSFER FINALIZAT:\s*(.+?)\s+vândut/i);
    const newMatch = title.match(/^NOU TRANSFER ÎN SUPERLIGA:\s*(.+?)\s+a fost/i);
    const listedMatch = title.match(/^(.+?)\s+a fost scos pe piața/i);
    playerName =
      clauseMatch?.[1]?.trim() ||
      soldMatch?.[1]?.trim() ||
      newMatch?.[1]?.trim() ||
      listedMatch?.[1]?.trim() ||
      title;
  }

  let buyer = cleanPartyName(item.buyerName);
  let seller = cleanPartyName(item.sellerName);

  if (!buyer) {
    const mClause = title.match(/semnează cu\s+(.+?)!*$/i);
    const mTo = summary.match(/(?:Transferat la|către)\s+(.+?)(?:\s*\(|!|\.)*$/i);
    const mAuction = summary.match(/câștigat[ă]?(?: la licitație)? de\s+(.+?)[.!]*$/i);
    buyer = cleanPartyName(mClause?.[1] || mTo?.[1] || mAuction?.[1]);
  }
  if (!seller) {
    const mAccepted = summary.match(/^(.+?)\s+a acceptat oferta/i);
    const mListed = summary.match(/^(.+?)\s+este dispusă|^Listat de\s+(.+?)[.!]*$/i);
    const mSoldBy = summary.match(/^Vândut de\s+(.+?)[.!]*$/i);
    seller = cleanPartyName(mAccepted?.[1] || mListed?.[1] || mListed?.[2] || mSoldBy?.[1]);
  }

  let teamDirection = summary;
  if (shortType === 'Listat' && seller) {
    teamDirection = `Listat de ${seller}`;
  } else if (seller && buyer) {
    teamDirection = `${seller} → ${buyer}`;
  } else if (buyer) {
    teamDirection = `→ ${buyer}`;
  } else if (seller) {
    teamDirection = `${seller} →`;
  }

  return {
    playerName: playerName || title || 'Transfer',
    teamDirection: teamDirection || summary,
    shortType,
  };
}

export const ClubDashboardView: React.FC = () => {
  const {
    user,
    squadTotalValue,
    squadCount,
    newsArticles,
    leagueSettings,
    leagueMembers,
  } = useFantasy();

  const [feedFilter, setFeedFilter] = useState<'all' | 'transfers' | 'members'>('all');
  const [copiedCode, setCopiedCode] = useState(false);

  const leagueCode = user.leagueCode || leagueSettings?.leagueCode || '';
  const leagueName = leagueSettings?.leagueName || (user.leagueId ? 'Liga Mea' : 'Fără ligă');

  const handleCopyLeagueCode = () => {
    if (!leagueCode) return;
    navigator.clipboard?.writeText(leagueCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Build real league-scoped activity feed: transfers + members joined since league creation
  const leagueActivityFeed = useMemo(() => {
    const currentLeagueId = user.leagueId || '';
    const scopedArticles = newsArticles.filter((item) => {
      if (item.leagueId && currentLeagueId && item.leagueId !== currentLeagueId) return false;
      const summaryLower = item.summary.toLowerCase();
      const titleLower = item.title.toLowerCase();
      const isMemberEvent =
        summaryLower.includes('intrat') ||
        summaryLower.includes('alăturat') ||
        summaryLower.includes('fondat') ||
        summaryLower.includes('părăsit') ||
        summaryLower.includes('eliminat') ||
        summaryLower.includes('lot de start') ||
        titleLower.includes('pachet de debut');
      return isTransferNewsItem(item) || isMemberEvent;
    });

    const memberArticles: LeagueNewsArticle[] = leagueMembers.map((m) => {
      const isCreator = Boolean(leagueSettings?.creatorId && m.id === leagueSettings.creatorId);
      return {
        id: `member_join_${m.id}`,
        leagueId: currentLeagueId,
        timestamp: 0,
        title: m.teamName,
        summary: isCreator ? `${m.name} · A fondat liga` : `${m.name} · A intrat în ligă`,
        content: '',
        date: 'în ligă',
        tag: 'ETAPĂ' as const,
      };
    });

    // Avoid duplicating member join entries if a newsArticle already describes the same team joining
    const existingMemberTexts = scopedArticles.map(
      (a) => `${a.title} ${a.summary}`.toLowerCase()
    );
    const uniqueMemberArticles = memberArticles.filter((ma) => {
      const teamLower = ma.title.toLowerCase();
      return !existingMemberTexts.some(
        (txt) =>
          txt.includes(teamLower) &&
          (txt.includes('intrat') || txt.includes('alăturat') || txt.includes('fondat'))
      );
    });

    return [...scopedArticles, ...uniqueMemberArticles].sort(
      (a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)
    );
  }, [newsArticles, leagueMembers, user.leagueId, leagueSettings?.creatorId]);

  // Filter news feed
  const filteredFeed = leagueActivityFeed.filter((item) => {
    if (feedFilter === 'transfers') {
      return isTransferNewsItem(item);
    }
    if (feedFilter === 'members') {
      const summaryLower = item.summary.toLowerCase();
      return (
        summaryLower.includes('intrat') ||
        summaryLower.includes('alăturat') ||
        summaryLower.includes('părăsit') ||
        summaryLower.includes('eliminat') ||
        summaryLower.includes('fondat')
      );
    }
    return true;
  });

  return (
    <div className="flex flex-col gap-4 pb-20">
      {/* ================= TOP SECTION: CLUB PROFILE & STATS ================= */}
      <div className="p-4 sm:p-5 rounded-3xl bg-gradient-to-b from-slate-900 to-slate-950 border border-slate-800 shadow-xl space-y-4">
        {/* Row 1: Profile picture, Club name, and quick league badge */}
        <div className="flex items-center gap-3.5">
          <div className="relative shrink-0">
            <img
              src={user.avatar}
              alt={user.teamName}
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover ring-2 ring-emerald-500/40 p-0.5 bg-slate-800 shadow-md"
            />
            <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-emerald-500 border-2 border-slate-900 flex items-center justify-center">
              <Shield className="w-2.5 h-2.5 text-slate-950 fill-current" />
            </div>
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-extrabold uppercase tracking-widest text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                Club Oficial
              </span>
              <span className="text-[10px] text-slate-400 font-semibold truncate">
                Manager: {user.name}
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-black text-white truncate tracking-tight mt-0.5">
              {user.teamName}
            </h1>
            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 truncate">
              <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">{leagueName}</span>
              {leagueCode && (
                <>
                  <span className="text-slate-600">·</span>
                  <button
                    onClick={handleCopyLeagueCode}
                    className="text-emerald-400 font-mono font-bold hover:underline inline-flex items-center gap-1 shrink-0"
                    title="Copiază codul ligii"
                  >
                    <span>{leagueCode}</span>
                    {copiedCode ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Row 2: Valoare Lot & Număr Jucători Lot (Cerința specifică de afișare la Club) */}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          {/* Valoare lot */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800/90 shadow-inner">
            <div className="flex items-center gap-1.5 text-slate-400 text-[11px] font-bold uppercase tracking-wider mb-1">
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>Valoare Lot</span>
            </div>
            <span className="text-base sm:text-lg font-black font-mono text-emerald-400 block tracking-tight">
              {formatCurrency(squadTotalValue)}
            </span>
          </div>

          {/* Număr jucători lot */}
          <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800/90 shadow-inner">
            <div className="flex items-center gap-1.5 text-slate-400 text-[11px] font-bold uppercase tracking-wider mb-1">
              <Users className="w-3.5 h-3.5 text-blue-400" />
              <span>Număr Jucători</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-base sm:text-lg font-black font-mono text-white">
                {squadCount}
              </span>
              <span className="text-xs text-slate-500 font-bold font-mono">/ 16 maxim</span>
            </div>
          </div>
        </div>
      </div>

      {/* ================= SECOND SECTION: MINIMALIST NEWS FEED ================= */}
      <div className="space-y-3">
        {/* Feed Header with Quick Filter Chips */}
        <div className="flex items-center justify-between gap-2 flex-wrap px-1">
          <div className="min-w-0">
            <h2 className="text-sm font-black uppercase text-white tracking-wide">
              Activitate &amp; News Feed Ligă
            </h2>
            <span className="text-[10px] text-slate-400 block">
              Transferuri recente și membri din ligă
            </span>
          </div>

          {/* Filter Pills */}
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-1 rounded-xl text-[10px] font-bold">
            <button
              onClick={() => setFeedFilter('all')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                feedFilter === 'all' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Toate
            </button>
            <button
              onClick={() => setFeedFilter('transfers')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                feedFilter === 'transfers' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Transferuri
            </button>
            <button
              onClick={() => setFeedFilter('members')}
              className={`px-2.5 py-1 rounded-lg transition-all ${
                feedFilter === 'members' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              Membri
            </button>
          </div>
        </div>

        {/* Minimalist News List */}
        <div className="space-y-2">
          {filteredFeed.length === 0 ? (
            <div className="p-8 text-center bg-slate-900/50 border border-slate-800 rounded-3xl text-slate-500 text-xs">
              Nicio activitate în această categorie momentan.
            </div>
          ) : (
            filteredFeed.map((item) => {
              const isTransfer = isTransferNewsItem(item);
              const summaryLower = item.summary.toLowerCase();
              const isJoin =
                !isTransfer &&
                (summaryLower.includes('intrat') ||
                  summaryLower.includes('alăturat') ||
                  summaryLower.includes('fondat'));
              const isLeave =
                !isTransfer &&
                (summaryLower.includes('părăsit') || summaryLower.includes('eliminat'));
              const transferInfo = isTransfer ? parseTransferFeedCard(item) : null;

              return (
                <div
                  key={item.id}
                  className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/75 hover:bg-slate-900 border border-slate-800/80 transition-all space-y-2 overflow-hidden"
                >
                  {/* Row 1: Doar badge în stânga + data/ora în dreapta */}
                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      {isTransfer && transferInfo && (
                        <span className="px-2 py-0.5 rounded-full font-extrabold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          {transferInfo.shortType === 'Transfer'
                            ? 'TRANSFER'
                            : `TRANSFER · ${transferInfo.shortType.toUpperCase()}`}
                        </span>
                      )}
                      {isJoin && (
                        <span className="px-2 py-0.5 rounded-full font-extrabold bg-blue-500/15 text-blue-400 border border-blue-500/30 inline-flex items-center gap-1">
                          <UserPlus className="w-2.5 h-2.5" />
                          MEMBRU NOU
                        </span>
                      )}
                      {isLeave && (
                        <span className="px-2 py-0.5 rounded-full font-extrabold bg-rose-500/15 text-rose-400 border border-rose-500/30 inline-flex items-center gap-1">
                          <UserMinus className="w-2.5 h-2.5" />
                          A PĂRĂSIT LIGA
                        </span>
                      )}
                      {!isTransfer && !isJoin && !isLeave && (
                        <span className="px-2 py-0.5 rounded-full font-extrabold bg-slate-800 text-slate-300">
                          {item.tag}
                        </span>
                      )}
                    </div>

                    <span className="text-slate-500 font-mono shrink-0">
                      {item.date}
                    </span>
                  </div>

                  {/* Row 2: Ierarhie clară fără overflow */}
                  {isTransfer && transferInfo ? (
                    <div className="flex items-end justify-between gap-3 flex-wrap">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-base sm:text-lg font-black text-white leading-tight break-words">
                          {transferInfo.playerName}
                        </div>
                        <div className="text-sm font-bold text-slate-200 leading-snug break-words">
                          {transferInfo.teamDirection}
                        </div>
                      </div>
                      {typeof item.amount === 'number' && item.amount > 0 && (
                        <div className="shrink-0 text-right">
                          <span className="text-lg sm:text-xl font-mono font-black text-emerald-400 tracking-tight block">
                            {formatCurrency(item.amount)}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm sm:text-base font-extrabold text-white leading-snug break-words">
                        {item.title}
                      </h3>
                      {item.summary && (
                        <p className="text-xs text-slate-300 leading-snug break-words line-clamp-2">
                          {item.summary}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
