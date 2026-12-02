import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Monitor, RefreshCw, Server, Terminal } from 'lucide-react';
import type { CodexSessionMonitor } from '../types/codexEvents';
import { copyText } from '../utils/clipboard';
import { codexExecRemoteExample } from '../utils/codexExecRemoteExample';
import Button from './ui/button';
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

                  <div className="flex min-w-0 max-w-[46%] flex-col items-end gap-1">
                    {isLoadingVersions ? (
                      <span className="text-label text-muted-foreground">正在查询…</span>
                    ) : (
                      <>
                        <span
                          title={version ?? undefined}
                          className={
                            version
                              ? 'max-w-full truncate font-mono text-body font-semibold text-foreground tabular-nums select-text'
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

              <div role="status" aria-busy={isLoadingAppServer} className="flex min-w-0 max-w-[46%] flex-col items-end gap-1">
                {isLoadingAppServer ? (
                  <span className="text-label text-muted-foreground">正在查询…</span>
                ) : (
                  <>
                    {appServer?.version && (
                      <span className="max-w-full truncate font-mono text-body font-semibold text-foreground tabular-nums select-text" title={appServer.version}>
                        {appServer.version}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
                      <span
                        className="bento-status-dot"
                        data-tone={running === true ? 'running' : running === false ? 'idle' : 'warning'}
                        aria-hidden="true"
                      />
                      {statusLabel}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="bento-list-row block">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-label text-muted-foreground">
                    Socket 路径{socketPath && !appServer?.socketConfirmed && '（待监听确认）'}
                  </div>
                  <code className="mt-0.5 block font-mono text-label leading-relaxed break-all whitespace-pre-wrap select-text">
                    {socketPath ?? '—'}
                  </code>
                </div>
                {socketPath && <CopyButton label="路径" value={socketPath} />}
              </div>
              {running === null && appServer?.reason && (
                <p role="status" className="mt-2 break-words text-label text-muted-foreground">{appServer.reason}</p>
              )}
            </div>
          </section>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setVersionInfo(undefined);
              setAppServerQuery(undefined);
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
              <div className="mt-3">
                {!example.copyable && (
                  <p className="mb-1.5 text-caption text-muted-foreground">语法示例（监听尚未确认地址）</p>
                )}
                <div className="flex items-center gap-2 rounded-[8px] bg-[var(--button-fill)] py-1.5 pr-1.5 pl-3">
                  <code className="min-w-0 flex-1 font-mono text-label leading-relaxed break-all whitespace-pre-wrap select-text">
                    {example.text}
                  </code>
                  {example.copyable && <CopyButton label="命令" value={example.text} />}
                </div>
                <div className="mt-2 space-y-1.5 text-label leading-relaxed text-muted-foreground">
                  {isWindows && example.copyable && <p>请在 PowerShell 中运行。</p>}
                  <p>
                    codex-cli 0.172.0 的 <code>--remote</code> 仅支持提示词、按线程 UUID 恢复（不支持 <code>--last</code>）
                    和输出选项（<code>--json</code>、<code>-o</code>、<code>--color</code>）。
                  </p>
                  <p>
                    工作目录、沙箱和模型由服务端配置决定，客户端指定这些参数或传入 <code>-c</code>、<code>-p</code>、<code>-i</code> 会被拒绝。
                    远程执行每轮的审批策略为 <code>Never</code>。
                  </p>
                </div>
              </div>
            </section>

            <section className="bento-list-row block py-3.5" aria-labelledby="app-server-tcc-title">
              <h3 id="app-server-tcc-title" className="text-subtitle font-medium text-foreground">
                macOS 系统权限（TCC）
              </h3>
              <div className="mt-2 space-y-2 text-label leading-relaxed text-muted-foreground">
                <p>
                  macOS 按责任进程（responsible process）判定权限归属，通常归拉起 daemon 的应用。
                  例如，切换账号后，Portal 会尝试执行 <code className="text-foreground">codex app-server daemon restart</code> 重启 daemon。
                  权限归属以 macOS 的权限提示或 TCC 日志为准。
                </p>
                <p>
                  <code className="text-foreground">codex exec</code> 省略 <code className="text-foreground">--remote</code> 时，
                  权限一般归启动它的应用（终端、Bento、CloudMCP 等）。
                </p>
                <p className="font-medium text-foreground">
                  重启会断开现有连接，进行中的任务可能中断。
                </p>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
