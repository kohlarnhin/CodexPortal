import React, { useEffect } from 'react';
import { UserPlus } from 'lucide-react';
import { useAccounts } from '../hooks/useAccounts';
import type { CodexLiveUsage } from '../types/codexEvents';
import type { AccountUsageWindow } from '../types/account';
import { getDisplayedEmail } from '../utils/accountEmail';
import { isApiKeyAccount } from '../utils/accountAuth';
import {
  formatUsageWindowLabel,
  getRemainingPercent,
  getUsageTone,
  resolveCurrentUsage,
  formatPercentLabel,
  remainingAriaValue,
} from '../utils/accountUsage';
import { getPlanLabel } from './PlanBadge';
import AccountAvatar from './AccountAvatar';

interface SidebarAccountStatusProps {
  isEmailMaskingEnabled: boolean;
  usageRevision: number;
  liveUsage: CodexLiveUsage;
  onOpenDashboard: () => void;
  onOpenAccounts: () => void;
}

const SHORT_LABEL: Record<string, string> = { '5 小时额度': '5 小时', '周额度': '每周', '月额度': '每月' };

const MiniMeter = ({ window, kind }: { window: AccountUsageWindow; kind: 'primary' | 'secondary' }) => {
  const remaining = getRemainingPercent(window);
  const label = formatUsageWindowLabel(window, kind);
  const tone = getUsageTone(remaining);
  return (
    <div>
      <div className="mt-[clamp(6px,.9vw,11px)] mb-1 flex items-center justify-between gap-2 text-[11.5px] leading-4 text-muted-foreground">
        <span className="truncate">{SHORT_LABEL[label] ?? label}</span>
        <span className="dp-num shrink-0 font-semibold text-foreground">
          {remaining === null ? '—' : formatPercentLabel(remaining)}
        </span>
      </div>
      <div
        {...(remaining === null
          ? { role: 'img', 'aria-label': `${label}：额度未知` }
          : {
              role: 'meter',
              'aria-label': `${label}剩余`,
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': remainingAriaValue(remaining),
              'aria-valuetext': `剩余 ${formatPercentLabel(remaining)}`,
            })}
        className="dp-bar h-[clamp(4px,.45vw,6px)]"
        data-kind={kind}
        data-tone={tone === 'danger' ? 'danger' : undefined}
      >
        <i style={{ width: `${remaining ?? 0}%` }} />
      </div>
    </div>
  );
};

/** 侧边栏底部：当前账号与额度速览（Bento 卡片样式）。 */
const SidebarAccountStatus: React.FC<SidebarAccountStatusProps> = ({
  isEmailMaskingEnabled,
  usageRevision,
  liveUsage,
  onOpenDashboard,
  onOpenAccounts,
}) => {
  const { accounts, activeAccountId, isLoading, refresh } = useAccounts();

  useEffect(() => {
    if (usageRevision > 0) void refresh(false);
  }, [refresh, usageRevision]);

  if (isLoading) {
    return <div className="h-[88px] animate-pulse rounded-[12px] bg-[var(--button-fill)]/70" />;
  }

  const account = accounts.find(item => item.id === activeAccountId);
  if (!account) {
    return (
      <button
        type="button"
        data-no-press
        onClick={onOpenAccounts}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border border-dashed border-[var(--hairline-control)] px-3 py-2.5 text-left text-label text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
      >
        <UserPlus size={14} className="shrink-0" />
        未设置当前账号
      </button>
    );
  }

  const { usage } = resolveCurrentUsage(account, liveUsage);

  const planLabel = getPlanLabel(account.chatgptPlanType, account.accountType);
  const displayName = getDisplayedEmail(account.name, isEmailMaskingEnabled);

  return (
    <button
      type="button"
      data-no-press
      onClick={onOpenDashboard}
      aria-label="查看当前账号"
      className="w-full cursor-pointer rounded-[18px] border border-[var(--pill-line)] p-[clamp(8px,1.1vw,14px)] text-left outline-none transition-colors hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-ring/25"
    >
      <div className="flex min-w-0 items-center gap-[9px]">
        <AccountAvatar name={displayName} seed={account.id} size="clamp(24px,2.3vw,28px)" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold text-foreground" title={displayName}>
            {displayName}
          </div>
          <div className="truncate text-[11px] text-[var(--text-3)]">
            {planLabel ? `${planLabel} · 使用中` : '使用中'}
          </div>
        </div>
      </div>
      {isApiKeyAccount(account) ? (
        <p className="mt-2 text-[11.5px] text-muted-foreground">官方 API · 按量计费</p>
      ) : usage?.primary || usage?.secondary ? (
        <div>
          {usage.primary && <MiniMeter window={usage.primary} kind="primary" />}
          {usage.secondary && <MiniMeter window={usage.secondary} kind="secondary" />}
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-muted-foreground">等待额度同步</p>
      )}
    </button>
  );
};

export default SidebarAccountStatus;
