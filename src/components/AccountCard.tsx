import React, { useState } from 'react';
import { Account, AccountUsageWindow } from '../types/account';
import { getDisplayedEmail } from '../utils/accountEmail';
import PlanBadge, { AuthBadge } from './PlanBadge';
import AccountAvatar from './AccountAvatar';
import { getAccountApiKey, isApiKeyAccount, maskApiKey } from '../utils/accountAuth';
import Button from './ui/button';
import { ActionTooltip } from './ui/tooltip';
import { errorMessage, toast } from './ui/toast';
import { cn } from '../lib/utils';
import {
  formatUsageResetAt,
  formatUsageSyncedAt,
  formatUsageWindowLabel,
  getRemainingPercent,
  formatPercentLabel,
  getUsageTone,
} from '../utils/accountUsage';
import { ChartLine, LoaderCircle, PenLine, Power, PowerOff, RefreshCw, Ticket, Trash2, Zap } from 'lucide-react';

interface AccountCardProps {
  account: Account;
  isActive: boolean;
  isEmailMaskingEnabled: boolean;
  onEdit: (account: Account) => void;
  onSetEnabled: (id: string, enabled: boolean) => Promise<void>;
  onDelete: (id: string) => void;
  onRefreshUsage: (id: string) => void;
  onActivateWindow: (account: Account) => void;
  onShowReset: (account: Account) => void;
  isUsageRefreshing: boolean;
  /** 智能调度关闭时提供：显示「切换」按钮 */
  onSwitch?: (account: Account) => void;
}

const SHORT_LABEL: Record<string, string> = { '5 小时额度': '5 小时', '周额度': '每周', '月额度': '每月' };

function resetClock(resetsAt: number | null): string | null {
  if (!resetsAt) return null;
  const date = new Date(resetsAt * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 设计稿账号卡额度条：「5 小时 · 14:32 重置」+ 剩余百分比 + 彩色细条。 */
const UsageBar = ({ window, kind, first }: { window: AccountUsageWindow; kind: 'primary' | 'secondary'; first: boolean }) => {
  const remaining = getRemainingPercent(window);
  const label = formatUsageWindowLabel(window, kind);
  const clock = resetClock(window.resetsAt);
  const detail = `${SHORT_LABEL[label] ?? label}${clock ? ` · ${clock} 重置` : ''}`;
  const exhausted = remaining !== null && remaining <= 0;
  return (
    <div className={first ? '' : 'mt-3'}>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
        <span className="truncate" title={detail}>{detail}</span>
        <span className={cn('dp-num shrink-0 font-semibold', exhausted ? 'text-destructive' : 'text-foreground')}>
          {remaining === null ? '未知' : exhausted ? '已用完' : formatPercentLabel(remaining)}
        </span>
      </div>
      <div
        className="dp-bar"
        data-kind={kind}
        data-tone={getUsageTone(remaining) === 'danger' ? 'danger' : undefined}
        role="meter"
        aria-label={`${label}剩余`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={remaining ?? 0}
      >
        <i style={{ width: `${remaining ?? 0}%` }} />
      </div>
    </div>
  );
};

const AccountCard: React.FC<AccountCardProps> = ({
  account,
  isActive,
  isEmailMaskingEnabled,
  onEdit,
  onSetEnabled,
  onDelete,
  onRefreshUsage,
  onActivateWindow,
  onShowReset,
  isUsageRefreshing,
  onSwitch,
}) => {
  const [isSavingEnabled, setIsSavingEnabled] = useState(false);
  const isApiKey = isApiKeyAccount(account);
  const canSendTest = account.enabled && (isApiKey ? account.canActivate : account.canRefreshUsage);
  const enabledLabel = isUsageRefreshing
    ? '该账号正在刷新，请稍候'
    : account.enabled
      ? '禁用账号'
      : '启用账号';

  const handleToggleEnabled = async () => {
    setIsSavingEnabled(true);
    try {
      await onSetEnabled(account.id, !account.enabled);
    } catch (error) {
      toast.error(errorMessage(error), { title: '账号状态修改失败' });
    } finally {
      setIsSavingEnabled(false);
    }
  };

  const usageWindows: Array<{
    window: AccountUsageWindow;
    kind: 'primary' | 'secondary';
  }> = [];
  if (account.usage?.primary) {
    usageWindows.push({ window: account.usage.primary, kind: 'primary' });
  }
  if (account.usage?.secondary) {
    usageWindows.push({ window: account.usage.secondary, kind: 'secondary' });
  }

  const displayName = getDisplayedEmail(account.name, isEmailMaskingEnabled);
  const canSwitch = Boolean(onSwitch) && !isActive && account.enabled && (isApiKey ? account.canActivate : account.canRefreshUsage);
  const maskedKey = isApiKey ? maskApiKey(getAccountApiKey(account)) : '';

  return (
    <div
      className={cn(
        '@container/card dp-card flex h-full min-h-[246px] min-w-0 flex-col transition-shadow',
        isActive && 'bento-card-selected',
      )}
    >
      <div className="flex flex-1 flex-col px-[var(--card-inset)] pt-[var(--card-inset)] pb-4">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-[clamp(6px,3.5cqw,12px)] gap-y-1">
          <span className={cn('row-span-2 flex', !account.enabled && 'opacity-50 grayscale')}>
            <AccountAvatar name={displayName} seed={account.id} size="clamp(29px,13cqw,40px)" />
          </span>
          <h3 className={cn('truncate text-[14px] font-semibold text-foreground select-text', !account.enabled && 'opacity-50')} title={displayName}>
            {displayName}
          </h3>
          {isActive ? (
            <span className="dp-chip" data-tone="success">使用中</span>
          ) : !account.enabled ? (
            <span className="dp-chip">已禁用</span>
          ) : canSwitch ? (
            <button type="button" className="dp-pill h-[30px] shrink-0 px-3 text-[12.5px]" onClick={() => onSwitch?.(account)}>
              切换
            </button>
          ) : null}
          <div className={cn('col-span-2 col-start-2 row-start-2 flex min-w-0 items-center gap-[clamp(3px,1.6cqw,6px)] [&_.dp-chip]:px-[clamp(5px,2.3cqw,8px)]', !account.enabled && 'opacity-50')}>
            <PlanBadge planType={account.chatgptPlanType} accountType={account.accountType} />
            <AuthBadge account={account} />
            {!isApiKey && account.resetCredits && account.resetCredits.availableCount > 0 && (
              <button type="button" onClick={() => onShowReset(account)} className="dp-chip cursor-pointer hover:text-foreground">
                重置卡 ×{account.resetCredits.availableCount}
              </button>
            )}
          </div>
        </div>

        <div className={cn('mt-auto pt-5', !account.enabled && 'opacity-50')}>
          {isApiKey ? (
            <div>
              <div className="text-[12.5px] text-muted-foreground">官方 API · 按量计费</div>
              <code className="dp-num mt-1 block truncate text-[clamp(14px,6cqw,20px)] font-semibold text-foreground" title={maskedKey}>
                {maskedKey}
              </code>
            </div>
          ) : usageWindows.length > 0 ? (
            usageWindows.map(({ window, kind }, index) => (
              <UsageBar key={kind} window={window} kind={kind} first={index === 0} />
            ))
          ) : (
            <div className="flex items-center gap-2.5 rounded-[14px] bg-[var(--kv-fill)] px-3.5 py-3">
              <ChartLine size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-foreground">
                  {account.canRefreshUsage ? '尚未同步额度' : '暂无可用认证，无法同步额度'}
                </p>
                <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                  {!account.enabled
                    ? '账号已禁用，启用后可刷新额度'
                    : account.canRefreshUsage
                      ? '点击刷新按钮获取最新额度'
                      : '请为该账号配置 PAT 或完成 OAuth 登录'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5 border-t border-[var(--card-line)] px-[clamp(7px,5cqw,16px)] py-1.5">
        <span className={cn('min-w-0 truncate pl-1.5 text-[11.5px] text-[var(--text-3)]', !account.enabled && 'opacity-50')} title={account.notes || undefined}>
          {account.notes
            ? account.notes
            : account.usage
              ? formatUsageSyncedAt(account.usage.syncedAt)
              : `更新于 ${new Date(account.updatedAt).toLocaleDateString()}`}
        </span>
        <div className="flex min-w-0 shrink-0 items-center [&_button]:size-[clamp(22px,10.5cqw,28px)]">
          <ActionTooltip label={!account.enabled ? '账号已禁用' : canSendTest ? isApiKey ? '发送 API 测试消息（按量计费）' : '额度窗口激活（发送测试消息并消耗额度）' : '该账号暂无可用认证'}>
            <span className="inline-flex">
              <Button variant="ghost" size="icon-sm" onClick={() => onActivateWindow(account)} disabled={!canSendTest} aria-label={isApiKey ? '测试 API Key' : '额度窗口激活'}>
                <Zap size={13.5} />
              </Button>
            </span>
          </ActionTooltip>
          {!isApiKey && (
            <ActionTooltip label={!account.enabled ? '账号已禁用' : account.canRefreshUsage ? (isUsageRefreshing ? '正在刷新额度…' : '刷新额度') : '该账号暂无可用认证'}>
              <span className="inline-flex">
                <Button variant="ghost" size="icon-sm" onClick={() => onRefreshUsage(account.id)} disabled={!account.enabled || !account.canRefreshUsage || isUsageRefreshing} aria-label="刷新额度">
                  <RefreshCw size={13.5} className={isUsageRefreshing ? 'animate-spin' : ''} />
                </Button>
              </span>
            </ActionTooltip>
          )}
          {!isApiKey && (
            <ActionTooltip label="查看重置卡详情">
              <Button variant="ghost" size="icon-sm" onClick={() => onShowReset(account)} aria-label="查看重置卡详情">
                <Ticket size={13.5} />
              </Button>
            </ActionTooltip>
          )}
          <ActionTooltip label={enabledLabel}>
            <span className="inline-flex">
              <Button type="button" variant="ghost" size="icon-sm" disabled={isSavingEnabled || isUsageRefreshing} aria-label={account.enabled ? '禁用账号' : '启用账号'} onClick={() => void handleToggleEnabled()}>
                {isSavingEnabled ? <LoaderCircle size={13.5} className="animate-spin" /> : account.enabled ? <PowerOff size={13.5} /> : <Power size={13.5} />}
              </Button>
            </span>
          </ActionTooltip>
          <ActionTooltip label="编辑账号配置">
            <Button variant="ghost" size="icon-sm" onClick={() => onEdit(account)} aria-label="编辑账号">
              <PenLine size={13.5} />
            </Button>
          </ActionTooltip>
          <ActionTooltip label="删除账号">
            <Button variant="ghost" size="icon-sm" onClick={() => onDelete(account.id)} aria-label="删除账号" className="hover:bg-destructive/10 hover:text-destructive">
              <Trash2 size={13.5} />
            </Button>
          </ActionTooltip>
        </div>
      </div>
    </div>
  );
};

export default AccountCard;
