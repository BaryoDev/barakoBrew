import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

vi.mock('@/hooks/use-auth', () => ({
    useAuth: () => ({
        user: { userId: 'me', username: 'me', roles: ['SuperAdmin'] },
        isAuthenticated: true,
        isLoading: false,
        logout: vi.fn(),
        requireAuth: vi.fn(),
    }),
}));

globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

const { api, tokenStore, tenantOfToken } = await import('@/lib/api');
const { __resetContractForTests, recordContractVersion } = await import('@/lib/api-contract');
const { toast } = await import('sonner');
const { default: QueryProvider } = await import('@/components/query-provider');
const { default: TenantsPage } = await import('./page');

const page = <T,>(items: T[], totalItems = items.length) => ({
    data: { items, page: 1, pageSize: 20, totalItems, totalPages: 1, hasNextPage: false },
});

/** An error as axios raises it, which is what `isNotFound`, `isForbidden` and the message helpers read. */
const refusal = (status: number, data: unknown = {}) =>
    Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status, data, headers: {} } });

const tokenFor = (tenant: string) => `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ sub: 'u1', tenant }))}.sig`;

const NORTH = {
    id: 't-1',
    slug: 'north',
    name: 'North club',
    domains: ['north.example'],
    domainStates: [{ domain: 'north.example', status: 'Verified' }],
    status: 'Active',
    isActive: true,
    signUp: 'InviteOnly',
    memberCount: 12,
    siteMode: 'Live',
};
const SOUTH = { ...NORTH, id: 't-2', slug: 'south', name: 'South club', domains: ['south.example'], domainStates: [], siteMode: 'Private' };
const DEFAULT_TENANT = { ...NORTH, id: 't-0', slug: 'default', name: 'Default site', domains: ['default.example'], domainStates: [] };

const SITE_TYPE = {
    name: 'site',
    displayName: 'Site',
    isSingleton: true,
    fields: [
        {
            name: 'Mode',
            displayName: 'Mode',
            type: 'choice',
            isRequired: false,
            options: ['Live', 'Holding', 'Private'].map((value) => ({ value, label: value })),
        },
    ],
};

function entry(id: string, mode: string, status = 'Published') {
    return {
        id,
        contentType: 'site',
        data: { Name: 'Site', Mode: mode },
        status,
        sensitivity: 'Public',
        version: 3,
        createdAt: '2026-09-01T00:00:00Z',
        updatedAt: '2026-09-01T00:00:00Z',
    };
}

const SENDER = (tenant: string, fromAddress: string) => ({ tenant, apiKeySet: true, fromAddress });
const SITE_MODE = (tenant: string, mode: string | null, extra: Record<string, unknown> = {}) => ({
    tenant,
    entryId: mode === null ? null : `e-${tenant}`,
    mode,
    multiplePublished: false,
    version: 0,
    ...extra,
});

let tenants: unknown[] = [NORTH];
/** Per-test answers for one route, keyed by url. */
let answer: Record<string, () => unknown> = {};

const HOST_DEFAULT = /No override, the host default applies\./;
const ELSEWHERE_SITE = 'Only a session in this tenant can change the site mode. Switch to this tenant first.';
const ELSEWHERE_MAIL = 'Only a session in this tenant can change the mail sender. Switch to this tenant first.';
const SERVER_ROUTES = ['/api/content-types', '/api/contents', '/api/contents/e-north', '/api/tenant-settings/email'];

beforeEach(() => {
    tenants = [NORTH];
    answer = {};
    // The session is in north. A test about another tenant opens a different row.
    tokenStore.set(tokenFor('north'));
    __resetContractForTests();
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.get).mockImplementation((async (url: string) => {
        // The API reads the tenant from the session, so the answers do too.
        const tenant = tenantOfToken(tokenStore.token) ?? '';
        if (answer[url]) return answer[url]();
        if (url === '/api/tenants') return page(tenants);
        // The by-handle routes name the tenant in the path, and answer for it whoever the session is.
        const byHandle = /^\/api\/tenants\/([^/]+)\/(email|site-mode)$/.exec(url);
        if (byHandle?.[2] === 'email') return { data: SENDER(byHandle[1], `hello@${byHandle[1]}.example`) };
        if (byHandle?.[2] === 'site-mode') {
            return { data: SITE_MODE(byHandle[1], byHandle[1] === 'south' ? 'Live' : 'Holding'), headers: { etag: '"v9"' } };
        }
        if (url === '/api/tenants/members') return page([]);
        if (url === '/api/tenants/members/roles') return page([]);
        if (url === '/api/me') throw refusal(404);
        if (url === '/api/tenant-settings/email') return { data: SENDER(tenant, `hello@${tenant}.example`) };
        if (url === '/api/content-types') return page([SITE_TYPE]);
        if (url === '/api/contents') return page([entry(`e-${tenant}`, 'Live')]);
        if (url.startsWith('/api/contents/e-')) {
            const id = url.slice('/api/contents/'.length);
            return { data: entry(id, id === 'e-south' ? 'Private' : 'Live'), headers: { etag: '"v3"' } };
        }
        throw new Error(`unexpected GET ${url}`);
    }) as typeof api.get);
    vi.mocked(api.put).mockImplementation((async (url: string, body: Record<string, unknown>) => {
        const byHandle = /^\/api\/tenants\/([^/]+)\/(email|site-mode)$/.exec(url);
        if (byHandle?.[2] === 'email') return { data: { tenant: byHandle[1], apiKeySet: true, ...body } };
        if (byHandle?.[2] === 'site-mode') {
            return { data: SITE_MODE(byHandle[1], String(body.mode)), headers: { etag: '"v10"' } };
        }
        if (url.startsWith('/api/tenants/')) return { data: NORTH };
        if (url === '/api/tenant-settings/email') return { data: { tenant: 'north', apiKeySet: true, ...body } };
        if (url.startsWith('/api/contents/')) return { data: { id: url.slice('/api/contents/'.length), version: 4 } };
        throw new Error(`unexpected PUT ${url}`);
    }) as typeof api.put);
});

afterEach(() => tokenStore.clear());

let client: QueryClient | null = null;

/** `production` mounts the app's own provider, so the retry setting the hooks inherit is the real one. */
async function openRail(rowText: string, name: string, production = false) {
    if (production) {
        client = null;
        render(React.createElement(QueryProvider, null, React.createElement(TenantsPage)));
    } else {
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(React.createElement(QueryClientProvider, { client }, React.createElement(TenantsPage)));
    }
    fireEvent.click(await screen.findByText(rowText));
    return screen.findByRole('dialog', { name });
}

async function openNorth() {
    const rail = await openRail('north.example', 'North club');
    // The site entry and the sender are both read, for the tenant the session is in.
    await within(rail).findByRole('radio', { name: 'Holding' });
    await within(rail).findByLabelText('From address');
    return rail;
}

const puts = () => vi.mocked(api.put).mock.calls;
const putUrls = () => puts().map((c) => c[0]);
const getUrls = () => vi.mocked(api.get).mock.calls.map((c) => c[0]);
const count = (url: string) => getUrls().filter((u) => u === url).length;

describe('the tenant rail: site mode', () => {
    it('writes the mode to the site entry of the tenant the session is in', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual([
            '/api/contents/e-north',
            { id: 'e-north', data: { Name: 'Site', Mode: 'Holding' }, status: 'Published', version: 3 },
            { headers: { 'If-Match': '"v3"' } },
        ]);
        expect(['/api/content-types', '/api/contents', '/api/contents/e-north'].every((u) => count(u) >= 1)).toBe(true);
    });

    it('sends nothing for the site entry when only the status changed', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(putUrls()).toEqual(['/api/tenants/north']);
    });

    it('keeps the way to the holding page and share links beside the control', async () => {
        const rail = await openNorth();

        expect(within(rail).getByRole('link', { name: 'Site settings' })).toHaveAttribute('href', '/site');
    });

    it('shows what the list reported, read only, when the API refuses the site entry', async () => {
        answer['/api/content-types'] = () => {
            throw refusal(403);
        };
        const rail = await openRail('north.example', 'North club');

        expect(await within(rail).findByText('You do not have permission to change the site mode.')).toBeInTheDocument();
        expect(within(rail).getByTestId('site-mode')).toHaveTextContent('Live');
        expect(within(rail).getByRole('link', { name: 'Change in Site settings' })).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('says the tenant has no site entry yet instead of offering a control', async () => {
        answer['/api/contents'] = () => page([]);
        const rail = await openRail('north.example', 'North club');

        expect(await within(rail).findByText('This tenant has no site entry yet.')).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('says the tenant holds more than one site entry, in the Site screen words', async () => {
        answer['/api/contents'] = () => page([entry('e-north', 'Live'), entry('e-other', 'Holding')], 2);
        const rail = await openNorth();

        expect(
            within(rail).getByText(
                'This tenant holds 2 site entries. This screen edits the oldest, and a renderer may read another.',
            ),
        ).toBeInTheDocument();
    });

    it('says the table shows published entries only when the entry is a draft', async () => {
        answer['/api/contents/e-north'] = () => ({ data: entry('e-north', 'Live', 'Draft'), headers: { etag: '"v3"' } });
        const rail = await openNorth();

        expect(
            within(rail).getByText('This entry is a draft, and the table shows the mode of published entries only.'),
        ).toBeInTheDocument();
    });

    it('tells the operator the entry changed, reads it again and does not write twice, on a refused write', async () => {
        vi.mocked(api.put).mockImplementation((async (url: string) => {
            if (url.startsWith('/api/contents/')) throw refusal(412);
            return { data: NORTH };
        }) as typeof api.put);
        const rail = await openNorth();
        const reads = count('/api/contents/e-north');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        expect(await screen.findByTestId('save-report')).toHaveTextContent('Someone else changed the site entry.');
        expect(api.put).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(count('/api/contents/e-north')).toBeGreaterThan(reads));
        // The pick is still there.
        expect(within(rail).getByRole('radio', { name: 'Holding' })).toBeChecked();
    });
});

describe('the tenant rail: a tenant the session is not in', () => {
    beforeEach(() => {
        tenants = [NORTH, SOUTH];
    });

    it('asks for no site entry and no sender, and says only a session in that tenant can change them', async () => {
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText(ELSEWHERE_SITE)).toBeInTheDocument();
        expect(within(rail).getByText(ELSEWHERE_MAIL)).toBeInTheDocument();
        // The card is there, with its frame and its label, and nothing to type into.
        expect(within(rail).getByText('Mail sender')).toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
        expect(within(rail).getByTestId('site-mode')).toHaveTextContent('Private');
        expect(within(rail).queryByRole('link', { name: /Site settings/ })).not.toBeInTheDocument();
        for (const url of SERVER_ROUTES) expect(count(url), url).toBe(0);
    });

    it('saves a status change with the body it always sent, and nothing else', async () => {
        const rail = await openRail('south.example', 'South club');
        await within(rail).findByText(ELSEWHERE_SITE);

        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual([
            '/api/tenants/south',
            { Name: 'South club', Status: 'Suspended', SignUp: 'InviteOnly', Domains: ['south.example'] },
        ]);
        for (const url of SERVER_ROUTES) expect(count(url), url).toBe(0);
    });

    it('labels a stored lowercase mode and says when the tenant has none', async () => {
        tenants = [NORTH, { ...SOUTH, siteMode: 'private' }, { ...SOUTH, id: 't-3', slug: 'east', name: 'East club', domains: ['east.example'], siteMode: null }];
        const south = await openRail('south.example', 'South club');
        expect(within(south).getByTestId('site-mode')).toHaveTextContent(/^Private$/);
        fireEvent.click(within(south).getByRole('button', { name: 'Cancel' }));

        fireEvent.click(screen.getByText('east.example'));
        const east = await screen.findByRole('dialog', { name: 'East club' });
        expect(within(east).getByText('This tenant has no site mode yet.')).toBeInTheDocument();
        expect(within(east).getByTestId('site-mode')).toHaveTextContent('\u2013');
    });
});

describe('the tenant rail: contract 17, by handle', () => {
    const SESSION_ROUTES = [...SERVER_ROUTES, '/api/contents/e-south'];
    const BY_HANDLE_ROUTES = ['/api/tenants/south/site-mode', '/api/tenants/south/email'];

    beforeEach(() => {
        tenants = [NORTH, SOUTH];
        recordContractVersion('17');
    });

    async function openSouth() {
        const rail = await openRail('south.example', 'South club');
        // Both are read for south, by its handle, though the session is in north.
        await within(rail).findByRole('radio', { name: 'Private' });
        await within(rail).findByLabelText('From address');
        return rail;
    }

    it('sets the site mode of a tenant the session is not in, by its handle', async () => {
        const rail = await openSouth();
        expect(within(rail).getByRole('radio', { name: 'Live' })).toBeChecked();
        expect(within(rail).queryByText(ELSEWHERE_SITE)).not.toBeInTheDocument();
        expect(within(rail).queryByText(ELSEWHERE_MAIL)).not.toBeInTheDocument();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Private' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenants/south/site-mode', { mode: 'Private' }, { headers: { 'If-Match': '"v9"' } }]);
        for (const url of SESSION_ROUTES) expect(count(url), url).toBe(0);
        expect(putUrls()).not.toContain('/api/tenant-settings/email');
    });

    it('sends the version of an event-sourced entry in the body', async () => {
        answer['/api/tenants/south/site-mode'] = () => ({ data: SITE_MODE('south', 'Live', { version: 7 }), headers: {} });
        const rail = await openSouth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenants/south/site-mode', { mode: 'Holding', version: 7 }, undefined]);
    });

    it('sets the mail sender of a tenant the session is not in, by its handle, and sends only the address', async () => {
        const rail = await openSouth();
        expect(within(rail).getByLabelText('From address')).toHaveValue('hello@south.example');

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: ' shop@south.example ' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenants/south/email', { fromAddress: 'shop@south.example' }]);
        for (const url of SESSION_ROUTES) expect(count(url), url).toBe(0);
        expect(putUrls()).not.toContain('/api/tenant-settings/email');
    });

    it('sends the mode and the sender in one save, each to its own route', async () => {
        const rail = await openSouth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Private' }));
        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: '' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
        expect(putUrls()).toEqual(['/api/tenants/south/site-mode', '/api/tenants/south/email']);
        expect(puts()[1][1]).toEqual({ fromAddress: '' });
    });

    it('reads the session tenant by its handle too, and refreshes the session reads after a save', async () => {
        const rail = await openRail('north.example', 'North club');
        await within(rail).findByRole('radio', { name: 'Holding' });
        await within(rail).findByLabelText('From address');
        expect(getUrls()).toContain('/api/tenants/north/site-mode');
        expect(getUrls()).toContain('/api/tenants/north/email');
        for (const url of SERVER_ROUTES) expect(count(url), url).toBe(0);
        const invalidate = vi.spyOn(client!, 'invalidateQueries');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Live' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(puts()[0]).toEqual(['/api/tenants/north/site-mode', { mode: 'Live' }, { headers: { 'If-Match': '"v9"' } }]));
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['contents'] }));
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenant-edit', 'north', 'site'] });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenants'], exact: true });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenant-by-handle', 'north', 'site-mode'], exact: true });
    });

    it('keeps the by-handle reads under keys of their own', async () => {
        await openSouth();

        const keys = client!.getQueryCache().findAll({ queryKey: ['tenant-by-handle', 'south'] }).map((q) => q.queryKey);
        expect(keys).toEqual(expect.arrayContaining([['tenant-by-handle', 'south', 'site-mode'], ['tenant-by-handle', 'south', 'email']]));
        // The session reads are only disabled observers here: none has fetched or holds data, and none asked the API.
        const session = client!.getQueryCache().findAll({ queryKey: ['tenant-edit', 'south'] });
        for (const query of session) {
            expect(query.state.fetchStatus, String(query.queryKey)).toBe('idle');
            expect(query.state.dataUpdatedAt, String(query.queryKey)).toBe(0);
        }
    });

    it('keeps the words for the default tenant, which has no override', async () => {
        tenants = [NORTH, { ...SOUTH, slug: 'default', name: 'Default site', domains: ['default.example'] }];
        answer['/api/tenants/default/email'] = () => {
            throw refusal(400, { errors: { generalErrors: ['The default tenant has no override.'] } });
        };
        const rail = await openRail('default.example', 'Default site');

        expect(await within(rail).findByText(HOST_DEFAULT)).toBeInTheDocument();
        expect(within(rail).getByText(/The default tenant sends as the host does\./)).toBeInTheDocument();
        expect(within(rail).getByText(/Account mail \(codes, resets\) always uses the host sender\./)).toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
    });

    it('says why the mode cannot be changed when the tenant holds more than one published entry', async () => {
        answer['/api/tenants/south/site-mode'] = () => ({ data: SITE_MODE('south', 'Private', { multiplePublished: true }), headers: {} });
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText(/holds more than one published site entry/)).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('says the tenant has no site entry yet when the route reports no mode', async () => {
        answer['/api/tenants/south/site-mode'] = () => ({ data: SITE_MODE('south', null), headers: {} });
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText('This tenant has no site entry yet.')).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('tells the operator the entry changed, reads it again and does not write twice, on a refused write', async () => {
        vi.mocked(api.put).mockImplementation((async () => {
            throw refusal(412);
        }) as typeof api.put);
        const rail = await openSouth();
        const reads = count('/api/tenants/south/site-mode');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Private' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        expect(await screen.findByTestId('save-report')).toHaveTextContent('Someone else changed the site entry.');
        expect(api.put).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(count('/api/tenants/south/site-mode')).toBeGreaterThan(reads));
    });

    it('sends the version and the ETag together when the read of a document-type entry carries both', async () => {
        answer['/api/tenants/south/site-mode'] = () => ({
            data: SITE_MODE('south', 'Live', { version: 5 }),
            headers: { etag: '"v5"' },
        });
        const rail = await openSouth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Private' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenants/south/site-mode', { mode: 'Private', version: 5 }, { headers: { 'If-Match': '"v5"' } }]);
    });

    it('refreshes the session sender read after a sender save for the session tenant', async () => {
        const rail = await openRail('north.example', 'North club');
        await within(rail).findByLabelText('From address');
        const invalidate = vi.spyOn(client!, 'invalidateQueries');

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(puts()[0]).toEqual(['/api/tenants/north/email', { fromAddress: 'shop@north.example' }]));
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenant-edit', 'north', 'email'], exact: true }));
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenant-by-handle', 'north', 'email'], exact: true });
    });

    it('leaves the session sender read alone after a sender save for another tenant', async () => {
        const rail = await openSouth();
        const invalidate = vi.spyOn(client!, 'invalidateQueries');

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@south.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenant-by-handle', 'south', 'email'], exact: true }));
        expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['tenant-edit', 'south', 'email'], exact: true });
    });

    it('shows the default tenant mode from the list, with no read and no Try again, from another tenant session', async () => {
        tenants = [NORTH, DEFAULT_TENANT];
        const rail = await openRail('default.example', 'Default site');

        expect(await within(rail).findByText("The default tenant's site mode is set from a session in it.")).toBeInTheDocument();
        expect(within(rail).getByTestId('site-mode')).toHaveTextContent('Live');
        expect(within(rail).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
        expect(count('/api/tenants/default/site-mode')).toBe(0);
        for (const url of SESSION_ROUTES) expect(count(url), url).toBe(0);
    });

    it('keeps the session routes for the default tenant when the session is in it', async () => {
        tokenStore.set(tokenFor('default'));
        tenants = [DEFAULT_TENANT];
        const rail = await openRail('default.example', 'Default site');
        await within(rail).findByRole('radio', { name: 'Holding' });

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual([
            '/api/contents/e-default',
            { id: 'e-default', data: { Name: 'Site', Mode: 'Holding' }, status: 'Published', version: 3 },
            { headers: { 'If-Match': '"v3"' } },
        ]);
        expect(count('/api/tenants/default/site-mode')).toBe(0);
    });

    it.each([
        [403, 'You do not have permission to change the site mode.'],
        [404, 'This tenant was not found. It may have been erased.'],
    ])('says what a %i on the site mode read means, with no control', async (status, words) => {
        answer['/api/tenants/south/site-mode'] = () => {
            throw refusal(status);
        };
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText(words)).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
        expect(within(rail).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    });

    it.each([
        [403, 'You do not have permission to change the mail sender.'],
        [404, 'This tenant was not found. It may have been erased.'],
    ])('says why the mail sender is not offered on a %i by handle', async (status, words) => {
        answer['/api/tenants/south/email'] = () => {
            throw refusal(status);
        };
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText(words)).toBeInTheDocument();
        expect(within(rail).getByText('Mail sender')).toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
    });

    it('reads the entry again after a 409 and sends the version it read on the next save', async () => {
        let reads = 0;
        answer['/api/tenants/south/site-mode'] = () => ({ data: SITE_MODE('south', 'Live', { version: ++reads === 1 ? 7 : 8 }), headers: {} });
        const rail = await openSouth();
        vi.mocked(api.put).mockImplementationOnce((async () => {
            throw refusal(409, { message: 'The entry version has moved on.' });
        }) as typeof api.put);

        fireEvent.click(within(rail).getByRole('radio', { name: 'Private' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        // Core's own words are shown for a 409, and the entry is read again.
        expect(await screen.findByTestId('save-report')).toHaveTextContent('The entry version has moved on.');
        await waitFor(() => expect(count('/api/tenants/south/site-mode')).toBe(2));
        await waitFor(() =>
            expect((client!.getQueryData(['tenant-by-handle', 'south', 'site-mode']) as { body: { version: number } }).body.version).toBe(8),
        );

        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
        expect(puts()[0][1]).toEqual({ mode: 'Private', version: 7 });
        expect(puts()[1][1]).toEqual({ mode: 'Private', version: 8 });
    });

    it('asks nothing by handle on an API before contract 17, and says to switch first', async () => {
        __resetContractForTests();
        recordContractVersion('16');
        const rail = await openRail('south.example', 'South club');

        expect(await within(rail).findByText(ELSEWHERE_SITE)).toBeInTheDocument();
        expect(within(rail).getByText(ELSEWHERE_MAIL)).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));

        expect(putUrls()).toEqual(['/api/tenants/south']);
        for (const url of [...SESSION_ROUTES, ...BY_HANDLE_ROUTES]) expect(count(url), url).toBe(0);
    });
});

describe('the tenant rail: mail sender', () => {
    it('reads the sender of the session tenant, and sends only the address', async () => {
        const rail = await openNorth();
        const input = within(rail).getByLabelText('From address');
        expect(input).toHaveValue('hello@north.example');
        expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email');

        fireEvent.change(input, { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenant-settings/email', { fromAddress: 'shop@north.example' }]);
        expect(Object.keys(puts()[0][1] as object)).toEqual(['fromAddress']);
    });

    it('never shows or accepts an API key, and says which mail uses the sender', async () => {
        const rail = await openNorth();

        expect(within(rail).queryByLabelText(/api key/i)).not.toBeInTheDocument();
        expect(within(rail).queryByText(/api key/i)).not.toBeInTheDocument();
        expect(
            within(rail).getByText(
                'Account mail (codes, resets) always uses the host sender. Only workflow emails use this one.',
            ),
        ).toBeInTheDocument();
    });

    it('clears the sender with an empty address, which hands the tenant back to the host default', async () => {
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: '  ' } });
        expect(within(rail).getByText(HOST_DEFAULT)).toBeInTheDocument();
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0][1]).toEqual({ fromAddress: '' });
    });

    it.each([
        ['a message', { message: 'The default tenant has no override.' }],
        [
            'an error list',
            {
                message: 'One or more errors occurred!',
                errors: { generalErrors: ['The default tenant has no override. Its mail settings are the host default, at /api/settings/email.'] },
            },
        ],
    ])('shows the default tenant with no override and nothing to edit, from %s', async (_label, data) => {
        tokenStore.set(tokenFor('default'));
        tenants = [DEFAULT_TENANT];
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(400, data);
        };
        const rail = await openRail('default.example', 'Default site');

        expect(await within(rail).findByText(HOST_DEFAULT)).toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
        expect(within(rail).queryByText(/could not be read/)).not.toBeInTheDocument();
    });

    it('treats any other 400 as a failure to read, with a way to try again', async () => {
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(400, { message: 'Something else is wrong.' });
        };
        const rail = await openRail('north.example', 'North club');

        expect(await within(rail).findByText('The mail sender could not be read.')).toBeInTheDocument();
        expect(within(rail).queryByText(HOST_DEFAULT)).not.toBeInTheDocument();
        expect(within(rail).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    });

    it.each([
        ['an API without the route', 404],
        ['a caller without the capability', 403],
    ])('hides the card for %s', async (_label, status) => {
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(status);
        };
        const rail = await openRail('north.example', 'North club');
        await within(rail).findByRole('radio', { name: 'Holding' });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email'));

        expect(within(rail).queryByText('Mail sender')).not.toBeInTheDocument();
        expect(within(rail).queryByText(/could not be read/)).not.toBeInTheDocument();
    });
});

describe('the tenant rail: one save, up to three writes', () => {
    it('sends only the parts that changed', async () => {
        const rail = await openNorth();
        expect(within(rail).getByRole('button', { name: 'Save' })).toBeDisabled();

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(putUrls()).toEqual(['/api/tenant-settings/email']);
    });

    it('says which part failed once, keeps its draft, and does not send the saved part again', async () => {
        vi.mocked(api.put).mockImplementation((async (url: string) => {
            if (url === '/api/tenant-settings/email') {
                throw refusal(400, { message: 'FromAddress must be a single valid email address.' });
            }
            return { data: NORTH };
        }) as typeof api.put);
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('Name'), { target: { value: 'North club 2' } });
        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'not an address' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        const report = await screen.findByTestId('save-report');
        expect(putUrls()).toEqual(['/api/tenants/north', '/api/tenant-settings/email']);
        expect(report).toHaveTextContent('Saved: Tenant.');
        expect(report).toHaveTextContent('Not saved: Mail sender. FromAddress must be a single valid email address.');
        // The failure is one alert, not an alert and a toast, and focus moved to it.
        const alert = within(rail).getByRole('alert');
        expect(alert).toHaveTextContent('Not saved: Mail sender.');
        await waitFor(() => expect(alert).toHaveFocus());
        expect(toast.error).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(within(rail).getByLabelText('From address')).toHaveValue('not an address');

        // Saving again sends the sender alone: the tenant write is already reflected as saved.
        vi.mocked(api.put).mockImplementation((async (url: string, body: Record<string, unknown>) => ({
            data: { tenant: 'north', apiKeySet: true, ...(url === '/api/tenant-settings/email' ? body : {}) },
        })) as typeof api.put);
        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved North club 2'));
        expect(putUrls()).toEqual(['/api/tenants/north', '/api/tenant-settings/email', '/api/tenant-settings/email']);
    });

    it('says the words of a refused tenant write once, under Domains and in the report', async () => {
        vi.mocked(api.put).mockImplementation((async () => {
            throw refusal(409, { message: "'taken.example' is already a domain of another tenant. A domain belongs to one tenant." });
        }) as typeof api.put);
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('Add a domain'), { target: { value: 'taken.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: /^Add$/ }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        const report = await screen.findByTestId('save-report');
        const words = "'taken.example' is already a domain of another tenant. A domain belongs to one tenant.";
        // One alert, the one under Domains. The report points to it and the toast stays quiet.
        expect(within(rail).getAllByRole('alert')).toHaveLength(1);
        expect(within(rail).getByRole('alert')).toHaveTextContent(words);
        expect(report).not.toHaveTextContent(words);
        expect(report).toHaveTextContent('Not saved: Tenant.');
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('writes the site mode and the sender before a status change that switches the tenant off', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3));
        expect(putUrls()).toEqual(['/api/contents/e-north', '/api/tenant-settings/email', '/api/tenants/north']);
    });

    it('writes the tenant first when the save does not switch it off', async () => {
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('Name'), { target: { value: 'North club 2' } });
        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
        expect(putUrls()).toEqual(['/api/tenants/north', '/api/contents/e-north']);
    });

    it('does not suspend the tenant when a write before it failed', async () => {
        vi.mocked(api.put).mockImplementation((async (url: string) => {
            if (url === '/api/tenant-settings/email') throw refusal(500);
            return { data: NORTH };
        }) as typeof api.put);
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        const report = await screen.findByTestId('save-report');
        expect(putUrls()).toEqual(['/api/tenant-settings/email']);
        expect(report).toHaveTextContent('Not saved: Mail sender. Could not save the mail sender.');
        expect(report).toHaveTextContent('Not sent yet: Tenant.');
        expect(within(rail).getByRole('button', { name: 'Save and suspend' })).toBeEnabled();
    });

    it('falls back to the old words when a tenant write is refused with none', async () => {
        vi.mocked(api.put).mockImplementation((async () => {
            throw refusal(500);
        }) as typeof api.put);
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('Name'), { target: { value: 'North club 2' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        expect(await screen.findByTestId('save-report')).toHaveTextContent('Not saved: Tenant. Could not save the tenant.');
    });
});

describe('the tenant rail: caches', () => {
    it('reads the sender and the site entry once, without refetching on window focus', async () => {
        await openNorth();

        const queries = client!.getQueryCache().findAll({ queryKey: ['tenant-edit', 'north'] });
        expect(queries.length).toBeGreaterThanOrEqual(4);
        for (const query of queries) {
            expect(query.observers.every((o) => o.options.refetchOnWindowFocus === false), String(query.queryKey)).toBe(true);
        }
    });

    it('invalidates the tenants list and the Site screen queries after a mode save', async () => {
        const rail = await openNorth();
        const invalidate = vi.spyOn(client!, 'invalidateQueries');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenants'], exact: true }));
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['contents'] });
    });

    it('leaves the sender and the site entry alone after a sender save', async () => {
        const rail = await openNorth();
        const reads = vi.mocked(api.get).mock.calls.length;

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(toast.success).toHaveBeenCalled());

        const after = vi.mocked(api.get).mock.calls.slice(reads).map((c) => c[0]);
        expect(after).not.toContain('/api/tenant-settings/email');
        expect(after).not.toContain('/api/contents');
        expect(after).not.toContain('/api/content-types');
    });

    it('never shows one tenant sender or site mode under another tenant while its answers are pending', async () => {
        tenants = [NORTH, SOUTH];
        const rail = await openNorth();
        expect(within(rail).getByLabelText('From address')).toHaveValue('hello@north.example');
        expect(within(rail).getByRole('radio', { name: 'Live' })).toBeChecked();
        fireEvent.click(within(rail).getByRole('button', { name: 'Cancel' }));

        // The session moves to south, and south answers nothing yet.
        const never = () => new Promise(() => undefined);
        answer['/api/tenant-settings/email'] = never;
        answer['/api/content-types'] = never;
        act(() => tokenStore.set(tokenFor('south')));
        fireEvent.click(screen.getByText('south.example'));
        const south = await screen.findByRole('dialog', { name: 'South club' });
        await waitFor(() => expect(count('/api/tenant-settings/email')).toBeGreaterThanOrEqual(2));

        expect(within(south).queryByDisplayValue('hello@north.example')).not.toBeInTheDocument();
        expect(within(south).queryByLabelText('From address')).not.toBeInTheDocument();
        expect(within(south).queryByRole('radio', { name: 'Live' })).not.toBeInTheDocument();
    });
});

/**
 * The app's own query client retries a failed read once, and the site reads set their own retry on
 * top. A test client with retry off proves neither, so these mount the real provider.
 */
describe('the tenant rail: reads with the production retry setting', () => {
    const SITE_READS = ['/api/content-types', '/api/contents', '/api/contents/e-north'];

    it.each(SITE_READS)('asks once and says why on a 403 from %s', async (url) => {
        answer[url] = () => {
            throw refusal(403);
        };
        const rail = await openRail('north.example', 'North club', true);

        expect(await within(rail).findByText('You do not have permission to change the site mode.')).toBeInTheDocument();
        expect(count(url)).toBe(1);
        expect(within(rail).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    }, 15000);

    it.each(SITE_READS)('asks twice on a 500 from %s, then offers Try again, which reads it again', async (url) => {
        answer[url] = () => {
            throw refusal(500);
        };
        const rail = await openRail('north.example', 'North club', true);

        expect(await within(rail).findByText('The site entry could not be read.', {}, { timeout: 6000 })).toBeInTheDocument();
        expect(count(url)).toBe(2);

        delete answer[url];
        fireEvent.click(within(rail).getByRole('button', { name: 'Try again' }));
        expect(await within(rail).findByRole('radio', { name: 'Holding' }, { timeout: 6000 })).toBeInTheDocument();
    }, 20000);

    it('asks once on a 403 for the sender and leaves the card out', async () => {
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(403);
        };
        const rail = await openRail('north.example', 'North club', true);
        await within(rail).findByRole('radio', { name: 'Holding' });

        expect(count('/api/tenant-settings/email')).toBe(1);
        expect(within(rail).queryByText('Mail sender')).not.toBeInTheDocument();
    }, 15000);

    it('asks twice on a 500 for the sender, then offers Try again, which reads it again', async () => {
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(500);
        };
        const rail = await openRail('north.example', 'North club', true);

        expect(await within(rail).findByText('The mail sender could not be read.', {}, { timeout: 6000 })).toBeInTheDocument();
        expect(count('/api/tenant-settings/email')).toBe(2);

        delete answer['/api/tenant-settings/email'];
        fireEvent.click(within(rail).getByRole('button', { name: 'Try again' }));
        expect(await within(rail).findByLabelText('From address', {}, { timeout: 6000 })).toHaveValue('hello@north.example');
    }, 20000);
});
