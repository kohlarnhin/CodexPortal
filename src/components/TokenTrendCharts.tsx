import { DailyTokenUsage } from '../types/session';
import { calcModelCost } from '../utils/modelPricing';

export type Granularity = 'day' | 'week' | 'month';

export interface TrendBucket {
  key: string;
  label: string;
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  cost: number;
}

const SERIES_COLORS = ['#F97316', '#F59E0B', '#8B5CF6', '#10B981', '#3B82F6'];
const OTHER_COLOR = 'var(--series-other)';
const OTHER_KEY = '__other__';

export const GRANULARITY_LABEL: Record<Granularity, string> = { day: '按天', week: '按周', month: '按月' };

function parseDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function toDateStr(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfWeek(date: Date): Date {
  const result = new Date(date);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}

function bucketKey(date: Date, granularity: Granularity): string {
  if (granularity === 'month') return toDateStr(date).slice(0, 7);
  if (granularity === 'week') return toDateStr(startOfWeek(date));
  return toDateStr(date);
}

function bucketLabel(key: string, granularity: Granularity): string {
  if (granularity === 'month') {
    const [y, m] = key.split('-');
    return `${y}年${Number(m)}月`;
  }
  const date = parseDate(key);
  const md = `${date.getMonth() + 1}/${date.getDate()}`;
  return granularity === 'week' ? `${md} 当周` : md;
}

function dayCost(day: DailyTokenUsage): number {
  let cost = 0;
  for (const model of day.models) {
    const modelCost = calcModelCost(model.model, {
      input: model.inputTokens,
      cachedInput: model.cachedInputTokens,
      output: model.outputTokens,
      reasoning: model.reasoningTokens,
    });
    if (modelCost !== null) cost += modelCost;
  }
  return cost;
}

export function buildTrendBuckets(days: DailyTokenUsage[], startDate: string | null, endDate: string | null) {
  const first = startDate ?? days[0]?.date;
  const last = endDate ?? days[days.length - 1]?.date;
  if (!first || !last) return { buckets: [] as TrendBucket[], granularity: 'day' as Granularity };

  const start = parseDate(first);
  const end = parseDate(last);
  const spanDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const granularity: Granularity = spanDays <= 62 ? 'day' : spanDays <= 366 ? 'week' : 'month';

  const map = new Map<string, TrendBucket>();
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const key = bucketKey(cursor, granularity);
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: bucketLabel(key, granularity),
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        cost: 0,
      });
    }
  }
  for (const day of days) {
    const bucket = map.get(bucketKey(parseDate(day.date), granularity));
    if (!bucket) continue;
    bucket.totalTokens += day.totalTokens;
    bucket.inputTokens += day.inputTokens;
    bucket.cachedInputTokens += day.cachedInputTokens;
    bucket.outputTokens += day.outputTokens;
    bucket.cost += dayCost(day);
  }
  return { buckets: Array.from(map.values()), granularity };
}

export interface TrendSeries {
  key: string;
  label: string;
  total: number;
  color: string;
}

export function buildSeriesTrend(
  days: DailyTokenUsage[],
  buckets: TrendBucket[],
  granularity: Granularity,
  dimension: 'project' | 'model',
): { series: TrendSeries[]; values: number[][] } {
  const entriesOf = (day: DailyTokenUsage) =>
    dimension === 'project'
      ? day.projects.map(item => ({ key: item.projectPath, label: item.name, value: item.totalTokens }))
      : day.models.map(item => ({ key: item.model, label: item.model, value: item.totalTokens }));

  const totals = new Map<string, { label: string; total: number }>();
  for (const day of days) {
    for (const entry of entriesOf(day)) {
      const current = totals.get(entry.key);
      if (current) current.total += entry.value;
      else totals.set(entry.key, { label: entry.label, total: entry.value });
    }
  }
  const ranked = Array.from(totals.entries()).sort((a, b) => b[1].total - a[1].total);
  const top = ranked.slice(0, SERIES_COLORS.length);
  const otherTotal = ranked.slice(SERIES_COLORS.length).reduce((sum, [, item]) => sum + item.total, 0);

  const series: TrendSeries[] = top.map(([key, item], index) => ({
    key,
    label: item.label,
    total: item.total,
    color: SERIES_COLORS[index],
  }));
  if (otherTotal > 0) series.push({ key: OTHER_KEY, label: '其他', total: otherTotal, color: OTHER_COLOR });

  const seriesIndex = new Map(series.map((item, index) => [item.key, index]));
  const bucketIndex = new Map(buckets.map((bucket, index) => [bucket.key, index]));
  const values = buckets.map(() => series.map(() => 0));
  for (const day of days) {
    const row = bucketIndex.get(bucketKey(parseDate(day.date), granularity));
    if (row === undefined) continue;
    for (const entry of entriesOf(day)) {
      const column = seriesIndex.get(entry.key) ?? seriesIndex.get(OTHER_KEY);
      if (column !== undefined) values[row][column] += entry.value;
    }
  }
  return { series, values };
}
