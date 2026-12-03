import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { DailyTokenUsage, ModelTokenUsage, ProjectTokenUsage } from '../types/session';
import { formatTokens } from '../utils/format';
import { calcModelCost, formatCost } from '../utils/modelPricing';
import { DateRangePicker } from './DatePicker';
import { cn } from '../lib/utils';
import PageHeader from './ui/page-header';
import { buildSeriesTrend, buildTrendBuckets, GRANULARITY_LABEL, type TrendBucket, type TrendSeries } from './TokenTrendCharts';

function toDateStr(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function todayStr(): string {
  return toDateStr(new Date());
}

function daysAgoStr(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toDateStr(date);
}


const RANGE_LABEL: Record<'today' | '7days' | '30days' | 'all', string> = {
  today: '今天',
  '7days': '近 7 天',
  '30days': '近 30 天',
  all: '全部',
};

function donutArc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const point = (deg: number) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
  const [x0, y0] = point(a0);
  const [x1, y1] = point(a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** 设计稿 05：分段圆环（段间留缝、大段内标数值），中心为合计。 */
const CompositionDonut: React.FC<{ series: TrendSeries[]; total: number; caption: string }> = ({ series, total, caption }) => {
  const size = 320;
  const r = 124;
  const stroke = 28;
  const shares = series.filter(item => item.total > 0);
  const gap = shares.length > 1 ? 4 : 0;
  const sum = shares.reduce((acc, item) => acc + item.total, 0);
  let angle = -90 + gap / 2;
  const segments = shares.map(item => {
    const start = angle;
    const sweep = item.total / sum * (360 - shares.length * gap);
    const end = start + sweep;
    angle = end + gap;
    const mid = start + sweep / 2;
    const radians = mid * Math.PI / 180;
    const rotation = mid > 0 && mid < 180 ? mid - 90 : mid + 90;
    return { item, start, end, sweep, radians, rotation };
  });
  return (
    <div className="@container relative w-full min-w-0 max-w-[clamp(168px,19vw,232px)]" role="img" aria-label={`${caption}，合计 ${formatTokens(total)}`}>
      <svg viewBox={`0 0 ${size} ${size}`} className="block h-auto w-full" aria-hidden="true">
        {segments.length > 1 ? segments.map(({ item, start, end }) => (
          <path key={item.key} d={donutArc(size / 2, size / 2, r, start, end)} fill="none" stroke={item.color} strokeWidth={stroke} />
        )) : (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={shares[0]?.color ?? 'var(--track)'} strokeWidth={stroke} />
        )}
      </svg>
      {segments.filter(segment => segment.sweep > 34).map(({ item, sweep, radians, rotation }) => (
        <span
          key={item.key}
          aria-hidden="true"
          className="dp-num pointer-events-none absolute truncate text-caption leading-none font-semibold text-white"
          style={{
            left: `${50 + r / size * Math.cos(radians) * 100}%`,
            top: `${50 + r / size * Math.sin(radians) * 100}%`,
            maxWidth: `${(sweep - 8) * Math.PI / 180 * r / size * 100}%`,
            transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          }}
        >
          {formatTokens(item.total)}
        </span>
      ))}
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="dp-num max-w-[65%] truncate text-[clamp(21px,13.75cqw,44px)] leading-none font-semibold tracking-[-0.04em] text-foreground">{formatTokens(total)}</span>
        <span className="mt-[clamp(4px,3cqw,10px)] max-w-[64%] truncate text-[clamp(11px,4.1cqw,13px)] text-muted-foreground" title={caption}>{caption}</span>
      </div>
    </div>
  );
};

/** 设计稿 05：每日堆叠柱（段间留缝），柱顶标合计。 */
const DailyStackedBars: React.FC<{ buckets: TrendBucket[]; series: TrendSeries[]; values: number[][]; lastIsToday: boolean }> = ({ buckets, series, values, lastIsToday }) => {
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    setWidth(chart.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);

  const totals = values.map(row => row.reduce((acc, value) => acc + value, 0));
  const max = totals.reduce((largest, value) => Math.max(largest, value), 1);
  const dense = buckets.length > 14;
  const plotHeight = Math.max(96, Math.min(200, width * 0.21));
  const slotWidth = width / Math.max(1, buckets.length);
  const barWidth = Math.min(46, slotWidth * (dense ? 0.72 : 0.65));
  const labelWidth = buckets.some(bucket => bucket.label.length > 6) ? 80 : 44;
  const tickStep = Math.max(1, Math.ceil(labelWidth / slotWidth), dense ? Math.ceil(buckets.length / 10) : 1);
  const segmentGap = dense ? 1.5 : 3;
  const scaledHeight = plotHeight - 18 - series.length * (2.5 + segmentGap);
  const bars = buckets.map((bucket, index) => {
    const segments = [];
    let height = 0;
    for (const [column, item] of series.entries()) {
      const value = values[index]?.[column] ?? 0;
      if (value <= 0) continue;
      if (height > 0) height += segmentGap;
      const segmentHeight = 2.5 + value / max * scaledHeight;
      segments.push({ key: item.key, color: item.color, y: plotHeight - height - segmentHeight, height: segmentHeight });
      height += segmentHeight;
    }
    const last = index === buckets.length - 1;
    return {
      bucket, segments,
      total: totals[index] ?? 0,
      center: slotWidth * (index + 0.5),
      height: height || 4,
      tick: last || (index % tickStep === 0 && index <= buckets.length - 1 - tickStep),
      today: last && lastIsToday,
    };
  });
  return (
    <div ref={chartRef} className="mt-3 min-w-0" role="img" aria-label="每日 Token 堆叠趋势">
      {width > 0 && (
        <>
          <div className="relative">
            <svg viewBox={`0 0 ${width} ${plotHeight}`} className="block h-auto w-full" aria-hidden="true">
              {bars.map(({ bucket, segments, center, total }) => (
                <g key={bucket.key}>
                  <title>{bucket.label} · {formatTokens(total)}</title>
                  <rect x={center - slotWidth / 2} width={slotWidth} height={plotHeight} fill="transparent" />
                  {segments.length === 0 ? (
                    <rect x={center - barWidth / 2} y={plotHeight - 4} width={barWidth} height={4} rx={2} fill="var(--track)" />
                  ) : segments.map(segment => (
                    <rect key={segment.key} x={center - barWidth / 2} y={segment.y} width={barWidth} height={segment.height} rx={dense ? 3 : 7} fill={segment.color} />
                  ))}
                </g>
              ))}
            </svg>
            {!dense && bars.map(({ bucket, center, height, total, today }) => (
              <span
                key={bucket.key}
                className={cn('dp-num pointer-events-none absolute -translate-x-1/2 truncate text-caption font-semibold', today ? 'text-foreground' : 'text-muted-foreground')}
                style={{ left: center, bottom: height + 2, maxWidth: slotWidth }}
              >
                {formatTokens(total)}
              </span>
            ))}
          </div>
          <div className="relative mt-1.5 h-5">
            {bars.filter(bar => bar.tick).map(({ bucket, center, today }) => (
              <span
                key={bucket.key}
                className={cn('absolute w-max -translate-x-1/2 whitespace-nowrap text-caption', today ? 'font-semibold text-foreground' : 'text-muted-foreground')}
                style={{ left: Math.max(labelWidth / 2, Math.min(center, width - labelWidth / 2)) }}
              >
                {today && bucket.label === todayLabel() ? '今天' : bucket.label}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

function todayLabel() {
  const now = new Date();
  return `${now.getMonth() + 1}/${now.getDate()}`;
}

const TokenUsagePage: React.FC = () => {
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [allDates, setAllDates] = useState(false);
  const [days, setDays] = useState<DailyTokenUsage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dimension, setDimension] = useState<'model' | 'project'>('model');
  const [view, setView] = useState<'trend' | 'detail'>('trend');

  const queryStartDate = allDates ? null : startDate;
  const queryEndDate = allDates ? null : endDate;

  useEffect(() => {
    let disposed = false;
    let requestId = 0;
    const unlisteners: Array<() => void> = [];
    const load = async () => {
      if (disposed) return;
      const currentRequest = ++requestId;
      setIsLoading(true);
      setError(null);
      try {
        const data = await invoke<DailyTokenUsage[]>('get_token_usage', {
          startDate: queryStartDate,
          endDate: queryEndDate,
        });
        if (!disposed && currentRequest === requestId) setDays(data);
      } catch (err: any) {
        if (!disposed && currentRequest === requestId) {
          console.error('Failed to load token usage:', err);
          setDays([]);
          setError(err?.toString() || 'Failed to load token usage');
        }
      } finally {
        if (!disposed && currentRequest === requestId) setIsLoading(false);
      }
    };

    for (const event of ['session-sync-completed', 'session-sync-failed', 'sessions-reset']) {
      void listen(event, () => {
        if (disposed) return;
        if (event === 'sessions-reset') setDays([]);
        void load();
      }).then(stop => {
        if (disposed) stop();
        else unlisteners.push(stop);
      }).catch(err => console.error('Failed to listen for session sync:', err));
    }
    void load();
    return () => {
      disposed = true;
      unlisteners.forEach(stop => stop());
    };
  }, [queryStartDate, queryEndDate]);

  const totals = useMemo(
    () =>
      days.reduce(
        (acc, day) => ({
          totalTokens: acc.totalTokens + day.totalTokens,
          inputTokens: acc.inputTokens + day.inputTokens,
          cachedInputTokens: acc.cachedInputTokens + day.cachedInputTokens,
          outputTokens: acc.outputTokens + day.outputTokens,
          reasoningTokens: acc.reasoningTokens + day.reasoningTokens,
        }),
        { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 },
      ),
    [days],
  );

  const cacheRate = totals.inputTokens > 0
    ? Math.min(100, (totals.cachedInputTokens / totals.inputTokens) * 100)
    : 0;

  const mergedProjects = useMemo(() => {
    const map = new Map<string, ProjectTokenUsage>();
    for (const day of days) {
      for (const project of day.projects) {
        const existing = map.get(project.projectPath);
        if (existing) {
          existing.totalTokens += project.totalTokens;
          existing.sessionCount += project.sessionCount;
        } else {
          map.set(project.projectPath, { ...project });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalTokens - a.totalTokens);
  }, [days]);

  const mergedModels = useMemo(() => {
    const map = new Map<string, ModelTokenUsage>();
    for (const day of days) {
      for (const model of day.models) {
        const existing = map.get(model.model);
        if (existing) {
          existing.totalTokens += model.totalTokens;
          existing.sessionCount += model.sessionCount;
          existing.inputTokens += model.inputTokens;
          existing.cachedInputTokens += model.cachedInputTokens;
          existing.outputTokens += model.outputTokens;
          existing.reasoningTokens += model.reasoningTokens;
        } else {
          map.set(model.model, { ...model });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalTokens - a.totalTokens);
  }, [days]);

  const trend = useMemo(
    () => buildTrendBuckets(days, queryStartDate, queryEndDate ?? todayStr()),
    [days, queryStartDate, queryEndDate],
  );
  const projectTrend = useMemo(
    () => buildSeriesTrend(days, trend.buckets, trend.granularity, 'project'),
    [days, trend],
  );
  const modelTrend = useMemo(
    () => buildSeriesTrend(days, trend.buckets, trend.granularity, 'model'),
    [days, trend],
  );
  const composition = dimension === 'model' ? modelTrend : projectTrend;
  const lastIsToday = (queryEndDate ?? todayStr()) === todayStr() && trend.granularity === 'day';

  const totalCost = useMemo(() => {
    let cost = 0;
    for (const model of mergedModels) {
      const modelCost = calcModelCost(model.model, {
        input: model.inputTokens,
        cachedInput: model.cachedInputTokens,
        output: model.outputTokens,
        reasoning: model.reasoningTokens,
      });
      if (modelCost !== null) cost += modelCost;
    }
    return cost;
  }, [mergedModels]);

  const setRange = (start: string, end: string) => {
    setAllDates(false);
    setStartDate(start);
    setEndDate(end);
  };

  const activeQuickRange = useMemo(() => {
    if (allDates) return 'all';
    const today = todayStr();
    if (startDate === today && endDate === today) return 'today';
    if (startDate === daysAgoStr(6) && endDate === today) return '7days';
    if (startDate === daysAgoStr(29) && endDate === today) return '30days';
    return null;
  }, [startDate, endDate, allDates]);

  const rangeTitle = activeQuickRange ? RANGE_LABEL[activeQuickRange] : `${startDate.slice(5).replace('-', '/')} – ${endDate.slice(5).replace('-', '/')}`;
  const countLabel = dimension === 'model' ? `${mergedModels.length} 个模型` : `${mergedProjects.length} 个项目`;

  return (
    <div className="page-layout">
      <PageHeader
        parent="Token 用量"
        title={rangeTitle}
        actions={
          <>
            <div className="dp-seg" role="group" aria-label="快捷日期范围">
              {(['today', '7days', '30days', 'all'] as const).map(key => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={activeQuickRange === key}
                  onClick={() => {
                    if (key === 'today') setRange(todayStr(), todayStr());
                    else if (key === '7days') setRange(daysAgoStr(6), todayStr());
                    else if (key === '30days') setRange(daysAgoStr(29), todayStr());
                    else setAllDates(true);
                  }}
                >
                  {key === '7days' ? '7 天' : key === '30days' ? '30 天' : RANGE_LABEL[key]}
                </button>
              ))}
            </div>
            <DateRangePicker startDate={startDate} endDate={endDate} allDates={allDates} onChange={(start, end) => setRange(start, end)} />
          </>
        }
      />

      <div className="page-scroll flex flex-col gap-[var(--workspace-gap)]">
        {error && <div role="alert" className="bento-tip shrink-0" data-tone="warning">{error}</div>}

        {isLoading ? (
          <div className="grid shrink-0 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-[var(--workspace-gap)]">
            <div className="h-[clamp(220px,25vw,290px)] animate-pulse rounded-[24px] bg-[var(--track)]" />
            <div className="h-[clamp(220px,25vw,290px)] animate-pulse rounded-[24px] bg-[var(--track)]" />
          </div>
        ) : days.length === 0 ? (
          <div className="bento-empty flex-1">
            <p className="text-body text-muted-foreground">该时间段暂无 Token 用量数据（同步完成后可见）</p>
          </div>
        ) : (
          <>
            <div className="grid shrink-0 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-[var(--workspace-gap)]">
              <section className="@container dp-card flex items-center gap-[clamp(8px,1.2vw,16px)] p-[var(--card-inset)]" aria-label="用量构成图">
                <div className="flex min-w-0 flex-1 justify-center">
                  <CompositionDonut series={composition.series} total={totals.totalTokens} caption={`Token · ${countLabel}`} />
                </div>
                <ul className="min-w-0 shrink-0 basis-[clamp(126px,39%,230px)]">
                  {composition.series.map(item => (
                    <li key={item.key} className="flex h-[clamp(22px,4.6cqw,28px)] items-center gap-[clamp(4px,1.4cqw,8px)] text-[clamp(11px,2.8cqw,13px)] text-foreground">
                      <span className="size-2 shrink-0 rounded-full" style={{ background: item.color }} aria-hidden="true" />
                      <span className={cn('min-w-0 flex-1 truncate', dimension === 'model' && item.label !== '其他' && 'font-mono')} title={item.label}>{item.label}</span>
                      <span className="dp-num shrink-0 font-semibold">{formatTokens(item.total)}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="@container dp-card flex flex-col" aria-label="构成">
                <div className="dp-card-head">
                  <h3>构成</h3>
                  <div className="dp-seg" role="group" aria-label="构成维度">
                    <button type="button" aria-pressed={dimension === 'model'} onClick={() => setDimension('model')}>模型</button>
                    <button type="button" aria-pressed={dimension === 'project'} onClick={() => setDimension('project')}>项目</button>
                  </div>
                </div>
                <div className="mx-[var(--card-inset)] mt-[clamp(10px,1.2vw,14px)] grid grid-cols-2 overflow-hidden rounded-[18px] bg-[var(--kv-fill)]">
                  {([
                    ['输入', formatTokens(totals.inputTokens)],
                    ['缓存命中', `${formatTokens(totals.cachedInputTokens)} · ${Math.round(cacheRate)}%`],
                    ['输出', formatTokens(totals.outputTokens)],
                    ['推理', formatTokens(totals.reasoningTokens)],
                  ] as const).map(([label, value], index) => (
                    <div
                      key={label}
                      className={cn(
                        'min-w-0 px-[clamp(10px,4cqw,16px)] py-[clamp(8px,2.6cqw,12px)]',
                        index % 2 === 1 && 'border-l border-[var(--kv-line)]',
                        index > 1 && 'border-t border-[var(--kv-line)]',
                      )}
                    >
                      <div className="text-[12px] text-[#8e8e93]">{label}</div>
                      <div className="dp-num mt-0.5 truncate text-[clamp(14px,4.6cqw,17px)] font-semibold text-foreground">{value}</div>
                    </div>
                  ))}
                </div>
                <div className="mx-[var(--card-inset)] mt-[clamp(8px,1vw,12px)] mb-[var(--card-inset)] flex min-w-0 items-center gap-3 rounded-[18px] bg-[var(--estimate-fill)] px-[clamp(10px,4cqw,16px)] py-[clamp(8px,2.6cqw,12px)]">
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] text-[var(--estimate-label)]">API 价格估算</div>
                    <div className="text-[11px] leading-snug text-[var(--estimate-note)]">按 API 标准价估算，不代表订阅实际扣费</div>
                  </div>
                  <span className="dp-num shrink-0 text-[clamp(18px,6.4cqw,26px)] font-semibold text-foreground" title={formatCost(totalCost)}>{formatCost(totalCost)}</span>
                </div>
              </section>
            </div>

            {/* 趋势与明细二选一：同一张卡，右上角分段切换 */}
            <section className="@container dp-card flex min-h-[220px] min-w-0 flex-1 flex-col" aria-label={view === 'trend' ? '每日趋势' : '明细'}>
              <div className="dp-card-head shrink-0">
                <h3 id="token-panel-title" className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
                  {view === 'trend'
                    ? (trend.granularity === 'day' ? '每日趋势' : `趋势 · ${GRANULARITY_LABEL[trend.granularity]}`)
                    : (dimension === 'model' ? '模型明细' : '项目明细')}
                  <span className="text-[12px] font-normal text-[var(--text-3)]">
                    {view === 'trend' ? `按${dimension === 'model' ? '模型' : '项目'}` : countLabel}
                  </span>
                </h3>
                <div className="dp-seg" role="group" aria-label="趋势或明细">
                  <button type="button" aria-pressed={view === 'trend'} onClick={() => setView('trend')}>趋势</button>
                  <button type="button" aria-pressed={view === 'detail'} onClick={() => setView('detail')}>明细</button>
                </div>
              </div>
              {view === 'trend' ? (
                <div className="px-[var(--card-inset)] pb-4">
                  <div className="mt-2 flex min-w-0 flex-wrap gap-x-[clamp(8px,1.55cqw,16px)] gap-y-1 text-[clamp(11px,1.2cqw,12px)] text-muted-foreground">
                    {composition.series.map(item => (
                      <span key={item.key} className="flex min-w-0 items-center gap-1">
                        <i className="size-2 shrink-0 rounded-full" style={{ background: item.color }} aria-hidden="true" />
                        <span className={cn('truncate', dimension === 'model' && item.label !== '其他' && 'font-mono')} title={item.label}>{item.label}</span>
                      </span>
                    ))}
                  </div>
                  <DailyStackedBars buckets={trend.buckets} series={composition.series} values={composition.values} lastIsToday={lastIsToday} />
                </div>
              ) : (
              <ol key={dimension} tabIndex={0} aria-labelledby="token-panel-title" className="mt-1 min-h-0 flex-1 overflow-y-auto pb-2">
                {(dimension === 'model'
                  ? mergedModels.map(item => ({ key: item.model, label: item.model, sessions: item.sessionCount, tokens: item.totalTokens, mono: true, title: item.model }))
                  : mergedProjects.map(item => ({ key: item.projectPath, label: item.name, sessions: item.sessionCount, tokens: item.totalTokens, mono: false, title: item.projectPath }))
                ).map((item, index) => {
                  const share = totals.totalTokens > 0 ? (item.tokens / totals.totalTokens) * 100 : 0;
                  return (
                    <li key={item.key} className="flex items-center gap-[clamp(6px,.9vw,10px)] border-t border-[var(--card-line)] px-[var(--card-inset)] py-2 first:border-t-0">
                      <span className="dp-num w-5 shrink-0 text-[12px] text-[var(--text-3)]">{index + 1}</span>
                      <span className={cn('min-w-0 flex-1 text-[13px] leading-snug break-all text-foreground', item.mono && 'font-mono text-[12.5px]')} title={item.title}>{item.label}</span>
                      <span className="w-[clamp(80px,22%,240px)] shrink-0">
                        <span className="dp-bar block" data-kind="primary"><i style={{ width: `${Math.max(2, share)}%` }} /></span>
                      </span>
                      <span className="w-[76px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums" title="按天统计的会话数：跨天会话在每个活跃日各计一次">{item.sessions} 会话日</span>
                      <span className="dp-num w-12 shrink-0 text-right text-[12px] text-muted-foreground">{share.toFixed(1)}%</span>
                      <span className="dp-num w-16 shrink-0 text-right text-[13px] font-semibold text-foreground">{formatTokens(item.tokens)}</span>
                    </li>
                  );
                })}
              </ol>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default TokenUsagePage;
