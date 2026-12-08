import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { api, refreshSession, tokenStore, __resetSessionBootstrapForTests } from '@/lib/api';

/**
 * A refresh that starts under one tenant and finishes after a switch. The answer is for the tenant
 * it started under, so it must not replace the token the tab holds now, and a refusal of it must not
 * sign the tab out of the tenant it moved to.
 */

const originalAdapter = api.defaults.adapter;

function tokenFor(tenant: string, nonce: string): string {
    return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ sub: 'u1', tenant, nonce }))}.sig`;
}

const ACME_OLD = tokenFor('acme', 'old');
const ACME_NEW = tokenFor('acme', 'new');
const GLOBEX = tokenFor('globex', 'only');
const GLOBEX_NEW = tokenFor('globex', 'new');
/** A token from before tenants: no `tenant` claim at all. */
const LEGACY = `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ sub: 'u1' }))}.sig`;

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

let location: { pathname: string; href: string };

beforeEach(() => {
    __resetSessionBootstrapForTests();
    tokenStore.set(ACME_OLD);
    location = { pathname: '/content', href: 'https://example.com/content' };
    vi.stubGlobal('location', location);
    // Only the two expired tokens are refused, so the request that triggers a refresh is the one that 401s.
    api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const refused = [ACME_OLD, GLOBEX].some((token) => config.headers?.Authorization === `Bearer ${token}`);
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

describe('a refresh that outlives a tenant switch', () => {
    it('does not write the old tenant token back, and fails the request instead of retrying it', async () => {
        const refresh = deferred<{ data: { token: string }; headers: object }>();
        vi.spyOn(axios, 'post').mockReturnValue(refresh.promise);

        const request = api.get('/api/content');
        const failed = expect(request).rejects.toMatchObject({ response: { status: 401 } });
        await vi.waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));

        tokenStore.set(GLOBEX);
        refresh.resolve({ data: { token: ACME_NEW }, headers: {} });
        await failed;

        expect(tokenStore.token).toBe(GLOBEX);
        expect(location.href).toBe('https://example.com/content');
    });

    it('keeps the new tenant session when the old tenant refresh is refused', async () => {
        const refresh = deferred<never>();
        vi.spyOn(axios, 'post').mockReturnValue(refresh.promise);

        const request = api.get('/api/content');
        const failed = expect(request).rejects.toMatchObject({ response: { status: 401 } });
        await vi.waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));

        tokenStore.set(GLOBEX);
        refresh.reject(new Error('refresh refused'));
        await failed;

        expect(tokenStore.token).toBe(GLOBEX);
        expect(location.href).toBe('https://example.com/content');
    });

    it('still stores the new token and retries when the tenant did not change', async () => {
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ACME_NEW }, headers: {} });

        const response = await api.get('/api/content');

        expect(response.status).toBe(200);
        expect(tokenStore.token).toBe(ACME_NEW);
    });
});

describe('a request of the new tenant that meets the old tenant refresh', () => {
    it('gets a refresh of its own and is retried once, while the old tenant request still fails', async () => {
        const old = deferred<{ data: { token: string }; headers: object }>();
        const post = vi
            .spyOn(axios, 'post')
            .mockReturnValueOnce(old.promise)
            .mockResolvedValueOnce({ data: { token: GLOBEX_NEW }, headers: {} });

        const oldRequest = api.get('/api/content');
        const oldFailed = expect(oldRequest).rejects.toMatchObject({ response: { status: 401 } });
        await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));

        tokenStore.set(GLOBEX);
        const newRequest = api.get('/api/other');
        // Let its 401 arrive and join the refresh that is still out.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(post).toHaveBeenCalledTimes(1);

        old.resolve({ data: { token: ACME_NEW }, headers: {} });
        await oldFailed;
        const response = await newRequest;

        expect(response.status).toBe(200);
        expect(post).toHaveBeenCalledTimes(2);
        expect(post.mock.calls[1][2]).toMatchObject({ headers: { 'X-Tenant': 'globex' } });
        expect(tokenStore.token).toBe(GLOBEX_NEW);
    });
});

describe('a refresh that outlives a sign-out', () => {
    it('drops the answer and still sends the browser to the login page', async () => {
        const refresh = deferred<{ data: { token: string }; headers: object }>();
        vi.spyOn(axios, 'post').mockReturnValue(refresh.promise);

        const request = api.get('/api/content');
        const failed = expect(request).rejects.toMatchObject({ response: { status: 401 } });
        await vi.waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));

        tokenStore.clear();
        refresh.resolve({ data: { token: ACME_NEW }, headers: {} });
        await failed;

        expect(tokenStore.token).toBeNull();
        expect(location.href).toBe('/login');
    });
});

describe('a refresh that starts without a tenant to carry', () => {
    it('stores the answer when there is no token at all, as after a reload', async () => {
        tokenStore.clear();
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ACME_NEW }, headers: {} });

        expect(await refreshSession()).toBe(ACME_NEW);

        expect(tokenStore.token).toBe(ACME_NEW);
        expect(vi.mocked(axios.post).mock.calls[0][2]).toMatchObject({ headers: undefined });
    });

    it('stores the answer when the token held has no tenant claim', async () => {
        tokenStore.set(LEGACY);
        vi.spyOn(axios, 'post').mockResolvedValue({ data: { token: ACME_NEW }, headers: {} });

        expect(await refreshSession()).toBe(ACME_NEW);

        expect(tokenStore.token).toBe(ACME_NEW);
        expect(vi.mocked(axios.post).mock.calls[0][2]).toMatchObject({ headers: undefined });
    });
});
