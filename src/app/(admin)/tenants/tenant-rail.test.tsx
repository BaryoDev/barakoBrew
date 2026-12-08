import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

const { api, tokenStore } = await import('@/lib/api');
const { toast } = await import('sonner');
const { default: TenantsPage } = await import('./page');

const page = <T,>(items: T[]) => ({
    data: { items, page: 1, pageSize: 20, totalItems: items.length, totalPages: 1, hasNextPage: false },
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

function entry(id: string, mode: string) {
    return {
        id,
        contentType: 'site',
        data: { Name: 'Site', Mode: mode },
        status: 'Published',
        sensitivity: 'Public',
        version: 3,
        createdAt: '2026-09-01T00:00:00Z',
        updatedAt: '2026-09-01T00:00:00Z',
    };
}

const SENDER = (tenant: string, fromAddress: string) => ({ tenant, apiKeySet: true, fromAddress });

let tenants: unknown[] = [NORTH];
/** Per-test answers for one route, keyed by url, given the tenant the call names. */
let answer: Record<string, (tenant: string | undefined) => unknown> = {};

const HOST_DEFAULT = /No override, the host default applies\./;

beforeEach(() => {
    tenants = [NORTH];
    answer = {};
    tokenStore.set(tokenFor('default'));
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.put).mockReset();
    vi.mocked(api.get).mockImplementation((async (url: string, config?: { forTenant?: string }) => {
        const tenant = config?.forTenant;
        if (answer[url]) return answer[url](tenant);
        if (url === '/api/tenants') return page(tenants);
        if (url === '/api/tenants/members') return page([]);
        if (url === '/api/tenants/members/roles') return page([]);
        if (url === '/api/me') throw refusal(404);
        if (url === '/api/tenant-settings/email') return { data: SENDER(tenant ?? '', `hello@${tenant}.example`) };
        if (url === '/api/content-types') return page([SITE_TYPE]);
        if (url === '/api/contents') return page([entry(`e-${tenant}`, 'Live')]);
        if (url.startsWith('/api/contents/e-')) {
            const id = url.slice('/api/contents/'.length);
            return { data: entry(id, id === 'e-south' ? 'Private' : 'Live'), headers: { etag: '"v3"' } };
        }
        throw new Error(`unexpected GET ${url}`);
    }) as typeof api.get);
    vi.mocked(api.put).mockImplementation((async (url: string, body: Record<string, unknown>) => {
        if (url.startsWith('/api/tenants/')) return { data: NORTH };
        if (url === '/api/tenant-settings/email') return { data: { tenant: 'north', apiKeySet: true, ...body } };
        if (url.startsWith('/api/contents/')) return { data: { id: url.slice('/api/contents/'.length), version: 4 } };
        throw new Error(`unexpected PUT ${url}`);
    }) as typeof api.put);
});

afterEach(() => tokenStore.clear());

let client: QueryClient;

async function openRail(rowText: string, name: string) {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(React.createElement(QueryClientProvider, { client }, React.createElement(TenantsPage)));
    fireEvent.click(await screen.findByText(rowText));
    return screen.findByRole('dialog', { name });
}

async function openNorth() {
    const rail = await openRail('north.example', 'North club');
    // The site entry and the sender are both read for the tenant being edited.
    await within(rail).findByRole('radio', { name: 'Holding' });
    await within(rail).findByLabelText('From address');
    return rail;
}

const puts = () => vi.mocked(api.put).mock.calls;
const putUrls = () => puts().map((c) => c[0]);

describe('the tenant rail: site mode', () => {
    it('writes the mode to the site entry of the tenant being edited, not the one the session is in', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual([
            '/api/contents/e-north',
            { id: 'e-north', data: { Name: 'Site', Mode: 'Holding' }, status: 'Published', version: 3 },
            { forTenant: 'north', headers: { 'If-Match': '"v3"' } },
        ]);
        // The session's tenant is default. Every read that fed the control named the edited one.
        const siteReads = vi
            .mocked(api.get)
            .mock.calls.filter((c) => ['/api/content-types', '/api/contents', '/api/contents/e-north'].includes(c[0]));
        expect(siteReads.length).toBeGreaterThanOrEqual(3);
        expect(siteReads.every((c) => (c[1] as { forTenant?: string }).forTenant === 'north')).toBe(true);
    });

    it('sends nothing for the site entry when only the status changed', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(putUrls()).toEqual(['/api/tenants/north']);
    });

    it('shows what the list reported, read only, when the API refuses the site entry', async () => {
        answer['/api/content-types'] = () => {
            throw refusal(403);
        };
        const rail = await openRail('north.example', 'North club');

        expect(await within(rail).findByText(/This session cannot change the site mode of this tenant\./)).toBeInTheDocument();
        expect(within(rail).getByTestId('site-mode')).toHaveTextContent('Live');
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('says the tenant has no site entry yet instead of offering a control', async () => {
        answer['/api/contents'] = () => page([]);
        const rail = await openRail('north.example', 'North club');

        expect(await within(rail).findByText('This tenant has no site entry yet.')).toBeInTheDocument();
        expect(within(rail).queryByRole('radio', { name: 'Holding' })).not.toBeInTheDocument();
    });

    it('tells the operator the entry changed, reads it again and does not write twice, on a refused write', async () => {
        vi.mocked(api.put).mockImplementation((async (url: string) => {
            if (url.startsWith('/api/contents/')) throw refusal(412);
            return { data: NORTH };
        }) as typeof api.put);
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        expect(await screen.findByTestId('save-report')).toHaveTextContent('Someone else changed the site entry.');
        expect(api.put).toHaveBeenCalledTimes(1);
        // The pick is still there.
        expect(within(rail).getByRole('radio', { name: 'Holding' })).toBeChecked();
    });
});

describe('the tenant rail: mail sender', () => {
    it('reads the sender of the tenant being edited, and sends only the address to that tenant', async () => {
        const rail = await openNorth();
        const input = within(rail).getByLabelText('From address');
        expect(input).toHaveValue('hello@north.example');
        expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email', { forTenant: 'north' });

        fireEvent.change(input, { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0]).toEqual(['/api/tenant-settings/email', { fromAddress: 'shop@north.example' }, { forTenant: 'north' }]);
        expect(Object.keys(puts()[0][1] as object)).toEqual(['fromAddress']);
    });

    it('never shows or accepts an API key', async () => {
        const rail = await openNorth();

        expect(within(rail).queryByLabelText(/api key/i)).not.toBeInTheDocument();
        expect(within(rail).queryByText(/api key/i)).not.toBeInTheDocument();
        expect(within(rail).getByText(/Account mail \(codes, resets\) always uses the host sender\./)).toBeInTheDocument();
    });

    it('clears the sender with an empty address, which hands the tenant back to the host default', async () => {
        const rail = await openNorth();

        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: '  ' } });
        expect(within(rail).getByText(HOST_DEFAULT)).toBeInTheDocument();
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        expect(puts()[0][1]).toEqual({ fromAddress: '' });
    });

    it('shows the default tenant with no override and nothing to edit', async () => {
        tenants = [DEFAULT_TENANT];
        answer['/api/tenant-settings/email'] = () => {
            throw refusal(400, { message: 'The default tenant has no override.' });
        };
        const rail = await openRail('default.example', 'Default site');

        expect(await within(rail).findByText(HOST_DEFAULT)).toBeInTheDocument();
        expect(within(rail).queryByLabelText('From address')).not.toBeInTheDocument();
        expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email', { forTenant: 'default' });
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
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email', { forTenant: 'north' }));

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

    it('says which part failed, keeps its draft, and does not send the saved part again', async () => {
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

    it('writes the site mode and the sender before a status change that switches the tenant off', async () => {
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.change(within(rail).getByLabelText('From address'), { target: { value: 'shop@north.example' } });
        fireEvent.click(within(rail).getByLabelText(/^Suspended/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and suspend' }));

        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3));
        expect(putUrls()).toEqual(['/api/contents/e-north', '/api/tenant-settings/email', '/api/tenants/north']);
    });

    it('writes the tenant first when the status change switches it on', async () => {
        tenants = [{ ...NORTH, status: 'Suspended', isActive: false }];
        const rail = await openNorth();

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByLabelText(/^Active/));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save and reactivate' }));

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
        expect(report).toHaveTextContent('Not saved: Mail sender.');
        expect(report).toHaveTextContent('Not sent yet: Tenant.');
        expect(within(rail).getByRole('button', { name: 'Save and suspend' })).toBeEnabled();
    });
});

describe('the tenant rail: caches', () => {
    it('invalidates the tenants list after a mode save, and the Site screen only when the tenant is the current one', async () => {
        const rail = await openNorth();
        const invalidate = vi.spyOn(client, 'invalidateQueries');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tenants'], exact: true }));

        expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['contents'] });
    });

    it('invalidates the Site screen queries when the edited tenant is the session tenant', async () => {
        tokenStore.set(tokenFor('north'));
        const rail = await openNorth();
        const invalidate = vi.spyOn(client, 'invalidateQueries');

        fireEvent.click(within(rail).getByRole('radio', { name: 'Holding' }));
        fireEvent.click(within(rail).getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['contents'] }));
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

        // South answers nothing yet.
        const never = () => new Promise(() => undefined);
        answer['/api/tenant-settings/email'] = (tenant) =>
            tenant === 'south' ? never() : { data: SENDER('north', 'hello@north.example') };
        answer['/api/content-types'] = (tenant) => (tenant === 'south' ? never() : page([SITE_TYPE]));
        fireEvent.click(screen.getByText('south.example'));
        const south = await screen.findByRole('dialog', { name: 'South club' });
        await waitFor(() =>
            expect(api.get).toHaveBeenCalledWith('/api/tenant-settings/email', { forTenant: 'south' }),
        );

        expect(within(south).queryByDisplayValue('hello@north.example')).not.toBeInTheDocument();
        expect(within(south).queryByLabelText('From address')).not.toBeInTheDocument();
        expect(within(south).queryByRole('radio', { name: 'Live' })).not.toBeInTheDocument();
    });
});
