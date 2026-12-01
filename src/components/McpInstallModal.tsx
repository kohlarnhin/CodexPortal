import { useState } from 'react';
import { ChevronRight, LoaderCircle } from 'lucide-react';
import { useMcpInstall } from '../hooks/useMcpInstall';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';

function InstallChannel({ name, installation }: {
  name: string;
  installation: ReturnType<typeof useMcpInstall>;
}) {
  const {
    status,
    isLoading,
    isInstalling,
    isUninstalling,
    canInstall,
    canUninstall,
    error,
    install,
    uninstall,
  } = installation;

  const statusMeta = status === 'installed'
    ? { tone: 'running', text: '已安装' }
    : status === 'outdated'
      ? { tone: 'warning', text: '路径或配置需更新' }
      : status === 'claudeNotFound'
        ? { tone: 'idle', text: '请先启动 Claude Code' }
        : status === 'notInstalled'
          ? { tone: 'idle', text: '未安装' }
          : null;

  return (
    <li className="border-t border-[var(--hairline-divider)] px-4 py-3 first:border-t-0">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-subtitle font-medium text-foreground">{name}</div>
          {!isLoading && statusMeta && (
            <div className="mt-0.5 inline-flex items-center gap-1.5 text-caption text-muted-foreground">
              <span className="bento-status-dot" data-tone={statusMeta.tone} aria-hidden="true" />
              <span>{statusMeta.text}</span>
            </div>
          )}
        </div>
        {isLoading ? (
          <span role="status" className="flex shrink-0 items-center gap-1.5 text-label text-muted-foreground">
            <LoaderCircle aria-hidden="true" size={12} className="animate-spin" />
            读取中…
          </span>
        ) : status === 'installed' ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 hover:bg-destructive/10 hover:text-destructive"
            disabled={!canUninstall}
            aria-label={`从 ${name} 卸载 MCP 服务`}
            aria-busy={isUninstalling}
            onClick={() => void uninstall()}
          >
            {isUninstalling && <LoaderCircle aria-hidden="true" size={12} className="animate-spin" />}
            {isUninstalling ? '卸载中…' : '卸载'}
          </Button>
        ) : status === 'outdated' ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canInstall}
              aria-label={`更新 ${name} 配置`}
              aria-busy={isInstalling}
              onClick={() => void install()}
            >
              {isInstalling && <LoaderCircle aria-hidden="true" size={12} className="animate-spin" />}
              {isInstalling ? '更新中…' : '更新配置'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              disabled={!canUninstall}
              aria-label={`从 ${name} 卸载 MCP 服务`}
              aria-busy={isUninstalling}
              onClick={() => void uninstall()}
            >
              {isUninstalling && <LoaderCircle aria-hidden="true" size={12} className="animate-spin" />}
              {isUninstalling ? '卸载中…' : '卸载'}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            disabled={!canInstall}
            aria-label={`安装到 ${name}`}
            aria-busy={isInstalling}
            onClick={() => void install()}
          >
            {isInstalling && <LoaderCircle aria-hidden="true" size={12} className="animate-spin" />}
            {isInstalling ? '安装中…' : '安装'}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 break-words text-label text-destructive">{error}</p>}
    </li>
  );
}

export default function McpInstallModal() {
  const [open, setOpen] = useState(false);
  const codex = useMcpInstall('codex', open);
  const claude = useMcpInstall('claude', open);
  const isBusy = codex.isBusy || claude.isBusy;

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!isBusy) setOpen(nextOpen); }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="shrink-0" aria-label="管理 MCP 服务">
          管理
          <ChevronRight aria-hidden="true" size={13} />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-[420px] gap-4 p-6" showCloseButton={!isBusy}>
        <DialogHeader>
          <DialogTitle>MCP 服务</DialogTitle>
          <DialogDescription>
            安装或卸载后重新打开对应客户端生效。调用工具时请保持 Codex Portal 运行。
          </DialogDescription>
        </DialogHeader>
        <ul aria-label="安装渠道" className="bento-group overflow-hidden">
          <InstallChannel name="Codex" installation={codex} />
          <InstallChannel name="Claude Code" installation={claude} />
        </ul>
      </DialogContent>
    </Dialog>
  );
}
