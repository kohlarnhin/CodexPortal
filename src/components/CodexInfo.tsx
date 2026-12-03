import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Monitor, RefreshCw, Server, ShieldCheck, Radio, Terminal } from 'lucide-react';
import type { CodexSessionMonitor } from '../types/codexEvents';
import { copyText } from '../utils/clipboard';
import { codexExecRemoteExample } from '../utils/codexExecRemoteExample';
import PageHeader from './ui/page-header';
import { errorMessage, toast } from './ui/toast';

interface CodexVersions {
  cli: string | null;
  desktop: string | null;
}

interface AppServerStatus {
  running: boolean | null;
  socketPath: string | null;
  version: string | null;
  socketConfirmed: boolean;
  reason: string | null;
}

type ListenerStatus = CodexSessionMonitor['connectionStatus'];

const VERSION_ENTRIES = [
  {
    key: 'cli',
    label: 'Codex CLI',
    description: '独立安装的命令行版本',
    icon: Terminal,
  },
  {
    key: 'desktop',
    label: 'ChatGPT 桌面版',
    description: '桌面端内置的 Codex 引擎版本',
    icon: Monitor,
  },
] as const;

function CopyButton({ label, value }: { label: string; value: string }) {
  return (
    <button
      type="button"
      className="dp-pill h-[28px] shrink-0 px-2.5 text-[12px]"
      aria-label={'复制' + label}
      onClick={async () => {
        if (await copyText(value)) {
          toast.success('已复制' + label);
        } else {
          toast.error('复制失败，请重试');
        }
      }}
    >
      <Copy size={12} aria-hidden="true" />
      复制
    </button>
  );
}

/** 顶部三张引擎卡：图标 + 名称 + 版本大字 + 状态胶囊，与其他页的统计卡同一风格。 */
function EngineCard({
  icon: Icon,
  label,
  description,
  value,
  loading,
  tone,
  status,
}: {
  icon: typeof Terminal;
  label: string;
  description: string;
  value: string | null | undefined;
  loading: boolean;
  tone: 'success' | 'warning' | 'idle';
  status: string;
}) {
  return (
    <section className="dp-card flex min-w-0 flex-col gap-[clamp(10px,1.4vw,16px)] p-[var(--card-inset)]" aria-label={label} aria-busy={loading}>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="dp-ib size-[clamp(30px,3vw,36px)]" aria-hidden="true"><Icon size={16} strokeWidth={1.9} /></span>
        <div className="min-w-0">
          <h3 className="truncate text-[clamp(13px,1.3vw,14.5px)] font-semibold text-foreground">{label}</h3>
          <p className="truncate text-[12px] text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="flex min-w-0 items-end justify-between gap-2">
        <span
          title={value ?? undefined}
          className={value
            ? 'dp-num min-w-0 truncate font-mono text-[clamp(17px,2vw,24px)] font-semibold text-foreground select-text'
            : 'font-mono text-[clamp(17px,2vw,24px)] text-[var(--text-3)]'}
        >
          {loading ? '…' : value ?? '—'}
        </span>
        <span className="dp-chip shrink-0" data-tone={loading ? undefined : tone === 'idle' ? undefined : tone}>
          {loading ? '检测中' : status}
        </span>
      </div>
    </section>
  );
}

export default function CodexInfo({ listenerStatus }: { listenerStatus: ListenerStatus }) {
  const [versionInfo, setVersionInfo] = useState<CodexVersions | null>();
  const [appServerQuery, setAppServerQuery] = useState<{ listenerStatus: ListenerStatus; status: AppServerStatus }>();
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    let active = true;
    void invoke<CodexVersions>('get_codex_versions').then(
      result => {
        if (active) setVersionInfo(result);
      },
      error => {
        if (!active) return;
        console.error('读取 Codex 版本失败', error);
        setVersionInfo(null);
      },
    );
    return () => {
      active = false;
    };
  }, [refreshCount]);

  useEffect(() => {
    let active = true;
    setAppServerQuery(undefined);

    const setResult = (status: AppServerStatus) => {
      if (active) setAppServerQuery({ listenerStatus, status });
    };
    // 监听断开后跳过可能尚未清理的握手快照，只用独立探测结果。
    void invoke<AppServerStatus>('get_codex_app_server_status', {
      fresh: listenerStatus === 'unavailable',
    }).then(setResult, error => {
      setResult({
        running: null,
        socketPath: null,
        version: null,
        socketConfirmed: false,
        reason: errorMessage(error, '读取服务状态失败'),
      });
    });
    return () => {
      active = false;
    };
  }, [listenerStatus, refreshCount]);

  const appServer = appServerQuery?.listenerStatus === listenerStatus ? appServerQuery.status : undefined;
  const isLoadingVersions = versionInfo === undefined;
  const isLoadingAppServer = appServer === undefined;
  const isLoading = isLoadingVersions || isLoadingAppServer;
  const running = appServer?.running;
  const statusLabel = running === true ? '运行中' : running === false ? '未运行' : '无法连接';
  const socketPath = appServer?.socketPath ?? null;
  const isWindows = navigator.userAgent.includes('Windows');
  const example = codexExecRemoteExample(appServer, listenerStatus, isWindows);

  return (
    <div className="page-layout">
      <PageHeader
        parent="Codex 信息"
        title="本机引擎"
        actions={
          <button
            type="button"
            className="dp-pill"
            data-variant="glass"
            onClick={() => {
              setVersionInfo(undefined);
              setAppServerQuery(undefined);
              setRefreshCount(count => count + 1);
            }}
            disabled={isLoading}
          >
            <RefreshCw size={14} strokeWidth={2} className={isLoading ? 'animate-spin' : ''} />
            {isLoading ? '检测中…' : '重新检测'}
          </button>
        }
      />

      <div className="page-scroll flex flex-col gap-[var(--workspace-gap)]">
        <div role="status" aria-live="polite" className="grid shrink-0 grid-cols-3 gap-[var(--workspace-gap)]">
          {VERSION_ENTRIES.map(({ key, label, description, icon }) => {
            const version = versionInfo?.[key];
            return (
              <EngineCard
                key={key}
                icon={icon}
                label={label}
                description={description}
                value={version}
                loading={isLoadingVersions}
                tone={version ? 'success' : 'idle'}
                status={version ? '已安装' : '未安装'}
              />
            );
          })}
          <EngineCard
            icon={Server}
            label="app-server"
            description="共享后台服务（daemon）"
            value={appServer?.version}
            loading={isLoadingAppServer}
            tone={running === true ? 'success' : running === false ? 'idle' : 'warning'}
            status={statusLabel}
          />
        </div>

        <div className="grid shrink-0 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start gap-[var(--workspace-gap)]">
          <section className="dp-card" aria-labelledby="app-server-listening-title">
            <div className="dp-card-head">
              <h3 id="app-server-listening-title" className="flex items-center gap-2"><Radio size={15} strokeWidth={2} aria-hidden="true" />实时额度监听</h3>
              <span className="dp-sub">订阅 app-server 已加载会话</span>
            </div>
            <div className="flex flex-col gap-3 p-[var(--card-inset)] pt-3.5">
              <div className="dp-kv info-kv">
                <div>
                  <span className="shrink-0 whitespace-nowrap">Socket 路径{socketPath && !appServer?.socketConfirmed && '（待确认）'}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <code className="min-w-0 font-mono text-[12px] break-all whitespace-pre-wrap select-text">{socketPath ?? '—'}</code>
                    {socketPath && <CopyButton label="路径" value={socketPath} />}
                  </span>
                </div>
                <div><span>codex（TUI）</span><span>默认复用 daemon，可实时监听；--no-daemon 改为进程内运行，无法监听</span></div>
                <div><span>codex exec</span><span>默认在自身进程运行，只能事后读取；在支持该选项的版本中加 --remote 可实时监听</span></div>
              </div>
              {running === null && appServer?.reason && (
                <p role="status" className="break-words text-[12px] text-muted-foreground">{appServer.reason}</p>
              )}
              <div>
                <p className="mb-1.5 text-[12px] text-muted-foreground">{example.copyable ? '远程执行示例' : '语法示例（监听尚未确认地址）'}</p>
                <div className="flex items-center gap-2 rounded-[12px] bg-[var(--kv-fill)] py-1.5 pr-1.5 pl-3">
                  <code className="min-w-0 flex-1 font-mono text-[12px] leading-relaxed break-all whitespace-pre-wrap select-text">{example.text}</code>
                  {example.copyable && <CopyButton label="命令" value={example.text} />}
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
                  {isWindows && example.copyable && '请在 PowerShell 中运行。'}
                  codex-cli 0.172.0 的 --remote 仅支持提示词、按线程 UUID 恢复（不支持 --last）和输出选项（--json、-o、--color）；工作目录、沙箱、模型由服务端决定，传入 -c、-p、-i 会被拒绝，审批固定为 Never。
                </p>
              </div>
            </div>
          </section>

          <section className="dp-card" aria-labelledby="app-server-tcc-title">
            <div className="dp-card-head">
              <h3 id="app-server-tcc-title" className="flex items-center gap-2"><ShieldCheck size={15} strokeWidth={2} aria-hidden="true" />macOS 系统权限</h3>
              <span className="dp-sub">TCC</span>
            </div>
            <div className="flex flex-col gap-3 p-[var(--card-inset)] pt-3.5">
              <div className="dp-kv info-kv">
                <div><span>daemon</span><span>归拉起它的应用</span></div>
                <div><span>exec 无 --remote</span><span>归启动它的应用</span></div>
                <div><span>切换账号</span><span>尝试重启 daemon</span></div>
              </div>
              <p className="bento-tip py-2.5 text-[12px]" data-tone="warning">
                重启会断开现有连接，进行中的任务可能中断；重启失败时可手动运行 codex app-server daemon restart。权限归属以 macOS 提示或 TCC 日志为准。
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
