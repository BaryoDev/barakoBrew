import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { daysBefore, runWindowBody, type RunsAnswer } from '@/test/run-window-fixture';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn() } };
});
let tenant = 'cafe';
vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => tenant }));

const { api } = await import('@/lib/api');
const { useRunWindow } = await import('./use-run-window');
import type { RunCount } from './use-run-window';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const fail = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

// One client for the life of the wrapper, so a rerender keeps the cache a change of tenant or range reads.
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Answers a read the way core does: the window it asked for, echoed back. */
function serve(answer: RunsAnswer, days = 30) {
  vi.mocked(api.get).mockImplementation(async (_url: string, config?: { params?: unknown }) => {
    const { from, to } = (config?.params ?? {}) as { from?: string; to?: string };
    return { data: runWindowBody(answer, days, NOW, { from, to }) };
  });
}

async function read(range: 7 | 30 | 90 = 30) {
  const { result } = renderHook(() => useRunWindow(range), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.data ?? result.current.error).toBeTruthy());
  return result;
}

const counted = (r: Awaited<ReturnType<typeof read>>) => {
  const data = r.current.data;
  if (!data?.available) throw new Error('not available');
  return data;
};

/** A count that is known, or the test fails. */
const known = (c: RunCount) => {
  if (!c.known) throw new Error(`unknown: ${c.reason}`);
  return c;
};

// A 90 day read names its window from the browser's clock and core echoes it, while the retention
// times in these tests are built from NOW. One clock for both, or the days are counted between two.
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  tenant = 'cafe';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useRunWindow', () => {
  it('asks for one row, a series by day and the range in core words', async () => {
    serve({ current: {} }, 7);
    await read(7);
    expect(api.get).toHaveBeenCalledWith('/api/workflow-runs', { params: { page: 1, pageSize: 1, series: 'day', range: '7d' } });
  });

  it('asks for 30 days as 30d', async () => {
    serve({ current: {} });
    await read(30);
    expect(vi.mocked(api.get).mock.calls[0][1]).toEqual({ params: { page: 1, pageSize: 1, series: 'day', range: '30d' } });
  });

  it('asks for 90 days with a from and a to exactly 90 days apart, since core takes no 90d range', async () => {
    serve({ current: {} }, 90);
    await read(90);
    const { params } = vi.mocked(api.get).mock.calls[0][1] as { params: Record<string, unknown> };
    expect(params.range).toBeUndefined();
    expect(Date.parse(params.to as string) - Date.parse(params.from as string)).toBe(90 * 86_400_000);
    // The window ends when the read was made, by the browser's clock.
    expect(Date.parse(params.to as string)).toBe(NOW);
  });

  it('counts every status for the runs and Failed plus Partly failed for the failures', async () => {
    serve({
      current: { Pending: 1, Running: 2, Succeeded: 10, Failed: 3, PartiallyFailed: 2, Cancelled: 4 },
      previous: { Succeeded: 5, Failed: 1, PartiallyFailed: 1 },
    });
    const data = counted(await read());
    expect(data.runs).toMatchObject({ known: true, current: 22, previous: 7 });
    expect(data.failed).toMatchObject({ known: true, current: 5, previous: 2 });
  });

  it('reads status names in any case', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        ...runWindowBody({ current: {} }, 30, NOW),
        statusCounts: { failed: 4, partiallyfailed: 1, succeeded: 2 },
        previousStatusCounts: { failed: 1 },
      },
    });
    expect(counted(await read()).failed).toMatchObject({ current: 5, previous: 1 });
  });

  it.each(['window', 'previousStatusCounts', 'statusCounts'])(
    'is unavailable, and does not throw, for an answer without %s',
    async (field) => {
      const body = runWindowBody({ current: { Succeeded: 800, Failed: 120 } }, 30, NOW) as Record<string, unknown>;
      delete body[field];
      vi.mocked(api.get).mockResolvedValue({ data: body });
      const result = await read();
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toEqual({ available: false });
    },
  );

  it('is unavailable for a core that counted every run, which sends none of the three', async () => {
    serve({ current: { Failed: 900, Succeeded: 900 }, older: true });
    expect((await read()).current.data).toEqual({ available: false });
  });

  it.each([404, 403])('is unavailable, not an error, on a %i', async (status) => {
    vi.mocked(api.get).mockRejectedValue(fail(status));
    const result = await read();
    expect(result.current.data).toEqual({ available: false });
    expect(result.current.isError).toBe(false);
  });

  it('is an error on a 500', async () => {
    vi.mocked(api.get).mockRejectedValue(fail(500));
    const result = await read();
    expect(result.current.isError).toBe(true);
    expect(result.current.data).toBeUndefined();
  });

  it('keeps one answer per tenant and range', async () => {
    serve({ current: {} });
    const { result, rerender } = renderHook(({ range }: { range: 7 | 30 }) => useRunWindow(range), {
      wrapper: Wrapper,
      initialProps: { range: 30 as 7 | 30 },
    });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(api.get).toHaveBeenCalledTimes(1);

    rerender({ range: 7 });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));

    tenant = 'rosa';
    rerender({ range: 7 });
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));

    // Back to the first tenant and range: already read, so no new request.
    tenant = 'cafe';
    rerender({ range: 30 });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(api.get).toHaveBeenCalledTimes(3);
  });
});

describe('the bars', () => {
  const flat = (n: number, counts: RunsAnswer['current'] = { Succeeded: 2 }) => Array.from({ length: n }, () => counts);

  it.each([
    [7, 7, 1],
    [30, 10, 3],
    [90, 15, 6],
  ] as const)('draws %i days as %i bars of equal width, and a flat series flat', async (range, bars, perBar) => {
    serve({ current: {}, series: flat(range) }, range);
    const drawn = known(counted(await read(range)).runs).bars;
    expect(drawn).toHaveLength(bars);
    expect(drawn?.every((n) => n === 2 * perBar)).toBe(true);
    const failures = known(counted(await read(range)).failed).bars;
    expect(failures).toHaveLength(bars);
  });

  it('keeps the order, oldest first, and every run of the range', async () => {
    serve({ current: {}, series: [...flat(29, { Succeeded: 0 }), { Succeeded: 6 }] });
    const bars = known(counted(await read()).runs).bars;
    expect(bars?.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(bars?.at(-1)).toBe(6);
  });

  it('drops the oldest bucket when core sends one more than the range has days', async () => {
    // The first bucket is the edge of the range, partly outside it. Its 100 runs are not in 30 days.
    serve({ current: {}, series: [{ Succeeded: 100 }, ...flat(30)] });
    const bars = known(counted(await read()).runs).bars;
    expect(bars).toHaveLength(10);
    expect(bars?.every((n) => n === 6)).toBe(true);
  });

  it('draws the failures from the failed statuses of each day alone', async () => {
    const series = [...flat(29), { Succeeded: 4, Failed: 2, PartiallyFailed: 1 }];
    serve({ current: {}, series });
    const data = counted(await read());
    const failed = known(data.failed).bars;
    expect(failed?.at(-1)).toBe(3);
    expect(failed?.slice(0, -1).every((n) => n === 0)).toBe(true);
    const runs = known(data.runs).bars;
    expect(runs?.at(-1)).toBeGreaterThan(runs?.[0] ?? 0);
  });

  it('draws none when core sends no series', async () => {
    serve({ current: {} });
    const data = counted(await read());
    expect(known(data.runs).bars).toBeUndefined();
    expect(known(data.failed).bars).toBeUndefined();
  });
});

describe('what retention leaves of the window and the one before it', () => {
  const failedCase = (days: 7 | 30 | 90, failedRetainedFrom: string | null) => {
    serve({ current: { Failed: 5 }, previous: { Failed: 2 }, failedRetainedFrom }, days);
    return read(days);
  };

  it('keeps the earlier failures when the sweep is off', async () => {
    expect(counted(await failedCase(90, null)).failed).toMatchObject({ known: true, current: 5, previous: 2 });
  });

  it('keeps them at 30 days under the default 90 days', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 90))).failed).toMatchObject({ known: true, previous: 2 });
  });

  it('loses the earlier window at 90 days under the default 90 days, and the window itself is whole', async () => {
    expect(counted(await failedCase(90, daysBefore(NOW, 90))).failed).toMatchObject({ known: true, current: 5, previous: null });
  });

  it('keeps them when the sweep keeps exactly twice the range', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 60))).failed).toMatchObject({ known: true, previous: 2 });
  });

  it('is unknown at 30 days when failed runs are kept 14 days, and says so', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 14))).failed).toEqual({ known: false, reason: 'Failed runs are kept 14 days' });
  });

  it('is unknown, without naming days, for a time it cannot read', async () => {
    expect(counted(await failedCase(30, 'soon')).failed).toEqual({ known: false, reason: 'Older runs are not kept' });
  });

  it('rounds the days down, and says a day in the singular', async () => {
    const twoDaysAndABit = new Date(NOW - 2.9 * 86_400_000).toISOString();
    expect(counted(await failedCase(7, twoDaysAndABit)).failed).toEqual({ known: false, reason: 'Failed runs are kept 2 days' });
    const oneDay = daysBefore(NOW, 1);
    expect(counted(await failedCase(7, oneDay)).failed).toEqual({ known: false, reason: 'Failed runs are kept 1 day' });
  });

  it('counts the days to the end of the window core echoed', async () => {
    // A 90 day read ending 10 days ago, with failed runs kept from 40 days ago: 30 days kept as of its end.
    vi.mocked(api.get).mockImplementation(async () => ({
      data: runWindowBody({ current: {}, failedRetainedFrom: daysBefore(NOW, 40) }, 90, NOW, {
        from: daysBefore(NOW, 100),
        to: daysBefore(NOW, 10),
      }),
    }));
    expect(counted(await read(90)).failed).toEqual({ known: false, reason: 'Failed runs are kept 30 days' });
  });

  it('is unknown for the run total when succeeded runs are kept fewer days, the default 7 at 30 days', async () => {
    serve({ current: { Succeeded: 9 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: daysBefore(NOW, 90) });
    const data = counted(await read());
    expect(data.runs).toEqual({ known: false, reason: 'Succeeded runs are kept 7 days' });
    // The failed runs of the same 30 days are whole.
    expect(data.failed).toMatchObject({ known: true });
  });

  it('is known for the run total at 7 days under the default, with no earlier window', async () => {
    serve({ current: { Succeeded: 9 }, previous: { Succeeded: 4 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: daysBefore(NOW, 90) }, 7);
    expect(counted(await read(7)).runs).toMatchObject({ known: true, current: 9, previous: null });
  });

  it('is unknown for the run total at 90 days under the default, with failures whole', async () => {
    serve({ current: { Succeeded: 9, Failed: 2 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: daysBefore(NOW, 90) }, 90);
    const data = counted(await read(90));
    expect(data.runs).toEqual({ known: false, reason: 'Succeeded runs are kept 7 days' });
    expect(data.failed).toMatchObject({ known: true, current: 2, previous: null });
  });

  it('names the failed sweep for the run total when only it falls short', async () => {
    serve({ current: { Succeeded: 9 }, succeededRetainedFrom: null, failedRetainedFrom: daysBefore(NOW, 14) });
    expect(counted(await read()).runs).toEqual({ known: false, reason: 'Failed runs are kept 14 days' });
  });

  it('keeps the total and its earlier window when neither sweep reaches them', async () => {
    serve({ current: { Succeeded: 9 }, previous: { Succeeded: 4 }, succeededRetainedFrom: null, failedRetainedFrom: null });
    expect(counted(await read()).runs).toMatchObject({ known: true, current: 9, previous: 4 });
  });

  it('does not let the succeeded sweep take the failures delta', async () => {
    serve({ current: { Failed: 5 }, previous: { Failed: 2 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: null });
    expect(counted(await read()).failed).toMatchObject({ known: true, previous: 2 });
  });
});
