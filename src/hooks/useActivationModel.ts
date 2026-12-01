import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { errorMessage, toast } from '../components/ui/toast';

export function useActivationModel() {
  const [model, setModel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    let disposed = false;
    void invoke<string>('get_activation_model').then((value) => {
      if (!disposed) setModel(value);
    }).catch((error) => {
      if (!disposed) setLoadError(errorMessage(error));
    });
    return () => { disposed = true; };
  }, [loadAttempt]);

  const retryLoad = () => {
    setLoadError(null);
    setLoadAttempt(attempt => attempt + 1);
  };

  const saveModel = async (value: string) => {
    if (saving.current || value === model) return;
    saving.current = true;
    setIsSaving(true);
    try {
      setModel(await invoke<string>('set_activation_model', { model: value }));
      toast.success('激活模型已保存');
    } catch (error) {
      toast.error(`激活模型保存失败：${errorMessage(error)}`);
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return { model, loadError, isSaving, retryLoad, saveModel };
}
