import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { entryWindowBody, type EntriesAnswer } from '@/test/entry-window-fixture';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn() } };
});
let tenant = 'cafe';
vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => tenant }));

const { api } = await import('@/lib/api');
const { useEntryWindow } = await import('./use-entry-window');
import type { EntryCount } from './use-entry-window';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const fail = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

// One client for the life of the wrapper, so a rerender keeps the cache a change of tenant or range reads.
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Answers a read the way core does: the window it asked for, echoed back. */
function serve(answer: EntriesAnswer, days = 30) {
  vi.mocked(api.get).mockImplementation(async (_url: string, config?: { params?: unknown }) => {
    const { from, to } = (config?.params ?? {}) as { from?: string; to?: string };
    return { data: entryWindowBody(answer, days, NOW, { from, to }) };
  });
}

/** Answers with this body as it is, for an answer core would not send. */
const serveBody = (body: Record<string, unknown>) => vi.mocked(api.get).mockResolvedValue({ data: body });

async function read(range: 7 | 30 | 90 = 30) {
  const { result } = renderHook(() => useEntryWindow(range), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.data ?? result.current.error).toBeTruthy());
  return result;
}

const data = async (range: 7 | 30 | 90 = 30) => {
  const found = (await read(range)).current.data;
  if (!found) throw new Error('no answer');
  return found;
};

/** A count that is known, or the test fails. */
const known = (c: EntryCount) => {
  if (!c.known) throw new Error(`unknown: ${c.reason}`);
  return c;
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  tenant = 'cafe';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useEntryWindow', () => {
  it('asks for the count route with a series by day and the range in core words', async () => {
    serve({ current: {} }, 7);
    await read(7);
    expect(api.get).toHaveBeenCalledWith('/api/contents/counts', { params: { series: 'day', range: '7d' } });
  });

  it('asks for 30 days as 30d', async () => {
    serve({ current: {} });
    await read(30);
    expect(vi.mocked(api.get).mock.calls[0][1]).toEqual({ params: { series: 'day', range: '30d' } });
  });

  it('asks for 90 days with a from and a to exactly 90 days apart, since core takes no 90d range', async () => {
    serve({ current: {} }, 90);
    await read(90);
    const { params } = vi.mocked(api.get).mock.calls[0][1] as { params: Record<string, unknown> };
    expect(params.range).toBeUndefined();
    expect(Date.parse(params.to as string) - Date.parse(params.from as string)).toBe(90 * 86_400_000);
    expect(Date.parse(params.to as string)).toBe(NOW);
  });

  it('counts Published and Draft alone, from their own numbers', async () => {
    serve({
      current: { published: 12, draft: 4, archived: 30, scheduled: 20 },
      previous: { published: 8, draft: 6, archived: 50, scheduled: 70 },
    });
    const found = await data();
    expect(found.published).toMatchObject({ known: true, current: 12 });
    expect(found.drafts).toMatchObject({ known: true, current: 4 });
  });

  it('carries no earlier window even when core sends one, since the two groups do not compare', async () => {
    serve({ current: { published: 12, draft: 4 }, previous: { published: 8, draft: 6 } });
    const found = await data();
    expect(found.published).not.toHaveProperty('previous');
    expect(found.drafts).not.toHaveProperty('previous');
  });

  it('keeps the types core could not count, by name', async () => {
    serve({ current: { published: 1 }, uncountedTypes: ['invoice', 'order'] });
    expect((await data()).uncountedTypes).toEqual(['invoice', 'order']);
  });

  it('has none left out when core names none, or has no such field', async () => {
    serve({ current: { published: 1 } });
    expect((await data()).uncountedTypes).toEqual([]);
    const body = entryWindowBody({ current: { published: 1 } }, 30, NOW) as Record<string, unknown>;
    delete body.uncountedTypes;
    serveBody(body);
    expect((await data()).uncountedTypes).toEqual([]);
  });

  it('keeps one answer per tenant and range', async () => {
    serve({ current: {} });
    const { result, rerender } = renderHook(({ range }: { range: 7 | 30 }) => useEntryWindow(range), {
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

describe('what an older core, or one that refuses, gives', () => {
  const bothUnknown = (found: Awaited<ReturnType<typeof data>>, reason: string) => {
    expect(found.published).toEqual({ known: false, reason });
    expect(found.drafts).toEqual({ known: false, reason });
  };

  it('is unknown, with a reason, for a core that counted every entry and sent no window', async () => {
    serve({ current: { published: 900, draft: 120 }, older: true });
    const found = await data();
    bothUnknown(found, 'Needs barakoCMS 5.6.0 or later');
    expect((await read()).current.isError).toBe(false);
  });

  it('is unknown for Published alone when the answer has no published, and Drafts keeps its number', async () => {
    const body = entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW) as Record<string, unknown>;
    delete body.published;
    serveBody(body);
    const found = await data();
    expect(found.published).toEqual({ known: false, reason: 'The API did not count published entries' });
    expect(found.drafts).toMatchObject({ known: true, current: 3 });
  });

  it('is unknown for Drafts alone when the answer has no draft, and Published keeps its number', async () => {
    const body = entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW) as Record<string, unknown>;
    delete body.draft;
    serveBody(body);
    const found = await data();
    expect(found.drafts).toEqual({ known: false, reason: 'The API did not count draft entries' });
    expect(found.published).toMatchObject({ known: true, current: 9 });
  });

  it('is unknown for a number that is null, not zero', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9 } }, 30, NOW), published: null });
    expect((await data()).published).toMatchObject({ known: false });
  });

  it('draws no bars for Published when a bucket has no published, and still draws the Drafts', async () => {
    const days = Array.from({ length: 30 }, () => ({ published: 1, draft: 2 }));
    const body = entryWindowBody({ current: {}, series: days }, 30, NOW) as { series: Record<string, unknown>[] };
    delete body.series[12].published;
    serveBody(body);
    const found = await data();
    expect(known(found.published).bars).toBeUndefined();
    expect(known(found.drafts).bars).toHaveLength(10);
  });

  it('draws no bars for Drafts when a bucket has no draft, and still draws the Published', async () => {
    const days = Array.from({ length: 30 }, () => ({ published: 1, draft: 2 }));
    const body = entryWindowBody({ current: {}, series: days }, 30, NOW) as { series: Record<string, unknown>[] };
    delete body.series[0].draft;
    serveBody(body);
    const found = await data();
    expect(known(found.drafts).bars).toBeUndefined();
    expect(known(found.published).bars).toHaveLength(10);
  });

  it('keeps both numbers, with no bars, when the series is not a list', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), series: {} });
    const found = await data();
    expect(found.published).toEqual({ known: true, current: 9, bars: undefined });
    expect(found.drafts).toEqual({ known: true, current: 3, bars: undefined });
  });

  it('keeps both numbers, with no bars, when a bucket is not an object', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), series: [1, 'x'] });
    const found = await data();
    expect(found.published).toMatchObject({ known: true, current: 9, bars: undefined });
    expect(found.drafts).toMatchObject({ known: true, current: 3, bars: undefined });
  });

  it.each([null, 'invoice', { a: 1 }, [1, 2]])('keeps both numbers when uncountedTypes is %j', async (bad) => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), uncountedTypes: bad });
    const result = await read();
    expect(result.current.isError).toBe(false);
    const found = result.current.data;
    expect(found?.uncountedTypes).toEqual([]);
    expect(found?.published).toMatchObject({ known: true, current: 9 });
    expect(found?.drafts).toMatchObject({ known: true, current: 3 });
  });

  it('is unknown for Published alone when published is not a number, and Drafts keeps its number', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), published: '9' });
    const result = await read();
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.published).toEqual({ known: false, reason: 'The API did not count published entries' });
    expect(result.current.data?.drafts).toMatchObject({ known: true, current: 3 });
  });

  it('is unknown for Drafts alone when draft is not a number, and Published keeps its number', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), draft: [] });
    const result = await read();
    expect(result.current.data?.drafts).toEqual({ known: false, reason: 'The API did not count draft entries' });
    expect(result.current.data?.published).toMatchObject({ known: true, current: 9 });
  });

  it('is unknown for both when the window is not a window, without an error', async () => {
    serveBody({ ...entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW), window: { from: 1 } });
    const result = await read();
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.published).toEqual({ known: false, reason: 'Needs barakoCMS 5.6.0 or later' });
    expect(result.current.data?.drafts).toEqual({ known: false, reason: 'Needs barakoCMS 5.6.0 or later' });
  });

  it('is unknown, with a reason of its own, on a 404 and on a 403', async () => {
    vi.mocked(api.get).mockRejectedValue(fail(404));
    bothUnknown(await data(), 'This API does not count entries');
    vi.resetAllMocks();
    vi.mocked(api.get).mockRejectedValue(fail(403));
    bothUnknown(await data(), 'You may not read the entry counts');
  });

  it.each([404, 403])('is not an error on a %i', async (status) => {
    vi.mocked(api.get).mockRejectedValue(fail(status));
    expect((await read()).current.isError).toBe(false);
  });

  it('is an error on a 500', async () => {
    vi.mocked(api.get).mockRejectedValue(fail(500));
    const result = await read();
    expect(result.current.isError).toBe(true);
    expect(result.current.data).toBeUndefined();
  });
});

describe('the bars', () => {
  const flat = (n: number, counts: EntriesAnswer['current'] = { published: 2, draft: 1 }) => Array.from({ length: n }, () => counts);

  it.each([
    [7, 7, 1],
    [30, 10, 3],
    [90, 15, 6],
  ] as const)('draws %i days as %i bars of equal width, and a flat series flat', async (range, bars, perBar) => {
    serve({ current: {}, series: flat(range) }, range);
    const found = await data(range);
    const published = known(found.published).bars;
    expect(published).toHaveLength(bars);
    expect(published?.every((n) => n === 2 * perBar)).toBe(true);
    const drafts = known(found.drafts).bars;
    expect(drafts).toHaveLength(bars);
    expect(drafts?.every((n) => n === perBar)).toBe(true);
  });

  it('keeps the order, oldest first, and every entry of the range', async () => {
    serve({ current: {}, series: [...flat(29, { published: 0 }), { published: 6 }] });
    const bars = known((await data()).published).bars;
    expect(bars?.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(bars?.at(-1)).toBe(6);
  });

  it('draws none when the series is shorter than the range, since its days would be shifted', async () => {
    serve({ current: {}, series: flat(5) }, 7);
    const found = await data(7);
    expect(known(found.published).bars).toBeUndefined();
    expect(known(found.drafts).bars).toBeUndefined();
  });

  it('draws none when the series is longer than the range', async () => {
    serve({ current: {}, series: flat(31) });
    const found = await data();
    expect(known(found.published).bars).toBeUndefined();
    expect(known(found.drafts).bars).toBeUndefined();
  });

  it('draws the bars of a series that has exactly one bucket for each day of the range', async () => {
    serve({ current: {}, series: flat(7) }, 7);
    expect(known((await data(7)).published).bars).toHaveLength(7);
  });

  it('draws each status from its own column alone', async () => {
    serve({ current: {}, series: [...flat(29, { published: 5 }), { published: 0, draft: 4, archived: 9, scheduled: 9 }] });
    const found = await data();
    expect(known(found.drafts).bars?.at(-1)).toBe(4);
    expect(known(found.drafts).bars?.slice(0, -1).every((n) => n === 0)).toBe(true);
    expect(known(found.published).bars?.at(-1)).toBe(10);
  });

  it('draws none when core sends no series', async () => {
    serve({ current: {} });
    const found = await data();
    expect(known(found.published).bars).toBeUndefined();
    expect(known(found.drafts).bars).toBeUndefined();
  });
});
