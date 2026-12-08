import axios from 'axios';
import { z } from 'zod';
import { CONTRACT_HEADER, recordContractVersion } from './api-contract';

export function getApiUrl(): string {
    return (
        // Written by entrypoint.sh at container start, so a deployment can be repointed without a
        // rebuild. Empty in the repository: a value committed here outranks the environment
        // variable everything else documents.
        (typeof window !== 'undefined' && window._env_?.NEXT_PUBLIC_API_URL) ||
        process.env.NEXT_PUBLIC_API_URL ||
        // The port the quickstart publishes the API on. It was 5005 everywhere except here.
        'http://localhost:5005'
    );
}

const TOKEN_KEY = 'barako_token';
const REFRESH_KEY = 'barako_refresh';

/**
 * The access token, in memory only.
 *
 * Both tokens used to live in localStorage, which any script on the origin can read. The access
 * token is a 15 minute credential and has to be readable, because it is sent as a bearer. The
 * refresh token was the real loss: seven days, renewable, and rotation does not help an attacker who
 * simply keeps refreshing. One XSS, or one compromised dependency in this build, was a week of
 * account takeover.
 *
 * So the refresh token is now an httpOnly cookie the server sets and this code never sees, and the
 * access token is a module variable rather than storage. A reload has no token and silently refreshes
 * to get one, which the cookie makes possible without anything being persisted here.
 *
 * The cost is honest and small: a second tab starts without a token and refreshes once, and closing
 * every tab ends the in-memory half. The refresh cookie is what carries the session, not this.
 */
let accessToken: string | null = null;

export const tokenStore = {
    get token() {
        return accessToken;
    },
    set(token: string) {
        accessToken = token;
        notifyAuthChange();
    },
    clear() {
        accessToken = null;
        // Left over from the versions that persisted tokens. Removing them means an upgrade does not
        // leave a week-long refresh token sitting in storage for a later XSS to find.
        if (typeof window !== 'undefined') {
            localStorage.removeItem(TOKEN_KEY);
            localStorage.removeItem(REFRESH_KEY);
        }
        notifyAuthChange();
    },
};

/**
 * Set from the moment sign-out starts until the next sign-in.
 *
 * The refresh cookie outlives the access token, and when the server did not revoke it, every
 * automatic refresh would quietly sign the tab back in: a query refetching after the cache is
 * dropped gets a 401, and the 401 handler trades the cookie for a new session. While this is set,
 * nothing refreshes on its own. Sign-out's own explicit refresh still goes through.
 */
let signedOut = false;

export function beginSignOut() {
    signedOut = true;
}

/** Undoes beginSignOut, for a sign-out that did not happen (the server refused the call). */
export function cancelSignOut() {
    signedOut = false;
}

/** Stores the token from a sign-in and lets automatic refreshes run again. */
export function startSession(token: string) {
    signedOut = false;
    tokenStore.set(token);
}

const AUTH_EVENT = 'barako-auth-change';

function notifyAuthChange() {
    window.dispatchEvent(new Event(AUTH_EVENT));
}

// Subscribe/read pair for useSyncExternalStore; 'storage' covers other tabs.
export function subscribeToAuth(callback: () => void) {
    window.addEventListener(AUTH_EVENT, callback);
    window.addEventListener('storage', callback);
    return () => {
        window.removeEventListener(AUTH_EVENT, callback);
        window.removeEventListener('storage', callback);
    };
}

export const api = axios.create({
    headers: {
        'Content-Type': 'application/json',
    },
});

/** The tenant a token was minted for, read from its `tenant` claim (null for a legacy/global token). */
export function tenantOfToken(token: string | null): string | null {
    if (!token) return null;
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        return typeof payload.tenant === 'string' ? payload.tenant : null;
    } catch {
        return null;
    }
}

/** The person a token was minted for, read from its `UserId` claim (null when it carries none). */
export function personOfToken(token: string | null): string | null {
    if (!token) return null;
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        return typeof payload.UserId === 'string' ? payload.UserId : null;
    } catch {
        return null;
    }
}

/**
 * Who this tab is signed in as: the tenant and the person its token names, or null with no token.
 *
 * Two reads are equal for as long as it is the same session, token refreshes included. A tenant
 * switch, a sign-out and another person's session all change it, so a piece of work that read it
 * when it started can ask whether its answer still belongs here.
 */
export function sessionScope(): string | null {
    return scopeOfToken(tokenStore.token);
}

/** The scope a token names, in the form `sessionScope` reads from the store. */
function scopeOfToken(token: string | null): string | null {
    if (!token) return null;
    return JSON.stringify([tenantOfToken(token), personOfToken(token)]);
}

/**
 * Whether a refreshed token carries on the session a request was sent with. A token from before
 * tenants names no tenant, and its refresh may name one, so a missing tenant on the sent token is
 * not a mismatch.
 */
function continuesSession(sent: string, refreshed: string): boolean {
    const sentTenant = tenantOfToken(sent);
    return personOfToken(sent) === personOfToken(refreshed) && (sentTenant === null || sentTenant === tenantOfToken(refreshed));
}

const personChangeListeners = new Set<() => void>();

/**
 * Calls `listener` when a refresh stores a session for a different person than the one it replaced.
 * The refresh cookie is shared by every tab on the origin, so another tab signing in as someone else
 * is what this tab's next refresh picks up. Returns the unsubscribe.
 */
export function onSessionPersonChange(listener: () => void): () => void {
    personChangeListeners.add(listener);
    return () => {
        personChangeListeners.delete(listener);
    };
}

api.interceptors.request.use((config) => {
    config.baseURL = getApiUrl();
    // The refresh cookie is httpOnly and scoped to /api/auth/refresh, so it only rides along there,
    // but the flag has to be on for the browser to send it at all.
    config.withCredentials = true;
    // The JSON default above would make axios serialise a FormData body to JSON, and the file in it
    // would be lost. With no content type, axios leaves the form alone and the browser sets
    // multipart/form-data with its boundary.
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
        config.headers.delete('Content-Type');
    }
    const token = tokenStore.token;
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
        // Multi-tenant deployments scope data by the X-Tenant header. Derive it from the token's own
        // tenant claim so the header always matches what the token was minted for — the API's
        // tenant-access guard rejects a mismatch. Switching tenants swaps the token (see useSwitchTenant),
        // which automatically changes this header too.
        const tenant = tenantOfToken(token);
        if (tenant) {
            config.headers['X-Tenant'] = tenant;
        }
    }
    return config;
});

// Access tokens expire after 15 minutes; the backend rotates refresh tokens
// (7-day expiry, single use). On 401 we refresh once — single-flight so
// concurrent 401s share one refresh call and don't trip reuse detection.
let refreshPromise: Promise<string | null> | null = null;

/** True when the token in the store no longer names `tenant`, the tenant a refresh started under. */
function sessionMoved(tenant: string | null): boolean {
    return tenantOfToken(tokenStore.token) !== tenant;
}

/** The bearer token a request was sent with. */
function bearerOf(config: { headers?: { Authorization?: unknown } }): string | null {
    const header = config.headers?.Authorization;
    return typeof header === 'string' ? header.replace(/^Bearer /, '') : null;
}

/** The tenant of the bearer token a request was sent with. */
function tenantOfBearer(config: { headers?: { Authorization?: unknown } }): string | null {
    return tenantOfToken(bearerOf(config));
}

async function refreshAccessToken(): Promise<string | null> {
    // Carry the current tenant into the refresh: the API mints the new token for the tenant in
    // X-Tenant, so without it a refreshed token would silently revert to the default tenant and
    // lose the club the user switched into.
    const tenant = tenantOfToken(tokenStore.token);
    let storedToken: string | null = null;
    let personChanged = false;
    try {
        // No body and withCredentials, so the httpOnly cookie carries the refresh token. This code
        // cannot read it, which is the entire point: an XSS arriving after sign-in has nothing to
        // steal. The response still contains a refresh token for non-browser callers, and it is
        // deliberately not stored.
        const response = await axios.post(
            `${getApiUrl()}/api/auth/refresh`,
            {},
            { withCredentials: true, headers: tenant ? { 'X-Tenant': tenant } : undefined },
        );
        // This call goes through raw axios rather than the instance, deliberately, so it cannot
        // recurse through the 401 handler below. That also means it misses the interceptor that
        // records the contract version, and it is often the very first request a page makes.
        recordContractVersion(response.headers?.[CONTRACT_HEADER]);
        // The answer is for the tenant this refresh started under. If a switch or a sign-out has
        // changed the token since, storing it would put the old tenant's token back under the new
        // tenant's cache.
        if (sessionMoved(tenant)) return null;
        const previous = tokenStore.token;
        const refreshed = response.data.token as string;
        tokenStore.set(refreshed);
        // The cookie is shared across tabs, so this can be somebody else's session, and what is
        // cached was read as the person who left.
        personChanged = Boolean(previous) && personOfToken(previous) !== personOfToken(refreshed);
        storedToken = refreshed;
    } catch (error) {
        if (axios.isAxiosError(error) && error.response) {
            recordContractVersion(error.response.headers?.[CONTRACT_HEADER]);
        }
        // A refusal for the old tenant says nothing about the session the tab holds now.
        if (sessionMoved(tenant)) return null;
        tokenStore.clear();
        return null;
    }
    // After the try, so a listener that throws is not read as a refused refresh and does not sign the
    // tab out of a session that was just renewed.
    if (personChanged) {
        for (const listener of personChangeListeners) {
            try {
                listener();
            } catch (error) {
                console.error('A session change listener failed.', error);
            }
        }
    }
    return storedToken;
}

/**
 * Trades the refresh cookie for a new access token, or null when the session is gone.
 *
 * Single flight: every caller that asks while a refresh is running gets the same answer. The server
 * rotates refresh tokens and treats a second use of one as theft, so two refreshes racing would sign
 * the user out everywhere.
 */
export function refreshSession(): Promise<string | null> {
    refreshPromise ??= refreshAccessToken().finally(() => {
        refreshPromise = null;
    });
    return refreshPromise;
}

/**
 * True when the token's `exp` has passed, or passes within the next few seconds. A token with no
 * readable `exp` counts as live, and the server has the final word on it.
 */
export function accessTokenExpired(token: string, skewSeconds = 10): boolean {
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        return typeof payload.exp === 'number' && payload.exp <= Date.now() / 1000 + skewSeconds;
    } catch {
        return false;
    }
}

/**
 * One silent refresh on first load, so a reload is not a sign-out.
 *
 * The access token lives in memory, so every page load starts with none. The refresh cookie is what
 * carries the session across that gap, and this is where it gets used: without it the app would
 * decide you are signed out the moment you press reload, which is a regression dressed up as a
 * security improvement.
 *
 * Runs once per page load and is shared, so ten components mounting at once produce one request
 * rather than ten, and a failure is a normal signed-out state rather than an error.
 */
let bootstrapPromise: Promise<void> | null = null;

export function ensureSession(): Promise<void> {
    if (typeof window === 'undefined') return Promise.resolve();

    bootstrapPromise ??= (async () => {
        if (accessToken || signedOut) return;
        await refreshSession();
    })();

    return bootstrapPromise;
}

/** Test hook: forget the one-shot bootstrap so a spec can drive it again. */
export function __resetSessionBootstrapForTests() {
    bootstrapPromise = null;
    signedOut = false;
}

declare module 'axios' {
    interface AxiosRequestConfig {
        /** A 401 on this request is passed on as is: no session refresh and no redirect to sign-in. */
        skipAuthRefresh?: boolean;
    }
}

// Every response, success or failure, carries the API's contract version, so this is where the
// console learns whether it fits the server it is pointed at. Reading it here rather than from one
// call at startup is what makes a rolling upgrade visible: the API can change under a live session
// and the next response says so.
//
// Recorded before anything else happens to the response, including the 401 refresh path below, so
// an API too old to speak this console's contract is noticed even when every call is failing.
api.interceptors.response.use(
    (response) => {
        recordContractVersion(response.headers?.[CONTRACT_HEADER]);
        return response;
    },
    async (error) => {
        if (error.response) recordContractVersion(error.response.headers?.[CONTRACT_HEADER]);
        const original = error.config;
        if (
            error.response?.status === 401 &&
            !original?.skipAuthRefresh &&
            typeof window !== 'undefined' &&
            !signedOut &&
            !original._retried &&
            !original.url?.includes('/api/auth/')
        ) {
            original._retried = true;
            let token = await refreshSession();
            // A refresh dropped because the tenant changed under it leaves a live session in the
            // store. If this request was sent under the tenant held now, the refresh it joined was
            // for another one and said nothing about its token, so it gets one of its own.
            if (!token && tokenStore.token && tenantOfBearer(original) === tenantOfToken(tokenStore.token)) {
                token = await refreshSession();
            }
            // The request was sent as one tenant and person and the refresh came back as another
            // (a switch finished while it was in flight, or another tab signed someone else in).
            // Sending it again under the new bearer would carry out an action meant for one session
            // in the other.
            const sentAs = bearerOf(original);
            if (token && sentAs && !continuesSession(sentAs, token)) {
                return Promise.reject(error);
            }
            if (token) {
                original.headers.Authorization = `Bearer ${token}`;
                return api(original);
            }
            // Still holding a session: not a sign-out, so the request fails and the page stays.
            if (tokenStore.token) return Promise.reject(error);
            const login = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/login`;
            if (!window.location.pathname.startsWith(login)) {
                window.location.href = login;
            }
        }
        return Promise.reject(error);
    }
);

// Every collection endpoint returns this envelope. The one deliberate exception is
// /api/public/{type}/search, which echoes a query rather than paging a set; see
// PublicSearchResponse for why.
//
// This comment used to name four endpoints and was wrong about one of them: /api/schemas returned
// a bare array. It is the thing a contributor reads to learn the convention, so it has to be true.
export interface Paginated<T> {
    items: T[];
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

/**
 * The envelope as a schema, for a read that parses at the boundary. Every member is required: the
 * API always sends all seven, so one going missing is the change this exists to notice.
 */
export function paginatedSchema<T extends z.ZodType>(item: T) {
    return z.object({
        items: z.array(item),
        page: z.number(),
        pageSize: z.number(),
        totalItems: z.number(),
        totalPages: z.number(),
        hasNextPage: z.boolean(),
        hasPreviousPage: z.boolean(),
    });
}

/**
 * A response that arrived but is not the shape this console reads.
 *
 * Thrown rather than tolerated. The History panel once read `versions` from a response that had
 * returned `items` for months and rendered "no versions" the whole time, and every mocked spec
 * agreed with it. A query that throws this lands in its error state, which says something is wrong
 * instead of showing an empty list that looks like data.
 */
export class ResponseShapeError extends Error {
    readonly endpoint: string;
    readonly issues: readonly { path: string; message: string }[];

    constructor(endpoint: string, error: z.ZodError) {
        const issues = error.issues.map((issue) => ({
            path: issue.path.map(String).join('.') || '(root)',
            message: issue.message,
        }));
        super(`${endpoint} answered in a shape this console does not read: ${issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
        this.name = 'ResponseShapeError';
        this.endpoint = endpoint;
        this.issues = issues;
    }
}

export function isResponseShapeError(error: unknown): error is ResponseShapeError {
    return error instanceof ResponseShapeError;
}

/**
 * Checks a response body against its schema and hands back the parsed value, or throws
 * ResponseShapeError. The message names paths and reasons only, never values, so a body carrying a
 * token or a masked field cannot end up in a log through here.
 */
export function parseResponse<S extends z.ZodType>(schema: S, data: unknown, endpoint: string): z.output<S> {
    const result = schema.safeParse(data);
    if (result.success) return result.data;
    const error = new ResponseShapeError(endpoint, result.error);
    console.error(error.message);
    throw error;
}

export interface PageParams {
    page?: number;
    pageSize?: number;
    // sortBy is gone in 4.0. The server accepted it everywhere and honoured it nowhere.
    sortOrder?: 'asc' | 'desc';
}

/**
 * A write the server refused because the thing being written has moved on since it was read.
 *
 * The API answers 412 for both of its concurrency checks: a stale `version` echoed in the body, and
 * a stale `If-Match`. The caller has to be able to tell that apart from every other failure, because
 * it is the one where the editor's own text is still worth something.
 */
export function isConflict(error: unknown): boolean {
    return axios.isAxiosError(error) && error.response?.status === 412;
}

/**
 * A read the server answered, saying the thing is not there.
 *
 * Worth a helper because the alternative is conflating it with every other way a read can fail. A
 * 404 means the id is wrong or the entry is gone, which is a fact about the data and something the
 * person can act on. A timeout, a CORS refusal, a 500 or a dropped connection mean nothing at all
 * about the id, and telling someone their reference is broken because the network blinked sends them
 * off to fix data that was always fine.
 */
export function isNotFound(error: unknown): boolean {
    return axios.isAxiosError(error) && error.response?.status === 404;
}

/**
 * A read the server refused, saying this caller may not have it.
 *
 * Distinct from a 404 on purpose. A 403 says the thing exists and is not yours; a 404 says it is
 * not there. A caller that conflates them reports a missing feature to someone who is only missing
 * a role.
 */
export function isForbidden(error: unknown): boolean {
    return axios.isAxiosError(error) && error.response?.status === 403;
}

/**
 * How long a 429 says to wait, in words, or null when it does not say.
 *
 * barakoCMS sends no `Retry-After` today (BaryoDev/barakoCMS#563), so this is null against every
 * release so far and the plain message stands alone. A cross-origin console also needs the API to
 * expose the header through CORS before the browser lets this read it.
 */
export function retryAfterText(value: unknown, now: Date = new Date()): string | null {
    if (typeof value !== 'string' || value.trim() === '') return null;
    const trimmed = value.trim();
    let seconds: number;
    if (/^\d+$/.test(trimmed)) {
        seconds = Number(trimmed);
    } else {
        const at = Date.parse(trimmed);
        if (Number.isNaN(at)) return null;
        seconds = Math.ceil((at - now.getTime()) / 1000);
    }
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
    const minutes = Math.ceil(seconds / 60);
    return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/**
 * Each error a refused write names, in the order the server sent them, or empty when it names
 * none. `apiErrorMessage` joins these with a comma; a screen that shows each one on its own line
 * reads them here.
 */
export function apiErrorList(error: unknown): string[] {
    if (!axios.isAxiosError(error)) return [];
    const errs = error.response?.data?.errors;
    if (Array.isArray(errs)) {
        return errs
            .map((e) => (typeof e === 'string' ? e : (e?.reason ?? e?.message ?? '')))
            .filter((e): e is string => typeof e === 'string' && e !== '');
    }
    if (errs && typeof errs === 'object') return Object.values(errs).flat().filter((e): e is string => typeof e === 'string' && e !== '');
    return [];
}

export function apiErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
    if (axios.isAxiosError(error) && error.response?.status === 429) {
        const data = error.response.data;
        const said =
            typeof data === 'string' && data.trim()
                ? data.trim()
                : typeof data?.message === 'string' && data.message
                  ? data.message
                  : null;
        const wait = retryAfterText(error.response.headers?.['retry-after']);
        if (wait) return `${said ?? 'Too many requests.'} Try again in ${wait}.`;
        return said ?? 'Too many requests. Wait a moment and try again.';
    }
    if (axios.isAxiosError(error)) {
        const data = error.response?.data;
        if (typeof data === 'string' && data) return data;
        if (data?.message) return data.message;
        if (data?.errors) {
            const errs = data.errors;
            // ProblemDetails entries from FastEndpoints carry `reason`, not `message`. Reading
            // `message` first left `?? e` falling back to the object, so every validation failure
            // rendered as "[object Object]", including "Invalid credentials" on the login page.
            if (Array.isArray(errs)) {
                return errs
                    .map((e) => (typeof e === 'string' ? e : (e?.reason ?? e?.message ?? '')))
                    .filter(Boolean)
                    .join(', ') || fallback;
            }
            if (typeof errs === 'object') return Object.values(errs).flat().join(', ');
        }
        if (error.response?.status === 401) return 'Your session has expired. Sign in again.';
        if (error.response?.status === 403) return 'You do not have permission to do that.';
        if (error.response?.status === 412) return 'This item changed while you were editing. Reload and try again.';
        if (error.response?.status === 429) return 'Too many requests. Wait a moment and try again.';
    }
    return fallback;
}
