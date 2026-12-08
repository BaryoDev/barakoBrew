import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn() } };
});
let tenant = 'cafe';
vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => tenant }));

const { api } = await import('@/lib/api');
const { __resetContractForTests, recordContractVersion } = await import('@/lib/api-contract');
const { useOverviewCounts, OVERVIEW_RANGE_CONTRACT } = await import('./use-overview-counts');

const fail = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

const body = {
  verdict: 'ok',
  headline: 'All systems normal',
  counts: { failedRuns: { current: 5, prior: 3 }, publishesDue: { current: 1, prior: null } },
  workflows: { runs24h: 33, successRate: 0.9, verdict: 'ok', summary: '' },
  needsYou: [],
};

// One client for the life of the wrapper, so a rerender keeps the cache a change of tenant or range reads.
function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.resetAllMocks();
  __resetContractForTests();
  tenant = 'cafe';
});

describe('useOverviewCounts', () => {
  it('reads the failed run count and the 24 hour run count for the range named in core words', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: body });
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(api.get).toHaveBeenCalledWith('/api/overview', { params: { range: '30d' } });
    expect(result.current.data).toEqual({ available: true, failedRuns: { current: 5, prior: 3 }, runs24h: 33 });
  });

  it.each([
    [7, '7d'],
    [30, '30d'],
    [90, '90d'],
  ] as const)('asks for %i days as %s', async (range, word) => {
    vi.mocked(api.get).mockResolvedValue({ data: body });
    const { result } = renderHook(() => useOverviewCounts(range), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(vi.mocked(api.get).mock.calls[0][1]).toEqual({ params: { range: word } });
  });

  it('reads a missing prior as null, and a part core left out as null', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { ...body, counts: { failedRuns: { current: 2 } }, workflows: null } });
    const { result } = renderHook(() => useOverviewCounts(7), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({ available: true, failedRuns: { current: 2, prior: null }, runs24h: null });
  });

  it('keeps one answer per tenant and range', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: body });
    const { result, rerender } = renderHook(({ range }: { range: 7 | 30 }) => useOverviewCounts(range), {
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

  it.each([404, 403])('is unavailable, not an error, on a %i', async (status) => {
    vi.mocked(api.get).mockRejectedValue(fail(status));
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ available: false }));
    expect(result.current.isError).toBe(false);
  });

  it('is an error on a 500', async () => {
    vi.mocked(api.get).mockRejectedValue(fail(500));
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it('is an error when the body has no counts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(api.get).mockResolvedValue({ data: { verdict: 'ok' } });
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it('is unavailable below the contract of the range, because an older core ignores it', async () => {
    recordContractVersion(String(OVERVIEW_RANGE_CONTRACT - 1));
    vi.mocked(api.get).mockResolvedValue({ data: body });
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ available: false }));
  });

  it('is available at the contract of the range and above it', async () => {
    recordContractVersion(String(OVERVIEW_RANGE_CONTRACT));
    vi.mocked(api.get).mockResolvedValue({ data: body });
    const { result } = renderHook(() => useOverviewCounts(30), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data?.available).toBe(true));
  });
});
