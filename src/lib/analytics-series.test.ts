import { describe, it, expect } from 'vitest';
import type { AnalyticsSeries } from '@/hooks/use-analytics';
import { bucketLabel, pageviewSlots, parseInstant } from './analytics-series';

const D = (m: number, d: number) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00Z`;
const pt = (x: string, y: number) => ({ x, y });
const utcDay = (m: number, d: number) =>
  new Date(D(m, d)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Three days, by day: current Dec 1 to Dec 4 (4 buckets), previous Nov 28 to Dec 1 (4 buckets).
function series(over: Partial<AnalyticsSeries> & { cur?: ReturnType<typeof pt>[]; prev?: ReturnType<typeof pt>[] | null }): AnalyticsSeries {
  const { cur, prev, ...rest } = over;
  return {
    unit: 'day',
    from: '2026-12-01T10:00:00Z',
    to: '2026-12-04T10:00:00Z',
    pageviews: cur ?? [pt(D(12, 1), 1), pt(D(12, 2), 2), pt(D(12, 3), 3), pt(D(12, 4), 4)],
    sessions: [],
    ...(prev === null
      ? {}
      : {
          previous: {
            from: '2026-11-28T10:00:00Z',
            to: '2026-12-01T10:00:00Z',
            pageviews: prev ?? [pt(D(11, 28), 10), pt(D(11, 29), 20), pt(D(11, 30), 30), pt(D(12, 1), 40)],
            sessions: [],
          },
        }),
    ...rest,
  };
}

describe('pageviewSlots', () => {
  it('pairs each bucket with the bucket at the same offset in the window before it', () => {
    const slots = pageviewSlots(series({}));
    expect(slots.map((s) => [s.value, s.previous])).toEqual([[1, 10], [2, 20], [3, 30], [4, 40]]);
    expect(slots.map((s) => s.label)).toEqual([utcDay(12, 1), utcDay(12, 2), utcDay(12, 3), utcDay(12, 4)]);
    expect(slots.map((s) => s.previousLabel)).toEqual([utcDay(11, 28), utcDay(11, 29), utcDay(11, 30), utcDay(12, 1)]);
  });

  it('draws a quiet current bucket as 0 and keeps the later bars paired with their own previous bucket', () => {
    const slots = pageviewSlots(series({ cur: [pt(D(12, 1), 1), pt(D(12, 3), 3), pt(D(12, 4), 4)] }));
    expect(slots).toHaveLength(4);
    expect(slots.map((s) => [s.value, s.previous])).toEqual([[1, 10], [0, 20], [3, 30], [4, 40]]);
  });

  it('draws a quiet previous bucket as 0 and does not shift the buckets after it', () => {
    const slots = pageviewSlots(series({ prev: [pt(D(11, 28), 10), pt(D(11, 30), 30), pt(D(12, 1), 40)] }));
    expect(slots.map((s) => [s.value, s.previous])).toEqual([[1, 10], [2, 0], [3, 30], [4, 40]]);
  });

  it('keeps a previous bucket whose current bucket was quiet, beside a bar of 0', () => {
    const slots = pageviewSlots(
      series({ cur: [pt(D(12, 1), 1), pt(D(12, 3), 3), pt(D(12, 4), 4)], prev: [pt(D(11, 29), 20)] }),
    );
    expect(slots[1]).toMatchObject({ value: 0, previous: 20 });
    expect(slots.map((s) => s.previous)).toEqual([0, 20, 0, 0]);
  });

  it('draws no previous at all when the API sent no previous window', () => {
    const slots = pageviewSlots(series({ prev: null }));
    expect(slots).toHaveLength(4);
    for (const s of slots) {
      expect(s.previous).toBeUndefined();
      expect(s.previousLabel).toBeUndefined();
    }
  });

  it('drops previous buckets that fall past the end of the current window', () => {
    const slots = pageviewSlots(series({ prev: [pt(D(11, 28), 10), pt(D(12, 1), 40), pt(D(12, 2), 99), pt(D(12, 3), 98)] }));
    expect(slots).toHaveLength(4);
    expect(slots.map((s) => s.previous)).toEqual([10, 0, 0, 40]);
  });

  it('builds one slot for each hour of a 24 hour window, in order', () => {
    const slots = pageviewSlots({
      unit: 'hour',
      from: '2026-12-02T10:30:00Z',
      to: '2026-12-03T10:30:00Z',
      pageviews: [pt('2026-12-02T12:00:00Z', 5), pt('2026-12-03T10:00:00Z', 7)],
      sessions: [],
      previous: {
        from: '2026-12-01T10:30:00Z',
        to: '2026-12-02T10:30:00Z',
        pageviews: [pt('2026-12-01T12:00:00Z', 2)],
        sessions: [],
      },
    });
    expect(slots).toHaveLength(25);
    expect(slots[2]).toMatchObject({ value: 5, previous: 2 });
    expect(slots[24]).toMatchObject({ value: 7, previous: 0 });
    expect(slots[0].value).toBe(0);
  });

  it('reads a bucket sent without a zone as UTC', () => {
    expect(parseInstant('2026-12-03')).toBe(Date.UTC(2026, 11, 3));
    expect(parseInstant('2026-12-03 14:00:00')).toBe(Date.UTC(2026, 11, 3, 14));
    expect(parseInstant('2026-12-03T00:00:00Z')).toBe(Date.UTC(2026, 11, 3));
    expect(parseInstant('nope')).toBeNull();
  });

  it('draws the points as sent, paired by position, when the API sent no window', () => {
    const slots = pageviewSlots({
      unit: 'day',
      pageviews: [pt(D(12, 1), 1), pt(D(12, 3), 3)],
      sessions: [],
      previous: { from: '', to: '', pageviews: [pt(D(11, 28), 10), pt(D(11, 29), 20), pt(D(11, 30), 30)], sessions: [] },
    });
    expect(slots.map((s) => [s.value, s.previous])).toEqual([[1, 10], [3, 20]]);
  });

  it('does not trust a window that would make more than a thousand slots', () => {
    const slots = pageviewSlots({
      unit: 'hour',
      from: '2026-01-01T00:00:00Z',
      to: '2026-12-01T00:00:00Z',
      pageviews: [pt('2026-12-01T00:00:00Z', 1)],
      sessions: [],
    });
    expect(slots).toHaveLength(1);
  });
});

describe('bucketLabel in a zone west of UTC', () => {
  const was = process.env.TZ;
  it('reads a day bucket as its UTC day', () => {
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(new Date(D(12, 3)).getDate()).toBe(2);
      expect(bucketLabel(D(12, 3), 'day')).toBe(utcDay(12, 3));
      expect(bucketLabel('2026-12-03', 'day')).toBe(utcDay(12, 3));
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });
});
