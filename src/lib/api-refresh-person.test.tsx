import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import React from 'react';
import { render } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { api, refreshSession, tokenStore, __resetSessionBootstrapForTests } from '@/lib/api';
import QueryProvider from '@/components/query-provider';

/**
 * A refresh that lands a different person's session.
 *
 * The refresh cookie is shared by every tab on the origin. If another tab signs in as someone else,
 * this tab's next refresh returns that person's token for the same tenant. Nothing about the tenant
 * changes, so the tenant checks do not see it, and what is cached was read as the person who left.
 */

const originalAdapter = api.defaults.adapter;

function tokenFor(user: string, nonce: string): string {
    return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ UserId: user, tenant: 'acme', nonce }))}.sig`;
}

const ROSA = tokenFor('rosa', 'old');
const ROSA_AGAIN = tokenFor('rosa', 'new');
const JUAN = tokenFor('juan', 'only');

const REQUESTS_KEY = ['requests'];
const MY_TENANTS_KEY = ['me', 'tenants'];

let sent: string[];
let client: QueryClient;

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
    client = new QueryClient();
    vi.stubGlobal('location', { pathname: '/content', href: 'https://example.com/content' });
    // Only Rosa's first token is refused, so the request that triggers a refresh is the one that 401s.
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        sent.push(String(config.headers?.Authorization));
        const refused = config.headers?.Authorization === `Bearer ${ROSA}`;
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

    it('does not send a request made as one person again under the other', async () => {
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: JUAN }, headers: {} });

        await expect(api.get('/api/content')).rejects.toMatchObject({ response: { status: 401 } });

        expect(sent).toEqual([`Bearer ${ROSA}`]);
        expect(tokenStore.token).toBe(JUAN);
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
