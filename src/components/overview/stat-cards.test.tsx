import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn() } };
});

// The cards never raise a toast. A spy on the module the app's toasts come from says so.
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const { api } = await import('@/lib/api');
const { __resetContractForTests, recordContractVersion } = await import('@/lib/api-contract');
const { StatCards } = await import('./stat-cards');
const { RangeSwitch } = await import('./overview-header');
import type { Range } from '@/lib/overview';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const daysAgo = (d: number) => ({ createdAt: new Date(NOW - d * 86_400_000).toISOString() });
const fail = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

/** The two numbers the summary gives the cards. `null` is a part core left out for this caller. */
interface Summary {
    failed: { current: number; prior?: number | null } | null;
    runs24h: number | null;
}

interface Lists {
    published: unknown[];
    drafts: unknown[];
    runs: unknown[];
    failed: unknown[];
    partial?: unknown[];
    totals?: { published?: number; drafts?: number; runs?: number; failed?: number; partial?: number };
    failing?: 'published';
    /**
     * What GET /api/overview answers for a range key (7d, 30d, 90d): a summary, or an HTTP status
     * to fail with. Left out, it answers the numbers the lists hold.
     */
    overview?: Summary | number | ((range: string | undefined) => Summary | number);
}

const summaryBody = (s: Summary) => ({
    data: {
        verdict: 'ok',
        headline: 'All systems normal',
        counts: { failedRuns: s.failed ? { prior: null, ...s.failed } : null },
        workflows: s.runs24h == null ? null : { runs24h: s.runs24h, successRate: 1, verdict: 'ok', summary: '' },
        needsYou: [],
    },
});

function answer(l: Lists) {
    vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: unknown }) => {
        const params = config?.params as { status?: unknown; range?: string } | undefined;
        const status = params?.status;
        const pick = (items: unknown[], total?: number) => ({
            data: { items, totalItems: total ?? items.length, page: 1, pageSize: 100, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
        });
        if (url === '/api/overview') {
            const said =
                typeof l.overview === 'function'
                    ? l.overview(params?.range)
                    : (l.overview ?? { failed: { current: (l.totals?.failed ?? l.failed.length) + (l.totals?.partial ?? l.partial?.length ?? 0) }, runs24h: l.totals?.runs ?? l.runs.length });
            if (typeof said === 'number') throw fail(said);
            return summaryBody(said);
        }
        if (url === '/api/contents') {
            if (status === 'Published') {
                if (l.failing === 'published') throw new Error('boom');
                return pick(l.published, l.totals?.published);
            }
            return pick(l.drafts, l.totals?.drafts);
        }
        if (url === '/api/workflow-runs') {
            if (status === 'Failed') return pick(l.failed, l.totals?.failed);
            if (status === 'PartiallyFailed') return pick(l.partial ?? [], l.totals?.partial);
            return pick(l.runs, l.totals?.runs);
        }
        throw new Error(`unexpected ${url}`);
    });
}

function renderCards(range: Range) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <StatCards range={range} now={NOW} />
        </QueryClientProvider>,
    );
}

const card = async (label: string) => (await screen.findByText(label)).closest('a') as HTMLElement;
const summaryCalls = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/overview');

beforeEach(() => {
    vi.clearAllMocks();
    __resetContractForTests();
});

describe('the stat cards', () => {
    it('read Published and Drafts from the list totals, and the other two from the summary', async () => {
        // The run lists hold other totals than the summary: a card that read them would show 999 and 77.
        answer({
            published: [daysAgo(1)],
            drafts: [daysAgo(1)],
            runs: [daysAgo(1)],
            failed: [],
            totals: { published: 42, drafts: 5, runs: 999, failed: 77 },
            overview: { runs24h: 318, failed: { current: 6, prior: null } },
        });
        renderCards(30);
        expect(await within(await card('Published')).findByText('42')).toBeInTheDocument();
        expect(await within(await card('Drafts')).findByText('5')).toBeInTheDocument();
        expect(await within(await card('Workflow runs')).findByText('318')).toBeInTheDocument();
        expect(await within(await card('Failures')).findByText('6', { selector: 'span.font-display' })).toBeInTheDocument();
        expect(screen.queryByText('999')).not.toBeInTheDocument();
        expect(screen.queryByText('77')).not.toBeInTheDocument();
    });

    it('ask for one bounded page of each list, and the summary once for the range', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [] });
        renderCards(30);
        await within(await card('Published')).findByText('0');
        await within(await card('Workflow runs')).findByText('0');
        const calls = vi.mocked(api.get).mock.calls;
        // Entries Published and Draft, runs Failed and Partly failed (to pick the Failures target), the summary.
        expect(calls).toHaveLength(5);
        expect(summaryCalls()).toHaveLength(1);
        for (const [url, config] of calls) {
            if (url === '/api/overview') continue;
            expect((config as { params: { pageSize: number } }).params.pageSize).toBe(100);
        }
    });

    it('mark Failures as needing attention only when there are failures', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: { runs24h: 0, failed: { current: 2 } } });
        const first = renderCards(30);
        const failures = await card('Failures');
        expect(await within(failures).findByText('2 for you')).toBeInTheDocument();
        first.unmount();

        answer({ published: [], drafts: [], runs: [], failed: [] });
        renderCards(30);
        expect(await within(await card('Failures')).findByText('None')).toBeInTheDocument();
        expect(screen.queryByText(/for you/)).not.toBeInTheDocument();
    });

    it('draw twelve bars and the change against the range before, as a sentence', async () => {
        // 18 in the last 7 days, 12 in the 7 before: +50% vs prior.
        const published = [
            ...Array.from({ length: 18 }, (_, i) => daysAgo(1 + (i % 5))),
            ...Array.from({ length: 12 }, (_, i) => daysAgo(8 + (i % 5))),
        ];
        answer({ published, drafts: [], runs: [], failed: [] });
        renderCards(7);
        const published_ = await card('Published');
        expect(await within(published_).findByText('+50% vs prior')).toBeInTheDocument();
        expect(within(published_).getByTestId('spark').children).toHaveLength(12);
    });

    it('tell a small change as a count', async () => {
        // 3 in the last 7 days, 6 in the 7 before.
        const drafts = [daysAgo(1), daysAgo(2), daysAgo(3), ...[8, 9, 10, 11, 12, 13].map(daysAgo)];
        answer({ published: [], drafts, runs: [], failed: [] });
        renderCards(7);
        expect(await within(await card('Drafts')).findByText('3 fewer')).toBeInTheDocument();
    });

    it('leave the change figure out when the sample cannot reach back two ranges', async () => {
        // This stub answers every route with a list page, so the summary is a body the console cannot read.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(api.get).mockImplementation(async (_url: string, config?: { params?: unknown }) => ({
            data: {
                items: (config?.params as { status?: unknown } | undefined)?.status === 'Published' ? [daysAgo(1), daysAgo(2)] : [],
                totalItems: (config?.params as { status?: unknown } | undefined)?.status === 'Published' ? 500 : 0,
                page: 1,
                pageSize: 100,
                totalPages: 5,
                hasNextPage: (config?.params as { status?: unknown } | undefined)?.status === 'Published',
                hasPreviousPage: false,
            },
        }));
        renderCards(7);
        const published = await card('Published');
        expect(await within(published).findByText('500')).toBeInTheDocument();
        expect(within(published).queryByText(/vs prior|new|more|fewer/)).not.toBeInTheDocument();
    });

    it('show an error on the card that failed and leave the others alone', async () => {
        answer({ published: [], drafts: [], runs: [daysAgo(1)], failed: [], failing: 'published', totals: { drafts: 7 } });
        renderCards(30);
        expect(await within(await card('Published')).findByText('Could not load')).toBeInTheDocument();
        expect(await within(await card('Drafts')).findByText('7')).toBeInTheDocument();
    });
});

describe('the range switch', () => {
    function Harness() {
        const [range, setRange] = useState<Range>(30);
        return (
            <QueryClientProvider client={new QueryClient()}>
                <RangeSwitch value={range} onChange={setRange} />
            </QueryClientProvider>
        );
    }

    it('offers 7, 30 and 90 days with 30 selected', () => {
        render(<Harness />);
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['7 days', '30 days', '90 days']);
        expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('moves the selection when another range is picked', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: '90 days' }));
        expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('changes what the cards draw: the same rows land in different bars per range', async () => {
        // 10 days old: outside a 7 day range, inside 30.
        answer({ published: [daysAgo(10)], drafts: [], runs: [], failed: [] });
        const { unmount } = renderCards(7);
        const heightsOf = async () =>
            Array.from((await within(await card("Published")).findByTestId("spark")).children).map(
                (c) => (c as HTMLElement).style.height,
            );
        // Every bar sits at the floor for 7 days.
        expect(new Set(await heightsOf()).size).toBe(1);
        unmount();
        // One bar is raised for 30.
        renderCards(30);
        expect(new Set(await heightsOf()).size).toBe(2);
    });
});

describe('the stat card targets', () => {
    it('open the filtered screen each one names', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [] });
        renderCards(30);
        await within(await card('Published')).findByText('0');
        expect(await card('Published')).toHaveAttribute('href', '/content?status=Published');
        expect(await card('Drafts')).toHaveAttribute('href', '/content?status=Draft');
        expect(await card('Workflow runs')).toHaveAttribute('href', '/workflow-runs');
        expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=Failed');
    });

});

describe('the Failures card target', () => {
    it('opens Failed when Failed runs are the larger count', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [daysAgo(1)], partial: [], totals: { failed: 5 } });
        renderCards(30);
        await within(await card('Failures')).findByText('5');
        expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=Failed');
    });

    it('opens Partly failed when that count is larger', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [daysAgo(1)], partial: [daysAgo(1), daysAgo(2), daysAgo(3)], totals: { failed: 1 } });
        renderCards(30);
        await within(await card('Failures')).findByText('4');
        expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=PartiallyFailed');
    });
});

describe('the Workflow runs and Failures cards from the summary', () => {
    const summaryFor = (range: string | undefined) =>
        ({
            '7d': { runs24h: 31, failed: { current: 2, prior: 1 } },
            '30d': { runs24h: 33, failed: { current: 5, prior: 3 } },
            '90d': { runs24h: 35, failed: { current: 9, prior: 4 } },
        })[range as '7d' | '30d' | '90d'] as Summary;

    const failures = async () => within(await card('Failures'));
    const runsCard = async () => within(await card('Workflow runs'));

    it('ask for the range the Overview shows, in the words core takes', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        const { unmount } = renderCards(7);
        await (await failures()).findByText('2', { selector: 'span.font-display' });
        expect(summaryCalls().map(([, c]) => (c as { params: unknown }).params)).toEqual([{ range: '7d' }]);
        unmount();
        vi.clearAllMocks();
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        renderCards(90);
        await (await failures()).findByText('9', { selector: 'span.font-display' });
        expect(summaryCalls().map(([, c]) => (c as { params: unknown }).params)).toEqual([{ range: '90d' }]);
    });

    it('show the summary numbers, and read again with the new range when it changes', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        function Harness() {
            const [range, setRange] = useState<Range>(30);
            const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
            return (
                <QueryClientProvider client={client}>
                    <RangeSwitch value={range} onChange={setRange} />
                    <StatCards range={range} now={NOW} />
                </QueryClientProvider>
            );
        }
        render(<Harness />);
        expect(await (await failures()).findByText('5', { selector: 'span.font-display' })).toBeInTheDocument();
        expect(await (await runsCard()).findByText('33')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '7 days' }));
        expect(await (await failures()).findByText('2', { selector: 'span.font-display' })).toBeInTheDocument();
        expect(await (await runsCard()).findByText('31')).toBeInTheDocument();
        expect(summaryCalls().map(([, c]) => (c as { params: { range: string } }).params.range)).toEqual(['30d', '7d']);
    });

    it.each([404, 403, 500])('show Unknown on those two cards alone when the summary answers %i, with no toast', async (status) => {
        answer({ published: [], drafts: [], runs: [], failed: [], totals: { published: 42, drafts: 5 }, overview: status });
        renderCards(30);
        for (const label of ['Workflow runs', 'Failures']) {
            const c = within(await card(label));
            expect(await c.findByText('Unknown')).toBeInTheDocument();
            expect(c.queryByTestId('stat-value')).not.toBeInTheDocument();
            expect(c.queryByText('0')).not.toBeInTheDocument();
            expect(c.queryByText('None')).not.toBeInTheDocument();
            expect(c.queryByRole('alert')).not.toBeInTheDocument();
        }
        expect(await within(await card('Published')).findByText('42')).toBeInTheDocument();
        expect(await within(await card('Drafts')).findByText('5')).toBeInTheDocument();
        expect(screen.getAllByText('Unknown')).toHaveLength(2);
        expect(screen.queryByText('Could not load')).not.toBeInTheDocument();
        expect(toast).not.toHaveBeenCalled();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('show Unknown on the card whose part the caller may not read, and the number on the other', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: { runs24h: null, failed: { current: 3 } } });
        renderCards(30);
        expect(await (await runsCard()).findByText('Unknown')).toBeInTheDocument();
        expect(await (await failures()).findByText('3', { selector: 'span.font-display' })).toBeInTheDocument();
    });

    it('show Unknown on both when the caller may not read runs at all', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: { runs24h: null, failed: null } });
        renderCards(30);
        expect(await (await runsCard()).findByText('Unknown')).toBeInTheDocument();
        expect(await (await failures()).findByText('Unknown')).toBeInTheDocument();
    });

    it('show Unknown on a core older than the range, which would answer 24 hours under any range', async () => {
        recordContractVersion('16');
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        renderCards(30);
        expect(await (await runsCard()).findByText('Unknown')).toBeInTheDocument();
        expect(await (await failures()).findByText('Unknown')).toBeInTheDocument();
        expect(screen.queryByText('5', { selector: 'span.font-display' })).not.toBeInTheDocument();
    });

    it('show the numbers on a core that speaks the contract of the range', async () => {
        recordContractVersion('17');
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        renderCards(30);
        expect(await (await failures()).findByText('5', { selector: 'span.font-display' })).toBeInTheDocument();
    });

    it('draw no bars on either, whatever the run lists hold', async () => {
        answer({
            published: [],
            drafts: [],
            runs: [daysAgo(1), daysAgo(2)],
            failed: [daysAgo(1), daysAgo(2)],
            overview: { runs24h: 2, failed: { current: 2, prior: 1 } },
        });
        renderCards(30);
        await (await failures()).findByText('2', { selector: 'span.font-display' });
        expect((await runsCard()).queryByTestId('spark')).not.toBeInTheDocument();
        expect((await failures()).queryByTestId('spark')).not.toBeInTheDocument();
    });

    it('say the Workflow runs count is for 24 hours, whatever the range', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: summaryFor });
        renderCards(90);
        const c = await runsCard();
        expect(await c.findByText('35')).toBeInTheDocument();
        expect(c.getByText('Last 24 hours')).toBeInTheDocument();
    });
});

describe('the change on Failures', () => {
    const withPrior = (current: number, prior: number | null) =>
        ({ runs24h: 1, failed: { current, prior } }) as Summary;

    it('sets the count against the window before it when core sends one', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: withPrior(5, 2) });
        renderCards(30);
        expect(await within(await card('Failures')).findByText('5 for you, 3 more')).toBeInTheDocument();
    });

    it('draws no change when core sends no earlier count', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: withPrior(5, null) });
        renderCards(30);
        expect(await within(await card('Failures')).findByText('5 for you')).toBeInTheDocument();
    });

    it('draws no change at 90 days, where the earlier window is older than the runs core keeps', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: withPrior(5, 0) });
        renderCards(90);
        expect(await within(await card('Failures')).findByText('5 for you')).toBeInTheDocument();
        expect(screen.queryByText(/new|more|fewer|vs prior/)).not.toBeInTheDocument();
    });

    it('draws no change on Workflow runs, which has no earlier count', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: withPrior(5, 2) });
        renderCards(30);
        const runs = within(await card('Workflow runs'));
        expect(await runs.findByText('1')).toBeInTheDocument();
        expect(runs.queryByText(/new|more|fewer|vs prior|No change/)).not.toBeInTheDocument();
    });
});

describe('where each card says its number comes from', () => {
    it('shows a source line and a tooltip on every card, and names it in the link', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: { runs24h: 4, failed: { current: 1 } } });
        renderCards(30);
        await within(await card('Failures')).findByText('1', { selector: 'span.font-display' });

        const published = await card('Published');
        expect(within(published).getByText('Entries list')).toBeInTheDocument();
        expect(published).toHaveAttribute('title', 'From the entries list: every entry with status Published.');
        expect(published).toHaveAccessibleName(/^Published\. .*From the entries list/);

        const drafts = await card('Drafts');
        expect(within(drafts).getByText('Entries list')).toBeInTheDocument();
        expect(drafts).toHaveAttribute('title', 'From the entries list: every entry with status Draft.');

        const runs = await card('Workflow runs');
        expect(within(runs).getByText('Overview summary')).toBeInTheDocument();
        expect(runs).toHaveAttribute('title', 'From the overview summary: runs in the last 24 hours, whatever the range.');
        expect(runs).toHaveAccessibleName('Workflow runs. 4. Last 24 hours. From the overview summary: runs in the last 24 hours, whatever the range.');

        const failures = await card('Failures');
        expect(within(failures).getByText('Overview summary')).toBeInTheDocument();
        expect(failures).toHaveAttribute('title', 'From the overview summary: failed and partly failed runs in the last 30 days.');
        expect(failures).toHaveAccessibleName(/^Failures\. 1\. 1 for you\. From the overview summary: failed and partly failed runs in the last 30 days\.$/);
    });

    it('names the range the Failures count covers', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: { runs24h: 4, failed: { current: 1 } } });
        renderCards(7);
        expect(await card('Failures')).toHaveAttribute('title', expect.stringContaining('in the last 7 days'));
    });

    it('says unknown in the name of a card the summary could not give', async () => {
        answer({ published: [], drafts: [], runs: [], failed: [], overview: 404 });
        renderCards(30);
        await within(await card('Failures')).findByText('Unknown');
        expect(await card('Failures')).toHaveAccessibleName(/^Failures\. unknown\. From the overview summary/);
    });
});
