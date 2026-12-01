import { Accessibility, Folder, HardDrive, Monitor, Workflow, type LucideIcon } from 'lucide-react';
import type { Permission, PermissionStatus, usePermissions } from '../hooks/usePermissions';
import Badge from './ui/badge';
import Button from './ui/button';
import PageHeader from './ui/page-header';

interface PermissionRow {
  id: Permission;
  name: string;
  description: string;
  icon: LucideIcon;
}

const PERMISSIONS: PermissionRow[] = [
  { id: 'fullDiskAccess', name: '完全磁盘访问', description: '允许 Codex 访问 macOS 保护的文件和应用数据。', icon: HardDrive },
  { id: 'screenCapture', name: '屏幕录制', description: '允许 Codex 在截图或录屏任务中读取屏幕画面。', icon: Monitor },
  { id: 'accessibility', name: '辅助功能', description: '允许 Codex 检查并操作其他应用的界面。', icon: Accessibility },
  { id: 'automation', name: '自动化', description: '允许 Codex 控制 System Events、Terminal 等应用，此处检测 System Events 的授权。', icon: Workflow },
  { id: 'desktop', name: '桌面', description: '允许 Codex 读取桌面文件夹中的文件。', icon: Folder },
  { id: 'documents', name: '文稿', description: '允许 Codex 读取文稿文件夹中的文件。', icon: Folder },
  { id: 'downloads', name: '下载', description: '允许 Codex 读取下载文件夹中的文件。', icon: Folder },
];

const STATUS_BADGES: Record<PermissionStatus, { label: string; tone: string }> = {
  granted: { label: '已授权', tone: 'success' },
  denied: { label: '未授权', tone: 'warning' },
  unknown: { label: '未知·需检测', tone: 'idle' },
};

export default function PermissionsPage({ permissions }: { permissions: ReturnType<typeof usePermissions> }) {
  return (
    <div className="page-layout">
      <PageHeader
        title="系统权限"
        description="Codex 在 Portal 中执行的命令会继承 Codex Portal 的系统权限，每项授权一次即可，若更新时签名变更导致权限丢失，请重新开启。"
      />

      <div className="page-scroll">
        {permissions.unsupported ? (
          <p className="pt-2 text-body text-muted-foreground">系统权限管理仅在 macOS 上可用。</p>
        ) : (
          <>
            {permissions.error && (
              <p role="alert" className="pb-3 text-label text-destructive">{permissions.error}</p>
            )}
            <ul className="border-y border-[var(--hairline-divider)]" aria-busy={permissions.isChecking}>
              {PERMISSIONS.map(({ id, name, description, icon: Icon }) => {
                const status = permissions.getStatus(id);
                const badge = STATUS_BADGES[status];
                const canRequest = id !== 'fullDiskAccess' && status !== 'granted';
                const needsRestart = id === 'screenCapture' && permissions.screenCaptureNeedsRestart;
                const actionsDisabled = !permissions.isReady || permissions.isActing;
                return (
                  <li key={id} className="bento-list-row flex-wrap gap-x-3 gap-y-2 px-0">
                    <div className="flex min-w-0 flex-1 basis-44 items-start gap-3">
                      <Icon aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="text-subtitle font-medium text-foreground">{name}</h3>
                          <Badge variant="outline">
                            <span className="bento-status-dot" data-tone={badge.tone} aria-hidden="true" />
                            {badge.label}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-label text-muted-foreground">{description}</p>
                        {needsRestart && (
                          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Button type="button" size="sm" disabled={actionsDisabled} onClick={() => void permissions.restart()}>
                              重启 Portal 生效
                            </Button>
                            {status !== 'granted' && (
                              <p className="text-label text-muted-foreground">在系统设置中授权后重启即可。</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {canRequest && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={`请求授权（${name}）`}
                          disabled={actionsDisabled}
                          onClick={() => void permissions.act(id, 'request')}
                        >
                          请求授权
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant={canRequest ? 'ghost' : 'outline'}
                        aria-label={`打开系统设置（${name}）`}
                        disabled={actionsDisabled}
                        onClick={() => void permissions.act(id, 'settings')}
                      >
                        打开系统设置
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`重新检测（${name}）`}
                        disabled={permissions.isChecking || permissions.isActing}
                        onClick={() => permissions.recheck(id)}
                      >
                        重新检测
                      </Button>
                    </div>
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
