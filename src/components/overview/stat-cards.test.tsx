import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { daysBefore, runWindowBody, type RunsAnswer } from '@/test/run-window-fixture';
import { entryWindowBody, type EntriesAnswer } from '@/test/entry-window-fixture';

vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn() } };
});

const { api } = await import('@/lib/api');
const { StatCards } = await import('./stat-cards');
const { RangeSwitch } = await import('./overview-header');
import type { Range } from '@/lib/overview';

const NOW = Date.parse('2026-10-21T12:00:00Z');
const fail = (status: number) =>
    Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status } });

type RunsOf = RunsAnswer | number | Promise<RunsAnswer>;
type EntriesOf = EntriesAnswer | number | Promise<EntriesAnswer>;

interface Lists {
    /** The totals of the two run lists the Failures link is picked from. */
    totals?: { failed?: number; partial?: number };
    /**
     * What GET /api/contents/counts answers to the read with a window, for the range it asks for (7d,
     * 30d or 90d): the counts, an HTTP status to fail with, or a promise to hold the answer back.
     * Left out, no entries in the window.
     */
    entries?: EntriesOf | ((range: string) => EntriesOf);
    /** The same for GET /api/workflow-runs. Left out, no runs in the window. */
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
        if (url === '/api/contents/counts') {
            const said = await (typeof l.entries === 'function' ? l.entries(params.range ?? '90d') : (l.entries ?? { current: {} }));
            if (typeof said === 'number') throw fail(said);
            return { data: entryWindowBody(said, daysOf(params), NOW) };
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
        // The entry list is not read by any card.
        throw new Error(`unexpected ${url}`);
    });
}

const base: Lists = {};

function renderCards(range: Range) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <StatCards range={range} />
        </QueryClientProvider>,
    );
}

const card = async (label: string) => (await screen.findByText(label)).closest('a') as HTMLElement;
const value = (c: HTMLElement) => within(c).findByTestId('stat-value');
const entryCalls = () => vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/contents/counts');
const windowCalls = () => vi.mocked(api.get).mock.calls.filter(([url, c]) => url === '/api/workflow-runs' && (c as { params: { series?: string } }).params.series);

beforeEach(() => {
    vi.clearAllMocks();
});

describe('the stat cards', () => {
    it('read Published and Drafts from the entry counts, and Workflow runs and Failures from the run counts', async () => {
        // The run lists hold other totals than the window: a card that read them would show 999 and 77.
        answer({
            ...base,
            totals: { failed: 77, partial: 999 },
            // Archived and Scheduled entries are neither card.
            entries: { current: { published: 42, draft: 5, archived: 11, scheduled: 13 } },
            runs: { current: { Pending: 1, Running: 1, Succeeded: 10, Failed: 2, PartiallyFailed: 1, Cancelled: 1 } },
        });
        renderCards(30);
        expect(await value(await card('Published'))).toHaveTextContent('42');
        expect(await value(await card('Drafts'))).toHaveTextContent('5');
        // Every status counts toward the total: 1 + 1 + 10 + 2 + 1 + 1.
        expect(await value(await card('Workflow runs'))).toHaveTextContent('16');
        // Failed plus Partly failed.
        expect(await value(await card('Failures'))).toHaveTextContent('3');
        expect(screen.queryByText('77')).not.toBeInTheDocument();
        expect(screen.queryByText('999')).not.toBeInTheDocument();
    });

    it('read the run lists Needs you reads, and the run counts and the entry counts once each for the range', async () => {
        answer(base);
        renderCards(30);
        await value(await card('Workflow runs'));
        await value(await card('Published'));
        const calls = vi.mocked(api.get).mock.calls;
        // Runs Failed and Partly failed (the lists Needs you reads, which pick the Failures target),
        // the run window and the entry window, which are a page of one row and a count. No entry list.
        expect(calls).toHaveLength(4);
        expect(windowCalls()).toHaveLength(1);
        expect(entryCalls()).toHaveLength(1);
        expect(calls.some(([url]) => url === '/api/contents')).toBe(false);
        for (const [url, config] of calls) {
            const { pageSize, series } = (config as { params: { pageSize?: number; series?: string } }).params;
            if (url === '/api/contents/counts') expect(pageSize).toBeUndefined();
            else expect(pageSize).toBe(series ? 1 : 100);
        }
    });

    it('draw the bars from the series of the entry counts, the Drafts from the draft column alone', async () => {
        const day = { published: 2, draft: 1 };
        answer({
            ...base,
            entries: { current: {}, series: [...Array.from({ length: 29 }, () => day), { published: 2, draft: 4, archived: 20 }] },
        });
        renderCards(30);
        const heights = async (label: string) =>
            Array.from((await within(await card(label)).findByTestId('spark')).children).map((c) => Number.parseFloat((c as HTMLElement).style.height));
        const published = await heights('Published');
        const drafts = await heights('Drafts');
        // Ten bars of three days each for 30 days.
        expect(published).toHaveLength(10);
        expect(drafts).toHaveLength(10);
        // Published came the same every day: flat. Drafts rose on the last day.
        expect(new Set(published).size).toBe(1);
        expect(new Set(drafts.slice(0, -1)).size).toBe(1);
        expect(drafts.at(-1)).toBeGreaterThan(drafts[0]);
    });

    it('draw one bar a day for 7 days, and none when core sends no series', async () => {
        answer({ ...base, entries: { current: { published: 7 }, series: Array.from({ length: 7 }, () => ({ published: 1 })) } });
        const { unmount } = renderCards(7);
        expect((await within(await card('Published')).findByTestId('spark')).children).toHaveLength(7);
        unmount();
        answer({ ...base, entries: { current: { published: 7 } } });
        renderCards(7);
        await value(await card('Published'));
        expect(within(await card('Published')).queryByTestId('spark')).not.toBeInTheDocument();
    });

    it('draw no change figure on Published or Drafts, even when core sends an earlier window', async () => {
        // The earlier group has had more time to be published, so the two numbers do not compare.
        answer({ ...base, entries: { current: { published: 30, draft: 3 }, previous: { published: 20, draft: 6 } } });
        renderCards(7);
        for (const label of ['Published', 'Drafts']) {
            const c = await card(label);
            await value(c);
            expect(within(c).queryByText(/vs prior|new|more|fewer|no change/i)).not.toBeInTheDocument();
        }
        expect(await card('Published')).toHaveAccessibleName('Published. 30. Created in 7 days, now published');
        expect(await card('Drafts')).toHaveAccessibleName('Drafts. 3. Created in 7 days, still a draft');
    });

    it('still draw the change on the run cards', async () => {
        answer({ ...base, entries: { current: { published: 30 }, previous: { published: 20 } }, runs: { current: { Failed: 5 }, previous: { Failed: 2 } } });
        renderCards(7);
        expect(await within(await card('Failures')).findByText('5 in 7 days, 3 more')).toBeInTheDocument();
    });

    it('show Unknown on a failing entry read and leave the run cards alone', async () => {
        answer({ ...base, entries: 500, runs: { current: { Succeeded: 3 } } });
        renderCards(30);
        for (const label of ['Published', 'Drafts']) {
            const c = within(await card(label));
            expect(await c.findByText('Unknown')).toBeInTheDocument();
            expect(c.getByText('The entry counts could not be read')).toBeInTheDocument();
            expect(c.queryByTestId('stat-value')).not.toBeInTheDocument();
            expect(c.queryByTestId('spark')).not.toBeInTheDocument();
        }
        expect(await value(await card('Workflow runs'))).toHaveTextContent('3');
        expect(screen.getAllByText('Unknown')).toHaveLength(2);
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

    it('changes what the cards draw: the same series lands in different bars per range', async () => {
        // One busy day, 10 days ago: outside a 7 day range, inside 30.
        const entries = (range: string): EntriesAnswer => {
            const days = range === '7d' ? 7 : 30;
            return { current: {}, series: Array.from({ length: days }, (_, i) => ({ published: days === 30 && i === days - 10 ? 5 : 0 })) };
        };
        answer({ ...base, entries });
        const { unmount } = renderCards(7);
        const heightsOf = async () =>
            Array.from((await within(await card('Published')).findByTestId('spark')).children).map(
                (c) => (c as HTMLElement).style.height,
            );
        // Every bar sits at the floor for 7 days.
        expect(new Set(await heightsOf()).size).toBe(1);
        unmount();
        // One bar is raised for 30.
        renderCards(30);
        expect(new Set(await heightsOf()).size).toBe(2);
    });

    it('shows the entry numbers of each range, read again with the new range', async () => {
        answer({
            ...base,
            entries: (range) => ({ current: range === '7d' ? { published: 4, draft: 1 } : { published: 40, draft: 10 } }),
        });
        function Harness() {
            const [range, setRange] = useState<Range>(30);
            const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
            return (
                <QueryClientProvider client={client}>
                    <RangeSwitch value={range} onChange={setRange} />
                    <StatCards range={range} />
                </QueryClientProvider>
            );
        }
        render(<Harness />);
        expect(await value(await card('Published'))).toHaveTextContent(/^40$/);
        expect(await value(await card('Drafts'))).toHaveTextContent(/^10$/);
        fireEvent.click(screen.getByRole('button', { name: '7 days' }));
        await waitFor(() => expect(within(screen.getByText('Published').closest('a') as HTMLElement).getByTestId('stat-value')).toHaveTextContent(/^4$/));
        expect(await value(await card('Drafts'))).toHaveTextContent(/^1$/);
        expect(entryCalls().map(([, c]) => (c as { params: { range: string } }).params.range)).toEqual(['30d', '7d']);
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
                    <StatCards range={range} />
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
        answer({ ...base, entries: { current: { published: 42, draft: 5 } }, runs: status });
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
        answer({ ...base, entries: { current: { published: 8, draft: 2 } }, runs: { current: { Succeeded: 3, Failed: 1 } } });
        renderCards(30);
        await value(await card('Failures'));
        await value(await card('Published'));

        const published = await card('Published');
        expect(within(published).getByText('Created in 30 days, now published')).toBeInTheDocument();
        expect(published).toHaveAttribute(
            'title',
            'From the entry counts for the last 30 days: entries created in that time that are now Published. Counts the entries you may read. The list this card opens shows every Published entry.',
        );
        expect(published).toHaveAccessibleName('Published. 8. Created in 30 days, now published');

        const drafts = await card('Drafts');
        expect(within(drafts).getByText('Created in 30 days, still a draft')).toBeInTheDocument();
        expect(drafts).toHaveAttribute(
            'title',
            'From the entry counts for the last 30 days: entries created in that time that are still Draft. Scheduled entries are not counted. Counts the entries you may read. The list this card opens shows every Draft entry.',
        );
        expect(drafts).toHaveAccessibleName('Drafts. 2. Created in 30 days, still a draft');

        const runs = await card('Workflow runs');
        expect(within(runs).getByText('Run counts')).toBeInTheDocument();
        expect(runs).toHaveAttribute('title', 'From the run counts for the last 30 days: every run created in that time, whatever its status.');
        expect(runs).toHaveAccessibleName('Workflow runs. 4. Last 30 days, 4 new. Run counts');

        const failures = await card('Failures');
        expect(within(failures).getByText('Run counts')).toBeInTheDocument();
        expect(failures).toHaveAttribute('title', 'From the run counts for the last 30 days: Failed plus Partly failed runs created in that time.');
        expect(failures).toHaveAccessibleName('Failures. 1. 1 in 30 days, 1 new. Run counts');
    });

    it('names the range the entry counts cover, in the line and the tooltip', async () => {
        answer({ ...base, entries: { current: { published: 1, draft: 1 } } });
        renderCards(7);
        await value(await card('Published'));
        for (const label of ['Published', 'Drafts']) {
            const c = await card(label);
            expect(c).toHaveAttribute('title', expect.stringContaining('last 7 days'));
            expect(within(c).getByText(/^Created in 7 days/)).toBeInTheDocument();
        }
    });

    it('names the types core left out of the entry counts, on both entry cards and not the run cards', async () => {
        answer({ ...base, entries: { current: { published: 1, draft: 1 }, uncountedTypes: ['invoice', 'order'] }, runs: { current: { Failed: 1 } } });
        renderCards(30);
        await value(await card('Published'));
        for (const label of ['Published', 'Drafts']) {
            expect(await card(label)).toHaveAttribute('title', expect.stringContaining('Core left out types it could not count: invoice, order.'));
            expect(within(await card(label)).getByText(/, 2 types not counted$/)).toBeInTheDocument();
        }
        expect(await card('Failures')).not.toHaveAttribute('title', expect.stringContaining('left out'));
        expect(within(await card('Failures')).queryByText(/not counted/)).not.toBeInTheDocument();
    });

    it('says on the card, and in its name, how many types were left out', async () => {
        answer({ ...base, entries: { current: { published: 4, draft: 2 }, uncountedTypes: ['invoice', 'order', 'quote'] } });
        const { unmount } = renderCards(30);
        await value(await card('Published'));
        expect(within(await card('Published')).getByText('Created in 30 days, now published, 3 types not counted')).toBeInTheDocument();
        expect(await card('Published')).toHaveAccessibleName('Published. 4. Created in 30 days, now published, 3 types not counted');
        expect(await card('Drafts')).toHaveAccessibleName('Drafts. 2. Created in 30 days, still a draft, 3 types not counted');
        unmount();

        answer({ ...base, entries: { current: { published: 4 }, uncountedTypes: ['invoice'] } });
        renderCards(30);
        await value(await card('Published'));
        expect(within(await card('Published')).getByText('Created in 30 days, now published, 1 type not counted')).toBeInTheDocument();
        expect(await card('Published')).toHaveAttribute('title', expect.stringContaining('Core left out a type it could not count: invoice.'));
    });

    it('says nothing of left out types when core named none', async () => {
        answer({ ...base, entries: { current: { published: 1 } } });
        renderCards(30);
        await value(await card('Published'));
        expect(await card('Published')).not.toHaveAttribute('title', expect.stringContaining('left out'));
        expect(within(await card('Published')).queryByText(/not counted/)).not.toBeInTheDocument();
        expect(await card('Published')).toHaveAccessibleName('Published. 1. Created in 30 days, now published');
    });

    it('says in the tooltip that only the entries the caller may read are counted', async () => {
        answer({ ...base, entries: { current: { published: 1, draft: 1 } } });
        renderCards(30);
        await value(await card('Published'));
        for (const label of ['Published', 'Drafts']) {
            expect(await card(label)).toHaveAttribute('title', expect.stringContaining('Counts the entries you may read.'));
        }
    });

    it('reads the tooltip once, as the description, and not again in the name', async () => {
        answer({ ...base, runs: { current: { Failed: 1 } } });
        renderCards(7);
        await value(await card('Failures'));
        const failures = await card('Failures');
        expect(failures).toHaveAccessibleDescription('From the run counts for the last 7 days: Failed plus Partly failed runs created in that time.');
        expect(failures.getAttribute('aria-label')).not.toContain('From the run counts');
        await value(await card('Published'));
        expect((await card('Published')).getAttribute('aria-label')).not.toContain('From the entry counts');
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

describe('when core cannot give the entry counts', () => {
    const unknownCard = async (label: string, reason: string) => {
        const c = within(await card(label));
        expect(await c.findByText('Unknown')).toBeInTheDocument();
        expect(c.getByText(reason)).toBeInTheDocument();
        expect(c.queryByTestId('stat-value')).not.toBeInTheDocument();
        expect(c.queryByTestId('spark')).not.toBeInTheDocument();
        expect(c.queryByText('0')).not.toBeInTheDocument();
    };

    it.each([
        [404, 'This API does not count entries'],
        [403, 'You may not read the entry counts'],
    ])('shows both as Unknown, with the reason, on a %i, and the run cards go on', async (status, reason) => {
        answer({ ...base, entries: status, runs: { current: { Succeeded: 3 } } });
        renderCards(30);
        await unknownCard('Published', reason);
        await unknownCard('Drafts', reason);
        expect(await value(await card('Workflow runs'))).toHaveTextContent('3');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows both as Unknown on a core that counted every entry, not the range', async () => {
        answer({ ...base, entries: { current: { published: 900, draft: 120 }, older: true } });
        renderCards(30);
        await unknownCard('Published', 'Needs barakoCMS 5.6.0 or later');
        await unknownCard('Drafts', 'Needs barakoCMS 5.6.0 or later');
        expect(screen.queryByText('900')).not.toBeInTheDocument();
        expect(screen.queryByText('120')).not.toBeInTheDocument();
    });

    it('shows one card as Unknown when the answer has no number for its status, and the other with its own', async () => {
        const body = entryWindowBody({ current: { published: 9, draft: 3 } }, 30, NOW) as Record<string, unknown>;
        delete body.draft;
        vi.mocked(api.get).mockImplementation(async (url: string) => {
            if (url === '/api/contents/counts') return { data: body };
            throw new Error(`unexpected ${url}`);
        });
        renderCards(30);
        await unknownCard('Drafts', 'The API did not count draft entries');
        expect(await value(await card('Published'))).toHaveTextContent('9');
    });

    it('says in the name of the card why it is unknown', async () => {
        answer({ ...base, entries: 403 });
        renderCards(30);
        await within(await card('Published')).findByText('Unknown');
        expect(await card('Published')).toHaveAccessibleName('Published. unknown. You may not read the entry counts. Created in 30 days, now published');
    });

    it('keeps the targets of both cards while the counts are unknown', async () => {
        answer({ ...base, entries: 404 });
        renderCards(30);
        await within(await card('Published')).findByText('Unknown');
        expect(await card('Published')).toHaveAttribute('href', '/content?status=Published');
        expect(await card('Drafts')).toHaveAttribute('href', '/content?status=Draft');
    });
});
