import { describe, it, expect, beforeEach, vi } from 'vitest';
import { type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});

vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => 'default' }));

const { api, isResponseShapeError } = await import('@/lib/api');
const { parkedRun, waitBody } = await import('@/test/parked-run-fixture');
const { useWorkflowRuns, useWorkflowRun } = await import('./use-workflow-runs');

/** A run as Features/WorkflowRuns/RunResponse writes it. */
function run(id: string, status: string) {
    return {
        id,
        workflowDefinitionId: 'wf-1',
        workflowName: 'Announce',
        contentId: 'c1',
        contentType: 'article',
        triggerEvent: 'Created',
        status,
        createdAt: '2026-09-01T00:00:00+00:00',
        completedAt: null,
        cancelledAt: null,
        correlationId: null,
        actions: [
            {
                ordinal: 1,
                actionType: 'Webhook',
                status: 'Pending',
                attempts: 0,
                nextAttemptAt: null,
                responseStatus: null,
                error: null,
                retryable: null,
                completedAt: null,
                durationMs: null,
                onFailure: 'Continue',
                haltedBy: null,
            },
        ],
    };
}

const envelope = (items: unknown[]) => ({
    items,
    page: 1,
    pageSize: 25,
    totalItems: items.length,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
});

function wrapper({ children }: { children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the run reads', () => {
    it('take every status the filter offers', async () => {
        vi.mocked(api.get).mockResolvedValue({
            data: envelope(['Pending', 'Running', 'Succeeded', 'Failed', 'PartiallyFailed', 'Cancelled'].map((s) => run(s, s))),
        });

        const { result } = renderHook(() => useWorkflowRuns({ page: 1 }), { wrapper });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.items).toHaveLength(6);
    });

    it('keep a run status the filter does not know, as it came', async () => {
        vi.mocked(api.get).mockResolvedValue({ data: envelope([run('r1', 'Succeeded'), run('r2', 'Paused')]) });

        const { result } = renderHook(() => useWorkflowRuns({ page: 1 }), { wrapper });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.items.map((r) => r.status)).toEqual(['Succeeded', 'Paused']);
    });

    it('fail on a run whose actions arrive under another name', async () => {
        const { actions, ...rest } = run('r1', 'Failed');
        vi.mocked(api.get).mockResolvedValue({ data: { ...rest, attempts: actions } });

        const { result } = renderHook(() => useWorkflowRun('r1'), { wrapper });

        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(isResponseShapeError(result.current.error)).toBe(true);
    });
});

describe('a wait on a run', () => {
    async function read(body: unknown) {
        vi.mocked(api.get).mockResolvedValue({ data: body });
        const { result } = renderHook(() => useWorkflowRun('run-parked'), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        return result.current.data!;
    }

    it('a run with a wait on the run and on an action keeps both, and a member that is not text is read as missing', async () => {
        const data = await read(parkedRun({ wait: { ...waitBody(), answer: 5 } }));

        // One member that is not text is read as missing. The rest of the wait stays.
        expect(data.wait).toMatchObject({ kind: 'EntryState', expect: 'Published', resumedBy: null, answer: null });
        expect(data.actions).toHaveLength(3);
        expect(data.actions[1].wait).toMatchObject({ kind: 'EntryState', description: "the entry to reach the state 'Published'" });
        expect(data.actions[0].wait).toBeNull();
    });

    it('a run from a 5.x core with no wait parses and has none (a guard: it passes on master too)', async () => {
        const data = await read(run('run-parked', 'Running'));

        expect(data.wait ?? null).toBeNull();
        expect(data.actions).toHaveLength(1);
        expect(data.actions[0].wait ?? null).toBeNull();
    });

    it('a wait with no parkedAt and no resumedBy parses, and a parkedAt that is not text is read as none', async () => {
        const wait = {
            kind: 'ActionLink',
            description: "a link for the 'Approve' transition on an entry of type 'Claim' to be answered",
            expect: 'Approve',
            deadline: '2026-12-20T10:00:00Z',
        };
        const data = await read(parkedRun({ wait: { ...wait, parkedAt: 5 } }));

        expect(data.wait).toMatchObject(wait);
        expect(data.wait?.parkedAt ?? null).toBeNull();
        expect(data.wait?.resumedBy ?? null).toBeNull();
    });

    it('a wait with an unknown kind and extra members parses and keeps the kind as sent', async () => {
        const data = await read(parkedRun({ wait: { ...waitBody(), kind: 'Acme.Shipment', priority: 3, tags: ['a'], deadline: 17 } }));

        expect(data.wait?.kind).toBe('Acme.Shipment');
        expect(data.wait).toMatchObject({ priority: 3 });
        expect(data.wait?.deadline ?? null).toBeNull();
    });

    it('a wait with no dates parses', async () => {
        const data = await read(parkedRun({ wait: { kind: 'Callback', description: 'a callback', expect: 7, deadline: null } }));

        expect(data.wait?.kind).toBe('Callback');
        expect(data.wait?.description).toBe('a callback');
        expect(data.wait?.expect ?? null).toBeNull();
        expect(data.wait?.deadline ?? null).toBeNull();
    });

    it('a wait that is not an object is read as no wait, and the run still parses', async () => {
        const data = await read(parkedRun({ wait: 'soon', actions: [{ ...parkedRun().actions[1], wait: 7 }] }));

        expect(data.status).toBe('Parked');
        expect(data.wait ?? null).toBeNull();
        expect(data.actions).toHaveLength(1);
        expect(data.actions[0].wait ?? null).toBeNull();
    });

    it('a list with a Parked count keeps the key and reads parked in lower case as Parked', async () => {
        vi.mocked(api.get).mockResolvedValue({
            data: { ...envelope([parkedRun()]), statusCounts: { running: 1, parked: 2 } },
        });

        const { result } = renderHook(() => useWorkflowRuns({ page: 1 }), { wrapper });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.statusCounts).toEqual({ Running: 1, Parked: 2 });
    });
});
