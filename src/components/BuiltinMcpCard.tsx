import { LoaderCircle, Terminal } from 'lucide-react';
import { notifyConfigWritten } from '../hooks/useConfig';
import { useMcpInstall } from '../hooks/useMcpInstall';

function channelStatus(status: ReturnType<typeof useMcpInstall>['status']) {
  if (status === 'installed') return { tone: 'success' as const, text: '已安装' };
  if (status === 'outdated') return { tone: 'warning' as const, text: '需更新' };
  if (status === 'claudeNotFound') return { tone: undefined, text: '未检测到' };
  if (status === 'notInstalled') return { tone: undefined, text: '未安装' };
  return null;
}

function ChannelRow({ name, installation }: { name: string; installation: ReturnType<typeof useMcpInstall> }) {
  const { status, isLoading, isInstalling, isUninstalling, canInstall, canUninstall, install, uninstall } = installation;
  const meta = channelStatus(status);
  return (
    <div>
      <span className="min-w-0 truncate" title={name}>{name}</span>
      <span className="flex shrink-0 items-center gap-[clamp(4px,.65vw,8px)] whitespace-nowrap">
        {isLoading ? (
          <LoaderCircle aria-label="读取中" size={13} className="animate-spin text-muted-foreground" />
        ) : (
          meta && <span className="dp-chip" data-tone={meta.tone}>{meta.text}</span>
        )}
        {!isLoading && (status === 'installed' || status === 'outdated') && (
          <button
            type="button"
            className="cursor-pointer text-[12px] font-medium text-muted-foreground hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canUninstall}
            aria-label={`从 ${name} 卸载 MCP 服务`}
            onClick={() => void uninstall()}
          >
            {isUninstalling ? '卸载中…' : '卸载'}
          </button>
        )}
        {!isLoading && (status === 'notInstalled' || status === 'outdated') && (
          <button
            type="button"
            className="cursor-pointer text-[12px] font-semibold text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canInstall}
            aria-label={status === 'outdated' ? `更新 ${name} 配置` : `安装到 ${name}`}
            onClick={() => void install()}
          >
            {isInstalling ? '处理中…' : status === 'outdated' ? '更新' : '安装'}
          </button>
        )}
      </span>
    </div>
  );
}

/** 设计稿 07 右栏：内置 MCP 服务安装状态。 */
export function BuiltinMcpCard() {
  const codex = useMcpInstall('codex', true);
  const claude = useMcpInstall('claude', true);
  // 各渠道错误分别标注，避免一个渠道的读取错误遮住另一个渠道的操作错误。
  const errors = [
    codex.error ? `Codex：${codex.error}` : null,
    claude.error ? `Claude Code：${claude.error}` : null,
  ].filter(Boolean) as string[];
  const errorText = errors.length > 0 ? errors.join('\n') : null;
  const next = codex.canInstall ? { name: 'Codex', run: codex.install, busy: codex.isInstalling }
    : claude.canInstall ? { name: 'Claude Code', run: claude.install, busy: claude.isInstalling }
    : null;
  return (
    <section className="dp-card p-[var(--card-inset)]" aria-label="内置 MCP 服务">
      <div className="flex items-center gap-2.5">
        <span className="dp-glass grid size-9 shrink-0 place-items-center rounded-[11px] text-foreground">
          <Terminal size={17} strokeWidth={2.2} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-foreground">内置 MCP 服务</div>
          <div className="mt-0.5 text-[12.5px] text-muted-foreground">让会话查询额度、请求智能切换</div>
        </div>
      </div>
      <div className="dp-kv mt-[18px]">
        <ChannelRow name="Codex" installation={codex} />
        <ChannelRow name="Claude Code" installation={claude} />
      </div>
      {errorText && (
        <div role="alert" className="mt-2 flex items-start gap-2">
          <p className="min-w-0 flex-1 whitespace-pre-line break-words text-[12px] text-destructive">{errorText}</p>
          <button type="button" className="dp-pill h-7 shrink-0 px-2.5 text-[12px]" onClick={notifyConfigWritten}>重新读取</button>
        </div>
      )}
      {next ? (
        <button type="button" className="dp-btn mt-4 h-11 w-full" disabled={next.busy} onClick={() => void next.run()}>
          {next.busy ? '安装中…' : `安装到 ${next.name}`}
        </button>
      ) : (
        <p className="mt-4 text-center text-[12px] text-[var(--text-3)]">安装或卸载后重新打开对应客户端生效</p>
      )}
    </section>
  );
}
