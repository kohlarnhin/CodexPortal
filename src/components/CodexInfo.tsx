import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Monitor, RefreshCw, Server, Terminal } from 'lucide-react';
import { copyText } from '../utils/clipboard';
import { codexExecRemoteExample } from '../utils/codexExecRemoteExample';
import Button from './ui/button';
import PageHeader from './ui/page-header';
import { toast } from './ui/toast';

interface CodexVersions {
  cli: string | null;
  desktop: string | null;
}

interface AppServerStatus {
  running: boolean | null;
  socketPath: string | null;
  version: string | null;
}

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
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="shrink-0"
      onClick={async () => {
        if (await copyText(value)) {
          toast.success('已复制' + label);
        } else {
          toast.error('复制失败，请重试');
        }
      }}
    >
      <Copy size={13} aria-hidden="true" />
      复制{label}
    </Button>
  );
}

export default function CodexInfo() {
  const [versionInfo, setVersionInfo] = useState<CodexVersions | null>();
  const [appServer, setAppServer] = useState<AppServerStatus | null>();
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    let active = true;

    function load<T>(command: string, setResult: (result: T | null) => void) {
      void invoke<T>(command).then(
        result => {
          if (active) setResult(result);
        },
        error => {
          if (!active) return;
          console.error('Failed to invoke ' + command, error);
          setResult(null);
        },
      );
    }

    load<CodexVersions>('get_codex_versions', setVersionInfo);
    load<AppServerStatus>('get_codex_app_server_status', setAppServer);
    return () => {
      active = false;
    };
  }, [refreshCount]);

  const isLoadingVersions = versionInfo === undefined;
  const isLoadingAppServer = appServer === undefined;
  const isLoading = isLoadingVersions || isLoadingAppServer;
  const running = appServer?.running;
  const statusLabel = running === true ? '运行中' : running === false ? '未运行' : '状态未知';
  const socketPath = appServer?.socketPath ?? null;
  const isWindows = navigator.userAgent.includes('Windows');
  const example = codexExecRemoteExample(socketPath, isWindows);

  return (
    <div className="page-layout">
      <PageHeader title="Codex 信息" description="检测本地 Codex 引擎版本与共享 app-server 状态。" />

      <div className="page-scroll flex flex-col">
        <div className="mx-auto my-auto flex w-full max-w-[460px] flex-col items-center py-6 pb-10 text-center">
          <div className="grid size-16 place-items-center rounded-[16px] bg-[var(--button-fill)] text-foreground select-none">
            <Terminal size={26} strokeWidth={1.8} />
          </div>

          <h2 className="mt-4 text-heading font-semibold tracking-[-0.015em] text-foreground select-none">
            本地 Codex 引擎
          </h2>

          <div
            role="status"
            aria-live="polite"
            aria-busy={isLoadingVersions}
            className="bento-group mt-6 w-full overflow-hidden text-left"
          >
            {VERSION_ENTRIES.map(({ key, label, description, icon: Icon }) => {
              const version = versionInfo?.[key];
              return (
                <div key={key} className="bento-list-row py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--button-fill)] text-muted-foreground">
                      <Icon size={15} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-subtitle font-medium text-foreground">{label}</div>
                      <div className="mt-0.5 text-label text-muted-foreground">{description}</div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isLoadingVersions ? (
                      <span className="text-label text-muted-foreground">正在查询…</span>
                    ) : (
                      <>
                        <span
                          className={
                            version
                              ? 'font-mono text-body font-semibold text-foreground tabular-nums select-text'
                              : 'font-mono text-body text-[var(--label)]'
                          }
                        >
                          {version ?? '—'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
                          <span
                            className="bento-status-dot"
                            data-tone={version ? 'running' : 'idle'}
                            aria-hidden="true"
                          />
                          {version ? '已安装' : '未安装'}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <section aria-labelledby="app-server-title" className="bento-group mt-3 w-full overflow-hidden text-left">
            <div className="bento-list-row py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--button-fill)] text-muted-foreground">
                  <Server size={15} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3 id="app-server-title" className="text-subtitle font-medium text-foreground">
                    app-server
                  </h3>
                  <div className="mt-0.5 text-label text-muted-foreground">共享后台服务（daemon）</div>
                </div>
              </div>

              <div role="status" aria-busy={isLoadingAppServer} className="flex shrink-0 flex-col items-end gap-1">
                {isLoadingAppServer ? (
                  <span className="text-label text-muted-foreground">正在查询…</span>
                ) : (
                  <>
                    {appServer?.version && (
                      <span className="font-mono text-body font-semibold text-foreground tabular-nums select-text">
                        {appServer.version}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
                      <span
                        className="bento-status-dot"
                        data-tone={running ? 'running' : 'idle'}
                        aria-hidden="true"
                      />
                      {statusLabel}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="bento-list-row">
              <div className="min-w-0">
                <div className="text-label text-muted-foreground">Socket 路径</div>
                <code className="mt-0.5 block font-mono text-label leading-relaxed break-all whitespace-pre-wrap select-text">
                  {socketPath ?? '—'}
                </code>
              </div>
              {socketPath && <CopyButton label="路径" value={socketPath} />}
            </div>
          </section>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setVersionInfo(undefined);
              setAppServer(undefined);
              setRefreshCount(count => count + 1);
            }}
            disabled={isLoading}
            className="mt-5"
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
            {isLoading ? '检测中…' : '重新检测'}
          </Button>

          <div className="bento-group mt-6 w-full overflow-hidden text-left">
            <section className="bento-list-row block py-3.5" aria-labelledby="app-server-listening-title">
              <h3 id="app-server-listening-title" className="text-subtitle font-medium text-foreground">
                实时额度监听
              </h3>
              <div className="mt-2 space-y-2 text-label leading-relaxed text-muted-foreground">
                <p>Codex Portal 实时订阅 app-server 中已加载会话的额度更新。</p>
                <p>
                  终端运行 <code className="text-foreground">codex</code>（TUI）时通常默认复用共享 daemon，可被 Portal 实时监听。
                  使用 <code className="text-foreground">--no-daemon</code> 可改为进程内运行。
                </p>
                <p>
                  <code className="text-foreground">codex exec</code> 默认在自身进程运行，Portal 只能事后从会话记录读取额度。
                  支持该选项的版本可加 <code className="text-foreground">--remote</code> 连接同一个 daemon，供 Portal 实时监听。
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-[8px] bg-[var(--button-fill)] py-1.5 pr-1.5 pl-3">
                <code className="min-w-0 flex-1 font-mono text-label leading-relaxed break-all whitespace-pre-wrap select-text">
                  {example}
                </code>
                <CopyButton label="命令" value={example} />
              </div>
              {(isWindows || !socketPath) && (
                <p className="mt-1.5 text-caption text-muted-foreground">
                  {isWindows && '请在 PowerShell 中运行。'}
                  {!socketPath && '示例当前使用默认 socket 地址。'}
                </p>
              )}
            </section>

            <section className="bento-list-row block py-3.5" aria-labelledby="app-server-tcc-title">
              <h3 id="app-server-tcc-title" className="text-subtitle font-medium text-foreground">
                macOS 系统权限（TCC）
              </h3>
              <div className="mt-2 space-y-2 text-label leading-relaxed text-muted-foreground">
                <p>daemon 内执行的命令，系统权限通常归拉起 daemon 的应用。</p>
                <p>
                  Portal 切换账号时会执行 <code className="text-foreground">codex app-server daemon restart</code>。
                  重启成功后，daemon 一般由 Portal 拉起，系统权限也归 Portal。
                </p>
                <p>
                  <code className="text-foreground">codex exec</code> 省略 <code className="text-foreground">--remote</code> 时，
                  权限一般归启动它的应用（终端、Bento、CloudMCP 等）。
                </p>
                <p className="font-medium text-foreground">
                  daemon 重启会中断正在运行的 <code>--remote</code> 任务。
                </p>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
