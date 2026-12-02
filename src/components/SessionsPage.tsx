import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useSessions } from '../hooks/useSessions';
import { SessionEntry, SessionListPage, SessionRecord } from '../types/session';
import { formatDateTime, formatRelativeTime } from '../utils/time';
import { formatTokens } from '../utils/format';
import { copyText } from '../utils/clipboard';
import SessionDetailPanel from './sessions/SessionDetailPanel';
import ConfirmModal from './ConfirmModal';
import ToggleSwitch from './ToggleSwitch';
import PageHeader from './ui/page-header';
import { Check, Copy, Folder, FolderOpen, Layers, RefreshCw, Search } from 'lucide-react';
import { errorMessage, toast } from './ui/toast';
import { cn } from '../lib/utils';

const ALL = '__all__';
const PAGE_SIZE = 50;
const TURN_STATUS = {
  running: { label: '进行中', tone: 'info' },
  completed: { label: '已完成', tone: 'success' },
  aborted: { label: '已中断', tone: 'warning' },
} as const;
const formatSessionTokens = (value: number) => formatTokens(value).replace(/\.0([KMB])$/, '$1');

interface SessionsPageProps {
  detailContainer: HTMLElement | null;
}

/** 设计稿 04：左项目列表、中会话列表、右会话预览三栏。 */
const SessionsPage: React.FC<SessionsPageProps> = ({ detailContainer }) => {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [page, setPage] = useState(0);
  const projectOptionsRef = useRef<HTMLDetailsElement>(null);
  const [includeSubagents, setIncludeSubagents] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SessionRecord | null>(null);
  const [detailSession, setDetailSession] = useState<SessionRecord | null>(null);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const handleSessionsReset = useCallback(() => {
    setSelectedPath(null);
    setSearch('');
    setPage(0);
    setSelectedSession(null);
    setDetailSession(null);
  }, []);
  const sessions = useSessions(handleSessionsReset, includeSubagents);
  const isSyncing = sessions.isSyncing || sessions.syncProgress !== null;
  const refreshKey = sessions.syncResult?.syncedAt ?? null;

  const totalSessions = useMemo(
    () => sessions.projects.reduce((total, project) => total + project.sessionCount, 0),
    [sessions.projects],
  );
  const visibleProjects = useMemo(() => {
    const keyword = projectFilter.trim().toLowerCase();
    if (!keyword) return sessions.projects;
    return sessions.projects.filter(project => project.name.toLowerCase().includes(keyword) || project.path.toLowerCase().includes(keyword));
  }, [sessions.projects, projectFilter]);
  const selectedProject = selectedPath === ALL ? null : sessions.projects.find(project => project.path === selectedPath) ?? null;

  const selectProject = useCallback((path: string) => {
    setSelectedPath(path);
    setSearch('');
    setPage(0);
    setSelectedSession(null);
    sessions.activeProjectPathRef.current = path === ALL ? null : path;
    if (path !== ALL) void sessions.loadProjectSessions(path);
  }, [sessions.activeProjectPathRef, sessions.loadProjectSessions]);

  useEffect(() => {
    if (!sessions.isLoading && (selectedPath === null || (selectedPath !== ALL && !selectedProject))) {
      selectProject(sessions.projects[0]?.path ?? ALL);
    }
  }, [sessions.isLoading, sessions.projects, selectedPath, selectedProject, selectProject]);

  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      const options = projectOptionsRef.current;
      if (options?.open && !options.contains(event.target as Node)) options.open = false;
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, []);

  const closeProjectOptions = () => {
    const options = projectOptionsRef.current;
    if (!options?.open) return;
    options.open = false;
    options.querySelector('summary')?.focus();
  };

  // 「全部会话」按会话 ID 分页查询。
  const [allResult, setAllResult] = useState<{ key: string; data: SessionListPage | null; error: string | null } | null>(null);
  const keyword = search.trim();
  const [retryNonce, setRetryNonce] = useState(0);
  const allKey = JSON.stringify([keyword, page, includeSubagents, refreshKey, retryNonce]);
  useEffect(() => {
    if (selectedPath !== ALL) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const data = await invoke<SessionListPage>('list_sessions', {
          search: keyword, offset: page * PAGE_SIZE, limit: PAGE_SIZE, includeSubagents,
        });
        if (!cancelled) setAllResult({ key: allKey, data, error: null });
      } catch (error) {
        if (!cancelled) setAllResult({ key: allKey, data: null, error: String(error) || '加载会话列表失败' });
      }
    }, keyword ? 200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedPath, keyword, page, includeSubagents, allKey]);

  const projectSessions = useMemo(() => {
    if (selectedPath === null || selectedPath === ALL) return [];
    const lower = keyword.toLowerCase();
    return lower
      ? sessions.sessions.filter(session => session.id.toLowerCase().includes(lower) || session.title.toLowerCase().includes(lower))
      : sessions.sessions;
  }, [selectedPath, sessions.sessions, keyword]);

  const allCurrent = allResult?.key === allKey ? allResult : null;
  const listLoading = selectedPath === null || (selectedPath === ALL ? allCurrent === null : sessions.isLoadingSessions);
  const listTotal = selectedPath === ALL ? allCurrent?.data?.total ?? 0 : projectSessions.length;
  const allSessions = allCurrent?.data?.sessions;
  const listItems = useMemo(
    () => (selectedPath === ALL ? allSessions ?? [] : projectSessions.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)),
    [selectedPath, allSessions, projectSessions, page],
  );
  const listError = selectedPath === ALL ? allCurrent?.error ?? null : sessions.sessionsError;
  const totalPages = Math.max(1, Math.ceil(listTotal / PAGE_SIZE));

  // 过滤或同步使总数变少时，把页码收敛到有效范围。
  useEffect(() => {
    // 查询失败时保留当前页与错误，只按成功结果的总数收敛。
    // 项目视图后台重查时列表会暂时为空，此时不收敛，等有结果再判断。
    const settled = selectedPath === ALL ? allCurrent?.data != null : sessions.sessionsSettled;
    if (!listLoading && !listError && settled && page > totalPages - 1) setPage(totalPages - 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listLoading, listError, page, totalPages, allCurrent, sessions.sessionsSettled]);

  // 列表变化时保持选中项有效；默认选中第一条。
  useEffect(() => {
    if (listLoading) return;
    setSelectedSession(current => {
      if (current) {
        const fresh = listItems.find(item => item.id === current.id);
        if (fresh) return fresh;
      }
      return listItems[0] ?? null;
    });
  }, [listLoading, listItems]);

  const handleReveal = useCallback(async (session: SessionRecord) => {
    try {
      await revealItemInDir(session.filePath);
    } catch (err) {
      toast.error(errorMessage(err), { title: '无法在 Finder 中打开' });
    }
  }, []);

  const syncPercent = sessions.syncProgress
    ? sessions.syncProgress.total === 0
      ? 100
      : Math.min(100, Math.max(0, Math.round((sessions.syncProgress.done / sessions.syncProgress.total) * 100)))
    : undefined;

  return (
    <div className="page-layout sessions-page" style={{ visibility: detailSession && detailContainer ? 'hidden' : undefined }}>
      <PageHeader
        parent="会话"
        title={selectedProject?.name ?? '全部会话'}
        actions={
          <label
            className="dp-pill sessions-search w-[clamp(166px,17.5vw,240px)] min-w-0 cursor-text justify-start text-[var(--text-3)]"
            title={selectedPath === ALL ? '按会话 ID 搜索' : '按标题或会话 ID 搜索'}
          >
            <Search size={14} strokeWidth={1.8} className="shrink-0" aria-hidden="true" />
            <input
              value={search}
              onChange={event => { setSearch(event.target.value); setPage(0); }}
              placeholder="搜索会话内容"
              aria-label="搜索会话内容"
              aria-description={selectedPath === ALL ? '按会话 ID 筛选' : '按标题或会话 ID 筛选'}
              className="min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-[var(--text-3)]"
            />
          </label>
        }
      />

      {(isSyncing || sessions.error) && (
        <div className="mb-3 shrink-0 px-[var(--workspace-inset-inline)]">
          {isSyncing ? (
            <div className="flex items-center gap-3">
              <div
                role="progressbar"
                aria-label="会话同步进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={syncPercent}
                className="h-[4px] flex-1 overflow-hidden rounded-full bg-[var(--track)]"
              >
                <div
                  className={`h-full rounded-full bg-foreground/70 ${syncPercent === undefined ? 'w-1/3 animate-pulse motion-reduce:animate-none' : 'transition-[width] duration-300'}`}
                  style={syncPercent === undefined ? undefined : { width: `${Math.max(2, syncPercent)}%` }}
                />
              </div>
              <span className="shrink-0 text-[11.5px] text-[var(--text-3)] tabular-nums">
                {sessions.syncProgress ? `正在同步 ${sessions.syncProgress.done}/${sessions.syncProgress.total}` : '正在扫描会话…'}
              </span>
            </div>
          ) : (
            <div role="alert" className="bento-tip" data-tone="warning">{sessions.error}</div>
          )}
        </div>
      )}

      <div className="page-body pb-[clamp(26px,3.15vw,36px)]">
        <div className="sessions-columns grid min-h-0 flex-1 gap-[var(--workspace-gap)]">
          {/* 项目 */}
          <nav className="dp-card flex min-h-0 flex-col overflow-visible px-[clamp(6px,.75vw,11px)] py-3" aria-label="项目">
            <details ref={projectOptionsRef} className="relative z-10 shrink-0" onKeyDown={event => {
              if (event.key === 'Escape' && projectOptionsRef.current?.open) {
                event.stopPropagation();
                closeProjectOptions();
              }
            }}>
              <summary className="mb-1 cursor-pointer list-none rounded-[8px] px-[clamp(6px,.85vw,10px)] py-1.5 text-caption text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden" title="项目选项">
                项目 · {sessions.projects.length}
              </summary>
              <div className="bento-popup absolute top-full left-0 grid w-[218px] gap-2 p-2.5">
                {(sessions.projects.length > 6 || projectFilter !== '') && (
                  <input
                    value={projectFilter}
                    onChange={event => setProjectFilter(event.target.value)}
                    placeholder="筛选项目名称或路径"
                    aria-label="筛选项目"
                    className="bento-field h-8 min-w-0 rounded-[10px] px-2.5 text-label"
                  />
                )}
                <ProjectItem
                  icon={<Layers size={15} strokeWidth={1.9} />}
                  name="全部会话"
                  count={totalSessions}
                  selected={selectedPath === ALL}
                  onClick={() => { selectProject(ALL); closeProjectOptions(); }}
                />
                <div className="flex items-center justify-between gap-2 px-2 py-1 text-label text-muted-foreground">
                  <span>包含子会话</span>
                  <ToggleSwitch size="sm" label="包含子会话" checked={includeSubagents} onToggle={() => { setIncludeSubagents(value => !value); setPage(0); }} />
                </div>
                <div className="flex gap-2">
                  <button type="button" className="dp-pill h-8 flex-1 px-2" onClick={() => { closeProjectOptions(); setIsResetConfirmOpen(true); }} disabled={isSyncing}>
                    {sessions.isResetting ? '重置中…' : '重置'}
                  </button>
                  <button type="button" className="dp-pill h-8 flex-1 px-2" data-variant="glass" onClick={() => { closeProjectOptions(); void sessions.manualSync(); }} disabled={isSyncing}>
                    <RefreshCw size={13} strokeWidth={2} aria-hidden="true" />
                    {isSyncing ? '同步中…' : '立即同步'}
                  </button>
                </div>
                <p className="px-2 text-caption text-muted-foreground">
                  {sessions.status?.lastSyncedAt ? `上次同步 ${formatRelativeTime(sessions.status.lastSyncedAt)}` : '尚未同步 · 每 5 分钟自动同步'}
                </p>
              </div>
            </details>
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              {sessions.isLoading && sessions.projects.length === 0
                ? [1, 2, 3].map(i => <div key={i} className="mx-1 my-1 h-9 animate-pulse rounded-[12px] bg-[var(--track)]" />)
                : visibleProjects.map(project => (
                  <ProjectItem
                    key={project.path}
                    icon={<Folder className="size-[clamp(14px,1.35vw,16px)]" strokeWidth={1.9} />}
                    name={project.name}
                    title={project.path}
                    count={project.sessionCount}
                    selected={selectedPath === project.path}
                    onClick={() => selectProject(project.path)}
                  />
                ))}
            </div>
          </nav>

          {/* 会话列表 */}
          <section className="dp-card flex min-h-0 flex-col" aria-label="会话列表">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {listLoading ? (
                <div className="space-y-px">
                  {[1, 2, 3, 4].map(i => <div key={i} className="mx-5 my-4 h-10 animate-pulse rounded-[10px] bg-[var(--track)]" />)}
                </div>
              ) : listError ? (
                <div role="alert" className="flex flex-col items-start gap-3 p-6 text-[13px]">
                  <span className="max-w-full [overflow-wrap:anywhere] text-destructive">{listError}</span>
                  <span className="flex gap-2">
                    <button
                      type="button"
                      className="dp-pill h-8 px-3 text-[12.5px]"
                      onClick={() => {
                        if (selectedPath === ALL) setRetryNonce(value => value + 1);
                        else if (selectedPath !== null) void sessions.loadProjectSessions(selectedPath);
                      }}
                    >
                      重试
                    </button>
                    {page > 0 && (
                      <button type="button" className="dp-pill h-8 px-3 text-[12.5px]" onClick={() => {
                        setPage(value => Math.max(0, value - 1));
                        if (selectedPath !== ALL && selectedPath !== null) void sessions.loadProjectSessions(selectedPath);
                      }}>
                        上一页
                      </button>
                    )}
                  </span>
                </div>
              ) : listItems.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
                  <span className="text-[13.5px] font-medium text-foreground">
                    {keyword ? '没有找到匹配的会话' : isSyncing ? '正在同步会话数据…' : '还没有会话数据'}
                  </span>
                  <span className="text-[12.5px] text-muted-foreground">
                    {keyword ? '试试其他关键词' : '同步后会按项目列出 ~/.codex/sessions 的历史会话'}
                  </span>
                </div>
              ) : (
                listItems.map((session, index) => {
                  const selected = selectedSession?.id === session.id;
                  const title = session.title || session.id;
                  const meta = [formatDateTime(session.lastActivityAt || session.startedAt), session.model].filter(Boolean).join(' · ');
                  return (
                    <button
                      key={session.id}
                      type="button"
                      data-no-press
                      onClick={() => setSelectedSession(session)}
                      onDoubleClick={() => setDetailSession(session)}
                      title="双击打开完整对话"
                      aria-current={selected ? 'true' : undefined}
                      className={cn(
                        'session-row block w-full min-w-0 cursor-pointer px-[clamp(12px,1.44vw,21px)] py-[clamp(9px,1.05vw,15px)] text-left transition-colors',
                        index > 0 && 'border-t border-[var(--card-line)]',
                        !selected && 'hover:bg-[var(--hover)]',
                      )}
                    >
                      <div className="flex min-w-0 items-baseline justify-between gap-1.5">
                        <span className="truncate text-[clamp(12.5px,1.27vw,14px)] font-semibold tracking-[-0.012em] text-foreground" title={title}>{title}</span>
                        <span className="dp-num shrink-0 text-label font-semibold text-foreground">{formatSessionTokens(session.totalTokens)}</span>
                      </div>
                      <div className="mt-1 truncate text-label leading-tight text-muted-foreground" title={meta}>
                        {meta}
                        {session.isSubagent && <span className="sr-only"> · 子会话</span>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--card-line)] px-4 py-2.5 text-[12px] text-muted-foreground">
                <button type="button" className="dp-pill h-7 px-3 text-[12px]" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>上一页</button>
                <span className="min-w-0 truncate tabular-nums" title={`共 ${listTotal} 条`}>{page + 1} / {totalPages} · 共 {listTotal} 条</span>
                <button type="button" className="dp-pill h-7 px-3 text-[12px]" disabled={page + 1 >= totalPages} onClick={() => setPage(value => Math.min(totalPages - 1, value + 1))}>下一页</button>
              </div>
            )}
          </section>

          {/* 预览 */}
          <div className="flex min-h-0 min-w-0">
            {selectedSession ? (
              <SessionPreview
                key={selectedSession.id}
                session={selectedSession}
                loadContent={sessions.loadSessionContent}
                syncRevision={refreshKey ?? undefined}
                onReveal={handleReveal}
                onOpenFull={setDetailSession}
              />
            ) : (
              <section aria-label="会话预览" className="dp-card flex flex-1 items-center justify-center px-3 text-center text-body text-muted-foreground">选择一个会话查看详情</section>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        isOpen={isResetConfirmOpen}
        title="重置已同步会话？"
        message="将清空已同步的会话、项目列表和用量统计，再重新导入本地全部会话（包含归档）。本地会话文件、账号和配置会保留，重新同步可能需要一些时间。"
        confirmLabel="重置并重新同步"
        confirmDisabled={isSyncing}
        onCancel={() => setIsResetConfirmOpen(false)}
        onConfirm={() => {
          if (isSyncing) return;
          setIsResetConfirmOpen(false);
          void sessions.resetAndSync();
        }}
      />

      {detailSession && detailContainer && createPortal(
        <SessionDetailPanel
          key={detailSession.id}
          session={detailSession}
          loadContent={sessions.loadSessionContent}
          syncRevision={sessions.syncResult?.syncedAt}
          onRevealInFinder={handleReveal}
          onClose={() => setDetailSession(null)}
        />,
        detailContainer,
      )}
    </div>
  );
};

const ProjectItem: React.FC<{
  icon: React.ReactNode;
  name: string;
  title?: string;
  count: number;
  selected: boolean;
  onClick: () => void;
}> = ({ icon, name, title, count, selected, onClick }) => (
  <button
    type="button"
    data-no-press
    onClick={onClick}
    title={title}
    aria-current={selected ? 'true' : undefined}
    className={cn(
      'flex h-[clamp(31px,3.35vw,41px)] w-full min-w-0 cursor-pointer items-center gap-[clamp(3px,.5vw,8px)] rounded-[12px] border px-[clamp(3px,.45vw,9px)] text-left transition-colors',
      selected ? 'dp-glass text-foreground' : 'border-transparent text-muted-foreground hover:bg-[var(--hover)] hover:text-foreground',
    )}
  >
    <span className="shrink-0">{icon}</span>
    <span className={cn('min-w-0 flex-1 truncate text-[clamp(11.5px,1.2vw,13.5px)]', selected ? 'font-semibold text-foreground' : 'font-medium')}>{name}</span>
    <span className={cn('dp-num shrink-0 text-[12px]', selected ? 'font-semibold text-foreground' : 'text-[var(--text-3)]')}>{count}</span>
  </button>
);

/** 右栏：标题、元信息、Token 构成、最近一轮对话、操作。 */
const SessionPreview: React.FC<{
  session: SessionRecord;
  loadContent: (id: string) => Promise<string>;
  syncRevision?: string;
  onReveal: (session: SessionRecord) => void;
  onOpenFull: (session: SessionRecord) => void;
}> = ({ session, loadContent, syncRevision, onReveal, onOpenFull }) => {
  const [entries, setEntries] = useState<SessionEntry[] | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let worker: Worker | undefined;
    (async () => {
      try {
        const content = await loadContent(session.id);
        if (cancelled) return;
        const parsed = await new Promise<SessionEntry[]>((resolve, reject) => {
          worker = new Worker(new URL('../workers/sessionContent.worker.ts', import.meta.url), { type: 'module' });
          worker.onmessage = (event: MessageEvent<SessionEntry[]>) => resolve(event.data);
          worker.onerror = () => reject(new Error('解析会话内容失败'));
          worker.postMessage(content);
        });
        if (!cancelled) setEntries(parsed);
      } catch {
        if (!cancelled) setEntries([]);
      } finally {
        worker?.terminate();
      }
    })();
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [session.id, loadContent, syncRevision]);

  const conversation = useMemo(() => {
    if (!entries) return null;
    const visible = entries.filter(entry => !entry.defaultCollapsed && (entry.role === 'user' || entry.role === 'assistant') && entry.text.trim());
    const lastUserIndex = visible.map(entry => entry.role).lastIndexOf('user');
    return lastUserIndex >= 0 ? visible.slice(lastUserIndex, lastUserIndex + 2) : visible.slice(-2);
  }, [entries]);
  const turnStatus = useMemo(
    () => entries?.reduce<SessionEntry['turnStatus']>((status, entry) => entry.turnStatus ?? status, undefined),
    [entries],
  );
  const status = turnStatus ? TURN_STATUS[turnStatus] : null;
  const title = session.title || session.id;
  const time = formatDateTime(session.startedAt);

  const handleCopy = async () => {
    if (await copyText(`codex resume ${session.id}`)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      toast.error('复制失败');
    }
  };

  const stats = [
    ['输入', session.inputTokens],
    ['缓存', session.cachedInputTokens],
    ['输出', session.outputTokens],
    ['推理', session.reasoningTokens],
  ] as const;

  return (
    <section className="@container dp-card flex min-h-0 flex-1 flex-col" aria-label="会话预览">
      <div className="shrink-0 px-[var(--session-inset)] pt-[var(--session-inset)]">
        <h3 className="text-[clamp(16px,4.8cqw,20px)] font-[650] text-foreground">
          <button
            type="button"
            className="block max-w-full cursor-pointer truncate text-left hover:underline"
            onClick={() => onOpenFull(session)}
            title={`打开完整对话 · ${title}`}
          >
            {title}
          </button>
        </h3>
        <div className="session-meta mt-2.5 flex min-w-0 items-center gap-[clamp(4px,.55vw,8px)]">
          <time className="dp-chip block min-w-0 truncate leading-5" dateTime={session.startedAt} title={time}>{time}</time>
          {session.model && <span className="dp-chip block min-w-0 truncate leading-5" title={session.model}>{session.model}</span>}
          <span className="dp-chip shrink-0" data-tone={status?.tone} title="最后一轮对话的记录状态">{status?.label ?? (entries === null ? '读取中…' : '状态未知')}</span>
        </div>
      </div>
      <div className="mx-[var(--session-inset)] mt-[clamp(14px,1.5vw,20px)] grid shrink-0 grid-cols-4 rounded-[16px] border border-[var(--card-line)]">
        {stats.map(([label, value], index) => {
          const count = formatSessionTokens(value);
          return (
            <div key={label} className={cn('min-w-0 px-[clamp(6px,3cqw,14px)] py-[clamp(8px,3cqw,12px)]', index > 0 && 'border-l border-[var(--card-line)]')}>
              <div className="text-caption text-muted-foreground">{label}</div>
              <div className="dp-num truncate text-[clamp(14px,5cqw,18px)] font-semibold text-foreground" title={count}>{count}</div>
            </div>
          );
        })}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[var(--session-inset)] py-[var(--session-inset)]">
        {conversation === null ? (
          <div className="h-16 animate-pulse rounded-[16px] bg-[var(--track)]" />
        ) : conversation.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">暂无可预览的对话</p>
        ) : (
          conversation.map(entry => (
            <div
              key={entry.id}
              className={cn(
                'w-fit shrink-0 px-[clamp(9px,3cqw,14px)] py-2.5 text-[clamp(12px,1.15vw,13px)] leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]',
                entry.role === 'user'
                  ? 'max-w-[80%] self-end rounded-[16px_16px_4px_16px] border border-[var(--card-line)] bg-[var(--session-user-bubble)] text-foreground'
                  : 'max-w-[88%] self-start rounded-[16px_16px_16px_4px] border border-[var(--card-line)] bg-card text-foreground/90',
              )}
            >
              <span className="line-clamp-6">{entry.text.trim()}</span>
            </div>
          ))
        )}
      </div>
      <div className="session-preview-actions flex shrink-0 gap-[clamp(6px,.9vw,10px)] px-[var(--session-inset)] pb-[var(--session-inset)]">
        <button type="button" className="dp-btn min-w-0 flex-1 gap-1.5 px-2 text-[clamp(11px,3.5cqw,14.5px)] whitespace-nowrap" onClick={() => void handleCopy()}>
          {copied ? <Check size={15} strokeWidth={2.4} className="shrink-0 text-success" /> : <Copy size={15} strokeWidth={2} className="shrink-0" />}
          {copied ? '已复制' : '复制恢复命令'}
        </button>
        <button type="button" className="dp-pill shrink-0 rounded-[22px]" onClick={() => onReveal(session)}>
          <FolderOpen size={15} strokeWidth={2} className="shrink-0" />打开目录
        </button>
      </div>
    </section>
  );
};

export default SessionsPage;
