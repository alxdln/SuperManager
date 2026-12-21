import React from 'react';

export const SoccerBallIcon: React.FC<{
  variant: 'goal' | 'ownGoal' | 'own_goal';
  className?: string;
}> = ({ variant, className = 'w-4 h-4 sm:w-[19px] sm:h-[19px]' }) => {
  const strokeColor = variant === 'ownGoal' || variant === 'own_goal' ? '#ef4444' : '#facc15';
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={`${className} shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.5" stroke={strokeColor} strokeWidth="1.65" />
      <polygon
        points="12,7.8 16,10.7 14.5,15.4 9.5,15.4 8,10.7"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <path
        d="M12 7.8V2.5M16 10.7L21 9.1M14.5 15.4L17.6 19.7M9.5 15.4L6.4 19.7M8 10.7L3 9.1"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinecap="round"
      />
    </svg>
  );
};

export const FootballBootIcon: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4 sm:w-[19px] sm:h-[19px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    className={`${className} shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
    aria-hidden="true"
  >
    <path
      d="M4.2 6.2C4.2 5.4 4.8 4.8 5.6 4.8H8.8C9.5 4.8 10.1 5.2 10.3 5.9L11.2 8.7C11.9 10.7 13.5 11.9 15.7 12.2L19.4 12.8C20.9 13 22 14.2 22 15.7C22 16.9 21 17.8 19.8 17.8H4.9C4.4 17.8 4.2 17.4 4.2 16.9V6.2Z"
      fill="#facc15"
      stroke="#0f172a"
      strokeWidth="1.15"
      strokeLinejoin="round"
    />
    <path
      d="M12.3 10.4L14.1 9.8M13.6 11.6L15.3 11"
      stroke="#0f172a"
      strokeWidth="1.1"
      strokeLinecap="round"
    />
    <rect x="4.8" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="9.6" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="14.4" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
    <rect x="18.8" y="17.8" width="2.2" height="2.4" rx="0.7" fill="#facc15" stroke="#0f172a" strokeWidth="0.9" />
  </svg>
);

export const CardIcon: React.FC<{ variant: 'yellow' | 'red'; className?: string }> = ({
  variant,
  className = '',
}) => (
  <span
    aria-hidden="true"
    className={`inline-block w-2.5 h-3.5 rounded-[2px] shrink-0 border ${
      variant === 'red'
        ? 'bg-rose-500 border-rose-300/70'
        : 'bg-yellow-400 border-yellow-200/70'
    } ${className}`}
  />
);

export const getCanonicalMatchEventDisplay = (
  type: string,
  iconClassName = 'w-3.5 h-3.5'
): { icon?: React.ReactNode; label: string; labelClass: string } | null => {
  switch (type) {
    case 'goal':
    case 'penalty_goal':
      return {
        icon: <SoccerBallIcon variant="goal" className={iconClassName} />,
        label: 'Gol',
        labelClass: 'text-emerald-300 font-bold',
      };
    case 'own_goal':
      return {
        icon: <SoccerBallIcon variant="ownGoal" className={iconClassName} />,
        label: 'Autogol',
        labelClass: 'text-rose-300 font-bold',
      };
    case 'assist':
      return {
        icon: <FootballBootIcon className={iconClassName} />,
        label: 'Pasă de gol',
        labelClass: 'text-amber-300 font-bold',
      };
    case 'yellow_card':
      return {
        icon: <CardIcon variant="yellow" />,
        label: 'Cartonaș galben',
        labelClass: 'text-amber-300 font-bold',
      };
    case 'red_card':
      return {
        icon: <CardIcon variant="red" />,
        label: 'Cartonaș roșu',
        labelClass: 'text-rose-300 font-bold',
      };
    default:
      return null;
  }
};
