import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { api, onSessionPersonChange, refreshSession, tokenStore, __resetSessionBootstrapForTests } from '@/lib/api';
import QueryProvider from '@/components/query-provider';

/**
 * A refresh that lands a different person's session.
 *
 * The refresh cookie is shared by every tab on the origin. If another tab signs in as someone else,
 * this tab's next refresh returns that person's token for the same tenant. Nothing about the tenant
 * changes, so the tenant checks do not see it, and what is cached was read as the person who left.
 */

const originalAdapter = api.defaults.adapter;

function tokenFor(user: string, nonce: string, tenant = 'acme'): string {
    return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ UserId: user, tenant, nonce }))}.sig`;
}

const ROSA = tokenFor('rosa', 'old');
const ROSA_AGAIN = tokenFor('rosa', 'new');
const JUAN = tokenFor('juan', 'only');
const ROSA_GLOBEX_OLD = tokenFor('rosa', 'old', 'globex');
const ROSA_GLOBEX_NEW = tokenFor('rosa', 'new', 'globex');

const REQUESTS_KEY = ['requests'];
const MY_TENANTS_KEY = ['me', 'tenants'];

let sent: string[];
let client: QueryClient;
/** Held back so a test can move the session between a request going out and its 401 coming back. */
let gate: Promise<void> | null;

/** A mounted read, so the cache entry has an observer and is reset rather than removed. */
function Requests() {
    const requests = useQuery({
        queryKey: REQUESTS_KEY,
        queryFn: async () => (await api.get<string>('/api/requests')).data,
    });
    return <p>{`Requests: ${requests.data ?? 'none'}`}</p>;
}

/** The person a bearer token names, so the stubbed API answers as that person would. */
function personOfBearer(header: unknown): string {
    const token = String(header).replace(/^Bearer /, '');
    return JSON.parse(atob(token.split('.')[1])).UserId;
}

function mountProvider() {
    render(
        <QueryProvider client={client}>
            <p>shell</p>
        </QueryProvider>,
    );
}

function seedCache() {
    client.setQueryData(REQUESTS_KEY, [{ name: 'Rosa request' }]);
    client.setQueryData(MY_TENANTS_KEY, [{ slug: 'acme', name: 'Acme' }]);
}

beforeEach(() => {
    __resetSessionBootstrapForTests();
    tokenStore.set(ROSA);
    sent = [];
    gate = null;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.stubGlobal('location', { pathname: '/content', href: 'https://example.com/content' });
    // Only Rosa's first token is refused, so the request that triggers a refresh is the one that 401s.
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        sent.push(String(config.headers?.Authorization));
        if (config.url === '/api/requests') {
            return { status: 200, statusText: '', headers: {}, config, data: `${personOfBearer(config.headers?.Authorization)} request` };
        }
        const refused = [ROSA, ROSA_GLOBEX_OLD].some((token) => config.headers?.Authorization === `Bearer ${token}`);
        if (refused && gate) await gate;
        const response = { status: refused ? 401 : 200, statusText: '', headers: {}, config, data: { ok: true } };
        if (!refused) return response;
        throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, response);
    };
});

afterEach(() => {
    api.defaults.adapter = originalAdapter;
    tokenStore.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('a refresh that returns another person', () => {
    it('empties the whole cache, including what belongs to the person, as sign-out does', async () => {
        mountProvider();
        seedCache();
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: JUAN }, headers: {} });

        await refreshSession();

        expect(tokenStore.token).toBe(JUAN);
        expect(client.getQueryData(REQUESTS_KEY)).toBeUndefined();
        expect(client.getQueryData(MY_TENANTS_KEY)).toBeUndefined();
    });

    it('puts a mounted read back to loading and reads it again as the new person', async () => {
        render(
            <QueryProvider client={client}>
                <Requests />
            </QueryProvider>,
        );
        expect(await screen.findByText('Requests: rosa request')).toBeTruthy();
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: JUAN }, headers: {} });

        await refreshSession();

        expect(await screen.findByText('Requests: juan request')).toBeTruthy();
        expect(sent.filter((bearer) => bearer === `Bearer ${JUAN}`)).toHaveLength(1);
    });

    it('does not fail the refresh, or sign the tab out, when a listener throws', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const later = vi.fn();
        const stops = [
            onSessionPersonChange(() => {
                throw new Error('listener failed');
            }),
            onSessionPersonChange(later),
        ];
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: JUAN }, headers: {} });

        try {
            expect(await refreshSession()).toBe(JUAN);
            expect(tokenStore.token).toBe(JUAN);
            expect(later).toHaveBeenCalledTimes(1);
            expect(errors).toHaveBeenCalled();
        } finally {
            stops.forEach((stop) => stop());
        }
    });

    it('does not send a request made as one person again under the other', async () => {
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: JUAN }, headers: {} });

        await expect(api.get('/api/content')).rejects.toMatchObject({ response: { status: 401 } });

        expect(sent).toEqual([`Bearer ${ROSA}`]);
        expect(tokenStore.token).toBe(JUAN);
    });
});

describe('a refresh that returns the same person in another tenant', () => {
    it('does not send a request made in the first tenant again under the second', async () => {
        let release!: () => void;
        gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ROSA_GLOBEX_NEW }, headers: {} });

        const request = api.get('/api/content');
        const failed = expect(request).rejects.toMatchObject({ response: { status: 401 } });
        await vi.waitFor(() => expect(sent).toEqual([`Bearer ${ROSA}`]));

        // The switch to the other tenant completes before the first tenant's 401 comes back.
        tokenStore.set(ROSA_GLOBEX_OLD);
        release();
        await failed;

        expect(sent).toEqual([`Bearer ${ROSA}`]);
        expect(tokenStore.token).toBe(ROSA_GLOBEX_NEW);
    });
});

describe('a refresh that returns the same person', () => {
    it('leaves the cache as it was', async () => {
        mountProvider();
        seedCache();
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ROSA_AGAIN }, headers: {} });

        await refreshSession();

        expect(tokenStore.token).toBe(ROSA_AGAIN);
        expect(client.getQueryData(REQUESTS_KEY)).toEqual([{ name: 'Rosa request' }]);
        expect(client.getQueryData(MY_TENANTS_KEY)).toEqual([{ slug: 'acme', name: 'Acme' }]);
    });

    it('sends the failed request again with the new token', async () => {
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ROSA_AGAIN }, headers: {} });

        const response = await api.get('/api/content');

        expect(response.status).toBe(200);
        expect(sent).toEqual([`Bearer ${ROSA}`, `Bearer ${ROSA_AGAIN}`]);
    });
});
