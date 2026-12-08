import { describe, it, expect, vi, beforeEach } from 'vitest';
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

const NOW = Date.parse('2026-10-21T12:00:00Z');
const fail = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

// One client for the life of the wrapper, so a rerender keeps the cache a change of tenant or range reads.
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function serve(answer: RunsAnswer, days = 30) {
  vi.mocked(api.get).mockResolvedValue({ data: runWindowBody(answer, days, NOW) });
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

beforeEach(() => {
  vi.resetAllMocks();
  tenant = 'cafe';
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

  it('asks for 90 days with a from, since core takes no 90d range, a little inside the 90 days core allows', async () => {
    serve({ current: {} }, 90);
    const before = Date.now();
    await read(90);
    const { params } = vi.mocked(api.get).mock.calls[0][1] as { params: Record<string, unknown> };
    expect(params.range).toBeUndefined();
    const from = Date.parse(params.from as string);
    const ninety = 90 * 86_400_000;
    // Inside the window core allows, and no more than a quarter of an hour short of it.
    expect(from).toBeGreaterThan(before - ninety);
    expect(from).toBeLessThan(before - ninety + 15 * 60_000);
  });

  it('counts every status for the runs and Failed plus Partly failed for the failures', async () => {
    serve({
      current: { Pending: 1, Running: 2, Succeeded: 10, Failed: 3, PartiallyFailed: 2, Cancelled: 4 },
      previous: { Succeeded: 5, Failed: 1, PartiallyFailed: 1 },
    });
    const data = counted(await read());
    expect(data.runs).toMatchObject({ current: 22, previous: 7 });
    expect(data.failed).toMatchObject({ current: 5, previous: 2 });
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

  it('is available only for an answer that carries the window, and says no for a core that counted every run', async () => {
    serve({ current: { Failed: 900, Succeeded: 900 }, older: true });
    const result = await read();
    expect(result.current.data).toEqual({ available: false });
  });

  it('is unavailable when the previous counts are missing', async () => {
    const body = runWindowBody({ current: { Failed: 1 } }, 30, NOW) as Record<string, unknown>;
    delete body.previousStatusCounts;
    vi.mocked(api.get).mockResolvedValue({ data: body });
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
  const day = (n: number, counts: RunsAnswer['current'] = { Succeeded: 1 }) => Array.from({ length: n }, () => counts);

  it('draws one bar per day for a short range', async () => {
    serve({ current: {}, series: day(7) }, 7);
    expect(counted(await read(7)).runs?.bars).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('sums neighbouring days into twelve bars for a long one, keeping every run', async () => {
    serve({ current: {}, series: day(30) });
    const bars = counted(await read()).runs?.bars;
    expect(bars).toHaveLength(12);
    expect(bars?.reduce((a, b) => a + b, 0)).toBe(30);
  });

  it('draws the failures from the failed statuses of each day alone', async () => {
    const series = [...day(29), { Succeeded: 4, Failed: 2, PartiallyFailed: 1 }];
    serve({ current: {}, series });
    const data = counted(await read());
    expect(data.failed?.bars?.at(-1)).toBe(3);
    expect(data.failed?.bars?.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(data.runs?.bars?.at(-1)).toBeGreaterThan(data.runs?.bars?.[0] ?? 0);
  });

  it('draws none when core sends no series', async () => {
    serve({ current: {} });
    const data = counted(await read());
    expect(data.runs?.bars).toBeUndefined();
    expect(data.failed?.bars).toBeUndefined();
  });
});

describe('what retention leaves of the earlier window', () => {
  const failedCase = (days: 7 | 30 | 90, failedRetainedFrom: string | null) => {
    serve({ current: { Failed: 5 }, previous: { Failed: 2 }, failedRetainedFrom }, days);
    return read(days);
  };

  it('keeps the earlier failures when the sweep is off', async () => {
    expect(counted(await failedCase(90, null)).failed).toMatchObject({ current: 5, previous: 2, partial: false });
  });

  it('keeps them at 30 days under the default 90 days', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 90))).failed).toMatchObject({ previous: 2, partial: false });
  });

  it('loses them at 90 days under the default 90 days, and the window itself is whole', async () => {
    expect(counted(await failedCase(90, daysBefore(NOW, 90))).failed).toMatchObject({ previous: null, partial: false });
  });

  it('loses them at 30 days when failed runs are kept 14 days, and part of the window is gone', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 14))).failed).toMatchObject({ previous: null, partial: true });
  });

  it('keeps them when the sweep keeps exactly twice the range', async () => {
    expect(counted(await failedCase(30, daysBefore(NOW, 60))).failed).toMatchObject({ previous: 2 });
  });

  it('treats a time it cannot read as not kept', async () => {
    expect(counted(await failedCase(30, 'soon')).failed).toMatchObject({ previous: null, partial: true });
  });

  it('asks the same of the succeeded sweep for the run total, so the default 7 days leaves a 30 day total partial', async () => {
    serve({ current: { Succeeded: 9 }, previous: { Succeeded: 4 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: null });
    const runs = counted(await read()).runs;
    expect(runs).toMatchObject({ current: 9, previous: null, partial: true });
  });

  it('asks the failed sweep too for the run total', async () => {
    serve({ current: { Succeeded: 9 }, previous: { Succeeded: 4 }, succeededRetainedFrom: null, failedRetainedFrom: daysBefore(NOW, 14) });
    expect(counted(await read()).runs).toMatchObject({ previous: null, partial: true });
  });

  it('keeps the total and its earlier window when neither sweep reaches them', async () => {
    serve({ current: { Succeeded: 9 }, previous: { Succeeded: 4 }, succeededRetainedFrom: null, failedRetainedFrom: null });
    expect(counted(await read()).runs).toMatchObject({ current: 9, previous: 4, partial: false });
  });

  it('does not let the failed sweep take the failures delta from the succeeded one', async () => {
    serve({ current: { Failed: 5 }, previous: { Failed: 2 }, succeededRetainedFrom: daysBefore(NOW, 7), failedRetainedFrom: null });
    expect(counted(await read()).failed).toMatchObject({ previous: 2, partial: false });
  });
});

describe('a count core capped', () => {
  it('is unknown for the failures when Failed is capped, and for every total', async () => {
    serve({ current: { Failed: 1000 }, capped: ['Failed'] });
    const data = counted(await read());
    expect(data.failed).toBeNull();
    expect(data.runs).toBeNull();
  });

  it('is unknown for the total alone when another status is capped', async () => {
    serve({ current: { Succeeded: 1000, Failed: 3 }, capped: ['Succeeded'] });
    const data = counted(await read());
    expect(data.runs).toBeNull();
    expect(data.failed).toMatchObject({ current: 3 });
  });

  it('is read whatever the case of the name', async () => {
    serve({ current: { Failed: 1000 }, capped: ['failed'] });
    expect(counted(await read()).failed).toBeNull();
  });

  it('is exact when core names no capped status', async () => {
    serve({ current: { Failed: 3 }, capped: [] });
    expect(counted(await read()).failed).toMatchObject({ current: 3 });
  });
});
