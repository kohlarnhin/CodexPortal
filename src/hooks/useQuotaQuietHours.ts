import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

export interface QuotaQuietHours {
  enabled: boolean;
  startTime: string;
  endTime: string;
}

const isValidTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const isValidQuietHours = (target: QuotaQuietHours) =>
  isValidTime(target.startTime) && isValidTime(target.endTime) && target.startTime !== target.endTime;

const quietHoursEqual = (a: QuotaQuietHours | null, b: QuotaQuietHours) =>
  a !== null && a.enabled === b.enabled && a.startTime === b.startTime && a.endTime === b.endTime;

export function useQuotaQuietHours() {
  const [saved, setSaved] = useState<QuotaQuietHours | null>(null);
  const [draft, setDraft] = useState<QuotaQuietHours | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [showSavedFeedback, setShowSavedFeedback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const settings = draft ?? saved;

  const validationError = !settings ? null
    : !isValidTime(settings.startTime) || !isValidTime(settings.endTime) ? '请填写完整的开始时间和结束时间'
    : settings.startTime === settings.endTime ? '开始时间和结束时间不能相同'
    : null;

  useEffect(() => {
    mountedRef.current = true;
    let disposed = false;
    void invoke<QuotaQuietHours>('get_quota_quiet_hours').then((value) => {
      if (!disposed) setSaved(value);
    }).catch((loadError) => {
      if (!disposed) {
        const message = `免打扰设置读取失败：${String(loadError)}`;
        setError(message);
      }
    }).finally(() => {
      if (!disposed) setIsLoading(false);
    });
    return () => {
      disposed = true;
      mountedRef.current = false;
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const clearSavedFeedback = () => {
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setShowSavedFeedback(false);
  };

  const triggerSavedFeedback = () => {
    if (!mountedRef.current) return;
    setShowSavedFeedback(true);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setShowSavedFeedback(false);
    }, 2000);
  };

  const persistSettings = async (target: QuotaQuietHours, revertEnabledOnError = false) => {
    if (isSaving) return;
    if (!isValidQuietHours(target)) {
      return;
    }
    clearSavedFeedback();
    setIsSaving(true);
    setError(null);
    try {
      await invoke('set_quota_quiet_hours', { settings: target });
      if (!mountedRef.current) return;
      setSaved(target);
      setDraft((current) => (quietHoursEqual(current, target) ? null : current));
      triggerSavedFeedback();
    } catch (saveError) {
      if (!mountedRef.current) return;
      if (revertEnabledOnError && saved) {
        setDraft((current) =>
          current ? { ...current, enabled: saved.enabled } : null,
        );
      }
      const message = `免打扰设置保存失败：${String(saveError)}`;
      setError(message);
    } finally {
      if (mountedRef.current) setIsSaving(false);
    }
  };

  const toggleEnabled = async () => {
    if (!settings || isSaving) return;
    const nextEnabled = !settings.enabled;
    // 关闭免打扰时若草稿时间非法，回退到上次已保存的合法时段，避免隐藏错误的同时静默跳过保存。
    const base = !nextEnabled && !isValidQuietHours(settings) && saved && isValidQuietHours(saved)
      ? saved
      : settings;
    const nextSettings = { ...base, enabled: nextEnabled };
    setDraft(nextSettings);
    await persistSettings(nextSettings, true);
  };

  const updateSettingsDraft = (changes: Partial<QuotaQuietHours>) => {
    if (!settings) return;
    clearSavedFeedback();
    setDraft((current) => ({ ...(current ?? settings), ...changes }));
    setError(null);
  };

  const commitTimeChange = async (changes: Partial<QuotaQuietHours>) => {
    if (!settings) return;
    clearSavedFeedback();
    const nextSettings = { ...settings, ...changes };
    setDraft(nextSettings);
    await persistSettings(nextSettings);
  };

  return {
    settings,
    isLoading,
    isSaving,
    showSavedFeedback,
    validationError,
    error,
    toggleEnabled,
    updateSettingsDraft,
    commitTimeChange,
  };
}
