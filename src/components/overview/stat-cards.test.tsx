import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { daysBefore, runWindowBody, type RunsAnswer } from '@/test/run-window-fixture';

vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn() } };
});

const { api } = await import('@/lib/api');
const { StatCards } = await import('./stat-cards');
const { RangeSwitch } = await import('./overview-header');
import type { Range } from '@/lib/overview';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const daysAgo = (d: number) => ({ createdAt: new Date(NOW - d * 86_400_000).toISOString() });
const fail = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

type RunsOf = RunsAnswer | number | Promise<RunsAnswer>;

interface Lists {
    published: unknown[];
    drafts: unknown[];
    /** The totals of the entry lists, and of the two run lists the Failures link is picked from. */
    totals?: { published?: number; drafts?: number; failed?: number; partial?: number };
    failing?: 'published';
    /**
     * What GET /api/workflow-runs answers to the read with a window, for the range it asks for (7d,
     * 30d or 90d): the counts, an HTTP status to fail with, or a promise to hold the answer back.
     * Left out, no runs in the window.
     */
    runs?: RunsOf | ((range: string) => RunsOf);
}

/** The days a read asks for: its `range`, or 90 for a `from`. */
const daysOf = (params: { range?: string }) => (params.range ? Number.parseInt(params.range, 10) : 90);

function answer(l: Lists) {
    vi.mocked(api.get).mockImplementation(async (url: string, config?: { params?: unknown }) => {
        const params = (config?.params ?? {}) as { status?: string; range?: string; series?: string };
        const pick = (items: unknown[], total?: number) => ({
            data: { items, totalItems: total ?? items.length, page: 1, pageSize: 100, totalPages: 1, hasNextPage: false, hasPreviousPage: false },
        });
        if (url === '/api/contents') {
            if (params.status === 'Published') {
                if (l.failing === 'published') throw new Error('boom');
                return pick(l.published, l.totals?.published);
            }
            return pick(l.drafts, l.totals?.drafts);
        }
        if (url === '/api/workflow-runs') {
            if (params.series) {
                const said = await (typeof l.runs === 'function' ? l.runs(params.range ?? '90d') : (l.runs ?? { current: {} }));
                if (typeof said === 'number') throw fail(said);
                return { data: runWindowBody(said, daysOf(params), NOW) };
            }
            // A page of one row: only its total is read, to pick the Failures link.
            if (params.status === 'Failed') return pick([], l.totals?.failed ?? 0);
            if (params.status === 'PartiallyFailed') return pick([], l.totals?.partial ?? 0);
        }
        throw new Error(`unexpected ${url}`);
    });
}

const base = { published: [], drafts: [] };

function renderCards(range: Range) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <StatCards range={range} now={NOW} />
        </QueryClientProvider>,
    );
}

const card = async (label: string) => (await screen.findByText(label)).closest('a') as HTMLElement;
const value = (c: HTMLElement) => within(c).findByTestId('stat-value');
const windowCalls = () => vi.mocked(api.get).mock.calls.filter(([url, c]) => url === '/api/workflow-runs' && (c as { params: { series?: string } }).params.series);

beforeEach(() => {
    vi.clearAllMocks();
});

describe('the stat cards', () => {
    it('read Published and Drafts from the list totals, and Workflow runs and Failures from the run counts', async () => {
        // The run lists hold other totals than the window: a card that read them would show 999 and 77.
        answer({
            ...base,
            totals: { published: 42, drafts: 5, failed: 77, partial: 999 },
            runs: { current: { Pending: 1, Running: 1, Succeeded: 10, Failed: 2, PartiallyFailed: 1, Cancelled: 1 } },
        });
        renderCards(30);
        expect(await within(await card('Published')).findByText('42')).toBeInTheDocument();
        expect(await within(await card('Drafts')).findByText('5')).toBeInTheDocument();
        // Every status counts toward the total: 1 + 1 + 10 + 2 + 1 + 1.
        expect(await value(await card('Workflow runs'))).toHaveTextContent('16');
        // Failed plus Partly failed.
        expect(await value(await card('Failures'))).toHaveTextContent('3');
        expect(screen.queryByText('77')).not.toBeInTheDocument();
        expect(screen.queryByText('999')).not.toBeInTheDocument();
    });

    it('read the run lists Needs you reads, and the run counts once for the range', async () => {
        answer(base);
        renderCards(30);
        await value(await card('Workflow runs'));
        const calls = vi.mocked(api.get).mock.calls;
        // Entries Published and Draft, runs Failed and Partly failed (the lists Needs you reads, which pick
        // the Failures target), and the window, which is a page of one row.
        expect(calls).toHaveLength(5);
        expect(windowCalls()).toHaveLength(1);
        for (const [, config] of calls) {
            const { pageSize, series } = (config as { params: { pageSize: number; series?: string } }).params;
            expect(pageSize).toBe(series ? 1 : 100);
        }
    });

    it('draw twelve bars and the change against the range before, as a sentence', async () => {
        // 18 in the last 7 days, 12 in the 7 before: +50% vs prior.
        const published = [
            ...Array.from({ length: 18 }, (_, i) => daysAgo(1 + (i % 5))),
            ...Array.from({ length: 12 }, (_, i) => daysAgo(8 + (i % 5))),
        ];
        answer({ published, drafts: [] });
        renderCards(7);
        const published_ = await card('Published');
        expect(await within(published_).findByText('+50% vs prior')).toBeInTheDocument();
        expect(within(published_).getByTestId('spark').children).toHaveLength(12);
    });

    it('tell a small change as a count', async () => {
        // 3 in the last 7 days, 6 in the 7 before.
        const drafts = [daysAgo(1), daysAgo(2), daysAgo(3), ...[8, 9, 10, 11, 12, 13].map(daysAgo)];
        answer({ published: [], drafts });
        renderCards(7);
        expect(await within(await card('Drafts')).findByText('3 fewer')).toBeInTheDocument();
    });

    it('leave the change figure out when the sample cannot reach back two ranges', async () => {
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
        answer({ ...base, failing: 'published', totals: { drafts: 7 } });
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
        answer({ published: [daysAgo(10)], drafts: [] });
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
        answer(base);
        renderCards(30);
        await value(await card('Workflow runs'));
        expect(await card('Published')).toHaveAttribute('href', '/content?status=Published');
        expect(await card('Drafts')).toHaveAttribute('href', '/content?status=Draft');
        expect(await card('Workflow runs')).toHaveAttribute('href', '/workflow-runs');
        expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=Failed');
    });

    it('keep their targets while the run counts are unknown', async () => {
        answer({ ...base, runs: 500, totals: { failed: 1, partial: 4 } });
        renderCards(30);
        await within(await card('Failures')).findByText('Unknown');
        await waitFor(async () => expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=PartiallyFailed'));
        expect(await card('Workflow runs')).toHaveAttribute('href', '/workflow-runs');
    });

    it('open Failed when Failed runs are the larger list', async () => {
        answer({ ...base, totals: { failed: 5, partial: 1 } });
        renderCards(30);
        await value(await card('Failures'));
        await waitFor(async () => expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=Failed'));
    });

    it('open Partly failed when that list is larger', async () => {
        answer({ ...base, totals: { failed: 1, partial: 3 } });
        renderCards(30);
        await value(await card('Failures'));
        await waitFor(async () => expect(await card('Failures')).toHaveAttribute('href', '/workflow-runs?status=PartiallyFailed'));
    });
});

describe('the Workflow runs and Failures cards from the run counts', () => {
    const byRange = (range: string): RunsAnswer =>
        ({
            '7d': { current: { Succeeded: 29, Failed: 2 }, previous: { Failed: 1 } },
            '30d': { current: { Succeeded: 28, Failed: 4, PartiallyFailed: 1 }, previous: { Failed: 3 } },
            '90d': { current: { Succeeded: 26, Failed: 9 }, previous: { Failed: 4 } },
        })[range as '7d' | '30d' | '90d'];

    it('ask for the range the Overview shows, in the words core takes', async () => {
        answer({ ...base, runs: byRange });
        const { unmount } = renderCards(7);
        await value(await card('Failures'));
        expect(windowCalls().map(([, c]) => (c as { params: unknown }).params)).toEqual([
            { page: 1, pageSize: 1, series: 'day', range: '7d' },
        ]);
        unmount();
        vi.clearAllMocks();
        answer({ ...base, runs: byRange });
        renderCards(90);
        await value(await card('Failures'));
        const [params] = windowCalls().map(([, c]) => (c as { params: Record<string, unknown> }).params);
        expect(params.range).toBeUndefined();
        expect(Date.parse(params.to as string) - Date.parse(params.from as string)).toBe(90 * 86_400_000);
    });

    it('show the numbers of the range, read again with the new range, and no old number while it loads', async () => {
        let release: (a: RunsAnswer) => void = () => {};
        const held = new Promise<RunsAnswer>((resolve) => (release = resolve));
        answer({ ...base, runs: (range) => (range === '7d' ? held : byRange(range)) });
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
        expect(await value(await card('Failures'))).toHaveTextContent('5');
        expect(await value(await card('Workflow runs'))).toHaveTextContent('33');

        fireEvent.click(screen.getByRole('button', { name: '7 days' }));
        await waitFor(() => expect(windowCalls()).toHaveLength(2));
        // The 7 day answer has not come: the 30 day numbers are gone and the cards wait.
        const failures = within(await card('Failures'));
        expect(failures.queryByTestId('stat-value')).not.toBeInTheDocument();
        expect(failures.queryByText('5')).not.toBeInTheDocument();
        expect(within(await card('Workflow runs')).queryByTestId('stat-value')).not.toBeInTheDocument();

        release(byRange('7d'));
        expect(await value(await card('Failures'))).toHaveTextContent('2');
        expect(await value(await card('Workflow runs'))).toHaveTextContent('31');
        expect(windowCalls().map(([, c]) => (c as { params: { range: string } }).params.range)).toEqual(['30d', '7d']);
    });

    it.each([404, 403, 500])('show Unknown on those two cards alone when the read answers %i', async (status) => {
        answer({ ...base, totals: { published: 42, drafts: 5 }, runs: status });
        renderCards(30);
        for (const label of ['Workflow runs', 'Failures']) {
            const c = within(await card(label));
            expect(await c.findByText('Unknown')).toBeInTheDocument();
            expect(c.queryByTestId('stat-value')).not.toBeInTheDocument();
            expect(c.queryByText('0')).not.toBeInTheDocument();
            expect(c.queryByText(/None/)).not.toBeInTheDocument();
            expect(c.queryByTestId('spark')).not.toBeInTheDocument();
            expect(c.queryByRole('alert')).not.toBeInTheDocument();
        }
        expect(await within(await card('Published')).findByText('42')).toBeInTheDocument();
        expect(await within(await card('Drafts')).findByText('5')).toBeInTheDocument();
        expect(screen.getAllByText('Unknown')).toHaveLength(2);
        expect(screen.queryByText('Could not load')).not.toBeInTheDocument();
    });

    it('show Unknown on a core that counted every run, whatever the range, and the numbers on one that counted the window', async () => {
        answer({ ...base, runs: { current: { Succeeded: 800, Failed: 120 }, older: true } });
        const { unmount } = renderCards(30);
        expect(await within(await card('Workflow runs')).findByText('Unknown')).toBeInTheDocument();
        expect(await within(await card('Failures')).findByText('Unknown')).toBeInTheDocument();
        expect(screen.queryByText('920')).not.toBeInTheDocument();
        expect(screen.queryByText('120')).not.toBeInTheDocument();
        unmount();

        answer({ ...base, runs: { current: { Succeeded: 800, Failed: 120 } } });
        renderCards(30);
        expect(await value(await card('Workflow runs'))).toHaveTextContent('920');
        expect(await value(await card('Failures'))).toHaveTextContent('120');
    });

    it('draw bars from the series, and the failures from the failed days alone', async () => {
        const day = { Succeeded: 2 };
        answer({
            ...base,
            runs: { current: { Succeeded: 58, Failed: 3 }, series: [...Array.from({ length: 29 }, () => day), { Succeeded: 2, Failed: 3 }] },
        });
        renderCards(30);
        const heights = async (label: string) =>
            Array.from((await within(await card(label)).findByTestId('spark')).children).map((c) => Number.parseFloat((c as HTMLElement).style.height));
        const runs = await heights('Workflow runs');
        const failures = await heights('Failures');
        // Ten bars of three days each for 30 days.
        expect(runs).toHaveLength(10);
        expect(failures).toHaveLength(10);
        // Failures were all on the last day: only the last bar rises. Runs came every day: the last bar is the tallest.
        expect(new Set(failures.slice(0, -1)).size).toBe(1);
        expect(failures.at(-1)).toBeGreaterThan(failures[0]);
        expect(Math.max(...runs)).toBe(runs.at(-1));
    });

    it('draw one bar a day for 7 days, and none when core sends no series', async () => {
        answer({ ...base, runs: { current: { Succeeded: 7 }, series: Array.from({ length: 7 }, () => ({ Succeeded: 1 })) } });
        const { unmount } = renderCards(7);
        expect((await within(await card('Workflow runs')).findByTestId('spark')).children).toHaveLength(7);
        unmount();
        answer({ ...base, runs: { current: { Succeeded: 7 } } });
        renderCards(7);
        await value(await card('Workflow runs'));
        expect(within(await card('Workflow runs')).queryByTestId('spark')).not.toBeInTheDocument();
    });
});

describe('what each card says of its window', () => {
    it('says the days for Failures: a count, and None when there are none', async () => {
        answer({ ...base, runs: { current: { Failed: 5 } } });
        const { unmount } = renderCards(30);
        expect(await within(await card('Failures')).findByText('5 in 30 days, 5 new')).toBeInTheDocument();
        unmount();

        answer({ ...base, runs: { current: { Succeeded: 3 } } });
        renderCards(7);
        expect(await within(await card('Failures')).findByText('None in 7 days, no change')).toBeInTheDocument();
    });

    it('says the days for Workflow runs', async () => {
        answer({ ...base, runs: { current: { Succeeded: 3 }, previous: { Succeeded: 3 } } });
        renderCards(7);
        expect(await within(await card('Workflow runs')).findByText('Last 7 days, no change')).toBeInTheDocument();
    });

    it('draws the caption muted on Workflow runs, and red on Failures only when there are failures', async () => {
        answer({ ...base, runs: { current: { Succeeded: 3, Failed: 2 } } });
        const { unmount } = renderCards(30);
        const runs = await within(await card('Workflow runs')).findByText('Last 30 days, 5 new');
        expect(runs).toHaveClass('text-muted-foreground');
        expect(runs).not.toHaveClass('text-success');
        expect(await within(await card('Failures')).findByText('2 in 30 days, 2 new')).toHaveClass('text-destructive');
        unmount();

        answer({ ...base, runs: { current: { Succeeded: 3 } } });
        renderCards(30);
        const none = await within(await card('Failures')).findByText(/^None in 30 days/);
        expect(none).toHaveClass('text-muted-foreground');
        expect(none).not.toHaveClass('text-destructive');
    });
});

describe('the change on Failures and Workflow runs', () => {
    const failures = async () => within(await card('Failures'));

    it('is drawn for 7 days against the 7 before', async () => {
        answer({ ...base, runs: { current: { Failed: 5 }, previous: { Failed: 2 } } });
        renderCards(7);
        expect(await (await failures()).findByText('5 in 7 days, 3 more')).toBeInTheDocument();
    });

    it('is drawn for 30 days under the default retention of failed runs, 90 days', async () => {
        answer({ ...base, runs: { current: { Failed: 5 }, previous: { Failed: 3 }, failedRetainedFrom: daysBefore(NOW, 90) } });
        renderCards(30);
        expect(await (await failures()).findByText('5 in 30 days, 2 more')).toBeInTheDocument();
    });

    it('is left out for 90 days under the default retention, which has dropped the earlier window', async () => {
        answer({ ...base, runs: { current: { Failed: 9 }, previous: { Failed: 0 }, failedRetainedFrom: daysBefore(NOW, 90) } });
        renderCards(90);
        expect(await (await failures()).findByText('9 in 90 days')).toBeInTheDocument();
    });

    it('is drawn for 90 days when the sweep is off', async () => {
        answer({ ...base, runs: { current: { Failed: 9 }, previous: { Failed: 4 }, failedRetainedFrom: null } });
        renderCards(90);
        expect(await (await failures()).findByText('9 in 90 days, 5 more')).toBeInTheDocument();
    });

    it('is left out for 30 days when failed runs are kept 40 days: the window is whole and the one before is not', async () => {
        answer({ ...base, runs: { current: { Failed: 5 }, previous: { Failed: 3 }, failedRetainedFrom: daysBefore(NOW, 40) } });
        renderCards(30);
        expect(await (await failures()).findByText('5 in 30 days')).toBeInTheDocument();
    });

    it('is drawn on Workflow runs only where both sweeps keep the earlier window', async () => {
        answer({ ...base, runs: { current: { Succeeded: 20 }, previous: { Succeeded: 10 }, succeededRetainedFrom: null, failedRetainedFrom: null } });
        const { unmount } = renderCards(30);
        expect(await within(await card('Workflow runs')).findByText('Last 30 days, 10 more')).toBeInTheDocument();
        unmount();

        answer({ ...base, runs: { current: { Succeeded: 20 }, previous: { Succeeded: 10 }, succeededRetainedFrom: null, failedRetainedFrom: daysBefore(NOW, 40) } });
        renderCards(30);
        expect(await within(await card('Workflow runs')).findByText('Last 30 days')).toBeInTheDocument();
    });
});

describe('when retention has removed part of the window', () => {
    // What core keeps by default: succeeded runs 7 days, failed runs 90.
    const keeping = (succeeded: number | null, failed: number | null) => ({
        succeededRetainedFrom: succeeded == null ? null : daysBefore(NOW, succeeded),
        failedRetainedFrom: failed == null ? null : daysBefore(NOW, failed),
    });
    const unknownCard = async (label: string, reason: string | null) => {
        const c = within(await card(label));
        expect(await c.findByText('Unknown')).toBeInTheDocument();
        if (reason) expect(c.getByText(reason)).toBeInTheDocument();
        expect(c.queryByTestId('stat-value')).not.toBeInTheDocument();
        expect(c.queryByTestId('spark')).not.toBeInTheDocument();
        expect(c.queryByText(/Last \d+ days|in \d+ days|None/)).not.toBeInTheDocument();
    };
    const series = (n: number) => Array.from({ length: n }, () => ({ Succeeded: 1 }));

    it('shows both numbers at 7 days under the default', async () => {
        answer({ ...base, runs: { current: { Succeeded: 5, Failed: 2 }, series: series(7), ...keeping(7, 90) } });
        renderCards(7);
        expect(await value(await card('Workflow runs'))).toHaveTextContent('7');
        expect(await value(await card('Failures'))).toHaveTextContent('2');
        expect(within(await card('Workflow runs')).getByTestId('spark')).toBeInTheDocument();
    });

    it('shows Workflow runs as Unknown with the reason at 30 days under the default, and Failures with its number', async () => {
        answer({ ...base, runs: { current: { Succeeded: 5, Failed: 2 }, series: series(30), ...keeping(7, 90) } });
        renderCards(30);
        await unknownCard('Workflow runs', 'Succeeded runs are kept 7 days');
        expect(await value(await card('Failures'))).toHaveTextContent('2');
        expect(within(await card('Failures')).getByTestId('spark')).toBeInTheDocument();
        expect(screen.getAllByText('Unknown')).toHaveLength(1);
    });

    it('shows Workflow runs as Unknown at 90 days under the default, and Failures with its number and no change', async () => {
        answer({ ...base, runs: { current: { Succeeded: 5, Failed: 9 }, previous: { Failed: 4 }, ...keeping(7, 90) } });
        renderCards(90);
        await unknownCard('Workflow runs', 'Succeeded runs are kept 7 days');
        expect(await within(await card('Failures')).findByText('9 in 90 days')).toBeInTheDocument();
    });

    it('shows Failures as Unknown with its reason when failed runs are kept 14 days at 30 days', async () => {
        answer({ ...base, runs: { current: { Failed: 5 }, ...keeping(null, 14) } });
        renderCards(30);
        await unknownCard('Failures', 'Failed runs are kept 14 days');
        // The total covers failed runs too, so it is as short as Failures is.
        await unknownCard('Workflow runs', 'Failed runs are kept 14 days');
    });

    it('says in the name of the card why it is unknown', async () => {
        answer({ ...base, runs: { current: {}, ...keeping(7, 90) } });
        renderCards(30);
        await within(await card('Workflow runs')).findByText('Unknown');
        expect(await card('Workflow runs')).toHaveAccessibleName('Workflow runs. unknown. Succeeded runs are kept 7 days. Run counts');
    });

    it('gives no reason line, only Unknown, when the API gave none', async () => {
        answer({ ...base, runs: 404 });
        renderCards(30);
        const c = within(await card('Workflow runs'));
        expect(await c.findByText('Unknown')).toBeInTheDocument();
        expect(c.queryByText(/kept/)).not.toBeInTheDocument();
    });
});

describe('where each card says its number comes from', () => {
    it('shows a source line and a tooltip on every card, and names the short source in the link', async () => {
        answer({ ...base, runs: { current: { Succeeded: 3, Failed: 1 } } });
        renderCards(30);
        await value(await card('Failures'));

        const published = await card('Published');
        expect(within(published).getByText('Entries list')).toBeInTheDocument();
        expect(published).toHaveAttribute('title', 'From the entries list: every entry with status Published.');
        expect(published).toHaveAccessibleName(/^Published\. .*Entries list$/);

        const drafts = await card('Drafts');
        expect(within(drafts).getByText('Entries list')).toBeInTheDocument();
        expect(drafts).toHaveAttribute('title', 'From the entries list: every entry with status Draft.');

        const runs = await card('Workflow runs');
        expect(within(runs).getByText('Run counts')).toBeInTheDocument();
        expect(runs).toHaveAttribute('title', 'From the run counts for the last 30 days: every run created in that time, whatever its status.');
        expect(runs).toHaveAccessibleName('Workflow runs. 4. Last 30 days, 4 new. Run counts');

        const failures = await card('Failures');
        expect(within(failures).getByText('Run counts')).toBeInTheDocument();
        expect(failures).toHaveAttribute('title', 'From the run counts for the last 30 days: Failed plus Partly failed runs created in that time.');
        expect(failures).toHaveAccessibleName('Failures. 1. 1 in 30 days, 1 new. Run counts');
    });

    it('reads the tooltip once, as the description, and not again in the name', async () => {
        answer({ ...base, runs: { current: { Failed: 1 } } });
        renderCards(7);
        await value(await card('Failures'));
        const failures = await card('Failures');
        expect(failures).toHaveAccessibleDescription('From the run counts for the last 7 days: Failed plus Partly failed runs created in that time.');
        expect(failures.getAttribute('aria-label')).not.toContain('From the run counts');
    });

    it('names the range the Failures count covers', async () => {
        answer({ ...base, runs: { current: { Failed: 1 } } });
        renderCards(90);
        expect(await card('Failures')).toHaveAttribute('title', expect.stringContaining('last 90 days'));
    });

    it('says unknown in the name of a card the counts could not give', async () => {
        answer({ ...base, runs: 404 });
        renderCards(30);
        await within(await card('Failures')).findByText('Unknown');
        expect(await card('Failures')).toHaveAccessibleName('Failures. unknown. Run counts');
    });
});
