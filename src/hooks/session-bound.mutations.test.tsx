import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * A save that finishes after the tab has moved to another tenant, signed out, or picked up another
 * person's session.
 *
 * Each of these hooks writes into the cache when its request answers. Several of those keys do not
 * name the tenant, so the answer of a save sent as one session has to be dropped when the session it
 * would be written into is not the one that sent it. Every case drives the real hook against a
 * stubbed api, with the answer held back until the test moves the session.
 */
vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } };
});

const { api, tokenStore } = await import('@/lib/api');
const { useSaveQuery, useDeleteQuery } = await import('./use-queries');
const { useSetLifecycle } = await import('./use-schemas');
const { useSaveTenantEmail, tenantEmailKey } = await import('./use-tenant-email');
const { useSaveTenantSiteMode } = await import('./use-tenant-site-mode');
const { SITE_MODE_FIELD } = await import('@/lib/site-mode');

/** An unsigned token carrying only the claims the client reads. Nothing here verifies it. */
function tokenFor(tenant: string, user = 'u1', nonce = 'a'): string {
    return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ UserId: user, tenant, nonce }))}.sig`;
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

function harness() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { client, wrapper };
}

/** The ways the session this save was sent from stops being the current one. */
const MOVES: { name: string; move: () => void }[] = [
    { name: 'a tenant switch', move: () => tokenStore.set(tokenFor('globex')) },
    { name: 'a sign-out', move: () => tokenStore.clear() },
    { name: 'another person signing in to the same tenant', move: () => tokenStore.set(tokenFor('acme', 'u2')) },
];

beforeEach(() => {
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.delete).mockReset();
    tokenStore.set(tokenFor('acme'));
});

afterEach(() => tokenStore.clear());

const SAVED_QUERY = {
    id: 'q1',
    name: 'Acme subscribers',
    slug: 'subscribers',
    contentType: 'Subscriber',
    filters: [],
    sortField: null,
    descending: false,
    limit: 7,
    fields: ['Email'],
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
};
const QUERY_INPUT = {
    name: SAVED_QUERY.name,
    slug: SAVED_QUERY.slug,
    contentType: SAVED_QUERY.contentType,
    filters: [],
    sortField: null,
    descending: false,
    limit: 7,
    fields: SAVED_QUERY.fields,
};
const OTHER_SESSIONS_QUERY = { ...SAVED_QUERY, name: 'Globex subscribers' };

describe('saving a query', () => {
    it('files the saved query under its slug when the session has not moved', async () => {
        const { client, wrapper } = harness();
        vi.mocked(api.post).mockResolvedValue({ data: SAVED_QUERY });
        const save = renderHook(() => useSaveQuery(), { wrapper });

        await act(async () => {
            await save.result.current.mutateAsync(QUERY_INPUT);
        });

        expect(client.getQueryData(['queries', 'subscribers'])).toEqual(SAVED_QUERY);
    });

    it('still files it when only the access token was refreshed, as the same person in the same tenant', async () => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: typeof SAVED_QUERY }>();
        vi.mocked(api.post).mockReturnValue(answer.promise);
        const save = renderHook(() => useSaveQuery(), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = save.result.current.mutateAsync(QUERY_INPUT);
        });
        act(() => tokenStore.set(tokenFor('acme', 'u1', 'refreshed')));
        answer.resolve({ data: SAVED_QUERY });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData(['queries', 'subscribers'])).toEqual(SAVED_QUERY);
    });

    it.each(MOVES)('leaves the cache alone when it finishes after $name', async ({ move }) => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: typeof SAVED_QUERY }>();
        vi.mocked(api.post).mockReturnValue(answer.promise);
        const save = renderHook(() => useSaveQuery(), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = save.result.current.mutateAsync(QUERY_INPUT);
        });
        act(move);
        client.setQueryData(['queries', 'subscribers'], OTHER_SESSIONS_QUERY);
        answer.resolve({ data: SAVED_QUERY });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData(['queries', 'subscribers'])).toEqual(OTHER_SESSIONS_QUERY);
    });
});

describe('deleting a query', () => {
    const PREVIEW_KEY = ['query-preview', 'subscribers'];

    it('drops the preview rows held under its slug when the session has not moved', async () => {
        const { client, wrapper } = harness();
        client.setQueryData(PREVIEW_KEY, { rows: [{ Email: 'a@example.com' }] });
        vi.mocked(api.delete).mockResolvedValue({ data: null });
        const remove = renderHook(() => useDeleteQuery(), { wrapper });

        await act(async () => {
            await remove.result.current.mutateAsync('subscribers');
        });

        expect(client.getQueryData(PREVIEW_KEY)).toBeUndefined();
    });

    it.each(MOVES)('does not remove the next session preview of that slug after $name', async ({ move }) => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: null }>();
        vi.mocked(api.delete).mockReturnValue(answer.promise);
        const remove = renderHook(() => useDeleteQuery(), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = remove.result.current.mutateAsync('subscribers');
        });
        act(move);
        client.setQueryData(PREVIEW_KEY, { rows: [{ Email: 'globex@example.com' }] });
        answer.resolve({ data: null });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData(PREVIEW_KEY)).toEqual({ rows: [{ Email: 'globex@example.com' }] });
    });
});

describe('saving a content type lifecycle', () => {
    const LIST_KEY = ['schemas', 'list'];
    const result = {
        name: 'Post',
        version: 'v2',
        lifecycle: { states: [] },
        dryRun: false,
        changed: true,
        canApply: true,
        blockers: [],
        warnings: [],
    };
    const call = { lifecycle: { states: [] } as never, dryRun: false, version: 'v1' };
    const list = () => [{ name: 'Post', version: 'v1', lifecycle: null }] as never;

    it('stamps the new version on the cached type when the session has not moved', async () => {
        const { client, wrapper } = harness();
        client.setQueryData(LIST_KEY, list());
        vi.mocked(api.put).mockResolvedValue({ data: result });
        const save = renderHook(() => useSetLifecycle('Post'), { wrapper });

        await act(async () => {
            await save.result.current.mutateAsync(call);
        });

        expect(client.getQueryData<{ version: string }[]>(LIST_KEY)?.[0].version).toBe('v2');
    });

    it.each(MOVES)('does not stamp a same-named type in the next session list after $name', async ({ move }) => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: typeof result }>();
        vi.mocked(api.put).mockReturnValue(answer.promise);
        const save = renderHook(() => useSetLifecycle('Post'), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = save.result.current.mutateAsync(call);
        });
        act(move);
        client.setQueryData(LIST_KEY, list());
        answer.resolve({ data: result });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData<{ version: string }[]>(LIST_KEY)).toHaveLength(1);
        expect(client.getQueryData<{ version: string }[]>(LIST_KEY)?.[0].version).toBe('v1');
    });
});

describe('saving the tenant mail sender', () => {
    const stored = { tenant: 'acme', apiKeySet: false, fromAddress: 'hello@acme.example' };

    it('shows the stored sender when the session has not moved', async () => {
        const { client, wrapper } = harness();
        vi.mocked(api.put).mockResolvedValue({ data: stored });
        const save = renderHook(() => useSaveTenantEmail(), { wrapper });

        await act(async () => {
            await save.result.current.mutateAsync({ handle: 'acme', fromAddress: stored.fromAddress });
        });

        expect(client.getQueryData(tenantEmailKey('acme'))).toEqual({ kind: 'ready', settings: stored });
    });

    it.each(MOVES)('does not bring the sender back into the cache after $name', async ({ move }) => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: typeof stored }>();
        vi.mocked(api.put).mockReturnValue(answer.promise);
        const save = renderHook(() => useSaveTenantEmail(), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = save.result.current.mutateAsync({ handle: 'acme', fromAddress: stored.fromAddress });
        });
        act(move);
        answer.resolve({ data: stored });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData(tenantEmailKey('acme'))).toBeUndefined();
    });
});

describe('saving the tenant site mode', () => {
    const ENTRY_KEY = ['tenant-edit', 'acme', 'site', 'entry', 'e1'];
    const entry = {
        id: 'e1',
        contentType: 'Site',
        status: 'Published',
        data: { [SITE_MODE_FIELD]: 'live' },
        version: 3,
        etag: '"3"',
    } as never;

    it('shows the mode that was written when the session has not moved', async () => {
        const { client, wrapper } = harness();
        vi.mocked(api.put).mockResolvedValue({ data: { id: 'e1', version: 4 } });
        const save = renderHook(() => useSaveTenantSiteMode(), { wrapper });

        await act(async () => {
            await save.result.current.mutateAsync({ handle: 'acme', entry, mode: 'holding' });
        });

        expect(client.getQueryData<{ version: number; data: Record<string, unknown> }>(ENTRY_KEY)).toMatchObject({
            version: 4,
            data: { [SITE_MODE_FIELD]: 'holding' },
        });
    });

    it.each(MOVES)('does not write the entry back into the cache after $name', async ({ move }) => {
        const { client, wrapper } = harness();
        const answer = deferred<{ data: { id: string; version: number } }>();
        vi.mocked(api.put).mockReturnValue(answer.promise);
        const save = renderHook(() => useSaveTenantSiteMode(), { wrapper });

        let done!: Promise<unknown>;
        act(() => {
            done = save.result.current.mutateAsync({ handle: 'acme', entry, mode: 'holding' });
        });
        act(move);
        answer.resolve({ data: { id: 'e1', version: 4 } });
        await act(async () => {
            await done;
        });

        expect(client.getQueryData(ENTRY_KEY)).toBeUndefined();
    });
});
