import React, { useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Trophy,
  Star,
  Flame,
  ArrowLeftRight,
  TrendingUp,
  Sparkles,
  CheckCircle2,
  X,
} from 'lucide-react';
import { UserRewardItem, claimUserRewardServer } from '../../lib/firebase';

interface RewardPopupModalProps {
  rewards: UserRewardItem[];
  onClaimed: (
    rewardId: string,
    result: { amount: number; newBudget: number; alreadyClaimed: boolean }
  ) => void;
  onDismiss?: () => void;
}

function getRewardBadgeTheme(reward: UserRewardItem) {
  switch (reward.type) {
    case 'gw_winner':
      return {
        label: 'Câștigător Etapă',
        icon: Trophy,
        gradient: 'from-amber-400 via-yellow-400 to-amber-500',
        ring: 'ring-amber-400/35 border-amber-400/50',
        badgeBg: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        glow: 'shadow-[0_0_35px_rgba(251,191,36,0.35)]',
      };
    case 'gw_mvp':
      return {
        label: 'Jucătorul Etapei',
        icon: Star,
        gradient: 'from-fuchsia-500 via-purple-500 to-amber-400',
        ring: 'ring-fuchsia-400/35 border-fuchsia-400/50',
        badgeBg: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30',
        glow: 'shadow-[0_0_35px_rgba(217,70,239,0.3)]',
      };
    case 'daily_streak': {
      const streak = Number(reward.meta?.streak || 1);
      return {
        label: `Streak Zilnic · Ziua ${streak}${streak <= 10 ? ' / 10' : ''}`,
        icon: Flame,
        gradient: 'from-orange-500 via-amber-500 to-yellow-400',
        ring: 'ring-orange-400/35 border-orange-400/50',
        badgeBg: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
        glow: 'shadow-[0_0_35px_rgba(249,115,22,0.35)]',
      };
    }
    case 'transfer_milestone':
      return {
        label: 'Milestone Transferuri',
        icon: ArrowLeftRight,
        gradient: 'from-emerald-400 via-teal-400 to-emerald-600',
        ring: 'ring-emerald-400/35 border-emerald-400/50',
        badgeBg: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
        glow: 'shadow-[0_0_35px_rgba(16,185,129,0.35)]',
      };
    case 'sale_profit':
    default:
      return {
        label: 'Profit Transfer',
        icon: TrendingUp,
        gradient: 'from-cyan-400 via-emerald-400 to-teal-500',
        ring: 'ring-cyan-400/35 border-cyan-400/50',
        badgeBg: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
        glow: 'shadow-[0_0_35px_rgba(34,211,238,0.35)]',
      };
  }
}

export const RewardPopupModal: React.FC<RewardPopupModalProps> = ({
  rewards,
  onClaimed,
  onDismiss,
}) => {
  const [isClaiming, setIsClaiming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!rewards || rewards.length === 0) return null;

  const current = rewards[0];
  const theme = getRewardBadgeTheme(current);
  const BadgeIcon = theme.icon;
  const formattedEuro = `+${Math.round(current.amount).toLocaleString('ro-RO')} €`;

  const handleClaim = async () => {
    if (isClaiming) return;
    setIsClaiming(true);
    setErrorMsg(null);
    try {
      const res = await claimUserRewardServer(current.id);
      if (!res.alreadyClaimed) {
        confetti({
          particleCount: 75,
          spread: 70,
          origin: { y: 0.6 },
        });
      }
      onClaimed(current.id, res);
    } catch (err: any) {
      console.error('[RewardPopupModal] Eroare la revendicarea reward-ului:', err);
      setErrorMsg(err?.message || 'Nu am putut revendica bonusul. Încearcă din nou.');
    } finally {
      setIsClaiming(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className={`relative w-full max-w-sm bg-slate-900 border ${theme.ring} ring-1 rounded-3xl p-6 text-slate-100 shadow-2xl overflow-hidden`}
      >
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/[0.06] to-transparent pointer-events-none" />

        {/* Queue indicator & optional close */}
        <div className="relative flex items-center justify-between mb-3">
          <span
            className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full border inline-flex items-center gap-1 ${theme.badgeBg}`}
          >
            <Sparkles className="w-3 h-3" />
            {theme.label}
          </span>

          <div className="flex items-center gap-2">
            {rewards.length > 1 && (
              <span className="text-[11px] font-mono font-bold text-slate-300 bg-slate-800/90 border border-slate-700 px-2 py-0.5 rounded-full">
                1 / {rewards.length}
              </span>
            )}
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                disabled={isClaiming}
                aria-label="Închide fereastra de bonus"
                className="w-7 h-7 rounded-full bg-slate-800/90 border border-slate-700 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Center Badge */}
        <div className="relative flex flex-col items-center text-center space-y-3 pt-2 pb-5">
          <div
            className={`w-20 h-20 rounded-3xl bg-gradient-to-br ${theme.gradient} ${theme.glow} flex items-center justify-center shadow-xl border border-white/30`}
          >
            <BadgeIcon className="w-10 h-10 text-slate-950 stroke-[2.3]" />
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xl font-black text-white tracking-tight leading-tight">
              {current.title}
            </h3>
            {current.subtitle && (
              <p className="text-xs sm:text-sm text-slate-300 leading-snug max-w-xs mx-auto">
                {current.subtitle}
              </p>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="mb-3 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300 text-center">
            {errorMsg}
          </div>
        )}

        {/* Claim Button */}
        <button
          type="button"
          onClick={handleClaim}
          disabled={isClaiming}
          className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 active:scale-[0.99] text-slate-950 font-black text-sm sm:text-base tracking-tight shadow-lg shadow-emerald-500/25 transition-all flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-wait cursor-pointer"
        >
          {isClaiming ? (
            <>
              <span className="w-4 h-4 rounded-full border-2 border-slate-950/30 border-t-slate-950 animate-spin" />
              <span>Se creditează...</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-5 h-5 stroke-[2.4]" />
              <span>Revendică {formattedEuro}</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
