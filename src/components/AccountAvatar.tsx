import React from 'react';
import { User } from 'lucide-react';
import { cn } from '../lib/utils';

/** 粉彩光球头像：浅色渐变底 + 同色系深色首字母。 */
const PALETTES: Array<{ from: string; to: string; ink: string }> = [
  { from: '#FFE0C2', to: '#FDA4AF', ink: '#C2410C' }, // 桃
  { from: '#C6F6E4', to: '#7DD3FC', ink: '#047857' }, // 薄荷
  { from: '#FBD5E8', to: '#F9A8D4', ink: '#BE185D' }, // 樱
  { from: '#FEF3C7', to: '#FCD34D', ink: '#B45309' }, // 柠
  { from: '#DDE7FF', to: '#C4B5FD', ink: '#6D28D9' }, // 薰衣草
  { from: '#CFFAFE', to: '#93C5FD', ink: '#0369A1' }, // 天空
];

function hashKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h;
}

export function getAvatarLetter(name: string | null | undefined): string | null {
  const ch = (name || '').trim().charAt(0).toUpperCase();
  // 脱敏后首字符为 * 时不显示字母
  return /^[A-Z0-9]$/.test(ch) ? ch : null;
}

interface AccountAvatarProps {
  name: string | null | undefined;
  /** 用于稳定配色的键，默认取 name */
  seed?: string;
  size?: number | string;
  className?: string;
}

export const AccountAvatar: React.FC<AccountAvatarProps> = ({ name, seed, size = 40, className }) => {
  const letter = getAvatarLetter(name);
  const palette = PALETTES[hashKey(seed || name || '') % PALETTES.length];
  return (
    <span
      aria-hidden="true"
      className={cn('relative inline-grid shrink-0 place-items-center rounded-full font-bold select-none', className)}
      style={{
        width: size,
        height: size,
        fontSize: typeof size === 'number' ? Math.round(size * 0.4) : `calc(${size} * 0.4)`,
        color: palette.ink,
        background: `radial-gradient(circle at 35% 30%, #ffffff 0%, ${palette.from} 32%, ${palette.to} 100%)`,
        boxShadow: 'inset 0 -1px 2px rgba(0, 0, 0, 0.06), 0 2px 6px -2px rgba(17, 17, 19, 0.12)',
      }}
    >
      {letter ?? <User className="size-[1.05em]" strokeWidth={2.2} />}
    </span>
  );
};

export default AccountAvatar;
