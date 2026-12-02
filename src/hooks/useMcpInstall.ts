import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CONFIG_WRITTEN_EVENT, notifyConfigWritten } from './useConfig';

type McpInstallStatus = 'claudeNotFound' | 'notInstalled' | 'installed' | 'outdated';
type McpChannel = 'codex' | 'claude';
type McpAction = 'install' | 'uninstall';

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

  useEffect(() => {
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
    // 只采用最后一次读取的结果，避免先发的旧请求后返回时覆盖新状态。
    let version = 0;
    const load = () => {
      const request = ++version;
      const current = () => !disposed && request === version;
      return invoke<McpInstallStatus>(`get_${channel}_mcp_status`).then((value) => {
        if (!current()) return;
        setStatus(value);
        setError(null);
      }).catch((loadError) => {
        if (current()) setError(String(loadError));
      }).finally(() => {
        if (current()) setIsLoading(false);
      });
    };
    void load();
    // 其他界面写入配置（如在 MCP 列表中删除 codex-portal）后重新读取状态。
    const reload = () => { if (!busy.current) void load(); };
    window.addEventListener(CONFIG_WRITTEN_EVENT, reload);
    return () => {
      disposed = true;
      window.removeEventListener(CONFIG_WRITTEN_EVENT, reload);
    };
  }, [channel, open]);

  const install = async () => {
    if (!canInstall || busy.current) return;
    busy.current = true;
    setPendingAction('install');
    setError(null);
    try {
      await invoke(`install_${channel}_mcp`);
      notifyConfigWritten();
      try {
        setStatus(await invoke<McpInstallStatus>(`get_${channel}_mcp_status`));
      } catch (statusError) {
        setStatus(null);
        setError(`配置已写入，但重新读取状态失败：${String(statusError)}`);
      }
    } catch (installError) {
      setError(String(installError));
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  };

  const uninstall = async () => {
    if (!canUninstall || busy.current) return;
    busy.current = true;
    setPendingAction('uninstall');
    setError(null);
    try {
      await invoke(`uninstall_${channel}_mcp`);
      notifyConfigWritten();
      try {
        setStatus(await invoke<McpInstallStatus>(`get_${channel}_mcp_status`));
      } catch (statusError) {
        setStatus(null);
        setError(`卸载已完成，但重新读取状态失败：${String(statusError)}`);
      }
    } catch (uninstallError) {
      setError(String(uninstallError));
    } finally {
      busy.current = false;
      setPendingAction(null);
    }
  };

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
