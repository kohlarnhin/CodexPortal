import { useState, useRef, useEffect, useId, type KeyboardEvent } from 'react';
import { cn } from '../lib/utils';
import { Check, ChevronDown } from 'lucide-react';

export interface Option {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  className?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
}

export default function Select({ value, onChange, options, className, disabled, align = 'left' }: SelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;

  const selectedIndex = options.findIndex(o => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  useEffect(() => {
    if (disabled) setIsOpen(false);
  }, [disabled]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 在 window 捕获阶段拦截 Escape，严格早于 Radix Dialog 注册在 document 上的捕获监听，避免关闭外层弹窗。
  useEffect(() => {
    if (!isOpen) return;
    const handleCaptureEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setIsOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener('keydown', handleCaptureEscape, true);
    return () => window.removeEventListener('keydown', handleCaptureEscape, true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, highlightedIndex]);

  const openMenu = (initialIndex?: number) => {
    if (disabled || options.length === 0) return;
    setIsOpen(true);
    setHighlightedIndex(initialIndex ?? (selectedIndex >= 0 ? selectedIndex : 0));
  };

  const selectIndex = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    setIsOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;

    if (!isOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openMenu(selectedIndex >= 0 ? selectedIndex : 0);
      }
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setHighlightedIndex(current => (current + 1) % options.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        setHighlightedIndex(current => (current <= 0 ? options.length - 1 : current - 1));
        break;
      case 'Home':
        event.preventDefault();
        setHighlightedIndex(0);
        break;
      case 'End':
        event.preventDefault();
        setHighlightedIndex(options.length - 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (highlightedIndex >= 0 && highlightedIndex < options.length) {
          selectIndex(highlightedIndex);
        }
        break;
      case 'Tab':
        setIsOpen(false);
        break;
    }
  };

  const activeDescendantId =
    isOpen && highlightedIndex >= 0 && highlightedIndex < options.length
      ? `${baseId}-option-${highlightedIndex}`
      : undefined;

  return (
    <div className={cn('relative', className)} ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        onClick={() => {
          if (isOpen) setIsOpen(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'bento-field flex h-[34px] w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[17px] border-[var(--pill-line)] px-3.5 text-left text-[13px] font-[550] select-none disabled:cursor-not-allowed disabled:opacity-45',
        )}
      >
        <span className="min-w-0 flex-1 truncate text-foreground leading-normal">{selectedOption?.label || value}</span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          className={cn('shrink-0 text-muted-foreground transition-transform duration-150', isOpen && 'rotate-180')}
        />
      </button>

      {isOpen && !disabled && (
        <div
          id={listboxId}
          role="listbox"
          className={cn(
            'bento-popup animate-fade-in absolute z-50 mt-1.5 min-w-full w-max max-w-[320px] max-h-64 overflow-y-auto p-1.5',
            align === 'right' ? 'right-0' : 'left-0'
          )}
        >
          {options.map((option, index) => {
            const selected = value === option.value;
            const highlighted = index === highlightedIndex;
            return (
              <div
                key={option.value}
                id={`${baseId}-option-${index}`}
                ref={(el) => { optionRefs.current[index] = el; }}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => selectIndex(index)}
                className={cn('bento-choice-row justify-between', highlighted && 'bg-[var(--hover)]')}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {selected && <Check size={13} aria-hidden="true" className="shrink-0" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
