import React, { useEffect, useMemo, useState } from 'react';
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
  const gap = series.length > 1 ? 4 : 0;
  const sum = series.reduce((acc, item) => acc + item.total, 0) || 1;
  let angle = -90 + gap / 2;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${caption}，合计 ${formatTokens(total)}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} opacity={series.length ? 0 : 1} />
        {series.map(item => {
          const sweep = Math.max(0.5, (item.total / sum) * 360 - gap);
          const start = angle;
          const end = Math.min(start + sweep, start + 359.5);
          angle = end + gap;
          const mid = start + (end - start) / 2;
          const lx = size / 2 + r * Math.cos((mid * Math.PI) / 180);
          const ly = size / 2 + r * Math.sin((mid * Math.PI) / 180);
          let rotate = mid + 90;
          if (rotate > 90 && rotate < 270) rotate -= 180;
          return (
            <g key={item.key}>
              <path d={donutArc(size / 2, size / 2, r, start, end)} fill="none" stroke={item.color} strokeWidth={stroke} strokeLinecap="round" />
              {end - start > 34 && (
                <text x={lx} y={ly + 4} transform={`rotate(${rotate.toFixed(1)} ${lx.toFixed(1)} ${ly.toFixed(1)})`} textAnchor="middle" fontSize="11" fontWeight="650" fill="#fff">
                  {formatTokens(item.total)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="dp-num text-[44px] leading-none font-semibold text-foreground" style={{ letterSpacing: '-0.04em' }}>{formatTokens(total)}</span>
        <span className="mt-2.5 text-[13px] text-muted-foreground">{caption}</span>
      </div>
    </div>
  );
};

/** 设计稿 05：每日堆叠柱（段间留缝），柱顶标合计。 */
const DailyStackedBars: React.FC<{ buckets: TrendBucket[]; series: TrendSeries[]; values: number[][]; lastIsToday: boolean }> = ({ buckets, series, values, lastIsToday }) => {
  const totals = values.map(row => row.reduce((acc, value) => acc + value, 0));
  const max = Math.max(1, ...totals);
  const dense = buckets.length > 14;
  return (
    <div className={cn('flex h-[180px] items-end pt-2', dense ? 'gap-1.5' : 'gap-[26px]')} role="img" aria-label="每日 Token 堆叠趋势">
      {buckets.map((bucket, index) => {
        const isLast = index === buckets.length - 1 && lastIsToday;
        const segments = series
          .map((item, column) => ({ item, value: values[index]?.[column] ?? 0 }))
          .filter(segment => segment.value > 0)
          .reverse();
        return (
          <div key={bucket.key} className="flex min-w-0 flex-1 flex-col items-center gap-2" title={`${bucket.label} · ${formatTokens(totals[index])}`}>
            {!dense && (
              <span className={cn('dp-num text-[11px] font-semibold', isLast ? 'text-foreground' : 'text-[var(--text-3)]')}>
                {formatTokens(totals[index])}
              </span>
            )}
            <div className="flex w-full max-w-[46px] flex-col gap-[3px]">
              {segments.length === 0 ? (
                <div className="h-1 rounded-[7px] bg-[var(--track)]" />
              ) : (
                segments.map(segment => (
                  <div
                    key={segment.item.key}
                    className={dense ? 'rounded-[3px]' : 'rounded-[7px]'}
                    style={{ height: Math.max(3, (segment.value / max) * 112), background: segment.item.color }}
                  />
                ))
              )}
            </div>
            {(!dense || index % Math.ceil(buckets.length / 10) === 0 || isLast) ? (
              <span className={cn('truncate text-[12px]', isLast ? 'font-semibold text-foreground' : 'font-medium text-[var(--text-3)]')}>
                {isLast && bucket.label === todayLabel() ? '今天' : bucket.label}
              </span>
            ) : (
              <span className="text-[12px]">&nbsp;</span>
            )}
          </div>
        );
      })}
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

      <div className="page-scroll flex flex-col gap-[18px]">
        {error && <div role="alert" className="bento-tip shrink-0" data-tone="warning">{error}</div>}

        {isLoading ? (
          <div className="grid shrink-0 grid-cols-1 gap-[18px] @min-[520px]/page:grid-cols-[1.25fr_1fr]">
            <div className="h-[440px] animate-pulse rounded-[24px] bg-[var(--track)]" />
            <div className="h-[440px] animate-pulse rounded-[24px] bg-[var(--track)]" />
          </div>
        ) : days.length === 0 ? (
          <div className="bento-empty flex-1">
            <p className="text-body text-muted-foreground">该时间段暂无 Token 用量数据（同步完成后可见）</p>
          </div>
        ) : (
          <>
            <div className="grid shrink-0 grid-cols-1 gap-[18px] @min-[520px]/page:grid-cols-[1.25fr_1fr]">
              <section className="dp-card flex min-h-[440px] flex-col items-center justify-center gap-4 py-6 @min-[520px]/page:flex-row" aria-label="用量构成图">
                <div className="flex flex-1 justify-center">
                  <CompositionDonut series={composition.series} total={totals.totalTokens} caption={`Token · ${countLabel}`} />
                </div>
                <ul className="w-full max-w-[260px] px-6 @min-[520px]/page:w-[clamp(160px,28%,230px)] @min-[520px]/page:pr-[26px] @min-[520px]/page:pl-0">
                  {composition.series.map(item => (
                    <li key={item.key} className="flex h-8 items-center gap-2 text-[13px] text-foreground">
                      <span className="size-[9px] shrink-0 rounded-full" style={{ background: item.color }} aria-hidden="true" />
                      <span className={cn('min-w-0 flex-1 truncate', dimension === 'model' && item.label !== '其他' && 'font-mono text-[12.5px]')} title={item.label}>{item.label}</span>
                      <span className="dp-num shrink-0 font-semibold">{formatTokens(item.total)}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="dp-card flex min-h-[440px] flex-col" aria-label="构成">
                <div className="dp-card-head">
                  <h3>构成</h3>
                  <div className="dp-seg" role="group" aria-label="构成维度">
                    <button type="button" aria-pressed={dimension === 'model'} onClick={() => setDimension('model')}>模型</button>
                    <button type="button" aria-pressed={dimension === 'project'} onClick={() => setDimension('project')}>项目</button>
                  </div>
                </div>
                <div className="dp-kv mx-[22px] mt-[18px]">
                  <div><span>输入</span><span className="dp-num">{formatTokens(totals.inputTokens)}</span></div>
                  <div><span>缓存命中</span><span className="dp-num">{formatTokens(totals.cachedInputTokens)} · {Math.round(cacheRate)}%</span></div>
                  <div><span>输出</span><span className="dp-num">{formatTokens(totals.outputTokens)}</span></div>
                  <div><span>推理</span><span className="dp-num">{formatTokens(totals.reasoningTokens)}</span></div>
                </div>
                <div className="mx-[22px] mt-auto mb-[22px] rounded-[18px] bg-[var(--estimate-fill)] p-[18px]">
                  <div className="text-[12.5px] text-[var(--estimate-label)]">API 价格估算</div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5">
                    <span className="dp-num text-[34px] font-semibold text-foreground">{formatCost(totalCost)}</span>
                    <span className="text-[12px] text-[var(--estimate-note)]">按 API 标准价估算，不代表订阅实际扣费</span>
                  </div>
                </div>
              </section>
            </div>

            <section className="dp-card shrink-0 px-[22px] pb-4" aria-label="每日趋势">
              <div className="flex flex-wrap items-center justify-between gap-3 pt-5">
                <h3 className="text-[15px] font-semibold text-foreground">
                  {trend.granularity === 'day' ? '每日趋势' : `趋势 · ${GRANULARITY_LABEL[trend.granularity]}`}
                  <span className="ml-2 text-[12px] font-normal text-[var(--text-3)]">按{dimension === 'model' ? '模型' : '项目'}</span>
                </h3>
                <div className="flex flex-wrap gap-4 text-[12px] text-muted-foreground">
                  {composition.series.map(item => (
                    <span key={item.key} className="flex items-center gap-1.5">
                      <i className="size-2 rounded-full" style={{ background: item.color }} aria-hidden="true" />
                      {item.label}
                    </span>
                  ))}
                </div>
              </div>
              <DailyStackedBars buckets={trend.buckets} series={composition.series} values={composition.values} lastIsToday={lastIsToday} />
            </section>

            <section className="dp-card shrink-0" aria-label="明细">
              <div className="dp-card-head pb-1.5">
                <h3>{dimension === 'model' ? '模型明细' : '项目明细'}</h3>
                <span className="dp-sub tabular-nums">{countLabel}</span>
              </div>
              <ol className="pb-2">
                {(dimension === 'model'
                  ? mergedModels.map(item => ({ key: item.model, label: item.model, sessions: item.sessionCount, tokens: item.totalTokens, mono: true, title: item.model }))
                  : mergedProjects.map(item => ({ key: item.projectPath, label: item.name, sessions: item.sessionCount, tokens: item.totalTokens, mono: false, title: item.projectPath }))
                ).map((item, index) => {
                  const share = totals.totalTokens > 0 ? (item.tokens / totals.totalTokens) * 100 : 0;
                  return (
                    <li key={item.key} className="flex items-center gap-3 border-t border-[var(--card-line)] px-[22px] py-2.5 first:border-t-0">
                      <span className="dp-num w-5 shrink-0 text-[12px] text-[var(--text-3)]">{index + 1}</span>
                      <span className={cn('min-w-0 flex-1 truncate text-[13px] text-foreground', item.mono && 'font-mono text-[12.5px]')} title={item.title}>{item.label}</span>
                      <span className="hidden w-[160px] shrink-0 @min-[520px]/page:block">
                        <span className="dp-bar block" data-kind="primary"><i style={{ width: `${Math.max(2, share)}%` }} /></span>
                      </span>
                      <span className="w-[72px] shrink-0 text-right text-[12px] text-muted-foreground tabular-nums" title="按天统计的会话数：跨天会话在每个活跃日各计一次">{item.sessions} 会话日</span>
                      <span className="dp-num w-14 shrink-0 text-right text-[12px] text-muted-foreground">{share.toFixed(1)}%</span>
                      <span className="dp-num w-16 shrink-0 text-right text-[13px] font-semibold text-foreground">{formatTokens(item.tokens)}</span>
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}
      </div>
    </div>
  );
};

export default TokenUsagePage;
