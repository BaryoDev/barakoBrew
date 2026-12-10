import type { AnalyticsSeries, SeriesPoint } from '@/hooks/use-analytics';

/** One bar of the chart: a bucket of the window, with the same bucket of the window before it. */
export interface Slot {
  label: string;
  value: number;
  previous?: number;
  previousLabel?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** More slots than a 400 day window can hold by day, so a window this large is not trusted. */
const MAX_SLOTS = 1000;

type Unit = 'hour' | 'day';

function asUnit(unit: string | undefined): Unit | null {
  return unit === 'hour' || unit === 'day' ? unit : null;
}

/**
 * Milliseconds since the epoch for a bucket or a window bound. The module asks Umami for UTC, so a
 * bucket sent without a zone ("2026-12-03", "2026-12-03 14:00:00") is UTC, not the viewer's time.
 */
export function parseInstant(x: string | undefined): number | null {
  if (!x) return null;
  let s = x.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00Z';
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = `${s.replace(' ', 'T')}Z`;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/**
 * A bucket's start as a short label. A day is a UTC date, so it reads the same wherever the viewer
 * is. An hour is an instant, so it reads in the viewer's time. Input that is not a date is shown as
 * the API sent it.
 */
export function bucketLabel(x: string, unit?: string): string {
  const t = parseInstant(x);
  if (t === null) return x;
  return formatInstant(t, unit === 'hour');
}

function formatInstant(t: number, hourly: boolean): string {
  return new Date(t).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(hourly ? { hour: 'numeric' } : { timeZone: 'UTC' }),
  });
}

const floorTo = (t: number, step: number) => Math.floor(t / step) * step;

function byBucket(points: readonly SeriesPoint[], step: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of points) {
    const t = parseInstant(p.x);
    if (t !== null) out.set(floorTo(t, step), (out.get(floorTo(t, step)) ?? 0) + p.y);
  }
  return out;
}

/** The API's own points in order, the window before paired by position. Used when the window is unknown. */
function asSent(
  current: readonly SeriesPoint[],
  previous: readonly SeriesPoint[] | undefined,
  unit?: string,
): Slot[] {
  return current.map((p, i) => {
    const before = previous?.[i];
    return {
      label: bucketLabel(p.x, unit),
      value: p.y,
      ...(before ? { previous: before.y, previousLabel: bucketLabel(before.x, unit) } : {}),
    };
  });
}

/**
 * The slots of a pageviews chart, one for each bucket of the window. The service sends only the
 * buckets that had traffic, so a quiet bucket is a slot with a value of 0 (no pageviews, not a made
 * up number). A previous value belongs to the slot at the same offset from the start of its own
 * window. Without a usable window (an older API, an unknown unit) the points are drawn as sent and
 * the previous ones are paired by position.
 */
export function pageviewSlots(series: AnalyticsSeries): Slot[] {
  const current = series.pageviews;
  const previous = series.previous?.pageviews;
  const unit = asUnit(series.unit);
  const from = parseInstant(series.from);
  const to = parseInstant(series.to);
  if (!unit || from === null || to === null || to <= from) return asSent(current, previous, series.unit);

  const step = unit === 'hour' ? HOUR : DAY;
  const start = floorTo(from, step);
  const count = Math.ceil((to - start) / step);
  if (count > MAX_SLOTS) return asSent(current, previous, series.unit);

  const now = byBucket(current, step);
  // A point the window does not account for is still drawn, after the slots it belongs with.
  const times = new Set<number>(Array.from({ length: count }, (_, k) => start + k * step));
  for (const t of now.keys()) times.add(t);
  const ordered = [...times].sort((a, b) => a - b);

  const prevStart = parseInstant(series.previous?.from);
  const prevStartBucket = prevStart === null ? null : floorTo(prevStart, step);
  const before = series.previous && prevStartBucket !== null ? byBucket(series.previous.pageviews, step) : null;

  return ordered.map((t) => {
    const slot: Slot = { label: formatInstant(t, unit === 'hour'), value: now.get(t) ?? 0 };
    if (before && prevStartBucket !== null) {
      const k = Math.round((t - start) / step);
      const pt = prevStartBucket + k * step;
      if (k >= 0) {
        slot.previous = before.get(pt) ?? 0;
        slot.previousLabel = formatInstant(pt, unit === 'hour');
      }
    }
    return slot;
  });
}
