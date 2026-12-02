import { memo, useCallback, useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import {
  ChartColumn,
  Gauge,
  MessageSquareText,
  Plug,
  ScrollText,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Users,
  type LucideIcon,
} from 'lucide-react';
import AccountList from './components/AccountList';
import Settings from './components/Settings';
import AppSettings from './components/AppSettings';
import ActiveAccount from './components/ActiveAccount';
import SessionsPage from './components/SessionsPage';
import TokenUsagePage from './components/TokenUsagePage';
import MCPManager from './components/MCPManager';
import SkillManager from './components/SkillManager';
import CodexInfo from './components/CodexInfo';
import LogsPage from './components/LogsPage';
import About from './components/About';
import PermissionsPage from './components/PermissionsPage';
import UpdateModal from './components/UpdateModal';
import Logo from './components/Logo';
import SidebarAccountStatus from './components/SidebarAccountStatus';
import { Toaster } from './components/ui/toast';
import { ActionTooltip, TooltipProvider } from './components/ui/tooltip';
import { cn } from './lib/utils';
import { useActivationModel } from './hooks/useActivationModel';
import { useUpdater } from './hooks/useUpdater';
import { useEmailMasking } from './hooks/useEmailMasking';
import { useAccountUsageScheduler } from './hooks/useAccountUsageScheduler';
import { useAutostart } from './hooks/useAutostart';
import { useSystemTray } from './hooks/useSystemTray';
import { useCodexRateLimitListener } from './hooks/useCodexRateLimitListener';
import { useAppearance } from './hooks/useAppearance';
import { usePermissions } from './hooks/usePermissions';

type TabId =
  | 'dashboard'
  | 'accounts'
  | 'sessions'
  | 'token-usage'
  | 'settings'
  | 'mcp'
  | 'skills'
  | 'codex-info'
  | 'logs'
  | 'app-settings'
  | 'permissions'
  | 'about';

interface NavItem {
  id: TabId;
  label: string;
  icon: LucideIcon;
}

// 设计稿 v11：分组之间留白、不显示分组标题。「关于」从侧栏底部版本行进入。
const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '账号',
    items: [
      { id: 'dashboard', label: '当前账号', icon: Gauge },
      { id: 'accounts', label: '账号管理', icon: Users },
    ],
  },
  {
    label: '数据',
    items: [
      { id: 'sessions', label: '会话', icon: MessageSquareText },
      { id: 'token-usage', label: 'Token 用量', icon: ChartColumn },
    ],
  },
  {
    label: 'Codex',
    items: [
      { id: 'settings', label: '配置', icon: SlidersHorizontal },
      { id: 'mcp', label: 'MCP', icon: Plug },
      { id: 'skills', label: 'Skill', icon: Sparkles },
      { id: 'codex-info', label: 'Codex 信息', icon: Terminal },
    ],
  },
  {
    label: '应用',
    items: [
      { id: 'logs', label: '实时日志', icon: ScrollText },
      { id: 'permissions', label: '系统权限', icon: ShieldCheck },
      { id: 'app-settings', label: '设置', icon: Settings2 },
    ],
  },
];

const MemoAccountList = memo(AccountList);
const MemoSettings = memo(Settings);
const MemoSessionsPage = memo(SessionsPage);
const MemoTokenUsagePage = memo(TokenUsagePage);
const MemoMCPManager = memo(MCPManager);
const MemoSkillManager = memo(SkillManager);
const MemoCodexInfo = memo(CodexInfo);
const MemoLogsPage = memo(LogsPage);
const MemoSidebarAccountStatus = memo(SidebarAccountStatus);

function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [detailContainer, setDetailContainer] = useState<HTMLDivElement | null>(null);
  const { appearance, setAppearance } = useAppearance();
  const permissions = usePermissions(activeTab === 'permissions');
  const activationModel = useActivationModel();
  const updater = useUpdater();
  const { isEmailMaskingEnabled, toggleEmailMasking } = useEmailMasking();
  const usageScheduler = useAccountUsageScheduler(isEmailMaskingEnabled);
  const autostart = useAutostart();
  const systemTray = useSystemTray(isEmailMaskingEnabled, setActiveTab as (tab: string) => void);
  const codexEvents = useCodexRateLimitListener();
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const availableUpdate = updater.update?.version ?? null;
  const openDashboard = useCallback(() => setActiveTab('dashboard'), []);
  const openAccounts = useCallback(() => setActiveTab('accounts'), []);
  const openLogs = useCallback(() => setActiveTab('logs'), []);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(error => console.warn('Failed to read app version:', error));
  }, []);

  // 自动检查发现新版本时跳转到"关于"页，让用户看到版本更新提示。
  useEffect(() => {
    if (updater.promptRevision > 0) {
      setActiveTab('about');
    }
  }, [updater.promptRevision]);

  const renderPage = () => {
    switch (activeTab) {
      case 'dashboard':
        return (
          <ActiveAccount
            isEmailMaskingEnabled={isEmailMaskingEnabled}
            onNavigateToAccounts={openAccounts}
            usageRevision={usageScheduler.usageRevision}
            liveUsage={codexEvents.liveUsage}
            onRefreshUsage={codexEvents.refreshUsage}
            sessionMonitor={codexEvents.monitor}
            onRefreshSessions={codexEvents.refreshSessions}
            onViewLogs={openLogs}
          />
        );
      case 'accounts':
        return (
          <MemoAccountList
            isEmailMaskingEnabled={isEmailMaskingEnabled}
            usageRevision={usageScheduler.usageRevision}
            onRefreshUsage={usageScheduler.refreshAccountUsage}
            isUsageRefreshing={usageScheduler.isUsageRefreshing}
            activationModel={activationModel.model}
            isActivationModelSaving={activationModel.isSaving}
          />
        );
      case 'settings':
        return <MemoSettings />;
      case 'sessions':
        return <MemoSessionsPage detailContainer={detailContainer} />;
      case 'token-usage':
        return <MemoTokenUsagePage />;
      case 'mcp':
        return <MemoMCPManager />;
      case 'skills':
        return <MemoSkillManager />;
      case 'codex-info':
        return <MemoCodexInfo listenerStatus={codexEvents.monitor.connectionStatus} />;
      case 'app-settings':
        return (
          <AppSettings
            appearance={appearance}
            onChangeAppearance={setAppearance}
            isEmailMaskingEnabled={isEmailMaskingEnabled}
            onToggleEmailMasking={toggleEmailMasking}
            isAutoLaunchEnabled={autostart.isEnabled}
            isAutoLaunchLoading={autostart.isLoading}
            isAutoLaunchReadOnly={autostart.isReadOnly}
            onToggleAutoLaunch={autostart.toggleAutostart}
            systemTray={systemTray}
            activationModel={activationModel}
            appVersion={appVersion}
            updateVersion={availableUpdate}
            onOpenAbout={() => setActiveTab('about')}
          />
        );
      case 'logs':
        return <MemoLogsPage />;
      case 'permissions':
        return <PermissionsPage permissions={permissions} />;
      case 'about':
        return <About updater={updater} />;
    }
  };

  return (
    <TooltipProvider delayDuration={150}>
      <div className="bento-window cursor-default select-none font-sans text-foreground">
        {/* 左侧侧边栏 */}
        <aside className="bento-sidebar-panel text-sidebar-foreground" aria-label="主导航侧边栏">
          {/* 顶部红绿灯拖拽区 + 品牌 */}
          <header data-tauri-drag-region className="sidebar-titlebar">
            <div data-tauri-drag-region className="sidebar-chrome" />
            <div data-tauri-drag-region className="sidebar-brand">
              <Logo className="size-[clamp(22px,2.2vw,26px)] shrink-0 rounded-[7px]" />
              <h1
                data-tauri-drag-region
                className="truncate text-[clamp(13px,1.4vw,16px)] font-[650] tracking-[-0.01em] text-foreground select-none"
              >
                Codex Portal
              </h1>
            </div>
          </header>

          {/* 导航：分组间留白 */}
          <nav className="min-h-0 flex-1 overflow-y-auto px-[var(--sidebar-inset)] pb-2" aria-label="主导航">
            {NAV_GROUPS.map((group, index) => (
              <ul key={group.label} aria-label={group.label} className={cn('space-y-0.5', index > 0 && 'mt-[clamp(6px,.8vw,10px)]')}>
                {group.items.map(item => {
                  const isActive = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-no-press
                        onClick={() => setActiveTab(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        data-selected={isActive || undefined}
                        className={cn(
                          'sidebar-nav-surface flex w-full cursor-pointer items-center whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring/25',
                          !isActive && 'hover:text-foreground',
                        )}
                      >
                        <span className="sidebar-nav-icon" aria-hidden="true">
                          <item.icon size={17} strokeWidth={isActive ? 2 : 1.8} />
                        </span>
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ))}
          </nav>

          {/* 底部当前账号速览 + 版本 */}
          <div className="shrink-0 px-[var(--sidebar-inset)] pt-2 pb-[clamp(9px,1.25vw,16px)]">
            <MemoSidebarAccountStatus
              isEmailMaskingEnabled={isEmailMaskingEnabled}
              usageRevision={usageScheduler.usageRevision}
              liveUsage={codexEvents.liveUsage}
              onOpenDashboard={openDashboard}
              onOpenAccounts={openAccounts}
            />
            <ActionTooltip side="top" label={availableUpdate ? `发现新版本 v${availableUpdate}，点击查看` : '查看版本与更新'}>
              <button
                type="button"
                data-no-press
                onClick={() => setActiveTab('about')}
                aria-current={activeTab === 'about' ? 'page' : undefined}
                className="mt-1 flex w-full cursor-pointer items-center justify-between rounded-[8px] px-1.5 pt-2.5 pb-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="font-mono">{appVersion ? `v${appVersion}` : '—'}</span>
                {availableUpdate ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                    <span className="bento-status-dot shrink-0" data-tone="error" aria-hidden="true" />
                    <span className="truncate" title={`新版本 v${availableUpdate}`}>新版本 v{availableUpdate}</span>
                  </span>
                ) : (
                  <span>{updater.status === 'checking' ? '检查中…' : updater.status === 'up-to-date' ? '已是最新' : '关于'}</span>
                )}
              </button>
            </ActionTooltip>
          </div>
        </aside>

        {/* 右侧主工作区 */}
        <main className="bento-main">
          <div ref={setDetailContainer} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col">{renderPage()}</div>
          </div>
        </main>
      </div>
      <UpdateModal updater={updater} />
      <Toaster />
    </TooltipProvider>
  );
}

export default App;
