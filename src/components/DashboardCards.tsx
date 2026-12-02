import React, { useEffect, useId, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Folder, RefreshCw, Repeat2 } from 'lucide-react';
import { ActionTooltip } from './ui/tooltip';
import type { Account, AccountUsageWindow } from '../types/account';
import type { CodexActiveSession, CodexSessionMonitor } from '../types/codexEvents';
import type { DailyTokenUsage } from '../types/session';
import { useScheduleStatus } from '../hooks/useScheduleStatus';
import { getDisplayedEmail } from '../utils/accountEmail';
import { isApiKeyAccount } from '../utils/accountAuth';
import { formatPercentLabel, formatPercentNumber, getRemainingPercent, getUsageTone } from '../utils/accountUsage';
import { formatTokens } from '../utils/format';
import AccountAvatar from './AccountAvatar';
import { getPlanLabel } from './PlanBadge';

/* ---------- 双环额度（外环 5 小时、内环每周） ---------- */

function arcPath(cx: number, cy: number, r: number, percent: number) {
  const value = Math.max(0, Math.min(99.999, percent));
  const a0 = -Math.PI / 2;
  const a1 = a0 + (value / 100) * Math.PI * 2;
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${value > 50 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export const DualUsageRing: React.FC<{
  primary: AccountUsageWindow | null;
  secondary: AccountUsageWindow | null;
  primaryLabel: string;
  size?: number;
}> = ({ primary, secondary, primaryLabel, size = 300 }) => {
  const gid = useId().replace(/:/g, '');
  const p = primary ? getRemainingPercent(primary) : null;
  const s = secondary ? getRemainingPercent(secondary) : null;
  const scale = size / 300;
  const stroke = 20 * scale;
  const center = size / 2;
  const rings = [
    { r: 128 * scale, value: p, grad: `${gid}a`, danger: getUsageTone(p) === 'danger' },
    { r: 96 * scale, value: s, grad: `${gid}b`, danger: getUsageTone(s) === 'danger' },
  ];
  const headline = p ?? s;
  return (
    <div
      role="img"
      aria-label={`${primaryLabel}${p === null ? '未知' : formatPercentLabel(p)}${s === null ? '' : `，每周剩余 ${formatPercentLabel(s)}`}`}
      className="relative shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={`${gid}a`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#FDBA74" />
            <stop offset="1" stopColor="#F43F5E" />
          </linearGradient>
          <linearGradient id={`${gid}b`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#C4B5FD" />
            <stop offset="1" stopColor="#6366F1" />
          </linearGradient>
        </defs>
        {rings.map(ring => (
          <g key={ring.grad}>
            <circle cx={center} cy={center} r={ring.r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
            {ring.value !== null && ring.value > 0 && (
              <path
                d={arcPath(center, center, ring.r, ring.value)}
                fill="none"
                stroke={ring.danger ? 'var(--destructive)' : `url(#${ring.grad})`}
                strokeWidth={stroke}
                strokeLinecap="round"
              />
            )}
          </g>
        ))}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="dp-num leading-none font-semibold text-foreground" style={{ fontSize: 50 * scale, letterSpacing: '-0.04em' }}>
          {headline === null ? '—' : `${formatPercentNumber(headline)}%`}
        </span>
        <span className="mt-2 text-[13px] text-muted-foreground">{p !== null ? primaryLabel : '额度未知'}</span>
      </div>
    </div>
  );
};

/* ---------- 预计接替 ---------- */

function resetHint(window: AccountUsageWindow | null | undefined): string | null {
  if (!window?.resetsAt) return null;
  const date = new Date(window.resetsAt * 1000);
  const clock = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return date.getTime() <= Date.now() ? `${clock} 已重置` : `${clock} 重置`;
}

function primaryRemaining(account: Account): number | null {
  const window = account.usage?.primary ?? account.usage?.secondary ?? null;
  return window ? getRemainingPercent(window) : null;
}

export const SuccessionCard: React.FC<{
  accounts: Account[];
  activeAccountId: string | null;
  isEmailMaskingEnabled: boolean;
  /** 智能调度关闭时提供：点「立即切换」打开确认弹窗 */
  manualSwitch?: (account: Account) => void;
}> = ({ accounts, activeAccountId, isEmailMaskingEnabled, manualSwitch }) => {
  const { status, unavailable } = useScheduleStatus();
  const nextAccount = status?.next ? accounts.find(account => account.id === status.next?.id) ?? null : null;
  const later = useMemo(
    () =>
      accounts
        .filter(account =>
          account.enabled &&
          !isApiKeyAccount(account) &&
          account.id !== activeAccountId &&
          account.id !== nextAccount?.id &&
          (primaryRemaining(account) ?? 0) > 0,
        )
        .sort((a, b) => (primaryRemaining(b) ?? 0) - (primaryRemaining(a) ?? 0))
        .slice(0, 2),
    [accounts, activeAccountId, nextAccount?.id],
  );

  const name = (account: Account) => getDisplayedEmail(account.name, isEmailMaskingEnabled);
  const sub = (account: Account) => {
    const plan = getPlanLabel(account.chatgptPlanType, account.accountType);
    const hint = account.resetCredits?.availableCount ? `重置卡 ×${account.resetCredits.availableCount}` : resetHint(account.usage?.primary);
    return [plan, hint].filter(Boolean).join(' · ');
  };

  let emptyText: string | null = null;
  if (unavailable) emptyText = '调度状态暂不可用';
  else if (status?.allExhausted) emptyText = '所有账号额度已用完';
  else if (status && !nextAccount) emptyText = '暂无可接替的账号';

  return (
    <section className="dp-card flex min-h-[430px] flex-col" aria-label="预计接替">
      <div className="dp-card-head">
        <h3>预计接替</h3>
        <span className="dp-sub">{manualSwitch ? '智能调度已关闭' : '额度耗尽时自动切换'}</span>
      </div>
      {nextAccount ? (
        <div className="dp-glass mx-[22px] mt-[18px] flex items-center gap-3 rounded-[18px] p-4">
          <AccountAvatar name={name(nextAccount)} seed={nextAccount.id} size={42} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold text-foreground">{name(nextAccount)}</div>
            <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{sub(nextAccount)}</div>
          </div>
          <div className="dp-num text-[26px] font-semibold text-foreground">
            {status?.next ? `${formatPercentNumber(status.next.remainingPercent)}%` : '—'}
          </div>
        </div>
      ) : (
        <div className="mx-[22px] mt-[18px] rounded-[18px] bg-[var(--kv-fill)] px-4 py-5 text-[13px] text-muted-foreground">
          {emptyText ?? '正在读取调度状态…'}
        </div>
      )}
      {later.length > 0 && (
        <>
          <div className="mx-[26px] mt-[18px] mb-0.5 text-[12px] text-[var(--text-3)]">之后</div>
          {later.map(account => {
            const remaining = primaryRemaining(account);
            return (
              <div key={account.id} className="flex items-center gap-3 px-[26px] py-[9px]">
                <AccountAvatar name={name(account)} seed={account.id} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-semibold text-foreground">{name(account)}</div>
                  <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{sub(account)}</div>
                </div>
                <span className="dp-num text-[14px] font-semibold text-foreground">
                  {remaining === null ? '—' : formatPercentLabel(remaining)}
                </span>
              </div>
            );
          })}
        </>
      )}
      <div className="mt-auto px-[22px] pt-4 pb-[22px]">
        {manualSwitch ? (
          nextAccount && (
            <button type="button" className="dp-btn w-full" onClick={() => manualSwitch(nextAccount)}>
              <Repeat2 size={17} strokeWidth={2} aria-hidden="true" />
              立即切换到 {name(nextAccount).split('@')[0]}
            </button>
          )
        ) : (
          <p className="text-center text-[12px] text-[var(--text-3)]">智能调度开启中 · 额度耗尽时自动切换</p>
        )}
      </div>
    </section>
  );
};

/* ---------- 活跃项目 ---------- */

interface ActiveProject {
  key: string;
  name: string;
  path: string;
  sessionCount: number;
  lastActivityAt: number;
}

function shortenPath(cwd: string) {
  return cwd.replace(/\\/g, '/').replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
}

function groupProjects(sessions: CodexActiveSession[]): ActiveProject[] {
  const map = new Map<string, ActiveProject>();
  for (const session of sessions) {
    const cwd = session.cwd?.replace(/\\/g, '/').replace(/\/+$/, '') || null;
    const key = cwd ?? 'unknown';
    const existing = map.get(key);
    if (existing) {
      existing.sessionCount += 1;
      existing.lastActivityAt = Math.max(existing.lastActivityAt, session.lastActivityAt);
    } else {
      map.set(key, {
        key,
        name: cwd ? cwd.split('/').filter(Boolean).pop() ?? cwd : '未识别项目',
        path: cwd ? shortenPath(cwd) : '—',
        sessionCount: 1,
        lastActivityAt: session.lastActivityAt,
      });
    }
  }
  return [...map.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.key.localeCompare(b.key));
}

export const ActiveProjectsCard: React.FC<{ monitor: CodexSessionMonitor; onRefresh: () => void }> = ({ monitor, onRefresh }) => {
  const projects = groupProjects(monitor.sessions).slice(0, 3);
  const total = monitor.activeCount ?? monitor.sessions.length;
  const connected = monitor.connectionStatus === 'connected';
  return (
    <section className="dp-card min-h-[262px]" aria-label="活跃项目">
      <div className="dp-card-head">
        <h3>活跃项目</h3>
        {connected ? (
          <span className="flex items-center gap-1.5">
            {monitor.discoveryFailed ? (
              <span className="dp-chip" data-tone="warning" title="会话发现失败，可手动刷新重试">刷新待重试</span>
            ) : (
              <span className="dp-chip" data-tone={total > 0 ? 'success' : undefined}>
                <span className="bento-status-dot size-1.5" data-tone={total > 0 ? 'success' : undefined} aria-hidden="true" />
                {total} 个会话
              </span>
            )}
            <ActionTooltip label={monitor.isRefreshing ? '正在刷新…' : '刷新活跃项目'}>
              <button
                type="button"
                onClick={onRefresh}
                disabled={monitor.isRefreshing}
                aria-label="刷新活跃项目"
                className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw size={13} strokeWidth={2} className={monitor.isRefreshing ? 'animate-spin motion-reduce:animate-none' : ''} />
              </button>
            </ActionTooltip>
          </span>
        ) : (
          <span className="dp-chip">{monitor.connectionStatus === 'connecting' ? '连接中' : '监听不可用'}</span>
        )}
      </div>
      {projects.length > 0 ? (
        <ul className="pt-2">
          {projects.map(project => (
            <li key={project.key} className="flex items-center gap-3 px-[22px] py-[11px]">
              <span className="dp-ib"><Folder size={17} strokeWidth={1.8} /></span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-foreground">{project.name}</div>
                <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground" title={project.path}>{project.path}</div>
              </div>
              <span className="dp-num shrink-0 text-[14px] font-semibold text-foreground">
                {project.sessionCount}
                <span className="font-medium text-[var(--text-3)]"> 会话</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex h-[190px] flex-col items-center justify-center gap-1 px-6 text-center">
          <span className="text-[13.5px] font-medium text-foreground">
            {connected ? '暂无活跃项目' : '未连接到 Codex 会话监听'}
          </span>
          <span className="text-[12.5px] text-muted-foreground">
            {connected ? '有会话运行时会显示在这里，空闲 5 分钟后移出' : '启动 Codex app-server 后会自动连接'}
          </span>
        </div>
      )}
    </section>
  );
};

/* ---------- 今日 Token（近 7 天柱，今天高亮） ---------- */

function dateKey(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const TodayTokenCard: React.FC = () => {
  const [days, setDays] = useState<DailyTokenUsage[] | null>(null);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const load = async () => {
      const start = new Date();
      start.setDate(start.getDate() - 6);
      try {
        const data = await invoke<DailyTokenUsage[]>('get_token_usage', { startDate: dateKey(start), endDate: dateKey(new Date()) });
        if (!disposed) setDays(Array.isArray(data) ? data : []);
      } catch {
        if (!disposed) setDays([]);
      }
    };
    for (const event of ['session-sync-completed', 'sessions-reset']) {
      void listen(event, () => { if (!disposed) void load(); })
        .then(stop => (disposed ? stop() : unlisteners.push(stop)))
        .catch(() => {});
    }
    void load();
    return () => {
      disposed = true;
      unlisteners.forEach(stop => stop());
    };
  }, []);

  const series = useMemo(() => {
    const byDate = new Map((days ?? []).map(day => [day.date, day]));
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const key = dateKey(date);
      return { key, label: index === 6 ? '今天' : `${date.getMonth() + 1}/${date.getDate()}`, day: byDate.get(key) ?? null };
    });
  }, [days]);

  const today = series[6].day;
  const yesterday = series[5].day;
  const max = Math.max(1, ...series.map(item => item.day?.totalTokens ?? 0));
  const cacheRate = today && today.inputTokens > 0 ? Math.round((today.cachedInputTokens / today.inputTokens) * 100) : null;
  const delta = today && yesterday && yesterday.totalTokens > 0
    ? Math.round(((today.totalTokens - yesterday.totalTokens) / yesterday.totalTokens) * 100)
    : null;

  return (
    <section className="dp-card min-h-[262px]" aria-label="今日 Token">
      <div className="dp-card-head">
        <h3>今日 Token</h3>
        {delta !== null && (
          <span className="dp-sub">
            较昨日 <b className="font-semibold text-foreground">{delta > 0 ? '+' : ''}{delta}%</b>
          </span>
        )}
      </div>
      <div className="flex items-end gap-7 px-[22px] pt-4 pb-5">
        <div className="pb-7">
          <div className="dp-num text-[38px] leading-none font-semibold text-foreground">
            {days === null ? '—' : formatTokens(today?.totalTokens ?? 0)}
          </div>
          <div className="mt-2 text-[12.5px] text-muted-foreground">
            {cacheRate === null ? '今日暂无用量' : `缓存命中 ${cacheRate}%`}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex h-[110px] items-end gap-2" aria-hidden="true">
            {series.map((item, index) => {
              const value = item.day?.totalTokens ?? 0;
              const isToday = index === 6;
              return (
                <div
                  key={item.key}
                  className="flex-1 rounded-[5px]"
                  style={{
                    height: Math.max(4, (value / max) * 104),
                    background: isToday
                      ? 'linear-gradient(180deg, #FDBA74, #F43F5E)'
                      : value > 0 ? 'var(--usage-primary-track)' : 'var(--track)',
                  }}
                  title={`${item.label} · ${formatTokens(value)}`}
                />
              );
            })}
          </div>
          <div className="mt-2 flex gap-2 text-[11px] text-[var(--text-3)]">
            {series.map((item, index) => (
              <span key={item.key} className={`flex-1 text-center ${index === 6 ? 'font-medium text-foreground' : ''}`}>{item.label}</span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
