import { test, expect, type Page, type Request } from '@playwright/test';
import { SUPPORTED_CONTRACT } from '../src/lib/api-contract';
import { authed, pageOf, stubContentTypes, stubShell } from './helpers';

/**
 * The Overview: where each stat card leads, and what the page does against a core that has no
 * GET /api/overview.
 *
 * The cards are links, so the first group clicks each one and checks two things on the far side:
 * the address, and the filter the destination really shows (the pressed chip, and the status the
 * page asked the API for). A card that linked to the right address but landed on an unfiltered
 * list, or the other way round, fails one of them.
 */

const BLOG = {
    name: 'blogpost',
    displayName: 'Blog posts',
    isSingleton: false,
    fields: [{ name: 'Title', displayName: 'Title', type: 'string', isRequired: true }],
};

function entry(id: string, title: string, status: 'Published' | 'Draft') {
    return {
        id,
        contentType: 'blogpost',
        data: { Title: title },
        status,
        sensitivity: 'Public',
        version: 1,
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
        updatedAt: new Date(Date.now() - 3_600_000).toISOString(),
    };
}

const ENTRIES = [
    entry('11111111-1111-4111-8111-111111111111', 'Published post', 'Published'),
    entry('22222222-2222-4222-8222-222222222222', 'Draft post', 'Draft'),
];

function run(id: string, workflowName: string, status: string) {
    return {
        id,
        workflowDefinitionId: 'wf-1',
        workflowName,
        contentId: '11111111-1111-4111-8111-111111111111',
        contentType: 'blogpost',
        triggerEvent: 'ContentPublished',
        status,
        createdAt: new Date(Date.now() - 3_600_000).toISOString(),
        completedAt: new Date().toISOString(),
        abandonedAt: null,
        actions: [],
    };
}

const RUNS = [
    run('run-ok', 'Tidy the index', 'Succeeded'),
    run('run-bad', 'Push to the CDN', 'Failed'),
    run('run-partly', 'Announce a post', 'PartiallyFailed'),
];

/** The totals the Overview sample requests report. The lists themselves hold the three runs above. */
interface Totals {
    published: number;
    drafts: number;
    runs: number;
    failed: number;
    partly: number;
}

const SAMPLE_SIZE = '100';

/** The first contract of a core that takes `range` on GET /api/overview. */
const RANGE_CONTRACT = 17;

interface ServeOptions {
    /** The contract the API reports. Left out, the newest the console speaks, which has the range. */
    contract?: number;
    /** False answers GET /api/overview with a 404, as a core without the route does. */
    overview?: boolean;
}

/** What GET /api/overview answers for the counts of the two summary cards, with core's own field names. */
function summary(failed: number, runs24h: number, prior: number | null = null) {
    return {
        verdict: 'ok',
        headline: 'All systems normal',
        health: { verdict: 'ok', items: [] },
        needsYou: [],
        counts: { failedRuns: { current: failed, prior } },
        workflows: { runs24h, successRate: 1, verdict: 'ok', summary: '' },
    };
}

/**
 * Answers every route the Overview and its two destinations read. Anything not named here is a 404,
 * which is how an API without that route answers, so a screen that needs more says so by failing.
 */
async function serve(page: Page, totals: Totals, { contract = SUPPORTED_CONTRACT.max, overview = true }: ServeOptions = {}) {
    await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
    await authed(page, contract);
    await stubShell(page);
    await stubContentTypes(page, [BLOG]);
    if (overview) {
        // Workflow runs and Failures read the summary, so it carries the numbers the lists report.
        await page.route('**/api/overview**', (route) => route.fulfill({ json: summary(totals.failed + totals.partly, totals.runs) }));
    }

    await page.route('**/api/contents/counts**', (route) =>
        route.fulfill({ json: { total: 2, draft: 1, published: 1, archived: 0, scheduled: 0 } })
    );
    await page.route(/\/api\/contents(\?|$)/, (route) => {
        const params = new URL(route.request().url()).searchParams;
        const status = params.get('status');
        // The sidebar asks for its entries count with no status. Leave that to the shell's answer.
        if (!status) return route.fallback();
        const items = ENTRIES.filter((e) => e.status === status);
        // The Overview card reads a page of 100 and takes its total. The Entries list reads its own.
        if (params.get('pageSize') !== SAMPLE_SIZE) return route.fulfill({ json: pageOf(items) });
        const totalItems = status === 'Published' ? totals.published : totals.drafts;
        return route.fulfill({ json: { ...pageOf(items), totalItems } });
    });
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.has('changedSince')) return route.fulfill({ json: { ...pageOf([]), cursor: 'quiet' } });
        const status = params.get('status');
        const items = status ? RUNS.filter((r) => r.status === status) : RUNS;
        if (params.get('pageSize') !== SAMPLE_SIZE) return route.fulfill({ json: pageOf(items) });
        const totalItems = status === 'Failed' ? totals.failed : status === 'PartiallyFailed' ? totals.partly : totals.runs;
        return route.fulfill({ json: { ...pageOf(items), totalItems } });
    });
    await page.route(/\/api\/workflow-runs\/[^/]+$/, (route) => {
        const id = route.request().url().split('/').pop() as string;
        const found = RUNS.find((r) => r.id === id);
        return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404, json: {} });
    });
}

/** The stat card with this label. Scoped to the page body so the sidebar's own links are not caught. */
function card(page: Page, label: string) {
    return page.getByRole('main').getByRole('link', { name: new RegExp(`^${label}`) });
}

/** The request the destination screen makes for its own list, by page size. */
function listRequest(path: string, pageSize: string) {
    return (request: Request) => {
        const url = new URL(request.url());
        return url.pathname === path && url.searchParams.get('pageSize') === pageSize;
    };
}

test.describe('the stat cards lead to a filtered list', () => {
    test.beforeEach(async ({ page }) => {
        await serve(page, { published: 7, drafts: 4, runs: 20, failed: 3, partly: 1 });
        await page.goto('/');
        // The cards read their totals before the links are trusted: Failures picks its target from them.
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
        await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('4');
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('20');
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('4');
        await expect(card(page, 'Failures').getByText('4 for you', { exact: true })).toBeVisible();
    });

    test('Published opens Entries filtered to Published', async ({ page }) => {
        const asked = page.waitForRequest(listRequest('/api/contents', '20'));
        await card(page, 'Published').click();

        await expect(page).toHaveURL('/content?status=Published');
        const filter = page.getByRole('group', { name: 'Filter by status' });
        await expect(filter.getByRole('button', { pressed: true })).toHaveCount(1);
        await expect(filter.getByRole('button', { name: /^Published\b/, pressed: true })).toBeVisible();
        expect((await asked).url()).toContain('status=Published');
        await expect(page.getByRole('link', { name: 'Published post' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Draft post' })).toHaveCount(0);
    });

    test('Drafts opens Entries filtered to Draft', async ({ page }) => {
        const asked = page.waitForRequest(listRequest('/api/contents', '20'));
        await card(page, 'Drafts').click();

        await expect(page).toHaveURL('/content?status=Draft');
        const filter = page.getByRole('group', { name: 'Filter by status' });
        await expect(filter.getByRole('button', { pressed: true })).toHaveCount(1);
        await expect(filter.getByRole('button', { name: /^Draft\b/, pressed: true })).toBeVisible();
        expect((await asked).url()).toContain('status=Draft');
        await expect(page.getByRole('link', { name: 'Draft post' })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Published post' })).toHaveCount(0);
    });

    test('Workflow runs opens the list on every status', async ({ page }) => {
        const asked = page.waitForRequest(listRequest('/api/workflow-runs', '25'));
        await card(page, 'Workflow runs').click();

        await expect(page).toHaveURL('/workflow-runs');
        const filter = page.getByRole('group', { name: 'Filter runs by status' });
        await expect(filter.getByRole('button', { pressed: true })).toHaveCount(1);
        await expect(filter.getByRole('button', { name: /^Every status\b/, pressed: true })).toBeVisible();
        expect(new URL((await asked).url()).searchParams.has('status')).toBe(false);
        const list = page.getByRole('list', { name: 'Runs' });
        await expect(list.getByText('Tidy the index')).toBeVisible();
        await expect(list.getByText('Push to the CDN')).toBeVisible();
        await expect(list.getByText('Announce a post')).toBeVisible();
    });

    test('Failures opens runs filtered to Failed when Failed is the larger count', async ({ page }) => {
        const asked = page.waitForRequest(listRequest('/api/workflow-runs', '25'));
        await card(page, 'Failures').click();

        await expect(page).toHaveURL('/workflow-runs?status=Failed');
        const filter = page.getByRole('group', { name: 'Filter runs by status' });
        await expect(filter.getByRole('button', { pressed: true })).toHaveCount(1);
        await expect(filter.getByRole('button', { name: /^Failed\b/, pressed: true })).toBeVisible();
        expect(new URL((await asked).url()).searchParams.get('status')).toBe('Failed');
        const list = page.getByRole('list', { name: 'Runs' });
        await expect(list.getByText('Push to the CDN')).toBeVisible();
        await expect(list.getByText('Announce a post')).toHaveCount(0);
    });
});

test('Failures opens runs filtered to Partly failed when that is the larger count', async ({ page }) => {
    await serve(page, { published: 7, drafts: 4, runs: 20, failed: 1, partly: 4 });
    await page.goto('/');
    await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('5');
    await expect(card(page, 'Failures').getByText('5 for you', { exact: true })).toBeVisible();

    const asked = page.waitForRequest(listRequest('/api/workflow-runs', '25'));
    await card(page, 'Failures').click();

    await expect(page).toHaveURL('/workflow-runs?status=PartiallyFailed');
    const filter = page.getByRole('group', { name: 'Filter runs by status' });
    await expect(filter.getByRole('button', { pressed: true })).toHaveCount(1);
    await expect(filter.getByRole('button', { name: /^Partly failed\b/, pressed: true })).toBeVisible();
    expect(new URL((await asked).url()).searchParams.get('status')).toBe('PartiallyFailed');
    const list = page.getByRole('list', { name: 'Runs' });
    await expect(list.getByText('Announce a post')).toBeVisible();
    await expect(list.getByText('Push to the CDN')).toHaveCount(0);
});

test.describe('the verdict line and the blocks that read GET /api/overview', () => {
    const TOTALS: Totals = { published: 7, drafts: 4, runs: 20, failed: 0, partly: 0 };

    test('against a core without the route, the line says the status is unknown and the page stays quiet', async ({ page }) => {
        await serve(page, TOTALS, { overview: false });
        const asked = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/overview');
        await page.goto('/');

        expect((await asked).status()).toBe(404);
        await expect(page.getByRole('status').filter({ hasText: 'Status unknown' })).toBeVisible();
        // The block that has nothing to read leaves itself out. The ones with their own fallback stay.
        await expect(page.getByRole('heading', { name: 'Today at a glance' })).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
        // A route a core does not have is not a failure to tell anyone about: no toast.
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        // The two cards that read it say they do not know. The two that read lists keep their numbers.
        await expect(card(page, 'Workflow runs').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Failures').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
        await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('4');
    });

    test('when core answers, the line and the glance card show what it said', async ({ page }) => {
        await serve(page, TOTALS);
        await page.route('**/api/overview', (route) =>
            route.fulfill({
                json: {
                    verdict: 'warn',
                    headline: '1 warning',
                    health: { verdict: 'ok', items: [] },
                    needsYou: [
                        { id: 'mail.bounces', severity: 'warn', text: '2 email bounces to look at.', ref: { kind: 'mailBounces' }, resolvable: true },
                    ],
                },
            })
        );
        await page.goto('/');

        await expect(page.getByRole('status').filter({ hasText: '1 warning. 1 thing needs you.' })).toBeVisible();
        await expect(page.getByRole('status').filter({ hasText: 'Status unknown' })).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Today at a glance' })).toBeVisible();
    });
});

test.describe('the Workflow runs and Failures cards read the summary for the range', () => {
    const TOTALS: Totals = { published: 7, drafts: 4, runs: 20, failed: 0, partly: 0 };

    test('a new range asks the summary again and the two cards show its numbers', async ({ page }) => {
        await serve(page, TOTALS);
        const byRange: Record<string, [number, number]> = { '7d': [2, 21], '30d': [5, 22], '90d': [9, 23] };
        await page.route(/\/api\/overview\?/, (route) => {
            const range = new URL(route.request().url()).searchParams.get('range') ?? '';
            const [failed, runs] = byRange[range] ?? [0, 0];
            return route.fulfill({ json: summary(failed, runs, 1) });
        });
        await page.goto('/');

        // The Overview opens on 30 days.
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('5');
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('22');

        const asked = page.waitForRequest((request) => request.url().includes('/api/overview?range=7d'));
        await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: '7 days' }).click();
        await asked;
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('2');
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('21');
        // The list cards keep their totals.
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
    });

    test('each of the two says where its number comes from', async ({ page }) => {
        await serve(page, TOTALS);
        await page.goto('/');

        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('0');
        await expect(card(page, 'Workflow runs')).toHaveAttribute('title', /overview summary/);
        await expect(card(page, 'Failures')).toHaveAttribute('title', /overview summary.*last 30 days/);
        await expect(card(page, 'Published')).toHaveAttribute('title', /entries list/);
    });

    test('a core older than the range shows both as unknown, with no toast', async ({ page }) => {
        await serve(page, TOTALS, { contract: RANGE_CONTRACT - 1 });
        await page.goto('/');

        await expect(card(page, 'Workflow runs').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Failures').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    });

    for (const status of [403, 500]) {
        test(`a ${status} from the summary shows both as unknown, with no toast`, async ({ page }) => {
            await serve(page, TOTALS);
            await page.route('**/api/overview**', (route) => route.fulfill({ status, json: {} }));
            await page.goto('/');

            await expect(card(page, 'Workflow runs').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Failures').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('4');
            await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        });
    }
});
