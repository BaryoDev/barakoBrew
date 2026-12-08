import { describe, it, expect } from 'vitest';
import { BAR_DAYS, binBuckets, changeBetween, durationMs, keptSince, firstName, greeting, runnerState, systemVerdict, todayLabel, windowParams } from './overview';

const NOW = Date.parse('2026-10-21T12:00:00Z');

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

describe('windowParams', () => {
    it('asks for 7 and 30 days as core ranges', () => {
        expect(windowParams(7, NOW)).toEqual({ range: '7d' });
        expect(windowParams(30, NOW)).toEqual({ range: '30d' });
    });

    it('asks for 90 days as a from and a to exactly 90 days apart, ending at the clock it was given', () => {
        const { from, to, range } = windowParams(90, NOW);
        expect(range).toBeUndefined();
        expect(Date.parse(to)).toBe(NOW);
        expect(Date.parse(to) - Date.parse(from)).toBe(90 * 86_400_000);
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
