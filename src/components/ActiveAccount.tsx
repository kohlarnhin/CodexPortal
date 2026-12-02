import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useAccounts } from '../hooks/useAccounts';
import { getDisplayedEmail } from '../utils/accountEmail';
import { getAccountApiKey, isApiKeyAccount, maskApiKey } from '../utils/accountAuth';
import PlanBadge, { AuthBadge } from './PlanBadge';
import { ActiveProjectsCard, DualUsageRing, SuccessionCard, TodayTokenCard } from './DashboardCards';
import SwitchConfirmModal from './SwitchConfirmModal';
import { useSmartSchedule } from '../hooks/useSmartSchedule';
import type { Account } from '../types/account';
import SchedulePreview from './SchedulePreview';
import type { CodexLiveUsage, CodexSessionMonitor } from '../types/codexEvents';
import Button from './ui/button';
import { ActionTooltip } from './ui/tooltip';
import { errorMessage, toast } from './ui/toast';
import PageHeader from './ui/page-header';
import { AccountUsageWindow } from '../types/account';
import {
  formatUsageResetAt,
  formatUsageSyncedAt,
  formatUsageWindowLabel,
  getRemainingPercent,
  getUsageTone,
  resolveCurrentUsage,
  type UsageTone,
  formatPercentLabel,
  formatPercentNumber,
  remainingAriaValue,
  formatUsedPercentLabel,
} from '../utils/accountUsage';
import AccountAvatar from './AccountAvatar';
import { Activity, ArrowRight, ChartLine, Check, CircleAlert, Copy, RefreshCw } from 'lucide-react';

interface ActiveAccountProps {
  isEmailMaskingEnabled: boolean;
  onNavigateToAccounts: () => void;
  usageRevision: number;
  liveUsage: CodexLiveUsage;
  onRefreshUsage: () => Promise<void>;
  sessionMonitor: CodexSessionMonitor;
  onRefreshSessions: () => void;
  onViewLogs: () => void;
}

function getRelativeResetTime(resetsAt: number | null): string | null {
  if (!resetsAt) return null;
  const now = Math.floor(Date.now() / 1000);
  const diffSec = resetsAt - now;
  if (diffSec <= 0) return '即将重置';
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    return `约 ${days} 天后`;
  }
  if (hours > 0) {
    return mins > 0 ? `约 ${hours} 小时 ${mins} 分钟后` : `约 ${hours} 小时后`;
  }
  return `约 ${Math.max(1, mins)} 分钟后`;
}

const USAGE_TONE_LABEL: Record<UsageTone, string> = {
  unknown: '额度未知',
  danger: '余量紧张',
  warning: '余量正常',
  success: '余量充裕',
};

const USAGE_TONE_DOT: Record<UsageTone, string> = {
  unknown: 'idle',
  danger: 'error',
  warning: 'warning',
  success: 'success',
};

/** kv 行里的重置时间：今天显示时刻，其余显示日期。 */
function shortReset(resetsAt: number | null): string {
  if (!resetsAt) return '重置时间未知';
  const date = new Date(resetsAt * 1000);
  if (Number.isNaN(date.getTime())) return '重置时间未知';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? `${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 重置`
    : `${date.getMonth() + 1}月${date.getDate()}日`;
}

const KV_LABEL: Record<string, string> = {
  '5 小时额度': '5 小时',
  '周额度': '每周',
  '月额度': '每月',
  '短周期额度': '短周期',
  '长周期额度': '长周期',
};

const ActiveAccount: React.FC<ActiveAccountProps> = ({
  isEmailMaskingEnabled,
  onNavigateToAccounts,
  usageRevision,
  liveUsage,
  onRefreshUsage,
  sessionMonitor,
  onRefreshSessions,
  onViewLogs,
}) => {
  const { accounts, activeAccountId, isLoading, refresh } = useAccounts();
  const [usageError, setUsageError] = useState<string | null>(null);
  const [syncingUsage, setSyncingUsage] = useState(false);
  const [copied, setCopied] = useState(false);
  const smartSchedule = useSmartSchedule();
  const [switchTarget, setSwitchTarget] = useState<Account | null>(null);
  const activeAccountRef = useRef(activeAccountId);
  activeAccountRef.current = activeAccountId;
  const cachedUsageSyncedAt = accounts.find(account => account.id === activeAccountId)?.usage?.syncedAt;

  useEffect(() => {
    if (usageRevision > 0) {
      void refresh(false);
    }
  }, [refresh, usageRevision]);

  useEffect(() => {
    setUsageError(null);
  }, [activeAccountId, cachedUsageSyncedAt, liveUsage.usage?.syncedAt]);

  if (isLoading) {
    return (
      <div className="page-layout">
        <div className="page-header">
          <div className="h-6 w-28 rounded-md bg-[var(--button-fill)] animate-pulse" />
        </div>
        <div className="page-body gap-4">
          <div className="h-24 rounded-[14px] bg-[var(--button-fill)]/70 animate-pulse" />
          <div className="grid grid-cols-2 gap-[var(--workspace-gap)]">
            <div className="h-36 rounded-[14px] bg-[var(--button-fill)]/70 animate-pulse" />
            <div className="h-36 rounded-[14px] bg-[var(--button-fill)]/70 animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  const activeAccount = accounts.find((a) => a.id === activeAccountId);

  if (!activeAccount) {
    return (
      <div className="page-layout">
        <PageHeader title="当前账号" />
        <div className="page-body">
          <div className="bento-empty flex-1">
            <div className="mb-3.5 grid size-11 place-items-center rounded-[12px] bg-[var(--button-fill)] text-muted-foreground">
              <CircleAlert size={20} />
            </div>
            <h3 className="text-title font-semibold text-foreground">未设置活跃账号</h3>
            <p className="mt-1.5 mb-5 max-w-sm text-body text-muted-foreground leading-relaxed">
              当前没有正在使用的 Codex 账号配置。前往账号管理页面启用或添加订阅账号。
            </p>
            <SchedulePreview accounts={accounts} isEmailMaskingEnabled={isEmailMaskingEnabled} className="mb-4 max-w-full" />
            <Button onClick={onNavigateToAccounts} size="sm" className="gap-1.5">
              <span>前往账号管理</span>
              <ArrowRight size={14} />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const usageWindows: Array<{
    window: AccountUsageWindow;
    kind: 'primary' | 'secondary';
  }> = [];
  const isApiKey = isApiKeyAccount(activeAccount);
  const { usage: currentUsage, isLive: displayingLive } = resolveCurrentUsage(activeAccount, liveUsage);
  if (currentUsage?.primary) {
    usageWindows.push({ window: currentUsage.primary, kind: 'primary' });
  }
  if (currentUsage?.secondary) {
    usageWindows.push({ window: currentUsage.secondary, kind: 'secondary' });
  }
  const usageRefreshing = syncingUsage || (liveUsage.accountId === activeAccount.id && liveUsage.isRefreshing);
  const displayedUsageError =
    usageError ?? (liveUsage.accountId === activeAccount.id ? liveUsage.error : null);

  const handleRefreshUsage = async () => {
    setUsageError(null);
    setSyncingUsage(true);
    try {
      if (sessionMonitor.connectionStatus === 'connected') await onRefreshUsage();
      else await invoke('sync_sessions');
      await refresh(false);
    } catch (error: any) {
      if (activeAccountRef.current === activeAccount.id) {
        setUsageError(error?.message || error?.toString() || '额度刷新失败');
      }
    } finally {
      setSyncingUsage(false);
    }
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(activeAccount.name);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const primaryWindow = currentUsage?.primary ?? null;
  const secondaryWindow = currentUsage?.secondary ?? null;
  const primaryLabel = primaryWindow ? `${formatUsageWindowLabel(primaryWindow, 'primary')}剩余` : '额度剩余';
  const sourceLabel = displayingLive
    ? liveUsage.source === 'push'
      ? '实时推送'
      : liveUsage.source === 'manualRead'
        ? '手动读取'
        : '初始额度'
    : '已同步额度';
  const displayName = getDisplayedEmail(activeAccount.name, isEmailMaskingEnabled);

  return (
    <div className="page-layout">
      <PageHeader
        title="当前账号"
        actions={
          <>
            {!isApiKey && (
              <Button variant="outline" size="sm" onClick={() => void handleRefreshUsage()} disabled={usageRefreshing}>
                <RefreshCw size={14} strokeWidth={2} className={usageRefreshing ? 'animate-spin' : ''} />
                {usageRefreshing ? '刷新中…' : '刷新额度'}
              </Button>
            )}
            <ActionTooltip label={smartSchedule.enabled === false ? '开启后按额度自动切换账号，手动切换将停用' : '关闭后停止自动切换，可手动切换账号'}>
              <Button
                variant="outline"
                size="sm"
                aria-pressed={smartSchedule.enabled !== false}
                disabled={smartSchedule.enabled === null || smartSchedule.isSaving}
                onClick={() => {
                  void smartSchedule.setSmartSchedule(smartSchedule.enabled === false).catch(error => {
                    toast.error(errorMessage(error, '智能调度设置失败'));
                  });
                }}
              >
                <span className="bento-status-dot" data-tone={smartSchedule.enabled === false ? undefined : 'success'} aria-hidden="true" />
                智能调度 {smartSchedule.enabled === false ? '已关闭' : '已开启'}
              </Button>
            </ActionTooltip>
          </>
        }
      />

      <div className="page-scroll flex flex-col gap-[var(--workspace-gap)]">
        {!isApiKey && displayedUsageError && (
          <div role="alert" className="bento-tip shrink-0" data-tone="warning">
            <CircleAlert size={15} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
            <span className="flex-1 break-all">{displayedUsageError}</span>
          </div>
        )}

        <div className="grid shrink-0 grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-[var(--workspace-gap)]">
          {/* 账号 + 双环额度 */}
          <section className="dp-card flex min-h-[clamp(312px,36vw,430px)]" aria-label="账号与额度">
            <div className="flex min-w-0 flex-1 items-center justify-center px-[clamp(8px,1.6vw,24px)] py-[var(--card-inset)]">
              {isApiKey ? (
                <div className="max-w-[260px] text-center">
                  <div className="text-[15px] font-semibold text-foreground">官方 API · 按量计费</div>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                    费用计入你的 OpenAI Platform 账户，可在「Token 用量」中查看本地会话消耗。
                  </p>
                </div>
              ) : usageWindows.length > 0 ? (
                <DualUsageRing primary={primaryWindow} secondary={secondaryWindow} primaryLabel={primaryLabel} />
              ) : (
                <div className="max-w-[240px] text-center">
                  <ChartLine size={22} strokeWidth={1.5} className="mx-auto mb-2.5 text-[var(--text-3)]" />
                  <div className="text-[13.5px] font-medium text-foreground">
                    {usageRefreshing ? '正在更新额度…' : currentUsage ? '暂未同步到额度明细' : '等待当前账号额度'}
                  </div>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
                    使用本地会话后同步即可更新额度，实时监听可用时会自动接收推送。
                  </p>
                </div>
              )}
            </div>

            <div className="flex min-w-0 shrink-0 basis-[clamp(182px,46%,300px)] flex-col py-[var(--card-inset)] pr-[var(--card-inset)]">
              <div className="flex min-w-0 items-center gap-[clamp(7px,.9vw,12px)]">
                <AccountAvatar name={displayName} seed={activeAccount.id} size="clamp(32px,3.8vw,44px)" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1">
                    <span className="truncate text-[15px] font-semibold text-foreground select-text" title={displayName}>
                      {displayName}
                    </span>
                    <ActionTooltip label={copied ? '已复制' : '复制账号'}>
                      <button
                        type="button"
                        onClick={handleCopyEmail}
                        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
                        aria-label="复制账号"
                      >
                        {copied ? <Check size={13} strokeWidth={2.5} className="text-success" /> : <Copy size={13} />}
                      </button>
                    </ActionTooltip>
                  </div>
                  <div className="mt-[5px] flex min-w-0 gap-1.5">
                    <PlanBadge planType={activeAccount.chatgptPlanType} accountType={activeAccount.accountType} />
                    <AuthBadge account={activeAccount} />
                  </div>
                </div>
              </div>

              <div className="dp-kv mt-[22px]">
                {usageWindows.map(({ window, kind }) => {
                  const remaining = getRemainingPercent(window);
                  const label = formatUsageWindowLabel(window, kind);
                  const reset = shortReset(window.resetsAt);
                  return (
                    <div key={kind}>
                      <span className="flex min-w-0 items-center gap-1.5">
                        <i
                          className="size-2 shrink-0 rounded-full"
                          style={{ background: getUsageTone(remaining) === 'danger' ? 'var(--destructive)' : kind === 'primary' ? '#F97316' : '#6366F1' }}
                          aria-hidden="true"
                        />
                        <span className="truncate" title={label}>{KV_LABEL[label] ?? label.replace(/额度$/, '')}</span>
                      </span>
                      <span className="dp-num flex min-w-0 items-center gap-1 whitespace-nowrap">
                        <span className="shrink-0">{remaining === null ? '—' : formatPercentLabel(remaining)}</span>
                        <span className="truncate" title={reset}>· {reset}</span>
                      </span>
                    </div>
                  );
                })}
                <div>
                  <span className="shrink-0">{activeAccount.resetCredits ? '重置卡' : '凭据'}</span>
                  <span className="truncate" title={activeAccount.notes || undefined}>
                    {activeAccount.resetCredits
                      ? `×${activeAccount.resetCredits.availableCount}`
                      : activeAccount.notes || (isApiKey ? maskApiKey(getAccountApiKey(activeAccount)) : 'Codex 活跃会话')}
                  </span>
                </div>
              </div>

              {currentUsage && (
                <div className="mt-auto flex items-center gap-1.5 pt-5 text-[12px] text-[var(--text-3)]">
                  <Activity size={13} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">
                    {sourceLabel} · {formatUsageSyncedAt(currentUsage.syncedAt).replace('更新于 ', '')}
                  </span>
                  <button type="button" onClick={onViewLogs} className="shrink-0 cursor-pointer hover:text-foreground">
                    查看日志
                  </button>
                </div>
              )}
            </div>
          </section>

          <SuccessionCard
            accounts={accounts}
            activeAccountId={activeAccountId}
            isEmailMaskingEnabled={isEmailMaskingEnabled}
            manualSwitch={smartSchedule.enabled === false ? setSwitchTarget : undefined}
          />
        </div>

        <SwitchConfirmModal
          target={switchTarget}
          current={activeAccount}
          isEmailMaskingEnabled={isEmailMaskingEnabled}
          onClose={() => setSwitchTarget(null)}
          onSwitched={() => void refresh(false)}
        />

        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] gap-[var(--workspace-gap)]">
          <ActiveProjectsCard monitor={sessionMonitor} onRefresh={onRefreshSessions} />
          <TodayTokenCard />
        </div>
      </div>
    </div>
  );
};

export default ActiveAccount;
