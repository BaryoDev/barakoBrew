import { afterEach, describe, expect, it } from 'vitest';
import type { InternalAxiosRequestConfig } from 'axios';
import { api, tokenStore } from './api';

const tokenFor = (tenant: string) => `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ sub: 'u1', tenant }))}.sig`;

/** Answers without a network and hands back the headers the interceptor left on the request. */
async function sentHeaders(config: { forTenant?: string } = {}) {
    let sent: InternalAxiosRequestConfig | undefined;
    await api.get('/api/anything', {
        ...config,
        adapter: async (request) => {
            sent = request;
            return { data: {}, status: 200, statusText: 'OK', headers: {}, config: request };
        },
    });
    return sent!.headers;
}

afterEach(() => tokenStore.clear());

describe('the tenant a request names', () => {
    it('is the tenant of the session token when the call names none', async () => {
        tokenStore.set(tokenFor('acme'));
        expect((await sentHeaders()).get('X-Tenant')).toBe('acme');
    });

    it('is the tenant the call names, in place of the session tenant, with the session token still sent', async () => {
        const token = tokenFor('acme');
        tokenStore.set(token);

        const headers = await sentHeaders({ forTenant: 'globex' });

        expect(headers.get('X-Tenant')).toBe('globex');
        expect(headers.get('Authorization')).toBe(`Bearer ${token}`);
        // The session itself did not move.
        expect(tokenStore.token).toBe(token);
    });

    it('does not carry over to the next call', async () => {
        tokenStore.set(tokenFor('acme'));
        await sentHeaders({ forTenant: 'globex' });
        expect((await sentHeaders()).get('X-Tenant')).toBe('acme');
    });
});
