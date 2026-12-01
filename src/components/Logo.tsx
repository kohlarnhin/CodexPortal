import React, { useId } from 'react';
import { cn } from '../lib/utils';

interface LogoProps {
  className?: string;
  animated?: boolean;
}

/**
 * SleekPortalLogo:
 * 动态 Portal Logo：蓝色圆点与外圈光条沿 C 字轨道往复滑动。
 * 使用独立叠加 SVG + 径向渐变/半透明光晕替代 SVG feDropShadow 滤镜，
 * 让旋转动画完全由 GPU CoreAnimation 合成，避免每帧唤醒主线程重绘。
 */
export const SleekPortalLogo: React.FC<LogoProps> = ({ className = 'w-7 h-7', animated = true }) => {
  const rawId = useId();
  const id = rawId.replace(/:/g, '_');

  return (
    <span
      className={cn('relative inline-block overflow-hidden', className)}
      style={{ contain: 'strict' }}
      aria-hidden="true"
    >
      {/* 静态底图：深色圆角背景 + 外圈轨道 + 金属质感 C */}
      <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className="block size-full">
        <rect width="100" height="100" rx="24" fill="#000000" />
        <path
          d="M77 23 A 38 38 0 1 0 77 77"
          stroke="#1E1E24"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M67 33 A 24 24 0 1 0 67 67"
          stroke={`url(#${id}-c-grad)`}
          strokeWidth="11"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id={`${id}-c-grad`} x1="20" y1="20" x2="80" y2="80" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FFFFFF" />
            <stop offset="0.6" stopColor="#E2E8F0" />
            <stop offset="1" stopColor="#94A3B8" />
          </linearGradient>
        </defs>
      </svg>

      {/* 外圈发光条（独立合成层旋转） */}
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn('pointer-events-none absolute inset-0 size-full', animated && 'portal-logo-strip')}
      >
        <path
          d="M77 23 A 38 38 0 0 0 40.2 13.3"
          stroke="#38BDF8"
          strokeOpacity="0.28"
          strokeWidth="8.5"
          strokeLinecap="round"
        />
        <path
          d="M77 23 A 38 38 0 0 0 40.2 13.3"
          stroke={`url(#${id}-ring-grad)`}
          strokeWidth="3.5"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id={`${id}-ring-grad`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop stopColor="#38BDF8" />
            <stop offset="1" stopColor="#818CF8" />
          </linearGradient>
        </defs>
      </svg>

      {/* 蓝色发光圆点（独立合成层旋转） */}
      <svg
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn('pointer-events-none absolute inset-0 size-full', animated && 'portal-logo-dot')}
      >
        <circle cx="67" cy="67" r="12" fill={`url(#${id}-dot-glow)`} />
        <circle cx="67" cy="67" r="5.5" fill="#38BDF8" />
        <defs>
          <radialGradient id={`${id}-dot-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.65" />
            <stop offset="55%" stopColor="#38BDF8" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </radialGradient>
        </defs>
      </svg>
    </span>
  );
};

export default SleekPortalLogo;
