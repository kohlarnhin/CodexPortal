import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/utils';
import Input from './ui/input';
import { Check, ChevronDown } from 'lucide-react';

interface ModelSelectProps {
  id: string;
  describedBy?: string;
  value: string;
  onChange: (value: string) => void;
  models: readonly string[];
  disabled?: boolean;
  selectionOnly?: boolean;
  className?: string;
}

export default function ModelSelect({ id, describedBy, value, onChange, models, disabled, selectionOnly = false, className }: ModelSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeValue, setActiveValue] = useState<string | null>(null);
  const [position, setPosition] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeOptionRef = useRef<HTMLDivElement>(null);
  const open = isOpen && !disabled;
  const listId = `${id}-options`;
  const filter = query.trim().toLowerCase();
  const matchesFilter = (model: string) => model.toLowerCase().includes(filter);
  const customModel = value && !models.includes(value)
    && (!selectionOnly || matchesFilter(value)) ? value : null;
  const options = [
    ...(selectionOnly ? [] : [{ value: '', label: '使用默认模型', custom: false }]),
    ...models
      .filter(matchesFilter)
      .map(model => ({ value: model, label: model, custom: false })),
    ...(customModel ? [{ value: customModel, label: customModel, custom: !selectionOnly }] : []),
  ];
  const activeIndex = selectionOnly && filter && activeValue === null && options.length > 0
    ? 0
    : options.findIndex(option => option.value === activeValue);

  const openMenu = () => {
    setQuery('');
    setActiveValue(value);
    setIsOpen(true);
  };

  const selectModel = (model: string) => {
    onChange(model);
    inputRef.current?.focus({ preventScroll: true });
    setIsOpen(false);
  };

  useEffect(() => {
    if (disabled) setIsOpen(false);
  }, [disabled]);

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const margin = 8;
      const gap = 6;
      const below = window.innerHeight - rect.bottom - gap - margin;
      const above = rect.top - gap - margin;
      const desiredHeight = Math.min(360, options.length * 34 + 76);
      const showBelow = below >= desiredHeight || below >= above;
      const width = Math.min(rect.width, window.innerWidth - margin * 2);
      setPosition({
        width,
        left: Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin)),
        top: showBelow ? rect.bottom + gap : undefined,
        bottom: showBelow ? undefined : window.innerHeight - rect.top + gap,
        maxHeight: Math.max(0, Math.min(360, showBelow ? below : above)),
      });
    };
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node
        && !containerRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    if (containerRef.current) observer.observe(containerRef.current);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('pointerdown', closeOutside);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('pointerdown', closeOutside);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    const list = listRef.current;
    const option = activeOptionRef.current;
    if (!open || !list || !option) return;
    const listRect = list.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    if (optionRect.top < listRect.top) list.scrollTop -= listRect.top - optionRect.top;
    else if (optionRect.bottom > listRect.bottom) list.scrollTop += optionRect.bottom - listRect.bottom;
  }, [open, activeIndex, query, position.maxHeight]);

  return (
    <div
      ref={containerRef}
      className={cn('relative', className)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)
          && !menuRef.current?.contains(event.relatedTarget as Node | null)) {
          setIsOpen(false);
        }
      }}
    >
      <Input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-describedby={describedBy}
        value={selectionOnly && open ? query : value}
        onFocus={openMenu}
        onClick={() => { if (!open) openMenu(); }}
        onChange={event => {
          const text = event.target.value;
          if (!selectionOnly) onChange(text.trim());
          setQuery(text);
          setActiveValue(null);
          setIsOpen(true);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              openMenu();
              return;
            }
            if (options.length === 0) return;
            const next = activeIndex < 0
              ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
              : (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
            setActiveValue(options[next].value);
          } else if (event.key === 'Enter' && open) {
            event.preventDefault();
            if (activeIndex >= 0) selectModel(options[activeIndex].value);
            else if (!selectionOnly) setIsOpen(false);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            setIsOpen(false);
          } else if (event.key === 'Tab') {
            setIsOpen(false);
          }
        }}
        disabled={disabled}
        placeholder={selectionOnly ? '输入模型名称筛选' : '使用默认模型'}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-[34px] rounded-[17px] border-[var(--pill-line)] pr-9 pl-3.5 text-[13px] font-[550] text-foreground"
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        aria-label={open ? '收起模型选项' : '展开模型选项'}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          inputRef.current?.focus({ preventScroll: true });
          if (open) setIsOpen(false);
          else openMenu();
        }}
        className="absolute right-1.5 top-[5px] grid size-6 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
      >
        <ChevronDown
          aria-hidden="true"
          size={13}
          strokeWidth={1.75}
          className={cn('transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')}
        />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          style={position}
          onMouseDown={event => event.preventDefault()}
          className="bento-popup animate-fade-in fixed z-[100] flex flex-col overflow-hidden motion-reduce:animate-none"
        >
          <div className="flex shrink-0 items-center justify-between px-3 pt-2.5 pb-1.5 text-caption text-[var(--label)]" aria-hidden="true">
            <span className="font-medium">{filter ? '匹配模型' : '选择模型'}</span>
            {!selectionOnly && <span>支持自定义</span>}
          </div>
          <div ref={listRef} id={listId} role="listbox" aria-label="模型选项" className="min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
            {options.map((option, index) => (
              <div
                key={option.value}
                ref={index === activeIndex ? activeOptionRef : undefined}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={value === option.value}
                onMouseEnter={() => setActiveValue(option.value)}
                onClick={() => selectModel(option.value)}
                className={cn(
                  'bento-choice-row justify-between',
                  index === activeIndex && value !== option.value && 'bg-[var(--hover)]',
                  !selectionOnly && index === 0 && 'mb-1',
                )}
              >
                <span className="min-w-0 flex-1 truncate" title={option.label}>{option.label}</span>
                {option.custom && (
                  <span className="shrink-0 rounded-full bg-[var(--button-fill)] px-1.5 py-0.5 text-caption font-normal text-muted-foreground">
                    自定义
                  </span>
                )}
                {value === option.value && <Check aria-hidden="true" size={13} className="shrink-0" />}
              </div>
            ))}
          </div>
          {options.length === 0 && (
            <p role="status" className="px-3 py-2 text-label text-muted-foreground">没有匹配的模型</p>
          )}
          <div className="shrink-0 border-t border-[var(--hairline-divider)] px-3 py-2 text-caption text-[var(--label)]" aria-hidden="true">
            ↑ ↓ 选择 · Enter 确认 · Esc 收起
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
