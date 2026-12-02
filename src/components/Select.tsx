import { useState, useRef, useEffect, useId, useLayoutEffect, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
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
  portal?: boolean;
}

export default function Select({ value, onChange, options, className, disabled, align = 'left', portal = false }: SelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' });
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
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
      const target = event.target as Node;
      if (containerRef.current && !containerRef.current.contains(target) && !listRef.current?.contains(target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useLayoutEffect(() => {
    if (!portal || !isOpen || disabled) return;
    const trigger = triggerRef.current;
    const list = listRef.current;
    if (!trigger || !list) return;
    const scrollArea = trigger.closest('.page-scroll');
    const place = () => {
      const anchor = trigger.getBoundingClientRect();
      const area = scrollArea?.getBoundingClientRect();
      if (area && (anchor.bottom <= area.top || anchor.top >= area.bottom)) {
        setIsOpen(false);
        return;
      }
      const margin = 8;
      const gap = 6;
      const below = window.innerHeight - anchor.bottom - gap - margin;
      const above = anchor.top - gap - margin;
      const height = Math.min(256, list.scrollHeight + 2);
      const openBelow = below >= height || below >= above;
      const width = Math.max(anchor.width, list.offsetWidth);
      const left = align === 'right' ? anchor.right - width : anchor.left;
      setPosition({
        minWidth: anchor.width,
        left: Math.max(margin, Math.min(left, window.innerWidth - width - margin)),
        top: openBelow ? anchor.bottom + gap : undefined,
        bottom: openBelow ? undefined : window.innerHeight - anchor.top + gap,
        maxHeight: Math.max(0, Math.min(256, openBelow ? below : above)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(trigger);
    observer.observe(list);
    window.addEventListener('resize', place);
    scrollArea?.addEventListener('scroll', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      scrollArea?.removeEventListener('scroll', place);
    };
  }, [portal, isOpen, disabled, align, options.length]);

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
    const option = optionRefs.current[highlightedIndex];
    const list = listRef.current;
    if (!isOpen || !option || !list) return;
    const row = option.getBoundingClientRect();
    const menu = list.getBoundingClientRect();
    if (row.top < menu.top) list.scrollTop += row.top - menu.top;
    if (row.bottom > menu.bottom) list.scrollTop += row.bottom - menu.bottom;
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
    triggerRef.current?.focus({ preventScroll: true });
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
  const menu = isOpen && !disabled && (
    <div
      ref={listRef}
      id={listboxId}
      role="listbox"
      style={portal ? position : undefined}
      className={cn(
        'bento-popup animate-fade-in max-h-64 w-max max-w-[320px] overflow-y-auto p-1.5',
        portal ? 'fixed z-[100]' : cn('absolute z-50 mt-1.5 min-w-full', align === 'right' ? 'right-0' : 'left-0'),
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
            <span className="min-w-0 flex-1 truncate" title={option.label}>{option.label}</span>
            {selected && <Check size={13} aria-hidden="true" className="shrink-0" />}
          </div>
        );
      })}
    </div>
  );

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
        title={selectedOption?.label || value}
        onClick={() => {
          if (isOpen) setIsOpen(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'bento-field flex h-[34px] w-full min-w-0 cursor-pointer items-center justify-between gap-[clamp(4px,.7vw,8px)] rounded-[17px] border-[var(--pill-line)] px-[clamp(8px,1vw,14px)] text-left text-[clamp(12px,1.16vw,13px)] font-[550] select-none disabled:cursor-not-allowed disabled:opacity-45',
        )}
      >
        <span className="min-w-0 flex-1 truncate text-foreground leading-normal">{selectedOption?.label || value}</span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          className={cn('shrink-0 text-muted-foreground transition-transform duration-150', isOpen && 'rotate-180')}
        />
      </button>

      {portal && menu ? createPortal(menu, document.body) : menu}
    </div>
  );
}
