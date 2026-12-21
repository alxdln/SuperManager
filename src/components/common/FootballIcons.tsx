import React from 'react';

export const SoccerBallIcon: React.FC<{
  variant: 'goal' | 'ownGoal' | 'own_goal';
  className?: string;
}> = ({ variant, className = 'w-4 h-4 sm:w-[19px] sm:h-[19px]' }) => {
  const strokeColor = variant === 'ownGoal' || variant === 'own_goal' ? '#ef4444' : '#facc15';
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={`${className} shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
      aria-hidden="true"
    >
      <circle cx="16" cy="16" r="14.2" stroke={strokeColor} strokeWidth="1.85" />
      <polygon
        points="16,10.6 21.1,14.3 19.2,20.4 12.8,20.4 10.9,14.3"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M16 10.6L16 6.1 M21.1 14.3L25.4 12.9 M19.2 20.4L21.8 24.0 M12.8 20.4L10.2 24.0 M10.9 14.3L6.6 12.9 M11.8 4.4L16 6.1L20.2 4.4 M25.7 8.4L25.4 12.9L28.3 16.4 M26.2 22.9L21.8 24.0L19.4 27.8 M12.6 27.8L10.2 24.0L5.8 22.9 M3.7 16.4L6.6 12.9L6.3 8.4 M20.2 4.4L25.7 8.4 M28.3 16.4L26.2 22.9 M19.4 27.8L12.6 27.8 M5.8 22.9L3.7 16.4 M6.3 8.4L11.8 4.4 M11.8 4.4L11.8 2.4 M20.2 4.4L20.2 2.4 M25.7 8.4L27.6 7.9 M28.3 16.4L30.2 15.8 M26.2 22.9L27.3 24.5 M19.4 27.8L20.6 29.4 M12.6 27.8L11.4 29.4 M5.8 22.9L4.7 24.5 M3.7 16.4L1.8 15.8 M6.3 8.4L4.4 7.9"
        stroke={strokeColor}
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

export const FootballBootIcon: React.FC<{ className?: string }> = ({
  className = 'w-4 h-4 sm:w-[19px] sm:h-[19px]',
}) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    className={`${className} shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]`}
    aria-hidden="true"
  >
    <path
      d="M4.5 14 C5.8 14 6.2 17 8.5 17 C10.2 17 11.4 16 12.2 15.2 L11.4 13.8 C11.1 13 11.8 12 12.6 12.4 L16.5 15.3 C19.2 17.2 22.2 18.2 26.2 19 C28.8 19.5 30 20.8 29.8 22.3 C29.6 23.8 28 24.8 25.5 25.2 L25.2 26.8 L23.4 26.8 L23 25.5 L21.3 25.7 L21 27.3 L19 27.3 L18.7 25.8 L17.2 25.8 L16.8 27.3 L14.9 27.2 L14.6 25.4 L10.4 25.2 L10 27.1 L8.1 27.1 L7.8 25.4 L6.3 25.4 L5.9 27.1 L4.1 27.1 L3.8 25.3 C2.5 24.8 2 22.5 2.3 19.6 C2.6 16.8 3.3 14 4.5 14 Z"
      stroke="#facc15"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2.5 23.4 C10 23.8 19 24.5 29.2 22.8 M2.8 18.4 C5.8 19.2 8.2 21 9.4 23.6 M14.4 24 C15.8 21.4 17.6 19.8 19.4 18.7 M19.6 24.2 C21 21.8 23 20.5 25.6 19.5 M14.2 15.6 L15.8 13.8 M16.2 16.8 L17.5 15.1 M18.3 17.8 L19.3 16.2 M20.5 18.6 L21.3 17.2"
      stroke="#facc15"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M17.8 12.2 C19.5 8.8 22.2 6.8 25.6 6.2 M23.8 4.4 L25.9 6.1 L24.3 8.2"
      stroke="#facc15"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle
      cx="28.6"
      cy="5.8"
      r="1.8"
      stroke="#facc15"
      strokeWidth="1.6"
      strokeDasharray="7.6 2.2"
      strokeLinecap="round"
    />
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
  iconClassName = 'w-[18px] h-[18px]'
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
