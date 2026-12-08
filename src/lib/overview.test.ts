import { describe, it, expect } from 'vitest';
import { BAR_DAYS, binBuckets, changeBetween, changeOver, durationMs, keptSince, firstName, greeting, runnerState, sparkBars, systemVerdict, todayLabel } from './overview';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const daysAgo = (d: number) => ({ createdAt: new Date(NOW - d * 86_400_000).toISOString() });

describe('greeting', () => {
    it('follows the hour', () => {
        expect([greeting(8), greeting(14), greeting(21)]).toEqual(['Good morning', 'Good afternoon', 'Good evening']);
    });
});

describe('firstName', () => {
    it('takes the first word and capitalises it', () => {
        expect(firstName('ana_reyes')).toBe('Ana');
        expect(firstName('rosa')).toBe('Rosa');
        expect(firstName(undefined)).toBe('');
    });
});

describe('sparkBars', () => {
    it('puts each row in its slice, oldest first', () => {
        const bars = sparkBars([daysAgo(0.1), daysAgo(0.2), daysAgo(29.9)], 30, NOW);
        expect(bars).toHaveLength(12);
        expect(bars[11]).toBe(2);
        expect(bars[0]).toBe(1);
        expect(bars.reduce((a, b) => a + b, 0)).toBe(3);
    });

    it('drops rows outside the range', () => {
        const bars = sparkBars([daysAgo(40)], 30, NOW);
        expect(bars.every((n) => n === 0)).toBe(true);
    });
});

describe('changeOver', () => {
    const sample = (rows: { createdAt: string }[], hasNextPage = false) => ({ rows, totalItems: rows.length, hasNextPage });

    const many = (inside: number, before: number) => [
        ...Array.from({ length: inside }, () => daysAgo(1)),
        ...Array.from({ length: before }, () => daysAgo(8)),
    ];

    it('is the percent change against the range before, once that range is big enough to mean it', () => {
        expect(changeOver(sample(many(30, 20)), 7, NOW)).toEqual({ text: '+50% vs prior', direction: 'up' });
        expect(changeOver(sample(many(10, 30)), 7, NOW)).toEqual({ text: '−67% vs prior', direction: 'down' });
    });

    it('tells a small range as a count of more or fewer', () => {
        expect(changeOver(sample(many(3, 6)), 7, NOW)).toEqual({ text: '3 fewer', direction: 'down' });
        expect(changeOver(sample(many(5, 4)), 7, NOW)).toEqual({ text: '1 more', direction: 'up' });
    });

    it('says how many arrived when there was nothing before', () => {
        expect(changeOver(sample([daysAgo(1), daysAgo(2)]), 7, NOW)).toEqual({ text: '2 new', direction: 'up' });
    });

    it('says No change when the two ranges match', () => {
        expect(changeOver(sample(many(4, 4)), 7, NOW)).toEqual({ text: 'No change', direction: 'flat' });
        expect(changeOver(sample([]), 7, NOW)).toEqual({ text: 'No change', direction: 'flat' });
    });

    it('is null when a full page stops short of the range before', () => {
        expect(changeOver(sample([daysAgo(1), daysAgo(3)], true), 7, NOW)).toBeNull();
    });

    it('reads a full page that reaches back far enough', () => {
        expect(changeOver(sample([daysAgo(1), daysAgo(20)], true), 7, NOW)).not.toBeNull();
    });
});

describe('durationMs', () => {
    it('reads a .NET TimeSpan', () => {
        expect(durationMs('00:00:00.0040000')).toBe(4);
        expect(durationMs('00:00:01.5000000')).toBe(1500);
    });

    it('is null for anything else', () => {
        expect(durationMs(undefined)).toBeNull();
        expect(durationMs('fast')).toBeNull();
    });
});

describe('todayLabel', () => {
    it('writes the weekday, day and month', () => {
        expect(todayLabel(new Date(2026, 10, 6))).toBe('Friday 6 November');
    });
});

describe('systemVerdict', () => {
    it('is All systems normal with nothing off', () => {
        expect(systemVerdict(['ok', 'none', 'ok'])).toEqual({ text: 'All systems normal', tone: 'ok' });
    });

    it('counts warnings, and goes red when one is bad', () => {
        expect(systemVerdict(['ok', 'warn'])).toEqual({ text: '1 warning', tone: 'warn' });
        expect(systemVerdict(['warn', 'bad'])).toEqual({ text: '2 warnings', tone: 'bad' });
    });
});

describe('runnerState', () => {
    it('is running when a run is Running or Pending', () => {
        expect(runnerState([{ status: 'Succeeded' }, { status: 'Running' }])).toBe('running a workflow');
        expect(runnerState([{ status: 'Pending' }])).toBe('running a workflow');
    });

    it('is idle otherwise', () => {
        expect(runnerState([{ status: 'Failed' }, {}])).toBe('idle');
        expect(runnerState([])).toBe('idle');
    });
});

describe('changeBetween', () => {
    it('words two counts of windows of the same length', () => {
        expect(changeBetween(4, 4)).toEqual({ text: 'No change', direction: 'flat' });
        expect(changeBetween(5, 0)).toEqual({ text: '5 new', direction: 'up' });
        expect(changeBetween(5, 2)).toEqual({ text: '3 more', direction: 'up' });
        expect(changeBetween(1, 4)).toEqual({ text: '3 fewer', direction: 'down' });
        expect(changeBetween(30, 20)).toEqual({ text: '+50% vs prior', direction: 'up' });
    });
});

describe('keptSince', () => {
    const at = Date.parse('2026-10-21T12:00:00Z');

    it('keeps everything when nothing is removed', () => {
        expect(keptSince(null, at)).toBe(true);
        expect(keptSince(undefined, at)).toBe(true);
    });

    it('keeps a time that the sweep starts at or before', () => {
        expect(keptSince('2026-10-21T12:00:00Z', at)).toBe(true);
        expect(keptSince('2026-10-01T00:00:00Z', at)).toBe(true);
    });

    it('does not keep a time before where the sweep starts, nor one it cannot read', () => {
        expect(keptSince('2026-10-21T12:00:01Z', at)).toBe(false);
        expect(keptSince('soon', at)).toBe(false);
    });
});

describe('binBuckets', () => {
    it('draws one bar for each bucket when a bar holds one', () => {
        expect(binBuckets([1, 2, 3])).toEqual([1, 2, 3]);
        expect(binBuckets([4, 5])).toEqual([4, 5]);
    });

    it('sums whole, equal bins and keeps every run', () => {
        const buckets = Array.from({ length: 30 }, (_, i) => i + 1);
        const bars = binBuckets(buckets, 3);
        expect(bars).toHaveLength(10);
        expect(bars.slice(0, 2)).toEqual([6, 15]);
        expect(bars.reduce((a, b) => a + b, 0)).toBe(465);
    });

    it('draws a flat series flat at every range', () => {
        for (const [range, perBar] of Object.entries(BAR_DAYS)) {
            const bars = binBuckets(Array.from({ length: Number(range) }, () => 1), perBar);
            expect(bars).toHaveLength(Number(range) / perBar);
            expect(new Set(bars)).toEqual(new Set([perBar]));
        }
        expect(Object.entries(BAR_DAYS).map(([range, perBar]) => Number(range) / perBar)).toEqual([7, 10, 15]);
    });

    it('drops the oldest buckets that do not fill a bar', () => {
        // 31 days in bars of 3: the oldest day goes, so no bar is short.
        expect(binBuckets([100, ...Array.from({ length: 30 }, () => 1)], 3)).toEqual(Array.from({ length: 10 }, () => 3));
    });

    it('keeps the order, oldest first', () => {
        const bars = binBuckets([...Array.from({ length: 29 }, () => 0), 6], 3);
        expect(bars.slice(0, -1).every((n) => n === 0)).toBe(true);
        expect(bars.at(-1)).toBe(6);
    });

    it('draws nothing for no buckets', () => {
        expect(binBuckets([], 3)).toEqual([]);
    });
});
