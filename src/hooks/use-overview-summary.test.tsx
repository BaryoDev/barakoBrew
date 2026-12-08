import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});
let tenant = 'cafe';
vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => tenant }));

const { api } = await import('@/lib/api');
const { useOverviewSummary, useResolveOverviewItem } = await import('./use-overview-summary');

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.resetAllMocks();
  tenant = 'cafe';
});

describe('useOverviewSummary', () => {
  it('reads the verdict, headline and needs-you list from GET /api/overview', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        verdict: 'warn',
        headline: '1 warning',
        needsYou: [{ id: 'mail.bounces', severity: 'warn', text: '2 email bounces to look at.', ref: { kind: 'mailBounces' }, resolvable: true }],
        health: { verdict: 'warn', items: [{ name: 'Mail', status: 'warn', detail: '2 bounces waiting.' }] },
      },
    });
    const { result } = renderHook(() => useOverviewSummary(), { wrapper });
    await waitFor(() => expect(result.current.summary).toBeDefined());
    expect(api.get).toHaveBeenCalledWith('/api/overview');
    expect(result.current.summary?.verdict).toBe('warn');
    expect(result.current.summary?.headline).toBe('1 warning');
    expect(result.current.summary?.needsYou[0].resolvable).toBe(true);
  });

  it('is unavailable against a core without the route', async () => {
    vi.mocked(api.get).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
    const { result } = renderHook(() => useOverviewSummary(), { wrapper });
    await waitFor(() => expect(result.current.unavailable).toBe(true));
    expect(result.current.summary).toBeUndefined();
  });
});

describe('when core does not give a usable summary', () => {
  it('is an error with no summary when the body is not a summary', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(api.get).mockResolvedValue({ data: { verdict: 'ok' } });
    const { result } = renderHook(() => useOverviewSummary(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.summary).toBeUndefined();
    expect(result.current.unavailable).toBe(false);
  });

  it('is an error with no summary when the request fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Network Error'));
    const { result } = renderHook(() => useOverviewSummary(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.summary).toBeUndefined();
    expect(result.current.unavailable).toBe(false);
  });

  it('keeps the summary it read when a later refresh fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keep = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { verdict: 'warn', headline: '1 warning', needsYou: [] } })
      .mockRejectedValueOnce(new Error('Network Error'));
    const { result } = renderHook(() => useOverviewSummary(), { wrapper: keep });
    await waitFor(() => expect(result.current.summary).toBeDefined());
    await act(() => client.invalidateQueries({ queryKey: ['overview-summary'] }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.summary?.headline).toBe('1 warning');
  });
});

describe('a request in flight and a change of tenant', () => {
  it('reports a fetch of an errored query as pending, not error, and then as error or answered', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keep = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    let fail: (reason: unknown) => void = () => {};
    let answer: (value: unknown) => void = () => {};
    vi.mocked(api.get)
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useOverviewSummary(), { wrapper: keep });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current).toMatchObject({ isFetching: false, isLoading: false, unavailable: false });
    expect(result.current.summary).toBeUndefined();

    // A poll: the library clears the error when a fetch starts on a query with no data.
    act(() => {
      void client.invalidateQueries({ queryKey: ['overview-summary'] });
    });
    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(result.current).toMatchObject({ isError: false, isLoading: true, unavailable: false });
    expect(result.current.summary).toBeUndefined();

    await act(async () => fail(new Error('Network Error')));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current).toMatchObject({ isFetching: false, isLoading: false });

    act(() => {
      void client.invalidateQueries({ queryKey: ['overview-summary'] });
    });
    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(result.current.isError).toBe(false);
    await act(async () => answer({ data: { verdict: 'ok', headline: 'All systems normal', needsYou: [] } }));
    await waitFor(() => expect(result.current.summary).toBeDefined());
    expect(result.current).toMatchObject({ isFetching: false, isError: false, isLoading: false });
  });

  it('shows no summary, and loading, for a tenant that has not answered', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const keep = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: { verdict: 'bad', headline: '2 problems', needsYou: [] } })
      .mockReturnValueOnce(new Promise(() => {}));
    const { result, rerender } = renderHook(() => useOverviewSummary(), { wrapper: keep });
    await waitFor(() => expect(result.current.summary?.headline).toBe('2 problems'));

    tenant = 'other';
    rerender();
    expect(result.current.summary).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
    expect(result.current.unavailable).toBe(false);
    expect(result.current.isError).toBe(false);
  });
});

describe('severity and polling', () => {
    it('reads an unknown severity as warn, not ok', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: { verdict: 'strange', headline: 'x', needsYou: [] } });
        const { result } = renderHook(() => useOverviewSummary(), { wrapper });
        await waitFor(() => expect(result.current.summary).toBeDefined());
        expect(result.current.summary?.verdict).toBe('warn');
    });

    it('asks once, not on a timer, after the route answered 403', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        vi.mocked(api.get).mockRejectedValue({ isAxiosError: true, response: { status: 403 } });
        const { result } = renderHook(() => useOverviewSummary(), { wrapper });
        await waitFor(() => expect(result.current.unavailable).toBe(true));
        await vi.advanceTimersByTimeAsync(120_000);
        expect(api.get).toHaveBeenCalledTimes(1);
        vi.useRealTimers();
    });
});

describe('useResolveOverviewItem', () => {
  it('posts to the resolve route of the item', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: {} });
    const { result } = renderHook(() => useResolveOverviewItem(), { wrapper });
    await result.current.mutateAsync('mail.bounces');
    expect(api.post).toHaveBeenCalledWith('/api/overview/items/mail.bounces/resolve');
  });
});
