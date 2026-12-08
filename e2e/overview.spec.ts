import { test, expect, type Page, type Request } from '@playwright/test';
import { runWindowBody, type RunsAnswer } from '../src/test/run-window-fixture';
import { entryWindowBody } from '../src/test/entry-window-fixture';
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

/** The totals the Overview reads report. The run lists themselves hold the three runs above. */
interface Totals {
    published: number;
    drafts: number;
    runs: number;
    failed: number;
    partly: number;
}

const SAMPLE_SIZE = '100';

/** The days a read with a window asks for: its `range`, or 90 for a `from`. */
const daysOf = (params: URLSearchParams) => (params.has('range') ? Number.parseInt(params.get('range') as string, 10) : 90);

/** What the run counts say for these totals, in a window of any length. */
const countsOf = (totals: Totals): RunsAnswer => ({
    current: { Succeeded: totals.runs - totals.failed - totals.partly, Failed: totals.failed, PartiallyFailed: totals.partly },
});

/**
 * Answers every route the Overview and its two destinations read. Anything not named here is a 404,
 * which is how an API without that route answers, so a screen that needs more says so by failing.
 */
async function serve(page: Page, totals: Totals) {
    await page.route('**/api/**', (route) => route.fulfill({ status: 404, json: {} }));
    await authed(page);
    await stubShell(page);
    await stubContentTypes(page, [BLOG]);

    await page.route('**/api/contents/counts**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        // The Overview's cards: the counts of a window, with a series.
        if (params.has('series')) {
            return route.fulfill({
                json: entryWindowBody({ current: { published: totals.published, draft: totals.drafts } }, daysOf(params), Date.now()),
            });
        }
        return route.fulfill({ json: { total: 2, draft: 1, published: 1, archived: 0, scheduled: 0 } });
    });
    await page.route(/\/api\/contents(\?|$)/, (route) => {
        const params = new URL(route.request().url()).searchParams;
        const status = params.get('status');
        // The sidebar asks for its entries count with no status. Leave that to the shell's answer.
        if (!status) return route.fallback();
        const items = ENTRIES.filter((e) => e.status === status);
        return route.fulfill({ json: pageOf(items) });
    });
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.has('changedSince')) return route.fulfill({ json: { ...pageOf([]), cursor: 'quiet' } });
        // The Overview's cards: the counts of a window, with a series, on a page of one row.
        if (params.has('series')) {
            return route.fulfill({ json: runWindowBody(countsOf(totals), daysOf(params), Date.now()) });
        }
        const status = params.get('status');
        const items = status ? RUNS.filter((r) => r.status === status) : RUNS;
        const size = params.get('pageSize');
        // The needs-you and system strip samples read 100 rows, and the Failures link reads their totals.
        if (size !== SAMPLE_SIZE) return route.fulfill({ json: pageOf(items) });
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
        // The cards read their numbers before the links are trusted: Failures picks its target from the run totals.
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
        await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('4');
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('20');
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('4');
        await expect(card(page, 'Failures').getByText(/^4 in 30 days/)).toBeVisible();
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
    await expect(card(page, 'Failures').getByText(/^5 in 30 days/)).toBeVisible();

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
        await serve(page, TOTALS);
        const asked = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/overview');
        await page.goto('/');

        expect((await asked).status()).toBe(404);
        await expect(page.getByRole('status').filter({ hasText: 'Status unknown' })).toBeVisible();
        // The block that has nothing to read leaves itself out. The ones with their own fallback stay.
        await expect(page.getByRole('heading', { name: 'Today at a glance' })).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
        // A route a core does not have is not a failure to tell anyone about: no toast.
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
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

test.describe('the Workflow runs and Failures cards read the run counts of the range', () => {
    const TOTALS: Totals = { published: 7, drafts: 4, runs: 20, failed: 0, partly: 0 };

    test('a new range asks for its window again and the two cards show its numbers', async ({ page }) => {
        await serve(page, TOTALS);
        const byRange: Record<string, RunsAnswer> = {
            '7d': { current: { Succeeded: 19, Failed: 2 }, previous: { Failed: 1 } },
            '30d': { current: { Succeeded: 17, Failed: 5 }, previous: { Failed: 3 } },
        };
        await page.route(/\/api\/workflow-runs\?.*series=/, (route) => {
            const params = new URL(route.request().url()).searchParams;
            const answer = byRange[`${params.get('range')}`];
            return route.fulfill({ json: runWindowBody(answer, daysOf(params), Date.now()) });
        });
        await page.goto('/');

        // The Overview opens on 30 days.
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('5');
        await expect(card(page, 'Failures').getByText('5 in 30 days, 2 more', { exact: true })).toBeVisible();
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('22');

        const asked = page.waitForRequest((request) => request.url().includes('series=day') && request.url().includes('range=7d'));
        await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: '7 days' }).click();
        await asked;
        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('2');
        await expect(card(page, 'Failures').getByText('2 in 7 days, 1 more', { exact: true })).toBeVisible();
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('21');
        // The list cards keep their totals.
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
    });

    test('each of the two says where its number comes from', async ({ page }) => {
        await serve(page, TOTALS);
        await page.goto('/');

        await expect(card(page, 'Failures').getByTestId('stat-value')).toHaveText('0');
        await expect(card(page, 'Workflow runs')).toHaveAttribute('title', /run counts for the last 30 days/);
        await expect(card(page, 'Failures')).toHaveAttribute('title', /Failed plus Partly failed/);
        await expect(card(page, 'Published')).toHaveAttribute('title', /entry counts for the last 30 days.*now Published/);
        await expect(card(page, 'Drafts')).toHaveAttribute('title', /entry counts for the last 30 days.*still Draft/);
    });

    test('a core that counts every run, not a window, shows both as unknown', async ({ page }) => {
        await serve(page, TOTALS);
        await page.route(/\/api\/workflow-runs\?.*series=/, (route) =>
            route.fulfill({ json: { ...runWindowBody(countsOf(TOTALS), 30, Date.now()), window: undefined, previousStatusCounts: undefined } })
        );
        await page.goto('/');

        await expect(card(page, 'Workflow runs').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Failures').getByText('Unknown', { exact: true })).toBeVisible();
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('7');
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    });

    for (const status of [404, 403, 500]) {
        test(`a ${status} from the run counts shows both as unknown, with no toast`, async ({ page }) => {
            await serve(page, TOTALS);
            await page.route(/\/api\/workflow-runs\?.*series=/, (route) => route.fulfill({ status, json: {} }));
            await page.goto('/');

            await expect(card(page, 'Workflow runs').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Failures').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('4');
            await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        });
    }
});

test.describe('the Published and Drafts cards read the entry counts of the range', () => {
    const TOTALS: Totals = { published: 7, drafts: 4, runs: 20, failed: 0, partly: 0 };

    test('a new range asks for its window again and the two cards show its numbers', async ({ page }) => {
        await serve(page, TOTALS);
        await page.route('**/api/contents/counts**', (route) => {
            const params = new URL(route.request().url()).searchParams;
            const current = params.get('range') === '7d' ? { published: 2, draft: 1 } : { published: 9, draft: 6 };
            const previous = params.get('range') === '7d' ? { published: 1, draft: 3 } : { published: 6, draft: 6 };
            return route.fulfill({ json: entryWindowBody({ current, previous }, daysOf(params), Date.now()) });
        });
        await page.goto('/');

        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('9');
        // Core sends an earlier window, and the two entry cards draw no change against it.
        await expect(card(page, 'Published').getByText(/vs prior|more|fewer|new/)).toHaveCount(0);
        await expect(card(page, 'Published').getByText('Created in 30 days, now published')).toBeVisible();
        await expect(card(page, 'Drafts').getByTestId('stat-value')).toHaveText('6');

        const asked = page.waitForRequest((request) => request.url().includes('contents/counts') && request.url().includes('range=7d'));
        await page.getByRole('group', { name: 'Range' }).getByRole('button', { name: '7 days' }).click();
        await asked;
        await expect(card(page, 'Published').getByTestId('stat-value')).toHaveText('2');
        await expect(card(page, 'Drafts').getByText(/vs prior|more|fewer|new/)).toHaveCount(0);
        await expect(card(page, 'Published').getByText('Created in 7 days, now published')).toBeVisible();
    });

    test('a core that counts every entry, not a window, shows both as unknown with the reason', async ({ page }) => {
        await serve(page, TOTALS);
        await page.route('**/api/contents/counts**', (route) =>
            route.fulfill({ json: entryWindowBody({ current: { published: 7, draft: 4 }, older: true }, 30, Date.now()) })
        );
        await page.goto('/');

        for (const label of ['Published', 'Drafts']) {
            await expect(card(page, label).getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, label).getByText('Needs barakoCMS 5.6.0 or later')).toBeVisible();
        }
        await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('20');
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
    });

    for (const status of [404, 403, 500]) {
        test(`a ${status} from the entry counts shows both as unknown, with no toast`, async ({ page }) => {
            await serve(page, TOTALS);
            await page.route('**/api/contents/counts**', (route) => route.fulfill({ status, json: {} }));
            await page.goto('/');

            await expect(card(page, 'Published').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Drafts').getByText('Unknown', { exact: true })).toBeVisible();
            await expect(card(page, 'Workflow runs').getByTestId('stat-value')).toHaveText('20');
            await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
        });
    }
});
