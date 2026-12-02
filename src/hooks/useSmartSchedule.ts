import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/** 智能调度开关：开启时自动切换账号，关闭后才允许手动切换（二选一）。 */
export function useSmartSchedule() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;
    const load = async () => {
      try {
        const value = await invoke<boolean>('get_smart_schedule_enabled');
        if (!disposed) setEnabled(value !== false);
      } catch {
        if (!disposed) setEnabled(true);
      }
    };
    void load();
    void listen<boolean>('smart-schedule-changed', event => {
      if (!disposed) setEnabled(event.payload !== false);
    })
      .then(unlisten => (disposed ? unlisten() : (stop = unlisten)))
      .catch(() => {});
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const setSmartSchedule = useCallback(async (next: boolean) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      await invoke('set_smart_schedule_enabled', { enabled: next });
      setEnabled(next);
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }, []);

  return { enabled, isSaving, setSmartSchedule };
}
