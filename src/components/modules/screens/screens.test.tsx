import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import type { ReactElement } from 'react';
import { featureFlagScreens, moduleWith, widgetScreens } from '@/test/screens-fixture';

const calls = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/hooks/use-tenants', () => ({ useCurrentTenant: () => 'cafe' }));
vi.mock('@/lib/api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api')>()),
    api: { get: calls.get, request: calls.request },
}));

const { ScreenView } = await import('./screen-view');
const { parseModuleScreens } = await import('@/lib/module-screens');

function draw(moduleName: string, descriptor: unknown, slug: string): ReactElement {
    const summary = moduleWith(moduleName, descriptor);
    const found = parseModuleScreens(descriptor, summary.consoleRoutePrefix).find((s) => s.slug === slug);
    if (!found) throw new Error(`no screen ${slug}`);
    return <ScreenView module={summary} screen={found} />;
}

function show(ui: ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function refusal(status: number, data: unknown = {}) {
    return new AxiosError('x', 'ERR', undefined, undefined, { status, data } as never);
}

const widgets = [
    { code: 'W-1', name: 'First', stock: 4, active: true },
    { code: 'W-2', name: 'Second', stock: 0, active: false },
];

beforeEach(() => {
    calls.get.mockReset();
    calls.request.mockReset();
});

describe('a list screen from a neutral module', () => {
    it('draws the declared columns and one row for each item, with no stats tiles', async () => {
        calls.get.mockResolvedValue({ data: widgets });
        show(draw('Widgets', widgetScreens, 'widgets'));
        const rows = await screen.findAllByTestId('module-row');
        expect(rows).toHaveLength(2);
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual([
            'Code',
            'Widget name',
            'Stock',
            'Active',
        ]);
        expect(within(rows[0]).getByText('W-1')).toBeInTheDocument();
        expect(within(rows[0]).getByText('On')).toBeInTheDocument();
        expect(within(rows[1]).getByText('Off')).toBeInTheDocument();
        expect(screen.queryByTestId('module-stats')).toBeNull();
        expect(calls.get).toHaveBeenCalledWith('/api/widgets');
    });

    it('reads rows from an items envelope too', async () => {
        calls.get.mockResolvedValue({ data: { items: widgets, totalItems: 2 } });
        show(draw('Widgets', widgetScreens, 'widgets'));
        expect(await screen.findAllByTestId('module-row')).toHaveLength(2);
    });

    it('runs a row action through its filled, encoded path', async () => {
        calls.get.mockResolvedValue({ data: [{ ...widgets[0], code: 'W/1 x' }] });
        calls.request.mockResolvedValue({ data: {} });
        show(draw('Widgets', widgetScreens, 'widgets'));
        await userEvent.click((await screen.findAllByTestId('module-row'))[0]);
        expect(await screen.findByText('POST /api/widgets/W%2F1%20x/retire')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Retire' }));
        await waitFor(() =>
            expect(calls.request).toHaveBeenCalledWith({ method: 'POST', url: '/api/widgets/W%2F1%20x/retire', data: {} }),
        );
    });

    it('says so when there are no rows', async () => {
        calls.get.mockResolvedValue({ data: [] });
        show(draw('Widgets', widgetScreens, 'widgets'));
        expect(await screen.findByTestId('module-table-empty')).toHaveTextContent('No widgets yet.');
    });

    it('says the caller lacks permission on a 403, not the generic failure', async () => {
        calls.get.mockRejectedValue(refusal(403));
        show(draw('Widgets', widgetScreens, 'widgets'));
        expect(await screen.findByText(/You do not have permission to view this module/)).toBeInTheDocument();
    });

    it('keeps the generic failure on a 500', async () => {
        calls.get.mockRejectedValue(refusal(500));
        show(draw('Widgets', widgetScreens, 'widgets'));
        expect(await screen.findByText('Could not load this list.')).toBeInTheDocument();
    });

    it('does not crash on a reply that is not a list', async () => {
        calls.get.mockResolvedValue({ data: 'oops' });
        show(draw('Widgets', widgetScreens, 'widgets'));
        expect(await screen.findByText('The API sent a list this console cannot read.')).toBeInTheDocument();
    });

    it('draws values as text, never as markup', async () => {
        calls.get.mockResolvedValue({ data: [{ ...widgets[0], name: '<img src=x onerror=alert(1)>' }] });
        const { container } = show(draw('Widgets', widgetScreens, 'widgets'));
        await screen.findAllByTestId('module-row');
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    });
});

describe('a form screen from a neutral module', () => {
    it('draws its fields, with a row editor for the list and no JSON box', () => {
        show(draw('Widgets', widgetScreens, 'new-widget'));
        expect(screen.getByLabelText('Code')).toBeInTheDocument();
        expect(screen.getByLabelText('Stock')).toHaveAttribute('type', 'number');
        expect(screen.getByLabelText('Add to Colours')).toBeInTheDocument();
        expect(document.querySelector('textarea')).toBeNull();
        expect(screen.getByRole('button', { name: 'Create widget' })).toBeInTheDocument();
    });

    it('sends the filled fields to the action, leaving an empty one out', async () => {
        calls.request.mockResolvedValue({ data: {} });
        show(draw('Widgets', widgetScreens, 'new-widget'));
        await userEvent.type(screen.getByLabelText('Code'), 'W-9');
        await userEvent.type(screen.getByLabelText('Add to Colours'), 'red{Enter}');
        await userEvent.click(screen.getByRole('button', { name: 'Create widget' }));
        await waitFor(() => expect(calls.request).toHaveBeenCalledTimes(1));
        expect(calls.request).toHaveBeenCalledWith({
            method: 'POST',
            url: '/api/widgets',
            data: { code: 'W-9', colours: ['red'] },
        });
        await waitFor(() => expect(screen.getByLabelText('Code')).toHaveValue(''));
    });

    it('shows what the server refused and keeps the values', async () => {
        calls.request.mockRejectedValue(refusal(400, { errors: { code: ['Code is required.'] } }));
        show(draw('Widgets', widgetScreens, 'new-widget'));
        await userEvent.type(screen.getByLabelText('Code'), 'W');
        await userEvent.click(screen.getByRole('button', { name: 'Create widget' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Code is required.');
        expect(screen.getByLabelText('Code')).toHaveValue('W');
    });

    it('does not call when a field the path needs is empty', async () => {
        const descriptor = JSON.parse(JSON.stringify(widgetScreens));
        descriptor[1].actions[0].path = '/api/widgets/{code}';
        show(draw('Widgets', descriptor, 'new-widget'));
        await userEvent.click(screen.getByRole('button', { name: 'Create widget' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Code is needed.');
        expect(calls.request).not.toHaveBeenCalled();
    });
});

describe('a detail screen from a neutral module', () => {
    it('draws each declared field with its label', async () => {
        calls.get.mockResolvedValue({ data: { total: 12, lastRestock: '2026-12-01T09:30:00Z', open: true, extra: 'ignored' } });
        show(draw('Widgets', widgetScreens, 'summary'));
        const detail = await screen.findByTestId('module-detail');
        expect(within(detail).getByText('Total')).toBeInTheDocument();
        expect(within(detail).getByText('12')).toBeInTheDocument();
        expect(within(detail).getByText('Last restock')).toBeInTheDocument();
        expect(within(detail).getByText('2026-12-01')).toBeInTheDocument();
        expect(within(detail).getByText('On')).toBeInTheDocument();
        expect(within(detail).queryByText('ignored')).toBeNull();
        expect(calls.get).toHaveBeenCalledWith('/api/widgets/summary');
    });

    it('draws the first record when the route sends a list', async () => {
        calls.get.mockResolvedValue({ data: [{ total: 3 }, { total: 9 }] });
        show(draw('Widgets', widgetScreens, 'summary'));
        expect(await screen.findByText('3')).toBeInTheDocument();
        expect(screen.queryByText('9')).toBeNull();
    });

    it('says when the route sends nothing it can show', async () => {
        calls.get.mockResolvedValue({ data: null });
        show(draw('Widgets', widgetScreens, 'summary'));
        expect(await screen.findByText(/sent nothing this console can show/)).toBeInTheDocument();
    });

    it('says the caller lacks permission on a 403', async () => {
        calls.get.mockRejectedValue(refusal(403));
        show(draw('Widgets', widgetScreens, 'summary'));
        expect(await screen.findByText(/You do not have permission/)).toBeInTheDocument();
    });
});

describe('a screen backed by a content type', () => {
    it('says the console cannot draw it yet, and calls nothing', () => {
        const typed = [{ ...JSON.parse(JSON.stringify(widgetScreens[0])), route: null, contentType: 'Widget' }];
        show(draw('Widgets', typed, 'widgets'));
        expect(screen.getByText(/cannot draw a screen backed by a content type/)).toBeInTheDocument();
        expect(calls.get).not.toHaveBeenCalled();
    });
});

describe('Feature Flags drawn from its declared screens', () => {
    const flags = [
        {
            key: 'a/b c',
            description: 'Gradual rollout',
            enabled: false,
            tenantSlugs: ['north'],
            userEmails: [],
            rolloutPercent: 40,
            isPublic: false,
            visibility: 'Admin',
            updatedAt: '2026-12-01T09:30:00Z',
        },
        {
            key: 'beta',
            description: '',
            enabled: true,
            tenantSlugs: [],
            userEmails: [],
            rolloutPercent: 100,
            isPublic: true,
            visibility: 'Public',
            updatedAt: '2026-11-20T00:00:00Z',
        },
    ];

    it('lists each flag with its key, rollout, visibility, updated date and switch', async () => {
        calls.get.mockResolvedValue({ data: flags });
        show(draw('FeatureFlags', featureFlagScreens, 'flags'));
        const rows = await screen.findAllByTestId('module-row');
        expect(rows).toHaveLength(2);
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual([
            'Key',
            'Enabled',
            'Rollout percent',
            'Visibility',
            'Updated',
        ]);
        const first = within(rows[0]);
        expect(first.getByText('a/b c')).toBeInTheDocument();
        expect(first.getByText('40')).toBeInTheDocument();
        expect(first.getByText('Admin')).toBeInTheDocument();
        expect(first.getByText('2026-12-01')).toBeInTheDocument();
        expect(first.getByRole('switch', { name: 'a/b c' })).not.toBeChecked();
        expect(within(rows[1]).getByRole('switch', { name: 'beta' })).toBeChecked();
        expect(calls.get).toHaveBeenCalledWith('/api/feature-flags/admin');
    });

    it('turns a flag on through the toggle route, with the key encoded', async () => {
        calls.get.mockResolvedValue({ data: flags });
        calls.request.mockResolvedValue({ data: {} });
        show(draw('FeatureFlags', featureFlagScreens, 'flags'));
        await userEvent.click(await screen.findByRole('switch', { name: 'a/b c' }));
        await waitFor(() =>
            expect(calls.request).toHaveBeenCalledWith({
                method: 'POST',
                url: '/api/feature-flags/admin/a%2Fb%20c/toggle',
                data: {},
            }),
        );
    });

    it('shows the description and targeting in the drawer, with the toggle and delete actions', async () => {
        calls.get.mockResolvedValue({ data: flags });
        show(draw('FeatureFlags', featureFlagScreens, 'flags'));
        await userEvent.click((await screen.findAllByTestId('module-row'))[0]);
        expect(await screen.findByText('POST /api/feature-flags/admin/a%2Fb%20c/toggle')).toBeInTheDocument();
        expect(screen.getByText('Gradual rollout')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Turn on' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    });

    it('says the caller lacks permission on a 403, as the module page did', async () => {
        calls.get.mockRejectedValue(refusal(403));
        show(draw('FeatureFlags', featureFlagScreens, 'flags'));
        expect(await screen.findByText(/You do not have permission to view this module/)).toBeInTheDocument();
    });

    it('draws the flag form with a row editor for tenant slugs and user emails', () => {
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        for (const name of ['Key', 'Description', 'Rollout percent', 'Visibility']) {
            expect(screen.getByLabelText(name)).toBeInTheDocument();
        }
        expect(screen.getByRole('switch')).toBeInTheDocument();
        expect(screen.getByLabelText('Add to Tenant slugs')).toBeInTheDocument();
        expect(screen.getByLabelText('Add to User emails')).toBeInTheDocument();
        expect(document.querySelector('textarea[id="tenantSlugs"]')).toBeNull();
        expect(screen.getByRole('button', { name: 'Save flag' })).toBeInTheDocument();
    });

    it('saves a flag to the admin route with its lists as lists', async () => {
        calls.get.mockResolvedValue({ data: flags });
        calls.request.mockResolvedValue({ data: {} });
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Key'), 'new-flag');
        await userEvent.type(screen.getByLabelText('Add to Tenant slugs'), 'north{Enter}');
        await userEvent.click(screen.getByRole('switch'));
        await userEvent.click(screen.getByRole('button', { name: 'Save flag' }));
        await waitFor(() => expect(calls.request).toHaveBeenCalledTimes(1));
        expect(calls.request).toHaveBeenCalledWith({
            method: 'POST',
            url: '/api/feature-flags/admin',
            data: { key: 'new-flag', enabled: true, tenantSlugs: ['north'], userEmails: [] },
        });
    });

    it('refuses a key that is already listed, so saving cannot wipe that flag', async () => {
        calls.get.mockResolvedValue({ data: flags });
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Key'), '  BETA ');
        await userEvent.click(screen.getByRole('button', { name: 'Save flag' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('"BETA" already exists in Feature flags');
        expect(calls.request).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Key')).toHaveValue('  BETA ');
    });

    it('compares keys trimmed and lower-cased', async () => {
        calls.get.mockResolvedValue({ data: flags });
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Key'), 'A/B C');
        await userEvent.click(screen.getByRole('button', { name: 'Save flag' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
        expect(calls.request).not.toHaveBeenCalled();
    });

    it('does not post when the list cannot be read to check the key', async () => {
        calls.get.mockRejectedValue(refusal(403));
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Key'), 'fresh');
        await userEvent.click(screen.getByRole('button', { name: 'Save flag' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not check whether "fresh" already exists');
        expect(calls.request).not.toHaveBeenCalled();
    });

    it('keeps the text typed in a list box when the form is saved with Enter in another field', async () => {
        calls.get.mockResolvedValue({ data: flags });
        calls.request.mockResolvedValue({ data: {} });
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Add to Tenant slugs'), 'north');
        await userEvent.type(screen.getByLabelText('Key'), 'fresh{Enter}');
        await waitFor(() => expect(calls.request).toHaveBeenCalledTimes(1));
        expect(calls.request.mock.calls[0][0].data).toMatchObject({ key: 'fresh', tenantSlugs: ['north'] });
    });

    it('keeps the text typed in a list box when Save is pressed', async () => {
        calls.get.mockResolvedValue({ data: flags });
        calls.request.mockResolvedValue({ data: {} });
        show(draw('FeatureFlags', featureFlagScreens, 'flag'));
        await userEvent.type(screen.getByLabelText('Key'), 'fresh');
        await userEvent.type(screen.getByLabelText('Add to User emails'), 'a@example.com');
        await userEvent.click(screen.getByRole('button', { name: 'Save flag' }));
        await waitFor(() => expect(calls.request).toHaveBeenCalledTimes(1));
        expect(calls.request.mock.calls[0][0].data).toMatchObject({ userEmails: ['a@example.com'] });
    });
});

describe('a row whose value would leave the module', () => {
    it('is not offered the action, and the toggle is not called', async () => {
        calls.get.mockResolvedValue({ data: [{ ...widgets[0], code: '..' }, widgets[1]] });
        show(draw('Widgets', widgetScreens, 'widgets'));
        const rows = await screen.findAllByTestId('module-row');
        await userEvent.click(rows[0]);
        expect(await screen.findByText('GET /api/widgets')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Retire' })).toBeNull();
    });

    it('is not called from a form either', async () => {
        const descriptor = JSON.parse(JSON.stringify(widgetScreens));
        descriptor[1].actions[0].path = '/api/widgets/{code}';
        show(draw('Widgets', descriptor, 'new-widget'));
        await userEvent.type(screen.getByLabelText('Code'), '..');
        await userEvent.click(screen.getByRole('button', { name: 'Create widget' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Code cannot be "." or "..".');
        expect(calls.request).not.toHaveBeenCalled();
    });
});
