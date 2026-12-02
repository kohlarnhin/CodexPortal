import React, { useId } from 'react';

/** 渐变额度环：5 小时橙→玫红，每周薰衣草→靛蓝；余量紧张时为红色。 */
const GRADIENTS = {
  primary: ['#FDBA74', '#F43F5E'],
  secondary: ['#C4B5FD', '#6366F1'],
} as const;

interface UsageRingProps {
  percent: number | null;
  kind: 'primary' | 'secondary';
  size?: number;
  stroke?: number;
  danger?: boolean;
  children?: React.ReactNode;
}

export const UsageRing: React.FC<UsageRingProps> = ({ percent, kind, size = 112, stroke = 12, danger = false, children }) => {
  const gid = useId().replace(/:/g, '');
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const value = Math.max(0, Math.min(100, percent ?? 0));
  const [from, to] = GRADIENTS[kind];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={danger ? 'var(--destructive)' : from} />
            <stop offset="1" stopColor={danger ? 'var(--destructive)' : to} />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        {percent !== null && value > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={`url(#${gid})`}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${(value / 100) * c} ${c}`}
            style={{ transition: 'stroke-dasharray 500ms ease' }}
          />
        )}
      </svg>
      {children && <div className="absolute inset-0 grid place-items-center">{children}</div>}
    </div>
  );
};

export default UsageRing;
