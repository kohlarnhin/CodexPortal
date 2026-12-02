import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowRight, Repeat2 } from 'lucide-react';
import type { Account } from '../types/account';
import { getDisplayedEmail } from '../utils/accountEmail';
import { formatPercentLabel, formatPercentNumber, getRemainingPercent } from '../utils/accountUsage';
import AccountAvatar from './AccountAvatar';
import { errorMessage, toast } from './ui/toast';

function remainingOf(account: Account | null | undefined, kind: 'primary' | 'secondary') {
  const window = account?.usage?.[kind];
  return window ? getRemainingPercent(window) : null;
}

interface SwitchConfirmModalProps {
  target: Account | null;
  current: Account | null;
  isEmailMaskingEnabled: boolean;
  onClose: () => void;
  onSwitched?: () => void;
}

/** 手动切换确认（设计稿 03）：仅在关闭智能调度时可用。 */
const SwitchConfirmModal: React.FC<SwitchConfirmModalProps> = ({ target, current, isEmailMaskingEnabled, onClose, onSwitched }) => {
  const [isSwitching, setIsSwitching] = useState(false);
  const open = target !== null;
  const name = (account: Account) => getDisplayedEmail(account.name, isEmailMaskingEnabled);
  const short = (account: Account) => name(account).split('@')[0];
  const primary = remainingOf(target, 'primary');
  const secondary = remainingOf(target, 'secondary');
  const currentPrimary = remainingOf(current, 'primary');

  const handleConfirm = async () => {
    if (!target || isSwitching) return;
    setIsSwitching(true);
    try {
      await invoke<boolean>('switch_to_account', { id: target.id });
      toast.success(`已切换到 ${name(target)}`);
      onSwitched?.();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error, '切换失败'));
    } finally {
      setIsSwitching(false);
    }
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={next => { if (!next && !isSwitching) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="switch-overlay fixed inset-0 z-50 animate-fade-in" />
        <DialogPrimitive.Content
          className="fixed top-1/2 left-1/2 z-50 w-[400px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[30px] border border-[var(--card-line)] bg-[var(--card)] px-[26px] pt-[30px] pb-[22px] text-center outline-none animate-modal-in"
          aria-describedby={undefined}
        >
          {target && (
            <>
              <DialogPrimitive.Title className="sr-only">切换到 {name(target)}</DialogPrimitive.Title>
              <div className="flex items-center justify-center gap-2.5">
                {current && <AccountAvatar name={name(current)} seed={current.id} size={44} />}
                {current && <ArrowRight size={18} strokeWidth={2} className="text-[var(--text-3)]" aria-hidden="true" />}
                <AccountAvatar name={name(target)} seed={target.id} size={54} />
              </div>
              <div className="mt-4 text-[13px] text-muted-foreground">
                切换到 <b className="font-semibold text-foreground">{name(target)}</b>
              </div>
              <div className="dp-num mt-1.5 text-[54px] leading-[1.1] font-semibold text-foreground">
                {primary === null ? '—' : `${formatPercentNumber(primary)}%`}
              </div>
              <div className="mt-0.5 text-[12.5px] text-[var(--text-3)]">
                5 小时额度剩余{secondary !== null ? ` · 每周 ${formatPercentLabel(secondary)}` : ''}
              </div>
              <div className="dp-kv mt-[22px] text-left">
                {current && (
                  <div>
                    <span>当前账号</span>
                    <span className="truncate">
                      {short(current)}{currentPrimary !== null ? ` · ${formatPercentLabel(currentPrimary)}` : ''}
                    </span>
                  </div>
                )}
                <div>
                  <span>切换后</span>
                  <span>重启 Codex app-server</span>
                </div>
              </div>
              <button type="button" className="dp-btn mt-[18px] h-[52px] w-full rounded-[26px]" onClick={() => void handleConfirm()} disabled={isSwitching}>
                <Repeat2 size={17} strokeWidth={2} aria-hidden="true" />
                {isSwitching ? '正在切换…' : '确认切换'}
              </button>
              <DialogPrimitive.Close asChild>
                <button type="button" disabled={isSwitching} className="mt-3.5 cursor-pointer text-[13.5px] font-[550] text-muted-foreground hover:text-foreground disabled:cursor-not-allowed">
                  取消
                </button>
              </DialogPrimitive.Close>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

export default SwitchConfirmModal;
