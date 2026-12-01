import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { LOG_DISPLAY_LIMIT, type LogEntry, type LogSnapshot, type LogUpdate } from '../types/log';

function mergeEntries(current: LogEntry[], incoming: LogEntry[]): LogEntry[] {
  if (incoming.length === 0) return current;
  // 快路径：新日志按序号严格追加到末尾，避免每批重建 Map 并排序。
  let lastSequence = current.length > 0 ? current[current.length - 1].sequence : -Infinity;
  let isStrictlyAppending = true;
  for (const entry of incoming) {
    if (entry.sequence <= lastSequence) {
      isStrictlyAppending = false;
      break;
    }
    lastSequence = entry.sequence;
  }
  if (isStrictlyAppending) {
    const combined = current.length === 0 ? incoming : current.concat(incoming);
    return combined.length > LOG_DISPLAY_LIMIT ? combined.slice(-LOG_DISPLAY_LIMIT) : combined;
  }

  const entries = new Map<number, LogEntry>();
  for (const entry of current) entries.set(entry.sequence, entry);
  for (const entry of incoming) entries.set(entry.sequence, entry);
  return [...entries.values()]
    .sort((a, b) => a.sequence - b.sequence)
    .slice(-LOG_DISPLAY_LIMIT);
}

export function useLogs() {
  const [snapshot, setSnapshot] = useState<LogSnapshot>({ entries: [], filePath: null, fileError: null });
  const [isLoading, setIsLoading] = useState(true);
  const [isLive, setIsLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    let latestUpdate: LogUpdate | null = null;
    let pendingUpdates: LogUpdate[] = [];
    let flushFrame: number | null = null;
    setIsLoading(true);
    setIsLive(false);
    setError(null);

    const flushPending = () => {
      flushFrame = null;
      if (disposed || pendingUpdates.length === 0) return;
      const batch = pendingUpdates;
      pendingUpdates = [];
      let newestBatchUpdate = batch[0];
      const incomingEntries: LogEntry[] = [];
      for (const update of batch) {
        incomingEntries.push(update.entry);
        if (update.entry.sequence >= newestBatchUpdate.entry.sequence) {
          newestBatchUpdate = update;
        }
      }
      setSnapshot(current => {
        const currentNewest = current.entries[current.entries.length - 1]?.sequence ?? 0;
        return {
          ...current,
          entries: mergeEntries(current.entries, incomingEntries),
          fileError: newestBatchUpdate.entry.sequence >= currentNewest
            ? newestBatchUpdate.fileError
            : current.fileError,
        };
      });
    };

    const connect = async () => {
      try {
        // 先订阅再获取快照，避免加载期间的新日志遗漏；高频日志按帧合批提交。
        unlisten = await listen<LogUpdate>('app-log-entry', ({ payload }) => {
          if (disposed) return;
          if (!latestUpdate || payload.entry.sequence > latestUpdate.entry.sequence) {
            latestUpdate = payload;
          }
          pendingUpdates.push(payload);
          if (flushFrame === null) {
            flushFrame = window.requestAnimationFrame(flushPending);
          }
        });
        if (disposed) {
          unlisten();
          return;
        }
        const initial = await invoke<LogSnapshot>('get_recent_logs');
        if (disposed) return;
        if (flushFrame !== null) {
          window.cancelAnimationFrame(flushFrame);
          flushFrame = null;
        }
        const bufferedEntries = pendingUpdates.map(item => item.entry);
        pendingUpdates = [];
        setSnapshot(current => {
          const newestInitial = initial.entries[initial.entries.length - 1]?.sequence ?? 0;
          const mergedCurrent = bufferedEntries.length > 0
            ? mergeEntries(current.entries, bufferedEntries)
            : current.entries;
          return {
            ...initial,
            entries: mergeEntries(initial.entries, mergedCurrent),
            fileError: latestUpdate && latestUpdate.entry.sequence > newestInitial
              ? latestUpdate.fileError
              : initial.fileError,
          };
        });
        setIsLive(true);
      } catch (err) {
        unlisten?.();
        unlisten = undefined;
        if (!disposed) {
          setError(`连接日志失败：${String(err)}`);
          setIsLive(false);
        }
      } finally {
        if (!disposed) setIsLoading(false);
      }
    };

    void connect();
    return () => {
      disposed = true;
      if (flushFrame !== null) window.cancelAnimationFrame(flushFrame);
      unlisten?.();
    };
  }, [revision]);

  const reconnect = useCallback(() => setRevision(current => current + 1), []);
  return { ...snapshot, isLoading, isLive, error, reconnect };
}
