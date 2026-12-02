import React, { useEffect, useMemo, useState } from 'react';
import { cn } from '../lib/utils';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

export interface DateRangePickerProps {
  startDate: string;
  endDate: string;
  allDates?: boolean;
  onChange: (start: string, end: string) => void;
  className?: string;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function toDateStr(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseValue(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

const DateSlot = ({ children }: { children: React.ReactNode }) => (
  <>
    <span aria-hidden="true" className="invisible col-start-1 row-start-1">0000-00-00</span>
    <span className="col-start-1 row-start-1">{children}</span>
  </>
);

export const DateRangePicker: React.FC<DateRangePickerProps> = ({
  startDate,
  endDate,
  allDates = false,
  onChange,
  className,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  // 第一次点击记下的锚点；为 null 表示还没开始新的选择。
  const [anchor, setAnchor] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const [viewYear, setViewYear] = useState(() => parseValue(endDate).getFullYear());
  const [viewMonth, setViewMonth] = useState(() => parseValue(endDate).getMonth());

  const today = toDateStr(new Date());

  const close = () => {
    setIsOpen(false);
    setAnchor(null);
    setHoverDate(null);
  };

  const toggle = () => {
    if (isOpen) {
      close();
      return;
    }
    const current = parseValue(allDates ? today : endDate);
    setViewYear(current.getFullYear());
    setViewMonth(current.getMonth());
    setAnchor(null);
    setHoverDate(null);
    setIsOpen(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  const cells = useMemo(() => {
    const firstWeekday = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const result: Array<string | null> = [];
    for (let i = 0; i < firstWeekday; i++) result.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      result.push(toDateStr(new Date(viewYear, viewMonth, day)));
    }
    return result;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear(year => year - 1);
      setViewMonth(11);
    } else {
      setViewMonth(month => month - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear(year => year + 1);
      setViewMonth(0);
    } else {
      setViewMonth(month => month + 1);
    }
  };

  const pickDate = (dateStr: string) => {
    if (anchor === null) {
      setAnchor(dateStr);
      return;
    }
    const [start, end] = anchor <= dateStr ? [anchor, dateStr] : [dateStr, anchor];
    onChange(start, end);
    close();
  };

  // 正在选择时预览「锚点 ↔ 悬停日」，否则显示已生效的区间。
  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;
  if (anchor !== null) {
    const other = hoverDate ?? anchor;
    [rangeStart, rangeEnd] = anchor <= other ? [anchor, other] : [other, anchor];
  } else if (!allDates) {
    rangeStart = startDate;
    rangeEnd = endDate;
  }

  const label = allDates
    ? '全部日期'
    : startDate === endDate
      ? startDate
      : `${startDate} — ${endDate}`;

  return (
    <div className={cn('relative inline-flex items-center', className)}>
      <button
        type="button"
        onClick={toggle}
        data-open={isOpen ? 'true' : undefined}
        title="选择日期范围"
        className="bento-field flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] tabular-nums text-foreground transition-colors select-none hover:bg-[var(--hover)]"
      >
        <Calendar size={12.5} className="shrink-0 text-[var(--label)]" />
        {label}
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-[90]" onClick={close} />
          <div className="bento-popup animate-fade-in absolute left-0 top-full z-[95] mt-1.5 w-[248px] p-3 select-none">
            <div className="mb-2 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={goPrevMonth}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
              >
                <ChevronLeft size={14} strokeWidth={2.5} />
              </button>
              <span className="text-body font-semibold text-foreground">
                {viewYear}年{viewMonth + 1}月
              </span>
              <button
                type="button"
                onClick={goNextMonth}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
              >
                <ChevronRight size={14} strokeWidth={2.5} />
              </button>
            </div>

            <div className="mb-1 grid grid-cols-7 gap-0.5">
              {WEEKDAYS.map(day => (
                <span key={day} className="py-0.5 text-center text-caption text-[var(--label)]">
                  {day}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-0.5" onMouseLeave={() => setHoverDate(null)}>
              {cells.map((dateStr, index) => {
                if (dateStr === null) {
                  return <span key={`empty-${index}`} className="h-7" />;
                }
                const disabled = dateStr > today;
                const isEdge = dateStr === rangeStart || dateStr === rangeEnd;
                const inRange =
                  rangeStart !== null && rangeEnd !== null && dateStr > rangeStart && dateStr < rangeEnd;

                return (
                  <button
                    key={dateStr}
                    type="button"
                    disabled={disabled}
                    onMouseEnter={() => setHoverDate(dateStr)}
                    onClick={() => pickDate(dateStr)}
                    className={cn(
                      'h-7 cursor-pointer rounded-full text-label tabular-nums transition-colors select-none',
                      disabled
                        ? 'cursor-not-allowed text-[var(--label)]/35'
                        : isEdge
                          ? 'bg-primary font-semibold text-primary-foreground'
                          : inRange
                            ? 'bg-[var(--button-fill)] text-foreground'
                            : 'text-foreground hover:bg-[var(--hover)]',
                      dateStr === today && !isEdge && !disabled && 'font-semibold',
                    )}
                  >
                    {Number(dateStr.slice(8))}
                  </button>
                );
              })}
            </div>

            <p className="mt-2 px-1 text-caption text-[var(--label)]">
              {anchor === null ? '点选开始日期' : '再点选结束日期，点同一天即为单日'}
            </p>
          </div>
        </>
      )}
    </div>
  );
};

export interface DatePickerProps {
  value: string;
  min?: string;
  max?: string;
  align?: 'start' | 'end';
  onChange: (value: string) => void;
  className?: string;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  min,
  max,
  align = 'start',
  onChange,
  className,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState(() => parseValue(value).getFullYear());
  const [viewMonth, setViewMonth] = useState(() => parseValue(value).getMonth());

  const open = () => {
    const current = parseValue(value);
    setViewYear(current.getFullYear());
    setViewMonth(current.getMonth());
    setIsOpen(true);
  };

  const cells = useMemo(() => {
    const firstWeekday = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const result: Array<string | null> = [];
    for (let i = 0; i < firstWeekday; i++) result.push(null);
    for (let day = 1; day <= daysInMonth; day++) {
      result.push(toDateStr(new Date(viewYear, viewMonth, day)));
    }
    return result;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear(year => year - 1);
      setViewMonth(11);
    } else {
      setViewMonth(month => month - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear(year => year + 1);
      setViewMonth(0);
    } else {
      setViewMonth(month => month + 1);
    }
  };

  const isDisabled = (dateStr: string) =>
    (min !== undefined && dateStr < min) || (max !== undefined && dateStr > max);

  return (
    <div className={cn('relative inline-flex items-center', className)}>
      <button
        type="button"
        onClick={open}
        className="bento-field flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-body tabular-nums transition-colors hover:bg-[var(--hover)]"
      >
        <Calendar size={12.5} className="text-[var(--label)]" />
        {value}
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-[90]" onClick={() => setIsOpen(false)} />
          <div
            className={cn(
              'bento-popup animate-fade-in absolute top-full z-[95] mt-1.5 w-[248px] p-3 select-none',
              align === 'end' ? 'right-0' : 'left-0',
            )}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={goPrevMonth}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
              >
                <ChevronLeft size={14} strokeWidth={2.5} />
              </button>
              <span className="text-body font-semibold text-foreground">
                {viewYear}年{viewMonth + 1}月
              </span>
              <button
                type="button"
                onClick={goNextMonth}
                className="grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground"
              >
                <ChevronRight size={14} strokeWidth={2.5} />
              </button>
            </div>

            <div className="mb-1 grid grid-cols-7 gap-0.5">
              {WEEKDAYS.map(day => (
                <span key={day} className="py-0.5 text-center text-caption text-[var(--label)]">
                  {day}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-0.5">
              {cells.map((dateStr, index) =>
                dateStr === null ? (
                  <span key={`empty-${index}`} className="h-7" />
                ) : (
                  <button
                    key={dateStr}
                    type="button"
                    disabled={isDisabled(dateStr)}
                    onClick={() => {
                      onChange(dateStr);
                      setIsOpen(false);
                    }}
                    className={cn(
                      'h-7 cursor-pointer rounded-full text-label tabular-nums transition-colors select-none',
                      dateStr === value
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : isDisabled(dateStr)
                          ? 'cursor-not-allowed text-[var(--label)]/35'
                          : 'text-foreground hover:bg-[var(--hover)]',
                    )}
                  >
                    {Number(dateStr.slice(8))}
                  </button>
                ),
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default DatePicker;
