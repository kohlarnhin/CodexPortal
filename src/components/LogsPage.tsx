import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useLogs } from '../hooks/useLogs';
import { LOG_DISPLAY_LIMIT, type LogEntry, type LogLevel } from '../types/log';
import ToggleSwitch from './ToggleSwitch';
import { cn } from '../lib/utils';
import PageHeader from './ui/page-header';
import { FolderOpen } from 'lucide-react';

const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

const FULL_TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** 圆点保留彩色；级别文字用对比度足够的色值（深浅色分别定义在 CSS 变量中）。 */
const LEVEL_META: Record<LogLevel, { label: string; color: string; text: string }> = {
  info: { label: 'INFO', color: '#10B981', text: 'var(--log-info-text)' },
  warn: { label: 'WARN', color: '#F59E0B', text: 'var(--log-warn-text)' },
  error: { label: 'ERROR', color: '#E11D48', text: 'var(--log-error-text)' },
};

type LogFilter = 'all' | 'problems' | 'error';

function formatTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : TIME_FORMAT.format(date);
}

function formatFullTime(timestamp: string) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? timestamp : FULL_TIME_FORMAT.format(date);
}

const LogRow = memo(function LogRow({ entry }: { entry: LogEntry }) {
  const meta = LEVEL_META[entry.level];
  return (
    <li className={cn('grid min-h-[52px] grid-cols-[clamp(54px,13cqw,62px)_47px_minmax(0,clamp(56px,17cqw,112px))_minmax(0,1fr)] items-center gap-[clamp(7px,2.3cqw,14px)] border-t border-[var(--card-line)] px-[var(--card-inset)] py-2 first:border-t-0', entry.level === 'error' && 'bg-[var(--log-error-row)]')}>
      <time dateTime={entry.timestamp} title={formatFullTime(entry.timestamp)} className="truncate font-mono text-[clamp(11px,2.4cqw,12.5px)] text-muted-foreground tabular-nums">
        {formatTime(entry.timestamp)}
      </time>
      <span className="flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold" style={{ color: meta.text }}>
        <i className="size-[7px] shrink-0 rounded-full" style={{ background: meta.color }} aria-hidden="true" />
        {meta.label}
      </span>
      <span className="dp-chip flex min-w-0 justify-center" title={entry.source}><span className="truncate">{entry.source}</span></span>
      <span className="min-w-0 text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground/90 select-text">{entry.message}</span>
    </li>
  );
});

export default function LogsPage() {
  const { entries, filePath, fileError, isLoading, isLive, error, reconnect } = useLogs();
  const [isFollowing, setIsFollowing] = useState(true);
  const [filter, setFilter] = useState<LogFilter>('all');
  const [openError, setOpenError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const newestSequence = entries[entries.length - 1]?.sequence;

  const counts = useMemo(() => {
    let warnings = 0;
    let errors = 0;
    for (const entry of entries) {
      if (entry.level === 'warn') warnings += 1;
      else if (entry.level === 'error') errors += 1;
    }
    return { warnings, errors };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'error') return entries.filter(e => e.level === 'error');
    return entries.filter(e => e.level !== 'info');
  }, [entries, filter]);

  useLayoutEffect(() => {
    if (isFollowing && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [newestSequence, isFollowing, filter]);

  const revealLogFile = async () => {
    if (!filePath) return;
    setOpenError(null);
    try {
      await revealItemInDir(filePath);
    } catch (err) {
      setOpenError(`打开日志文件位置失败：${String(err)}`);
    }
  };

  return (
    <div className="page-layout">
      <PageHeader
        parent="实时日志"
        title={`最新 ${LOG_DISPLAY_LIMIT} 条`}
        actions={
          <>
            <div className="dp-seg" role="group" aria-label="过滤日志级别">
              {([['all', '全部'], ['problems', '警告'], ['error', '错误']] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
              ))}
            </div>
            <button type="button" className="dp-pill" disabled={!filePath} onClick={() => void revealLogFile()}>
              <FolderOpen size={14} strokeWidth={2} aria-hidden="true" />
              打开日志文件
            </button>
          </>
        }
      />

      <div className="page-body gap-3">
        {error && (
          <div role="alert" className="bento-tip shrink-0 items-center justify-between" data-tone="warning">
            <span className="min-w-0 break-words">{error}</span>
            <button type="button" className="dp-pill h-7 px-3 text-[12px]" onClick={reconnect}>重新连接</button>
          </div>
        )}
        {(fileError || openError) && (
          <div role="alert" className="bento-tip shrink-0 break-words" data-tone="warning">
            {fileError ? `日志文件不可用：${fileError}。当前日志仍会实时显示。` : openError}
          </div>
        )}

        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,clamp(200px,30%,300px))] gap-[var(--workspace-gap)]">
          <section className="@container dp-card flex min-h-0 flex-col py-2">
            <div
              ref={scrollRef}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain [contain:layout_style]"
              onScroll={(event) => {
                if (!isFollowing) return;
                const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
                if (scrollHeight - scrollTop - clientHeight > 40) setIsFollowing(false);
              }}
              role="log"
              aria-label="应用实时日志"
              aria-live="polite"
              aria-relevant="additions"
              aria-busy={isLoading}
              tabIndex={0}
            >
              {filteredEntries.length === 0 ? (
                <p className="px-[22px] pt-4 text-[13px] text-muted-foreground">
                  {entries.length > 0 ? '没有符合当前筛选条件的日志' : isLoading ? '正在读取最近日志…' : '暂无日志，新日志产生后会实时显示在这里'}
                </p>
              ) : (
                <ol>
                  {filteredEntries.map(entry => <LogRow key={entry.sequence} entry={entry} />)}
                </ol>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t border-[var(--card-line)] px-[22px] pt-3.5 pb-1.5 text-[12.5px] text-[var(--text-3)]">
              <span className="bento-status-dot" data-tone={isFollowing ? 'success' : undefined} aria-hidden="true" />
              {isFollowing ? '自动滚动中' : '已暂停自动滚动'}
              <span className="ml-auto">
                <ToggleSwitch size="sm" checked={isFollowing} label="自动滚动到最新日志" onToggle={() => setIsFollowing(current => !current)} />
              </span>
            </div>
          </section>

          <div className="flex min-h-0 min-w-0 flex-col gap-[var(--workspace-gap)] overflow-y-auto">
            <section className="dp-card shrink-0 p-[var(--card-inset)]" aria-label="连接">
              <div className="text-[15px] font-semibold text-foreground">连接</div>
              <div className="dp-kv mt-3.5">
                <div>
                  <span>实时推送</span>
                  <span className="dp-chip" data-tone={isLive ? 'success' : 'warning'}>{isLoading ? '连接中' : isLive ? '已连接' : '已中断'}</span>
                </div>
                <div>
                  <span>日志文件</span>
                  <span className="dp-chip" data-tone={fileError ? 'warning' : filePath ? 'success' : undefined}>{fileError ? '不可用' : filePath ? '写入中' : '—'}</span>
                </div>
              </div>
            </section>
            <section className="@container dp-card shrink-0 p-[var(--card-inset)]" aria-label="统计">
              <div className="text-[15px] font-semibold text-foreground">最近 {entries.length} 条</div>
              <div className="mt-3.5 grid grid-cols-3 text-center">
                {([
                  [entries.length - counts.warnings - counts.errors, '信息', 'var(--foreground)'],
                  [counts.warnings, '警告', 'var(--log-warn-text)'],
                  [counts.errors, '错误', 'var(--log-error-text)'],
                ] as const).map(([value, label, color]) => (
                  <div key={label}>
                    <div className="dp-num text-[clamp(17px,9cqw,26px)] font-semibold" style={{ color }}>{value}</div>
                    <div className="mt-0.5 text-[12px] text-muted-foreground">{label}</div>
                  </div>
                ))}
              </div>
              <p className="mt-3.5 text-[11.5px] leading-relaxed text-[var(--text-3)]">窗口保留最新 {LOG_DISPLAY_LIMIT} 条；历史日志持续写入本地日志文件。</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
