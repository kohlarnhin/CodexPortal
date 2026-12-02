import { Accessibility, Bot, Download, ExternalLink, Folder, HardDrive, Monitor, RefreshCw, ShieldCheck, type LucideIcon } from 'lucide-react';
import type { Permission, PermissionStatus, usePermissions } from '../hooks/usePermissions';
import Button from './ui/button';
import PageHeader from './ui/page-header';
import { ActionTooltip } from './ui/tooltip';

interface PermissionRow {
  id: Permission;
  name: string;
  description: string;
  icon: LucideIcon;
}

const PERMISSIONS: PermissionRow[] = [
  { id: 'fullDiskAccess', name: '完全磁盘访问', description: '读写受保护目录，开启后文件夹权限自动通过', icon: HardDrive },
  { id: 'screenCapture', name: '屏幕录制', description: '截图与界面识别，开启后需重启 Portal', icon: Monitor },
  { id: 'accessibility', name: '辅助功能', description: '检查并操作其他应用的界面，模拟键盘与点击', icon: Accessibility },
  { id: 'automation', name: '自动化 · System Events', description: '控制 System Events、Terminal 等应用，按目标应用分别授权', icon: Bot },
  { id: 'desktop', name: '桌面', description: '读取桌面文件夹中的文件', icon: Folder },
  { id: 'documents', name: '文稿', description: '读取文稿文件夹中的文件', icon: Folder },
  { id: 'downloads', name: '下载', description: '读取下载文件夹中的文件', icon: Download },
];

const STATUS_CHIP: Record<PermissionStatus, { label: string; tone?: 'success' | 'danger' }> = {
  granted: { label: '已授权', tone: 'success' },
  denied: { label: '未授权', tone: 'danger' },
  unknown: { label: '未知 · 需检测' },
};

/** 设计稿 10：顶部说明条 + 一张权限列表卡，每行一个主操作。 */
export default function PermissionsPage({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  return (
    <div className="page-layout">
      <PageHeader
        parent="系统权限"
        title="macOS"
        actions={!permissions.unsupported && (
          <button
            type="button"
            className="dp-pill"
            disabled={permissions.isChecking || permissions.isActing}
            onClick={() => PERMISSIONS.forEach(({ id }) => permissions.recheck(id))}
          >
            <RefreshCw size={14} strokeWidth={2} className={permissions.isChecking ? 'animate-spin' : ''} aria-hidden="true" />
            重新检测
          </button>
        )}
      />

      <div className="page-scroll flex flex-col gap-[18px]">
        <div className="flex shrink-0 items-center gap-3 rounded-[20px] bg-[var(--kv-fill)] px-[22px] py-[18px] text-[13px] text-[var(--chip-fg)]">
          <ShieldCheck size={18} strokeWidth={2} className="shrink-0 text-[#10B981]" aria-hidden="true" />
          Codex 在 Portal 中运行的命令会继承 Portal 的系统权限。使用固定证书签名后，更新不需要重新授权。
        </div>

        {permissions.unsupported ? (
          <p className="text-body text-muted-foreground">系统权限管理仅在 macOS 上可用。</p>
        ) : (
          <>
            {permissions.error && <p role="alert" className="bento-tip shrink-0" data-tone="warning">{permissions.error}</p>}
            <ul className="dp-card shrink-0" aria-busy={permissions.isChecking}>
              {PERMISSIONS.map(({ id, name, description, icon: Icon }) => {
                const status = permissions.getStatus(id);
                const chip = STATUS_CHIP[status];
                const canRequest = id !== 'fullDiskAccess' && status !== 'granted';
                const needsRestart = id === 'screenCapture' && permissions.screenCaptureNeedsRestart;
                const actionsDisabled = !permissions.isReady || permissions.isActing;
                return (
                  <li key={id} className="dp-row min-h-[78px]">
                    <span className="dp-ib"><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <h3 className="dp-row-title">{name}</h3>
                      <p className="dp-row-desc">{description}</p>
                    </div>
                    <span className="dp-chip shrink-0" data-tone={needsRestart && status === 'granted' ? 'warning' : chip.tone}>
                      {needsRestart && status === 'granted' ? '需重启' : chip.label}
                    </span>
                    {needsRestart && (
                      <ActionTooltip label={status === 'granted' ? '重启后授权生效' : '在系统设置中授权后重启即可'}>
                        <button
                          type="button"
                          className="dp-pill h-8 shrink-0 px-3 text-[12.5px]"
                          data-variant={status === 'granted' ? 'glass' : undefined}
                          disabled={actionsDisabled}
                          onClick={() => void permissions.restart()}
                        >
                          重启 Portal 生效
                        </button>
                      </ActionTooltip>
                    )}
                    {needsRestart && status === 'granted' ? null : canRequest ? (
                      <button
                        type="button"
                        className="dp-pill h-8 shrink-0 px-3 text-[12.5px]"
                        data-variant={status === 'denied' ? 'glass' : undefined}
                        aria-label={`请求授权（${name}）`}
                        disabled={actionsDisabled}
                        onClick={() => void permissions.act(id, 'request')}
                      >
                        {status === 'denied' ? '前往授权' : '请求授权'}
                      </button>
                    ) : status !== 'granted' ? (
                      <button
                        type="button"
                        className="dp-pill h-8 shrink-0 px-3 text-[12.5px]"
                        data-variant="glass"
                        disabled={actionsDisabled}
                        onClick={() => void permissions.act(id, 'settings')}
                      >
                        前往授权
                      </button>
                    ) : null}
                    <ActionTooltip label="打开系统设置">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`打开系统设置（${name}）`}
                        disabled={actionsDisabled}
                        onClick={() => void permissions.act(id, 'settings')}
                      >
                        <ExternalLink size={14} />
                      </Button>
                    </ActionTooltip>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
