import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { SessionEntry, SessionRecord } from '../../types/session';
import { formatDateTime, formatFileSize, formatRelativeTime } from '../../utils/time';
import { formatTokens } from '../../utils/format';
import { findTextMatches } from '../../utils/sessionSearch';
import SessionEntryView from './SessionEntryView';
import SearchInput from './SearchInput';
import ToggleSwitch from '../ToggleSwitch';
import SessionCopyMenu from './SessionCopyMenu';
import { ChevronDown, ChevronLeft, ChevronUp, FolderOpen, Info, LoaderCircle } from 'lucide-react';

interface SessionDetailPanelProps {
  session: SessionRecord;
  loadContent: (id: string) => Promise<string>;
  syncRevision?: string;
  onRevealInFinder: (session: SessionRecord) => void;
  onClose: () => void;
}

const SessionDetailPanel: React.FC<SessionDetailPanelProps> = ({
  session,
  loadContent,
  syncRevision,
  onRevealInFinder,
  onClose,
}) => {
  const [messages, setMessages] = useState<SessionEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const loadedSessionRef = useRef<string | null>(null);
  const lastContentRef = useRef<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [activeMatch, setActiveMatch] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const keyword = useDeferredValue(search.trim());
  const isSearching = keyword !== search.trim();
  const visibleMessages = useMemo(
    () => (showAll ? messages : messages.filter(message => !message.defaultCollapsed)),
    [messages, showAll],
  );
  const searchResults = useMemo(() => {
    let count = 0;
    const items = visibleMessages.map(message => {
      const textMatches = findTextMatches(message.text, keyword);
      const matchSource = textMatches.length > 0 || !showAll ? ('text' as const) : ('raw' as const);
      const matches = matchSource === 'text' ? textMatches : findTextMatches(message.raw, keyword);
      const firstMatchIndex = count;
      count += matches.length;
      return { message, matches, matchSource, firstMatchIndex };
    });
    return { items, count };
  }, [visibleMessages, keyword, showAll]);
  const activeMatchIndex = searchResults.count > 0 ? Math.min(activeMatch, searchResults.count - 1) : -1;

  const changeSearch = (value: string) => {
    setSearch(value);
    setActiveMatch(0);
  };

  const moveMatch = (direction: number) => {
    if (searchResults.count === 0 || isSearching) return;
    setActiveMatch((activeMatchIndex + direction + searchResults.count) % searchResults.count);
  };

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    return () => {
      if (previousFocus?.isConnected && (panel?.contains(document.activeElement) || document.activeElement === document.body)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let worker: Worker | undefined;
    const isInitialLoad = loadedSessionRef.current !== session.id;
    (async () => {
      setIsLoading(isInitialLoad);
      setIsRefreshing(!isInitialLoad);
      setLoadError(null);
      try {
        const content = await loadContent(session.id);
        if (cancelled) return;
        if (isInitialLoad || content !== lastContentRef.current) {
          const entries = await new Promise<SessionEntry[]>((resolve, reject) => {
            worker = new Worker(new URL('../../workers/sessionContent.worker.ts', import.meta.url), { type: 'module' });
            worker.onmessage = (event: MessageEvent<SessionEntry[]>) => resolve(event.data);
            worker.onerror = () => reject(new Error('解析会话内容失败'));
            worker.onmessageerror = () => reject(new Error('读取会话解析结果失败'));
            worker.postMessage(content);
          });
          if (!cancelled) {
            setMessages(entries);
            lastContentRef.current = content;
            loadedSessionRef.current = session.id;
          }
        }
      } catch (err: any) {
        if (!cancelled) setLoadError(err?.toString() || '加载会话内容失败');
      } finally {
        worker?.terminate();
        if (!cancelled) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [session.id, loadContent, syncRevision]);

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="session-detail-title"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          if (search) {
            changeSearch('');
            searchInputRef.current?.focus();
          } else {
            onClose();
          }
        }
      }}
      className="absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col overflow-hidden bg-[var(--surface)] outline-none"
    >
      <header className="shrink-0 border-b border-[var(--hairline-divider)] px-[var(--workspace-inset-inline)] pt-[var(--workspace-inset-top)] pb-3">
        <div data-tauri-drag-region className="flex min-h-9 min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="返回会话列表"
            title="返回会话列表（Esc）"
            className="button-neutral grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-foreground"
          >
            <ChevronLeft aria-hidden="true" size={15} />
          </button>
          <h3
            id="session-detail-title"
            data-tauri-drag-region
            title={session.title}
            className="min-w-0 flex-1 truncate text-title font-semibold tracking-[-0.015em] text-foreground"
          >
            {session.title}
          </h3>
          <div className="no-drag flex shrink-0 items-center gap-1.5">
            <div className="mr-1.5 flex items-center gap-2" title="开启后显示工具调用、执行结果、指令等全部记录">
              <span className="text-caption text-muted-foreground">全量展示</span>
              <ToggleSwitch
                checked={showAll}
                label="全量展示会话记录"
                size="sm"
                onToggle={() => {
                  setShowAll(current => !current);
                  setActiveMatch(0);
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setShowInfo(value => !value);
                if (!showInfo) contentRef.current?.scrollTo({ top: 0 });
              }}
              aria-expanded={showInfo}
              aria-controls="session-detail-info"
              title={showInfo ? '收起会话信息' : '查看会话信息'}
              className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-caption font-medium transition-colors ${
                showInfo
                  ? 'bg-[var(--button-fill)] text-foreground'
                  : 'text-muted-foreground hover:bg-[var(--hover)] hover:text-foreground'
              }`}
            >
              <Info aria-hidden="true" size={13} />
              信息
            </button>
            <button
              type="button"
              onClick={() => onRevealInFinder(session)}
              aria-label="在 Finder 中显示"
              title="在 Finder 中显示"
              className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
            >
              <FolderOpen aria-hidden="true" size={14} />
            </button>
            <SessionCopyMenu session={session} />
          </div>
        </div>

        <div
          className="mt-2.5 flex min-w-0 items-center gap-2"
          title="⌘/Ctrl+F 搜索 · Enter 下一处 · Shift+Enter 上一处 · Esc 清除或返回"
        >
          <div className="flex min-w-0 max-w-md flex-1">
            <SearchInput
              ref={searchInputRef}
              value={search}
              onChange={changeSearch}
              label={showAll ? '搜索全部会话记录' : '搜索对话记录'}
              placeholder={showAll ? '搜索全部记录（含折叠内容）…' : '搜索对话记录…'}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  moveMatch(event.shiftKey ? -1 : 1);
                }
              }}
            />
          </div>
          <span role="status" className="min-w-16 shrink-0 text-center text-caption text-[var(--label)] tabular-nums">
            {isLoading
              ? '读取中…'
              : isRefreshing
                ? '更新中…'
                : loadError
                  ? '读取失败'
                  : isSearching
                    ? '查找中…'
                    : !keyword
                      ? `${visibleMessages.length} 条${showAll ? '记录' : '消息'}`
                      : searchResults.count === 0
                        ? '无匹配'
                        : `${activeMatchIndex + 1} / ${searchResults.count}`}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => moveMatch(-1)}
              disabled={searchResults.count === 0 || isSearching || isLoading}
              aria-label="上一处匹配"
              title="上一处匹配（Shift+Enter）"
              className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronUp aria-hidden="true" size={13} />
            </button>
            <button
              type="button"
              onClick={() => moveMatch(1)}
              disabled={searchResults.count === 0 || isSearching || isLoading}
              aria-label="下一处匹配"
              title="下一处匹配（Enter）"
              className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronDown aria-hidden="true" size={13} />
            </button>
          </div>
          <span className="ml-auto max-w-[36%] min-w-0 truncate text-caption text-[var(--label)]" title={session.model ?? undefined}>
            {[session.model, session.totalTokens > 0 ? `${formatTokens(session.totalTokens)} tokens` : null].filter(Boolean).join(' · ')}
          </span>
        </div>
      </header>

      <div
        ref={contentRef}
        tabIndex={0}
        aria-label={showAll ? '完整会话记录' : '对话记录'}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[var(--workspace-inset-inline)] pb-6 outline-none"
      >
        <section id="session-detail-info" hidden={!showInfo} aria-label="会话信息" className="my-4">
          <div className="bento-group px-4 py-3.5">
            <dl className="grid grid-cols-[64px_minmax(0,1fr)] gap-x-4 gap-y-2 text-caption leading-relaxed">
              <dt className="text-[var(--label)]">标题</dt>
              <dd className="min-w-0 break-words text-foreground">{session.title}</dd>
              <dt className="text-[var(--label)]">会话 ID</dt>
              <dd className="min-w-0 break-all font-mono text-muted-foreground select-text">{session.id}</dd>
              <dt className="text-[var(--label)]">项目</dt>
              <dd className="min-w-0 break-all font-mono text-muted-foreground select-text">{session.projectPath}</dd>
              <dt className="text-[var(--label)]">文件</dt>
              <dd className="min-w-0 break-all font-mono text-muted-foreground select-text">{session.filePath}</dd>
              <dt className="text-[var(--label)]">时间</dt>
              <dd className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                <span>开始 {formatDateTime(session.startedAt)}</span>
                <span>最近活跃 {formatRelativeTime(session.lastActivityAt)}</span>
              </dd>
              <dt className="text-[var(--label)]">详情</dt>
              <dd className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                <span>{session.messageCount} 条消息记录</span>
                <span>{formatFileSize(session.fileSize)}</span>
                {session.model && <span className="max-w-full truncate" title={session.model}>{session.model}</span>}
                {session.cliVersion && <span className="max-w-full truncate" title={session.cliVersion}>CLI v{session.cliVersion}</span>}
              </dd>
              {session.totalTokens > 0 && (
                <>
                  <dt className="text-[var(--label)]">Token</dt>
                  <dd className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
                    <span className="font-semibold text-foreground">合计 {formatTokens(session.totalTokens)}</span>
                    <span>输入 {formatTokens(session.inputTokens)}</span>
                    {session.cachedInputTokens > 0 && <span>缓存命中 {formatTokens(session.cachedInputTokens)}</span>}
                    <span>输出 {formatTokens(session.outputTokens)}</span>
                    {session.reasoningTokens > 0 && <span>推理 {formatTokens(session.reasoningTokens)}</span>}
                  </dd>
                </>
              )}
            </dl>
          </div>
        </section>

        {loadError && loadedSessionRef.current === session.id && (
          <p role="status" className="py-3 text-label text-destructive">
            更新失败，暂时显示上次读取的内容：{loadError}
          </p>
        )}

        {isLoading ? (
          <div className="flex items-center justify-center py-12 text-body text-muted-foreground">
            <LoaderCircle className="mr-2 animate-spin" size={14} strokeWidth={2.5} />
            正在读取会话内容…
          </div>
        ) : loadError && loadedSessionRef.current !== session.id ? (
          <div className="py-12 text-center">
            <p className="text-body text-destructive">{loadError}</p>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="py-12 text-center text-body text-[var(--label)]">
            {showAll
              ? '该会话暂无日志记录'
              : messages.length > 0
                ? '暂无对话消息，开启「全量展示」可查看其他记录'
                : '该会话暂无对话消息'}
          </div>
        ) : (
          <div>
            {searchResults.items.map(({ message, matches, matchSource, firstMatchIndex }) => (
              <SessionEntryView
                key={message.id}
                entry={message}
                showRawRecord={showAll}
                virtualize={visibleMessages.length > 40}
                matchSource={matchSource}
                keyword={keyword}
                matches={matches}
                firstMatchIndex={firstMatchIndex}
                activeMatchIndex={
                  !isSearching && activeMatchIndex >= firstMatchIndex && activeMatchIndex < firstMatchIndex + matches.length
                    ? activeMatchIndex
                    : undefined
                }
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default SessionDetailPanel;
