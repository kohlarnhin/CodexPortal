import { Account, AccountUsage, AccountUsageWindow } from '../types/account';

export function getRemainingPercent(window: AccountUsageWindow): number | null {
  if (window.usedPercent === null || !Number.isFinite(window.usedPercent)) return null;
  return Math.max(0, Math.min(100, 100 - window.usedPercent));
}

export function formatUsageWindowLabel(
  window: AccountUsageWindow,
  fallback: 'primary' | 'secondary',
): string {
  const minutes = window.windowMinutes;
  if (!minutes || minutes <= 0) {
    return fallback === 'primary' ? '短周期额度' : '长周期额度';
  }
  if (minutes === 300) return '5 小时额度';
  if (minutes === 10_080) return '周额度';
  if (minutes >= 38_880 && minutes <= 46_080) return '月额度';
  if (minutes % 1_440 === 0) return `${minutes / 1_440} 天额度`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时额度`;
  return `${minutes} 分钟额度`;
}

export function formatUsageResetAt(resetsAt: number | null): string {
  if (!resetsAt) return '重置时间未知';
  const resetDate = new Date(resetsAt * 1_000);
  if (Number.isNaN(resetDate.getTime())) return '重置时间未知';

  return `${new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(resetDate)} 重置`;
}

export function formatUsageSyncedAt(syncedAt: string): string {
  const syncedDate = new Date(syncedAt);
  if (Number.isNaN(syncedDate.getTime())) return '更新时间未知';

  return `更新于 ${new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(syncedDate)}`;
}

/** 短周期（primary）窗口是否已用尽（剩余 0%）。 */
export function isShortCycleExhausted(usage: AccountUsage | null): boolean {
  const primary = usage?.primary;
  return !!primary && primary.usedPercent !== null && primary.usedPercent >= 100;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '未知时间';

  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/**
 * 下次自动刷新时间文案：额度用尽 → 重置后刷新；否则显示具体刷新时刻。
 * nextRefreshAt 由后端在每次刷新成功后计算并持久化。
 */
export function formatNextRefreshAt(
  nextRefreshAt: string | null | undefined,
  usage: AccountUsage | null,
): string {
  if (isShortCycleExhausted(usage)) {
    if (nextRefreshAt) return `额度已用完 · 重置后刷新（${formatDateTime(nextRefreshAt)}）`;
    return '额度已用完 · 重置后自动刷新';
  }
  if (nextRefreshAt) return `下次刷新 ${formatDateTime(nextRefreshAt)}`;
  return '等待自动刷新';
}

export type UsageTone = 'unknown' | 'danger' | 'warning' | 'success';

/** 剩余额度分档：≤20% 紧张、≤50% 正常、其余充裕。 */
export function getUsageTone(remainingPercent: number | null): UsageTone {
  if (remainingPercent === null) return 'unknown';
  if (remainingPercent <= 20) return 'danger';
  if (remainingPercent <= 50) return 'warning';
  return 'success';
}

/**
 * 当前账号应展示的额度：实时推送与本地缓存取较新的一份。
 * 同步后的缓存可比上一条推送更新；无订阅时仍显示正常同步的账号额度。
 */
export function resolveCurrentUsage(
  account: { id: string; usage: AccountUsage | null; accountType?: Account['accountType'] },
  live: { accountId: string | null; usage: AccountUsage | null },
): { usage: AccountUsage | null; isLive: boolean } {
  if (account.accountType === 'openai_api_key') return { usage: null, isLive: false };
  const pushed = live.accountId === account.id ? live.usage : null;
  const pushedAt = pushed ? Date.parse(pushed.syncedAt) : NaN;
  const cachedAt = account.usage ? Date.parse(account.usage.syncedAt) : NaN;
  const isLive = pushed !== null && Number.isFinite(pushedAt)
    && (!Number.isFinite(cachedAt) || pushedAt >= cachedAt);
  return { usage: isLive ? pushed : account.usage, isLive };
}

/** 展示用百分比文案（剩余或已用）：0 < x < 1 显示「不足 1%」，接近满额（99 < x < 100）显示 99%，避免取整造成误读。 */
export function formatPercentLabel(remaining: number): string {
  if (remaining > 0 && remaining < 1) return '不足 1%';
  if (remaining > 99 && remaining < 100) return '99%';
  return `${Math.round(remaining)}%`;
}

/** 环中心的大号数字：与 formatPercentLabel 保持一致。 */
export function formatPercentNumber(remaining: number): string {
  if (remaining > 0 && remaining < 1) return '<1';
  if (remaining > 99 && remaining < 100) return '99';
  return String(Math.round(remaining));
}

/** meter 的 aria-valuenow：保留一位小数，不把微量余量报成 0。 */
export function remainingAriaValue(remaining: number): number {
  const clamped = Math.min(100, Math.max(0, remaining));
  if (clamped <= 0 || clamped >= 100) return clamped;
  // 0 和 100 只留给真实端点
  return Math.min(99.9, Math.max(0.1, Math.round(clamped * 10) / 10));
}

/** 已用百分比文案：常规区间由剩余的取整值推导，保证两者合计 100%；两端沿用特殊文案。 */
export function formatUsedPercentLabel(remaining: number): string {
  const used = Math.min(100, Math.max(0, 100 - remaining));
  if ((used > 0 && used < 1) || (used > 99 && used < 100)) return formatPercentLabel(used);
  return `${100 - Math.round(Math.min(100, Math.max(0, remaining)))}%`;
}
