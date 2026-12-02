import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CONFIG_WRITTEN_EVENT, notifyConfigWritten } from './useConfig';

type McpInstallStatus = 'claudeNotFound' | 'notInstalled' | 'installed' | 'outdated';
type McpChannel = 'codex' | 'claude';
type McpAction = 'install' | 'uninstall';

const LOAD_ERROR_PREFIX = '读取 MCP 状态失败：';

export function useMcpInstall(channel: McpChannel, open: boolean) {
  const [status, setStatus] = useState<McpInstallStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<McpAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const isInstalling = pendingAction === 'install';
  const isUninstalling = pendingAction === 'uninstall';
  const isBusy = pendingAction !== null;
  const canInstall = open && !isLoading && !isBusy
    && (status === 'notInstalled' || status === 'outdated');
  const canUninstall = open && !isLoading && !isBusy
    && (status === 'installed' || status === 'outdated');

  // 所有状态读取共享一个序号：只有最新一次读取（被动刷新或操作后读取）能落到界面。
  const version = useRef(0);
  const reloadPending = useRef(false);
  const loadRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    version.current += 1;
    if (!open) {
      setIsLoading(true);
      setStatus(null);
      setError(null);
      return;
    }

    let disposed = false;
    setIsLoading(true);
    setStatus(null);
    setError(null);
    const load = async () => {
      const request = ++version.current;
      const current = () => !disposed && request === version.current;
      try {
        const value = await invoke<McpInstallStatus>(`get_${channel}_mcp_status`);
        if (!current()) return;
        setStatus(value);
        // 只清除读取错误，保留安装/卸载失败的提示。
        setError(previous => (previous?.startsWith(LOAD_ERROR_PREFIX) ? null : previous));
      } catch (loadError) {
        if (current()) setError(`${LOAD_ERROR_PREFIX}${String(loadError)}`);
      } finally {
        if (current()) setIsLoading(false);
      }
    };
    loadRef.current = load;
    void load();
    // 其他界面写入配置（如在 MCP 列表中删除 codex-portal）后重新读取；操作进行中则结束后补读。
    const reload = () => {
      if (busy.current) reloadPending.current = true;
      else void load();
    };
    window.addEventListener(CONFIG_WRITTEN_EVENT, reload);
    return () => {
      disposed = true;
      window.removeEventListener(CONFIG_WRITTEN_EVENT, reload);
    };
  }, [channel, open]);

  const run = async (action: McpAction) => {
    if (busy.current || !(action === 'install' ? canInstall : canUninstall)) return;
    busy.current = true;
    reloadPending.current = false;
    version.current += 1; // 作废操作前发出的读取。
    setPendingAction(action);
    setError(null);
    try {
      await invoke(`${action}_${channel}_mcp`);
    } catch (actionError) {
      setError(String(actionError));
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
    // 无论成败都按最新文件重读一次，并通知其他界面。
    reloadPending.current = false;
    await loadRef.current();
    notifyConfigWritten();
  };

  const install = () => run('install');
  const uninstall = () => run('uninstall');

  return {
    status,
    isLoading,
    isInstalling,
    isUninstalling,
    isBusy,
    canInstall,
    canUninstall,
    error,
    install,
    uninstall,
  };
}
