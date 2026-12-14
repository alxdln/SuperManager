import React, { useState, useMemo, useEffect } from 'react';
import { useFantasy } from '../../context/FantasyContext';
import { LeagueMember, LeagueNewsArticle, Player, Transaction } from '../../types/football';
import { formatCurrency } from '../../utils/scoringEngine';
import { PlayerDetailModal } from '../player/PlayerDetailModal';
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

function isMemberJoinOrFounderNotice(item: LeagueNewsArticle): boolean {
  if (isTransferNewsItem(item)) return false;
  if (isStarterSquadNotice(item)) return true;
  const titleLower = (item.title || '').toLowerCase();
  const summaryLower = (item.summary || '').toLowerCase();
  return (
    summaryLower.includes('intrat') ||
    summaryLower.includes('alăturat') ||
    summaryLower.includes('fondat') ||
    titleLower.includes('intrat') ||
    titleLower.includes('fondat')
  );
}

function isMemberLeaveNotice(item: LeagueNewsArticle): boolean {
  if (isTransferNewsItem(item)) return false;
  const summaryLower = (item.summary || '').toLowerCase();
  return summaryLower.includes('părăsit') || summaryLower.includes('eliminat');
}

function extractJoinManagerNameLower(summary: string): string {
  const trimmed = String(summary || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('·')) {
    return trimmed.split('·')[0].trim().toLowerCase();
  }
  const match = trimmed.match(/^(.+?)\s+(?:a intrat|s-a alăturat|a fondat)\b/i);
  return match?.[1]?.trim().toLowerCase() || '';
}

function doesJoinArticleMatchMember(item: LeagueNewsArticle, member: LeagueMember): boolean {
  if (item.userId && member.id && item.userId === member.id) return true;
  if (
    member.id &&
    member.id.length >= 6 &&
    item.id?.startsWith('news_join_') &&
    item.id.endsWith(`_${member.id.slice(0, 6)}`)
  ) {
    return true;
  }
  const titleLower = String(item.title || '').trim().toLowerCase();
  const mgrLower = extractJoinManagerNameLower(item.summary || '');
  const memberNameLower = String(member.name || '').trim().toLowerCase();
  const memberTeamLower = String(member.teamName || '').trim().toLowerCase();

  if (memberNameLower && (mgrLower === memberNameLower || titleLower === memberNameLower)) {
    return true;
  }
  if (memberTeamLower && titleLower === memberTeamLower) {
    return true;
  }
  return false;
}

function getTransactionTimestampMs(tx: Transaction): number {
  if (tx.createdAt) {
    const parsed = Date.parse(tx.createdAt);
    if (!Number.isNaN(parsed)) return parsed;
  }
  const match = tx.id?.match(/(\d{13})/);
  return match ? Number(match[1]) : 0;
}

function mapTransactionToTransferNews(
  tx: Transaction,
  currentLeagueId: string,
  myTeamName: string,
  playerNameById: Map<string, string>
): LeagueNewsArticle | null {
  if (
    tx.type !== 'buy' &&
    tx.type !== 'sell' &&
    tx.type !== 'auction_win' &&
    tx.type !== 'clause_triggered'
  ) {
    return null;
  }
  if (tx.leagueId && currentLeagueId && tx.leagueId !== currentLeagueId) {
    return null;
  }

  const desc = String(tx.description || '').trim();
  const descLower = desc.toLowerCase();
  const txTs = getTransactionTimestampMs(tx);
  const txDate =
    txTs > 0
      ? new Date(txTs).toLocaleString('ro-RO', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : tx.date || 'recent';

  const fallbackDescName =
    desc.match(/^Vânzare\s+(.+?)\s+către\s+/i)?.[1]?.trim() ||
    desc.match(/\bpentru\s+(.+)$/i)?.[1]?.trim() ||
    '';
  const resolvedPlayerName =
    String(tx.playerName || '').trim() ||
    (tx.playerId ? playerNameById.get(tx.playerId) || '' : '') ||
    fallbackDescName ||
    'Transfer';

  const myTeamClean = cleanPartyName(myTeamName) || 'Clubul Meu';
  let tag: LeagueNewsArticle['tag'] = 'TRANSFER';
  let sellerName = '';
  let buyerName = '';

  if (tx.type === 'clause_triggered' || descLower.includes('clauz')) {
    tag = 'CLAUZĂ ACTIVATĂ';
    if (tx.type === 'sell') {
      sellerName = myTeamClean;
      buyerName = cleanPartyName(desc.match(/achitată de\s+(.+?)\s+pentru/i)?.[1]);
    } else {
      buyerName = myTeamClean;
      sellerName = cleanPartyName(desc.match(/de la\s+(.+)$/i)?.[1]) || 'Superliga';
    }
  } else if (tx.type === 'auction_win' || descLower.includes('licita')) {
    tag = 'LICITAȚIE';
    if (tx.type === 'sell') {
      sellerName = myTeamClean;
      buyerName = cleanPartyName(desc.match(/câștigată de\s+(.+)$/i)?.[1]);
    } else {
      buyerName = myTeamClean;
      sellerName = cleanPartyName(desc.match(/de la\s+(.+)$/i)?.[1]) || 'Superliga';
    }
  } else if (
    tx.soldToLeague ||
    descLower.includes('către ligă') ||
    descLower.includes('cota garantată')
  ) {
    tag = 'TRANSFER';
    sellerName = myTeamClean;
    buyerName = 'Superliga';
  } else if (tx.type === 'sell') {
    tag = 'TRANSFER';
    sellerName = myTeamClean;
    buyerName = cleanPartyName(desc.match(/către\s+(.+?)(?:\s+pentru\s+|$)/i)?.[1]);
  } else {
    tag = 'TRANSFER';
    buyerName = myTeamClean;
    sellerName =
      cleanPartyName(desc.match(/(?:acceptată de|de la)\s+(.+?)(?:\s+pentru\s+|$)/i)?.[1]) ||
      'Superliga';
  }

  const suffix =
    tag === 'CLAUZĂ ACTIVATĂ' ? ' (Clauză)' : tag === 'LICITAȚIE' ? ' (Licitație)' : '';
  const summary =
    sellerName && buyerName
      ? `${sellerName} → ${buyerName}${suffix}`
      : buyerName
      ? `→ ${buyerName}${suffix}`
      : sellerName
      ? `${sellerName} →${suffix}`
      : desc;

  return {
    id: `tx_feed_${tx.id}`,
    leagueId: currentLeagueId || tx.leagueId,
    timestamp: txTs,
    title: resolvedPlayerName,
    summary,
    content: '',
    date: txDate,
    tag,
    amount: tx.amount,
    playerName: resolvedPlayerName,
    ...(sellerName ? { sellerName } : {}),
    ...(buyerName ? { buyerName } : {}),
  };
}

export function formatRelativeTimeRo(
  timestamp?: number,
  fallbackLabel?: string,
  nowMs: number = Date.now()
): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    const cleanFallback = String(fallbackLabel || '').trim();
    if (!cleanFallback || cleanFallback.toLowerCase() === 'chiar acum') {
      return 'în ligă';
    }
    return cleanFallback;
  }

  const diffMs = Math.max(0, nowMs - timestamp);
  if (diffMs < 60_000) return 'chiar acum';
  if (diffMs < 3_600_000) return `acum ${Math.floor(diffMs / 60_000)} min`;
  if (diffMs < 86_400_000) return `acum ${Math.floor(diffMs / 3_600_000)}h`;
  return `acum ${Math.floor(diffMs / 86_400_000)}z`;
}

export const ClubDashboardView: React.FC = () => {
  const {
    user,
    players,
    squadTotalValue,
    squadCount,
    newsArticles,
    transactions,
    leagueSettings,
    leagueMembers,
  } = useFantasy();

  const [feedFilter, setFeedFilter] = useState<'all' | 'transfers' | 'members'>('all');
  const [copiedCode, setCopiedCode] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedPlayerForDetail, setSelectedPlayerForDetail] = useState<Player | null>(null);

  const playerByNormalizedName = useMemo(() => {
    const normalize = (val: string) =>
      val
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase();
    const map = new Map<string, Player>();
    for (const p of players) {
      const exact = p.name.trim().toLowerCase();
      if (exact && !map.has(exact)) map.set(exact, p);
      const folded = normalize(p.name);
      if (folded && !map.has(folded)) map.set(folded, p);
    }
    return map;
  }, [players]);

  const resolveFeedPlayer = (rawName?: string): Player | null => {
    const clean = String(rawName || '').trim().toLowerCase();
    if (!clean) return null;
    const direct = playerByNormalizedName.get(clean);
    if (direct) return direct;
    const folded = clean.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return playerByNormalizedName.get(folded) || null;
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const leagueCode = user.leagueCode || leagueSettings?.leagueCode || '';
  const leagueName = leagueSettings?.leagueName || (user.leagueId ? 'Liga Mea' : 'Fără ligă');

  const handleCopyLeagueCode = () => {
    if (!leagueCode) return;
    navigator.clipboard?.writeText(leagueCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Build real league-scoped activity feed: transfers (league_news + transactions) + deduped members
  const leagueActivityFeed = useMemo(() => {
    const currentLeagueId = user.leagueId || '';
    const scopedNews = newsArticles.filter(
      (item) => !(item.leagueId && currentLeagueId && item.leagueId !== currentLeagueId)
    );

    const transferNewsArticles = scopedNews.filter((item) => isTransferNewsItem(item));
    const joinOrFounderNewsArticles = scopedNews.filter((item) =>
      isMemberJoinOrFounderNotice(item)
    );
    const leaveNewsArticles = scopedNews.filter((item) => isMemberLeaveNotice(item));

    const playerNameById = new Map(players.map((p) => [p.id, p.name]));
    const myTeamDisplay = user.teamName || user.name || 'Clubul Meu';

    const extraTxArticles: LeagueNewsArticle[] = transactions
      .map((tx) =>
        mapTransactionToTransferNews(tx, currentLeagueId, myTeamDisplay, playerNameById)
      )
      .filter((txArt): txArt is LeagueNewsArticle => {
        if (!txArt) return false;
        const txPlayerLower = String(txArt.playerName || '').trim().toLowerCase();
        const txTs = txArt.timestamp ?? 0;

        const isDuplicateInNews = transferNewsArticles.some((art) => {
          const artPlayerLower = String(
            art.playerName || parseTransferFeedCard(art).playerName || ''
          )
            .trim()
            .toLowerCase();
          if (!txPlayerLower || !artPlayerLower || txPlayerLower !== artPlayerLower) {
            return false;
          }
          if (typeof art.amount === 'number' && typeof txArt.amount === 'number') {
            if (art.amount !== txArt.amount) return false;
          }
          const artTs = art.timestamp ?? 0;
          if (artTs === 0 || txTs === 0) return true;
          return Math.abs(artTs - txTs) <= 3 * 60 * 1000;
        });

        return !isDuplicateInNews;
      });

    let dedupedMemberArticles: LeagueNewsArticle[] = [];
    if (leagueMembers.length > 0) {
      dedupedMemberArticles = leagueMembers.map((m) => {
        const isCreator = Boolean(leagueSettings?.creatorId && m.id === leagueSettings.creatorId);
        const matchingArticles = joinOrFounderNewsArticles.filter((art) =>
          doesJoinArticleMatchMember(art, m)
        );
        const preferredMatches = matchingArticles.filter((art) => !isStarterSquadNotice(art));
        const pool = preferredMatches.length > 0 ? preferredMatches : matchingArticles;
        const latestMatch = pool.reduce<LeagueNewsArticle | null>((best, curr) => {
          if (!best) return curr;
          return (curr.timestamp ?? 0) > (best.timestamp ?? 0) ? curr : best;
        }, null);
        const ts = latestMatch?.timestamp ?? 0;

        return {
          id: `member_join_${m.id}`,
          leagueId: currentLeagueId,
          userId: m.id,
          timestamp: ts,
          title: m.teamName,
          summary: isCreator ? `${m.name} · A fondat liga` : `${m.name} · A intrat în ligă`,
          content: '',
          date: ts > 0 && latestMatch?.date ? latestMatch.date : 'în ligă',
          tag: 'ETAPĂ' as const,
        };
      });
    } else {
      const seenKeys = new Set<string>();
      dedupedMemberArticles = joinOrFounderNewsArticles
        .filter((item) => !isStarterSquadNotice(item))
        .filter((item) => {
          const key =
            item.userId ||
            extractJoinManagerNameLower(item.summary || '') ||
            String(item.title || '').trim().toLowerCase() ||
            item.id;
          if (seenKeys.has(key)) return false;
          seenKeys.add(key);
          return true;
        });
    }

    return [
      ...transferNewsArticles,
      ...extraTxArticles,
      ...leaveNewsArticles,
      ...dedupedMemberArticles,
    ].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  }, [
    newsArticles,
    transactions,
    players,
    leagueMembers,
    user.leagueId,
    user.teamName,
    user.name,
    leagueSettings?.creatorId,
  ]);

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
                      {formatRelativeTimeRo(item.timestamp, item.date, nowMs)}
                    </span>
                  </div>

                  {/* Row 2: Ierarhie clară fără overflow */}
                  {isTransfer && transferInfo ? (
                    <div className="flex items-end justify-between gap-3 flex-wrap">
                      <div className="min-w-0 flex-1 space-y-1">
                        {(() => {
                          const linkedPlayer = resolveFeedPlayer(transferInfo.playerName);
                          if (linkedPlayer) {
                            return (
                              <button
                                type="button"
                                onClick={() => setSelectedPlayerForDetail(linkedPlayer)}
                                className="text-base sm:text-lg font-black text-white leading-tight break-words hover:text-emerald-400 underline-offset-2 hover:underline cursor-pointer text-left transition-colors"
                              >
                                {transferInfo.playerName}
                              </button>
                            );
                          }
                          return (
                            <div className="text-base sm:text-lg font-black text-white leading-tight break-words">
                              {transferInfo.playerName}
                            </div>
                          );
                        })()}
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

      <PlayerDetailModal
        player={selectedPlayerForDetail}
        onClose={() => setSelectedPlayerForDetail(null)}
      />
    </div>
  );
};
