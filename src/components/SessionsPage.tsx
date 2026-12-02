import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { useSessions } from '../hooks/useSessions';
import { SessionEntry, SessionListPage, SessionProject, SessionRecord } from '../types/session';
import { formatDateTime, formatRelativeTime } from '../utils/time';
import { formatTokens } from '../utils/format';
import { copyText } from '../utils/clipboard';
import SessionDetailPanel from './sessions/SessionDetailPanel';
import ConfirmModal from './ConfirmModal';
import ToggleSwitch from './ToggleSwitch';
import PageHeader from './ui/page-header';
import { Check, Copy, Folder, FolderOpen, Layers, Maximize2, RefreshCw, Search } from 'lucide-react';
import { errorMessage, toast } from './ui/toast';
import { cn } from '../lib/utils';

const ALL = '__all__';
const PAGE_SIZE = 50;

interface SessionsPageProps {
  detailContainer: HTMLElement | null;
}

/** 设计稿 04：左项目列表、中会话列表、右会话预览三栏。 */
const SessionsPage: React.FC<SessionsPageProps> = ({ detailContainer }) => {
  const [selectedPath, setSelectedPath] = useState<string>(ALL);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [page, setPage] = useState(0);
  const previewRef = useRef<HTMLDivElement>(null);
  const [includeSubagents, setIncludeSubagents] = useState(false);
  const [selectedSession, setSelectedSession] = useState<SessionRecord | null>(null);
  const [detailSession, setDetailSession] = useState<SessionRecord | null>(null);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const handleSessionsReset = useCallback(() => {
    setSelectedPath(ALL);
    setSearch('');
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
    if (path === ALL) {
      sessions.activeProjectPathRef.current = null;
    } else {
      sessions.activeProjectPathRef.current = path;
      void sessions.loadProjectSessions(path);
    }
  }, [sessions.activeProjectPathRef, sessions.loadProjectSessions]);

  // 「全部会话」走分页查询，支持全文搜索。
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
    if (selectedPath === ALL) return [];
    const lower = keyword.toLowerCase();
    return lower
      ? sessions.sessions.filter(session => session.id.toLowerCase().includes(lower) || session.title.toLowerCase().includes(lower))
      : sessions.sessions;
  }, [selectedPath, sessions.sessions, keyword]);

  const allCurrent = allResult?.key === allKey ? allResult : null;
  const listLoading = selectedPath === ALL ? allCurrent === null : sessions.isLoadingSessions;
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

  const openSession = useCallback((session: SessionRecord) => {
    setSelectedSession(session);
    // 预览栏因窗口宽度隐藏时，直接打开完整对话。
    if (!previewRef.current?.offsetParent) setDetailSession(session);
  }, []);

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
    <div className="page-layout" style={{ visibility: detailSession && detailContainer ? 'hidden' : undefined }}>
      <PageHeader
        parent="会话"
        title={selectedProject?.name ?? '全部会话'}
        actions={
          <>
            <label className="dp-pill w-[240px] cursor-text justify-start text-[var(--text-3)]">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input
                value={search}
                onChange={event => { setSearch(event.target.value); setPage(0); }}
                placeholder={selectedPath === ALL ? '搜索会话 ID' : '搜索标题或会话 ID'}
                aria-label="搜索会话"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[var(--text-3)]"
              />
            </label>
            <button type="button" className="dp-pill" onClick={() => setIsResetConfirmOpen(true)} disabled={isSyncing}>
              {sessions.isResetting ? '重置中…' : '重置'}
            </button>
            <button type="button" className="dp-pill" data-variant="glass" onClick={() => void sessions.manualSync()} disabled={isSyncing} aria-busy={isSyncing}>
              <RefreshCw size={14} strokeWidth={2} className={isSyncing ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
              {isSyncing ? '同步中…' : '立即同步'}
            </button>
          </>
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

      <div className="page-body">
        <div className="grid min-h-0 flex-1 grid-cols-[clamp(150px,20%,220px)_minmax(0,1fr)] gap-[18px] @min-[520px]/page:grid-cols-[clamp(150px,20%,220px)_minmax(0,1fr)_minmax(0,1.1fr)]">
          {/* 项目 */}
          <nav className="dp-card flex min-h-0 flex-col px-2.5 py-3" aria-label="项目">
            <div className="px-2.5 pt-1.5 pb-2 text-[12px] text-[var(--text-3)]">项目 · {sessions.projects.length}</div>
            {(sessions.projects.length > 6 || projectFilter !== '') && (
              <input
                value={projectFilter}
                onChange={event => setProjectFilter(event.target.value)}
                placeholder="筛选项目名称或路径"
                aria-label="筛选项目"
                className="bento-field mx-1 mb-2 h-8 rounded-[12px] px-2.5 text-[12.5px]"
              />
            )}
            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
              <ProjectItem
                icon={<Layers size={16} strokeWidth={1.9} />}
                name="全部会话"
                count={totalSessions}
                selected={selectedPath === ALL}
                onClick={() => selectProject(ALL)}
              />
              {sessions.isLoading && sessions.projects.length === 0
                ? [1, 2, 3].map(i => <div key={i} className="mx-1 my-1 h-9 animate-pulse rounded-[12px] bg-[var(--track)]" />)
                : visibleProjects.map(project => (
                  <ProjectItem
                    key={project.path}
                    icon={<Folder size={16} strokeWidth={1.9} />}
                    name={project.name}
                    title={project.path}
                    count={project.sessionCount}
                    selected={selectedPath === project.path}
                    onClick={() => selectProject(project.path)}
                  />
                ))}
            </div>
            <div className="mt-2 border-t border-[var(--card-line)] px-2.5 pt-3">
              <div className="flex items-center justify-between gap-2 text-[12px] text-muted-foreground" title="子会话仍会同步并计入总用量，此开关仅控制列表显示范围">
                <span>包含子会话</span>
                <ToggleSwitch size="sm" label="包含子会话" checked={includeSubagents} onToggle={() => { setIncludeSubagents(value => !value); setPage(0); }} />
              </div>
              <p className="mt-2 truncate text-[11px] text-[var(--text-3)]">
                {sessions.status?.lastSyncedAt ? `上次同步 ${formatRelativeTime(sessions.status.lastSyncedAt)}` : '尚未同步 · 每 5 分钟自动同步'}
              </p>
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
                  <span className="text-destructive">{listError}</span>
                  <span className="flex gap-2">
                    <button
                      type="button"
                      className="dp-pill h-8 px-3 text-[12.5px]"
                      onClick={() => (selectedPath === ALL ? setRetryNonce(value => value + 1) : void sessions.loadProjectSessions(selectedPath))}
                    >
                      重试
                    </button>
                    {page > 0 && (
                      <button type="button" className="dp-pill h-8 px-3 text-[12.5px]" onClick={() => {
                        setPage(value => Math.max(0, value - 1));
                        if (selectedPath !== ALL) void sessions.loadProjectSessions(selectedPath);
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
                  return (
                    <button
                      key={session.id}
                      type="button"
                      data-no-press
                      onClick={() => openSession(session)}
                      onDoubleClick={() => setDetailSession(session)}
                      title="双击打开完整对话"
                      aria-current={selected ? 'true' : undefined}
                      className={cn(
                        'block w-full cursor-pointer px-5 py-4 text-left transition-colors',
                        index > 0 && 'border-t border-[var(--card-line)]',
                        selected ? 'bg-[var(--kv-fill)]' : 'hover:bg-[var(--hover)]',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="line-clamp-1 text-[14px] font-semibold text-foreground">{session.title || session.id}</span>
                        <span className="dp-num shrink-0 text-[12.5px] font-semibold text-foreground">{formatTokens(session.totalTokens)}</span>
                      </div>
                      <div className="mt-[5px] truncate text-[12.5px] text-muted-foreground">
                        {formatDateTime(session.lastActivityAt || session.startedAt)}
                        {session.model ? ` · ${session.model}` : ''}
                        {selectedPath === ALL ? ` · ${session.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? ''}` : ''}
                        {session.isSubagent ? ' · 子会话' : ''}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--card-line)] px-4 py-2.5 text-[12px] text-muted-foreground">
                <button type="button" className="dp-pill h-7 px-3 text-[12px]" disabled={page === 0} onClick={() => setPage(value => Math.max(0, value - 1))}>上一页</button>
                <span className="tabular-nums">{page + 1} / {totalPages} · 共 {listTotal} 条</span>
                <button type="button" className="dp-pill h-7 px-3 text-[12px]" disabled={page + 1 >= totalPages} onClick={() => setPage(value => Math.min(totalPages - 1, value + 1))}>下一页</button>
              </div>
            )}
          </section>

          {/* 预览 */}
          <div ref={previewRef} className="hidden min-h-0 @min-[520px]/page:flex">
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
              <section className="dp-card flex flex-1 items-center justify-center text-[13px] text-muted-foreground">选择一个会话查看详情</section>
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
      'flex h-[42px] w-full cursor-pointer items-center gap-2.5 rounded-[12px] border px-2.5 text-left transition-colors',
      selected ? 'dp-glass text-foreground' : 'border-transparent text-muted-foreground hover:bg-[var(--hover)] hover:text-foreground',
    )}
  >
    <span className="shrink-0">{icon}</span>
    <span className={cn('min-w-0 flex-1 truncate text-[13.5px]', selected ? 'font-semibold text-foreground' : 'font-medium')}>{name}</span>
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
    <section className="dp-card flex min-h-0 flex-1 flex-col" aria-label="会话预览">
      <div className="px-[22px] pt-[22px]">
        <h3 className="line-clamp-2 text-[17px] font-[650] text-foreground">{session.title || session.id}</h3>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <span className="dp-chip">{formatDateTime(session.startedAt)}</span>
          {session.model && <span className="dp-chip">{session.model}</span>}
          {session.isSubagent && <span className="dp-chip">子会话</span>}
          <span className="dp-chip">{session.messageCount} 条消息</span>
        </div>
      </div>
      <div className="mx-[22px] mt-5 grid grid-cols-4 rounded-[16px] border border-[var(--card-line)]">
        {stats.map(([label, value], index) => (
          <div key={label} className={cn('px-3.5 py-3', index > 0 && 'border-l border-[var(--card-line)]')}>
            <div className="text-[11.5px] text-muted-foreground">{label}</div>
            <div className="dp-num mt-[3px] text-[17px] font-semibold text-foreground">{formatTokens(value)}</div>
          </div>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[22px] py-5">
        {conversation === null ? (
          <div className="h-16 animate-pulse rounded-[16px] bg-[var(--track)]" />
        ) : conversation.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">暂无可预览的对话</p>
        ) : (
          conversation.map(entry => (
            <div
              key={entry.id}
              className={cn(
                'max-w-[88%] px-3.5 py-2.5 text-[13px] leading-[1.6] whitespace-pre-wrap break-words',
                entry.role === 'user'
                  ? 'self-end rounded-[16px_16px_4px_16px] border border-[var(--glass-border)] bg-[var(--kv-fill)] text-foreground'
                  : 'rounded-[16px_16px_16px_4px] border border-[var(--card-line)] text-foreground/90',
              )}
            >
              <span className="line-clamp-6">{entry.text.trim()}</span>
            </div>
          ))
        )}
      </div>
      <div className="flex gap-2.5 px-[22px] pb-[22px]">
        <button type="button" className="dp-btn h-11 flex-1" onClick={() => void handleCopy()}>
          {copied ? <Check size={15} strokeWidth={2.4} className="text-success" /> : <Copy size={15} strokeWidth={2} />}
          {copied ? '已复制' : '复制恢复命令'}
        </button>
        <button type="button" className="dp-pill h-11 rounded-[22px]" onClick={() => onOpenFull(session)}>
          <Maximize2 size={15} strokeWidth={2} />完整对话
        </button>
        <button type="button" className="dp-pill h-11 rounded-[22px]" onClick={() => onReveal(session)}>
          <FolderOpen size={15} strokeWidth={2} />打开目录
        </button>
      </div>
    </section>
  );
};

export default SessionsPage;
