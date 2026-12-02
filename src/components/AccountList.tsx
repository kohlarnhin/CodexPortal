import React, { useEffect, useMemo, useState } from 'react';
import { useAccounts } from '../hooks/useAccounts';
import AccountCard from './AccountCard';
import AccountModal from './AccountModal';
import SchedulePreview from './SchedulePreview';
import ConfirmModal from './ConfirmModal';
import QuotaActivationModal from './QuotaActivationModal';
import ResetInfoModal from './ResetInfoModal';
import Button from './ui/button';
import { ActionTooltip } from './ui/tooltip';
import PageHeader from './ui/page-header';
import Select from './Select';
import { Account, AccountFormData, AccountUsage, SaveApiKeyAccountParams, SaveRtAccountParams } from '../types/account';
import { isApiKeyAccount } from '../utils/accountAuth';
import { getDisplayedEmail } from '../utils/accountEmail';
import { AccountSortField, DEFAULT_SORT_DIRECTIONS, readAccountSort, saveAccountSort, sortAccounts } from '../utils/accountSort';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, FileInput, LoaderCircle, Plus, Search, Timer, User } from 'lucide-react';
import SwitchConfirmModal from './SwitchConfirmModal';
import { getPlanLabel } from './PlanBadge';
import { useSmartSchedule } from '../hooks/useSmartSchedule';
import { errorMessage, toast } from './ui/toast';

interface AccountListProps {
  isEmailMaskingEnabled: boolean;
  usageRevision: number;
  onRefreshUsage: (accountId: string) => Promise<AccountUsage>;
  isUsageRefreshing: (accountId: string) => boolean;
  activationModel: string | null;
  isActivationModelSaving: boolean;
}

const AccountList: React.FC<AccountListProps> = ({
  isEmailMaskingEnabled,
  usageRevision,
  onRefreshUsage,
  isUsageRefreshing,
  activationModel,
  isActivationModelSaving,
}) => {
  const { accounts, activeAccountId, isLoading, addAccount, updateAccount, deleteAccount, setAccountEnabled, updateAccountNotes, reauthOauthAccount, importFromAuthJson, validatePersonalToken, exchangeRefreshToken, saveRtAccount, saveApiKeyAccount, startOauthLogin, checkOauthCallback, completeOauthLogin, setAccountAccessToken, getResetCredits, consumeResetCredit, refresh } = useAccounts();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [activationAccountId, setActivationAccountId] = useState<string | null>(null);
  const [resetAccount, setResetAccount] = useState<Account | null>(null);
  const [category, setCategory] = useState<'all' | 'subscription' | 'api' | 'disabled'>('all');
  const [query, setQuery] = useState('');
  const [planFilter, setPlanFilter] = useState('all');
  const [authFilter, setAuthFilter] = useState<Account['authMethod'] | 'all'>('all');
  const [switchTarget, setSwitchTarget] = useState<Account | null>(null);
  const smartSchedule = useSmartSchedule();
  const [sort, setSort] = useState(readAccountSort);
  const [isImporting, setIsImporting] = useState(false);
  const activationAccount = accounts.find((account) => account.id === activationAccountId);

  const categoryCounts = useMemo(() => ({
    all: accounts.length,
    subscription: accounts.filter(account => !isApiKeyAccount(account)).length,
    api: accounts.filter(account => isApiKeyAccount(account)).length,
    disabled: accounts.filter(account => !account.enabled).length,
  }), [accounts]);

  const filteredAccounts = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return sortAccounts(accounts.filter(account => {
      if (category === 'subscription' && isApiKeyAccount(account)) return false;
      if (category === 'api' && !isApiKeyAccount(account)) return false;
      if (category === 'disabled' && account.enabled) return false;
      if (authFilter !== 'all' && account.authMethod !== authFilter) return false;
      if (planFilter !== 'all' && (isApiKeyAccount(account) || (account.chatgptPlanType || '').toLowerCase() !== planFilter)) return false;
      if (!keyword) return true;
      const shown = getDisplayedEmail(account.name, isEmailMaskingEnabled).toLowerCase();
      return shown.includes(keyword) || (account.notes || '').toLowerCase().includes(keyword)
        || (!isEmailMaskingEnabled && account.name.toLowerCase().includes(keyword));
    }), sort);
  }, [accounts, category, query, sort, isEmailMaskingEnabled, authFilter, planFilter]);

  const planOptions = useMemo(() => {
    const plans = new Set<string>();
    for (const account of accounts) {
      const plan = (account.chatgptPlanType || '').toLowerCase();
      if (!isApiKeyAccount(account) && plan) plans.add(plan);
    }
    if (planFilter !== 'all') plans.add(planFilter);
    return [{ value: 'all', label: '全部档位' }, ...[...plans].sort().map(plan => ({ value: plan, label: getPlanLabel(plan) ?? plan }))];
  }, [accounts, planFilter]);

  useEffect(() => { saveAccountSort(sort); }, [sort]);

  useEffect(() => {
    if (usageRevision > 0) {
      void refresh(false);
    }
  }, [refresh, usageRevision]);

  const handleAdd = () => {
    setEditingAccount(null);
    setIsModalOpen(true);
  };

  const handleEdit = (account: Account) => {
    setEditingAccount(account);
    setIsModalOpen(true);
  };

  const handleSubmit = async (data: AccountFormData, shouldRefreshUsage = true) => {
    let savedAccount: Account;
    if (editingAccount) {
      savedAccount = await updateAccount(editingAccount.id, data);
    } else {
      savedAccount = await addAccount(data);
    }
    setIsModalOpen(false);

    if (savedAccount.enabled && savedAccount.canRefreshUsage && shouldRefreshUsage) {
      void handleRefreshUsage(savedAccount.id);
    }
  };

  const handleSaveRt = async (params: SaveRtAccountParams): Promise<Account> => {
    const savedAccount = await saveRtAccount(params);
    setIsModalOpen(false);
    if (savedAccount.canRefreshUsage) {
      void handleRefreshUsage(savedAccount.id);
    }
    return savedAccount;
  };

  const handleSaveApiKey = async (params: SaveApiKeyAccountParams): Promise<Account> => {
    const account = await saveApiKeyAccount(params);
    setIsModalOpen(false);
    return account;
  };

  const handleReauthOauth = async (id: string, params: SaveRtAccountParams): Promise<Account> => {
    const account = await reauthOauthAccount(id, params);
    setIsModalOpen(false);
    toast.success('账号凭证已更新');
    return account;
  };

  const handleImportAuthJson = async () => {
    setIsImporting(true);
    try {
      const account = await importFromAuthJson();
      if (account) {
        toast.success(`已导入 ${getDisplayedEmail(account.name, isEmailMaskingEnabled)}`);
        if (account.canRefreshUsage) void handleRefreshUsage(account.id);
      } else {
        toast.info('未找到可导入的登录信息：支持本机 Codex 的 API Key、PAT 或 Refresh Token 登录。');
      }
    } catch (err) {
      toast.error(errorMessage(err), { title: '导入失败' });
    } finally {
      setIsImporting(false);
    }
  };

  const handleRefreshUsage = async (accountId: string) => {
    try {
      await onRefreshUsage(accountId);
    } catch {
      // 后端已记录异常
    }
  };

  if (isLoading) {
    return (
      <div className="page-layout">
        <div className="page-header">
          <div className="h-6 w-24 rounded-md bg-[var(--button-fill)] animate-pulse" />
          <div className="h-8 w-24 rounded-full bg-[var(--button-fill)] animate-pulse" />
        </div>
        <div className="page-body">
          <div className="grid grid-cols-3 gap-[var(--workspace-gap)]">
            {[1, 2, 3].map(i => (
              <div key={i} className="h-52 rounded-[14px] bg-[var(--button-fill)]/70 animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-layout">
      <PageHeader
        className="relative z-10"
        title="账号管理"
        actions={
          <>
            {accounts.length > 0 && (
              <label className="dp-pill w-[clamp(140px,19vw,220px)] min-w-0 cursor-text justify-start text-[var(--text-3)]">
                <Search size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <input
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder="搜索邮箱或备注"
                  aria-label="搜索邮箱或备注"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[var(--text-3)]"
                />
              </label>
            )}
            <button type="button" className="dp-pill" data-variant="glass" onClick={handleAdd}>
              <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
              添加账号
            </button>
          </>
        }
      />

      {accounts.length > 0 && (
        <div className="relative z-20 mb-4 flex shrink-0 items-center justify-between gap-2 px-[var(--workspace-inset-inline)]">
          <div className="dp-seg shrink-0" role="group" aria-label="账号分类">
            {([
              ['all', '全部'],
              ['subscription', '订阅'],
              ['api', 'API Key'],
              ['disabled', '已禁用'],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={category === value} onClick={() => setCategory(value)}>
                {label} <span className="dp-num">{categoryCounts[value]}</span>
              </button>
            ))}
          </div>
          <div className="flex min-w-0 items-center justify-end gap-[clamp(4px,.65vw,8px)]">
            {(planOptions.length > 1 || planFilter !== 'all') && (
              <Select value={planFilter} onChange={setPlanFilter} align="right" className="w-[clamp(96px,10vw,112px)] min-w-0" options={planOptions} />
            )}
            <Select
              value={authFilter}
              onChange={value => setAuthFilter(value as typeof authFilter)}
              align="right"
              className="w-[clamp(96px,10vw,112px)] min-w-0"
              options={[
                { value: 'all', label: '全部认证' },
                { value: 'oauth', label: 'OAuth' },
                { value: 'pat', label: 'PAT' },
                { value: 'api_key', label: 'API Key' },
              ]}
            />
            <Select
              value={sort.field}
              onChange={value => {
                const field = value as AccountSortField;
                setSort({ field, direction: DEFAULT_SORT_DIRECTIONS[field] });
              }}
              align="right"
              className="w-[clamp(112px,11.5vw,132px)] min-w-0"
              options={[
                { value: 'default', label: '默认排序' },
                { value: 'remaining', label: '按剩余额度' },
                { value: 'reset', label: '按重置时间' },
                { value: 'name', label: '按名称' },
                { value: 'created', label: '按添加时间' },
              ]}
            />
            {sort.field !== 'default' && (
              <ActionTooltip label={sort.direction === 'asc' ? '升序，点击改为降序' : '降序，点击改为升序'}>
                <button
                  type="button"
                  className="dp-pill w-[34px] shrink-0 px-0"
                  aria-label={sort.direction === 'asc' ? '改为降序' : '改为升序'}
                  onClick={() => setSort(current => ({ ...current, direction: current.direction === 'asc' ? 'desc' : 'asc' }))}
                >
                  {sort.direction === 'asc' ? <ArrowUpNarrowWide size={14} /> : <ArrowDownWideNarrow size={14} />}
                </button>
              </ActionTooltip>
            )}
          </div>
        </div>
      )}

      {accounts.length === 0 ? (
        <div className="page-body">
          <div className="bento-empty flex-1 animate-fade-in">
            <div className="mb-3.5 grid size-11 place-items-center rounded-[12px] bg-[var(--button-fill)] text-muted-foreground">
              <User size={20} />
            </div>
            <h3 className="text-title font-semibold text-foreground">暂无账号配置</h3>
            <p className="mt-1.5 mb-6 max-w-[340px] text-body leading-relaxed text-muted-foreground">
              添加一个账号开始使用；若本机已用 Codex CLI 登录，可直接导入当前登录。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={handleAdd} size="sm">
                <Plus size={14} />
                添加账号
              </Button>
              <ActionTooltip label="读取本机 auth.json 中的 API Key、PAT 或 Refresh Token">
                <Button variant="outline" size="sm" disabled={isImporting} onClick={() => void handleImportAuthJson()}>
                  {isImporting ? <LoaderCircle size={14} className="animate-spin" /> : <FileInput size={14} />}
                  {isImporting ? '导入中…' : '导入当前 Codex 登录'}
                </Button>
              </ActionTooltip>
            </div>
          </div>
        </div>
      ) : filteredAccounts.length === 0 ? (
        <div className="page-body">
          <div className="bento-empty flex-1">
            <p className="text-subtitle text-muted-foreground mb-2">该筛选下暂无账号</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setCategory('all'); setQuery(''); setPlanFilter('all'); setAuthFilter('all'); }}
            >
              查看全部账号
            </Button>
          </div>
        </div>
      ) : (
        <div className="page-scroll">
          <div className="grid grid-cols-3 gap-[var(--workspace-gap)] pb-1">
            {filteredAccounts.map((account) => (
              <div key={account.id} className="min-w-0">
                <AccountCard
                  account={account}
                  isActive={account.id === activeAccountId}
                  isEmailMaskingEnabled={isEmailMaskingEnabled}
                  onEdit={handleEdit}
                  onSetEnabled={setAccountEnabled}
                  onDelete={(id) => setDeleteConfirmId(id)}
                  onRefreshUsage={(id) => void handleRefreshUsage(id)}
                  onActivateWindow={(target) => setActivationAccountId(target.id)}
                  onShowReset={(target) => setResetAccount(target)}
                  isUsageRefreshing={account.canRefreshUsage && isUsageRefreshing(account.id)}
                  onSwitch={smartSchedule.enabled === false ? setSwitchTarget : undefined}
                />
              </div>
            ))}
          </div>
          <div className="mt-[18px] mb-1 flex items-center gap-2.5 rounded-[18px] border border-[var(--pill-line)] px-[18px] py-3.5">
            <Timer size={16} strokeWidth={2} className="shrink-0 text-[#6366F1]" aria-hidden="true" />
            <SchedulePreview accounts={accounts} isEmailMaskingEnabled={isEmailMaskingEnabled} className="flex-1 text-[13px]" />
            <span className="shrink-0 text-[12.5px] text-[var(--text-3)]">
              {smartSchedule.enabled === false ? '智能调度已关闭 · 可手动切换' : '智能调度已开启'}
            </span>
          </div>
        </div>
      )}

      <SwitchConfirmModal
        target={switchTarget}
        current={accounts.find(account => account.id === activeAccountId) ?? null}
        isEmailMaskingEnabled={isEmailMaskingEnabled}
        onClose={() => setSwitchTarget(null)}
        onSwitched={() => void refresh(false)}
      />

      <AccountModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSubmit}
        onValidate={validatePersonalToken}
        onExchangeRt={exchangeRefreshToken}
        onSaveRt={handleSaveRt}
        onSaveApiKey={handleSaveApiKey}
        onSaveNotes={updateAccountNotes}
        onReauthOauth={handleReauthOauth}
        onStartOauth={startOauthLogin}
        onCheckOauth={checkOauthCallback}
        onCompleteOauth={completeOauthLogin}
        editingAccount={editingAccount}
        isEmailMaskingEnabled={isEmailMaskingEnabled}
      />

      <ConfirmModal
        isOpen={!!deleteConfirmId}
        title="确认删除账号？"
        message="删除后该配置将无法恢复，确定要继续吗？"
        confirmDisabled={isDeleting}
        onConfirm={async () => {
          if (!deleteConfirmId || isDeleting) return;
          setIsDeleting(true);
          try {
            await deleteAccount(deleteConfirmId);
            setDeleteConfirmId(null);
          } catch (err: any) {
            toast.error(errorMessage(err), { title: '删除账号失败' });
          } finally {
            setIsDeleting(false);
          }
        }}
        onCancel={() => { if (!isDeleting) setDeleteConfirmId(null); }}
      />

      {activationAccount && (
        <QuotaActivationModal
          key={activationAccount.id}
          account={activationAccount}
          onClose={() => setActivationAccountId(null)}
          isUsageRefreshing={isUsageRefreshing(activationAccount.id)}
          isEmailMaskingEnabled={isEmailMaskingEnabled}
          activationModel={activationModel}
          isActivationModelSaving={isActivationModelSaving}
        />
      )}

      {resetAccount && (
        <ResetInfoModal
          account={resetAccount}
          isEmailMaskingEnabled={isEmailMaskingEnabled}
          onClose={() => setResetAccount(null)}
          getResetCredits={getResetCredits}
          setAccountAccessToken={setAccountAccessToken}
          consumeResetCredit={consumeResetCredit}
        />
      )}
    </div>
  );
};

export default AccountList;
