import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

let tenantSlug = 'cafe';
let needs: { rows: { key: string; decision?: boolean }[]; isLoading: boolean; isError: boolean };

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { userId: 'u1', username: 'ana_reyes', roles: ['Admin'] } }) }));
vi.mock('@/hooks/use-tenants', () => ({
    useCurrentTenant: () => tenantSlug,
    useMyTenants: () => ({ data: [{ slug: 'cafe', name: 'Kape Cafe' }] }),
}));
let overview: { summary?: unknown; unavailable: boolean; isLoading: boolean; isFetching?: boolean; isError: boolean };
vi.mock('@/hooks/use-overview-summary', () => ({ useOverviewSummary: () => overview }));
vi.mock('@/hooks/use-needs-you', () => ({ useNeedsYou: () => needs }));

const { OverviewHeader } = await import('./overview-header');

beforeEach(() => {
    tenantSlug = 'cafe';
    overview = { unavailable: true, isLoading: false, isError: false };
    needs = { rows: [], isLoading: false, isError: false };
});

describe('the Overview heading', () => {
    it('is 32px at -0.035em with the tenant and the date above it', () => {
        render(<OverviewHeader range={30} onRange={() => {}} />);
        const h1 = screen.getByRole('heading', { level: 1 });
        expect(h1.className).toContain('text-[32px]');
        expect(h1.className).toContain('tracking-[-0.035em]');
        expect(h1.textContent).toMatch(/^Good (morning|afternoon|evening), Ana$/);
        expect(screen.getByText(/^Kape Cafe · \w+day \d+ \w+$/)).toBeInTheDocument();
    });
});

describe('the Overview verdict from GET /api/overview', () => {
    it('takes the dot and the words from the API, not from the page', () => {
        // The page's own reads say all is well. Only the API says warn, so a warn dot proves the source.
        needs = { rows: [{ key: 'mail.bounces' }], isLoading: false, isError: false };
        overview = {
            summary: { verdict: 'warn', headline: '1 warning', health: { items: [] }, needsYou: [{ id: 'mail.bounces' }] },
            unavailable: false,
            isLoading: false,
            isError: false,
        };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('1 warning. 1 thing needs you.');
        expect(screen.getByTestId('verdict-dot').className).toContain('bg-warning');
    });

    it('uses a red dot when the API says bad', () => {
        overview = { summary: { verdict: 'bad', headline: '2 problems', health: { items: [] }, needsYou: [] }, unavailable: false, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('2 problems. Nothing is waiting on you.');
        expect(screen.getByTestId('verdict-dot').className).toContain('bg-destructive');
    });

    it('counts the rows Needs you shows, not the API list', () => {
        // The API lists one item and the card shows that one plus a client errors row.
        needs = { rows: [{ key: 'mail.bounces' }, { key: 'errors' }], isLoading: false, isError: false };
        overview = {
            summary: { verdict: 'warn', headline: '1 warning', health: { items: [] }, needsYou: [{ id: 'mail.bounces' }] },
            unavailable: false,
            isLoading: false,
            isError: false,
        };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('1 warning. 2 things need you.');
    });

    it('does not say the site is up when core sent no health', () => {
        overview = { summary: { verdict: 'ok', headline: 'All systems normal', health: null, needsYou: [] }, unavailable: false, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent(/^Nothing is waiting on you\.$/);
    });

    it('says the site is up and nothing waits, with a green dot, when the API says ok', () => {
        overview = { summary: { verdict: 'ok', headline: 'All systems normal', health: { items: [] }, needsYou: [] }, unavailable: false, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('Your site is up and nothing is waiting on you.');
        expect(screen.getByTestId('verdict-dot').className).toContain('bg-success');
    });

    it('says nothing while the API has not answered', () => {
        overview = { unavailable: false, isLoading: true, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('keeps the verdict it has when a later refresh fails', () => {
        overview = { summary: { verdict: 'warn', headline: '1 warning', health: { items: [] }, needsYou: [] }, unavailable: false, isLoading: false, isError: true };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('1 warning. Nothing is waiting on you.');
        expect(screen.getByTestId('verdict-dot').className).toContain('bg-warning');
    });
});

describe('the Overview verdict when the API does not answer', () => {
    const NOT_A_VERDICT = ['bg-success', 'bg-warning', 'bg-destructive'];

    function expectUnknown() {
        expect(screen.getByRole('status')).toHaveTextContent(/^Status unknown$/);
        const dot = screen.getByTestId('verdict-dot');
        expect(dot.className).toContain('bg-muted-foreground');
        for (const colour of NOT_A_VERDICT) expect(dot.className).not.toContain(colour);
    }

    it('says the status is unknown, with a neutral dot, when the route is missing or refused', () => {
        overview = { unavailable: true, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();
    });

    it('says the status is unknown, with a neutral dot, when the request or its body fails', () => {
        overview = { unavailable: false, isLoading: false, isError: true };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();
    });

    it('does not guess from what the page loaded, even when that looks healthy', () => {
        needs = { rows: [], isLoading: false, isError: false };
        overview = { unavailable: true, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();
    });

    it('does not guess from what the page loaded, even when something needs a person', () => {
        needs = { rows: [{ key: 'runs', decision: true }], isLoading: false, isError: false };
        overview = { unavailable: true, isLoading: false, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();
    });

    it('shows nothing, not unknown, while the first answer is pending', () => {
        overview = { unavailable: false, isLoading: true, isError: false };
        render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        expect(screen.queryByText('Status unknown')).toBeNull();
    });

    it('shows nothing while an errored query is read again with no answer yet', () => {
        // Coming back to the Overview: the cached query still says error and has no data, and a
        // fetch is in flight. Core may be about to answer, so the line waits.
        overview = { unavailable: false, isLoading: false, isFetching: true, isError: true };
        const { rerender } = render(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();

        overview = { unavailable: false, isLoading: false, isFetching: false, isError: true };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();
    });

    it('shows core\'s verdict, never unknown, when the read after an error is answered', () => {
        overview = { unavailable: false, isLoading: false, isFetching: true, isError: true };
        const { rerender } = render(<OverviewHeader range={30} onRange={() => {}} />);
        overview = { summary: { verdict: 'ok', headline: 'All systems normal', health: { items: [] }, needsYou: [] }, unavailable: false, isLoading: false, isFetching: false, isError: false };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('Your site is up and nothing is waiting on you.');
        expect(screen.queryByText('Status unknown')).toBeNull();
    });

    it('stays unknown through the poll of an error it already showed', () => {
        overview = { unavailable: false, isLoading: false, isFetching: false, isError: true };
        const { rerender } = render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();

        overview = { unavailable: false, isLoading: false, isFetching: true, isError: true };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();

        // The poll is answered: the verdict replaces unknown, and a later poll that fails again
        // goes through nothing first, since unknown was cleared by the answer.
        overview = { summary: { verdict: 'warn', headline: '1 warning', health: { items: [] }, needsYou: [] }, unavailable: false, isLoading: false, isFetching: false, isError: false };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toHaveTextContent('1 warning. Nothing is waiting on you.');
        overview = { unavailable: false, isLoading: false, isFetching: true, isError: true };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('does not carry unknown from one tenant to the next', () => {
        overview = { unavailable: false, isLoading: false, isFetching: false, isError: true };
        const { rerender } = render(<OverviewHeader range={30} onRange={() => {}} />);
        expectUnknown();

        tenantSlug = 'other';
        overview = { unavailable: false, isLoading: false, isFetching: true, isError: true };
        rerender(<OverviewHeader range={30} onRange={() => {}} />);
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
});
