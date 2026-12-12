import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cancelledParkedRun,
  countsWith,
  countsWithoutParked,
  parkedAction,
  parkedRun,
  runningRunWithParkedStep,
  waitBody,
} from '@/test/parked-run-fixture';

/**
 * The runs screen for a run that waits (Parked on the wire, Waiting on screen). Kept apart from
 * page.test.tsx, whose helpers are private to it.
 */

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParams,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const { accessFrom } = await vi.importActual<typeof import('@/lib/access')>('@/lib/access');
const EVERYTHING = accessFrom({ userId: 'u', username: 'u', tenant: 't', roles: [], capabilities: ['*'] }, []);
let access = EVERYTHING;
vi.mock('@/hooks/use-access', () => ({ useAccess: () => access }));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { api } = await import('@/lib/api');
const { toast } = await import('sonner');
const { AxiosError, AxiosHeaders } = await import('axios');
const { default: WorkflowRunsPage } = await import('./page');

beforeEach(() => {
  access = EVERYTHING;
  searchParams = new URLSearchParams();
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.success).mockReset();
});

function httpError(status: number, message: string) {
  return new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    statusText: '',
    data: { message },
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

let client: QueryClient;

function renderRuns(runs: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  vi.mocked(api.get).mockImplementation((async (url: string) => {
    if (url === '/api/workflow-runs') {
      return {
        data: {
          items: runs,
          page: 1,
          pageSize: 25,
          totalItems: runs.length,
          totalPages: 1,
          hasNextPage: false,
          hasPreviousPage: false,
          ...extra,
        },
      };
    }
    return { data: runs.find((r) => url.endsWith(`/${r.id}`)) };
  }) as typeof api.get);
  vi.mocked(api.post).mockResolvedValue({ data: {} });

  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WorkflowRunsPage />
    </QueryClientProvider>,
  );
}

const chips = () => screen.getByRole('group', { name: 'Filter runs by status' });
const askedParams = () =>
  vi.mocked(api.get).mock.calls.map(([, config]) => (config as { params?: Record<string, unknown> } | undefined)?.params);
const detailReads = (id: string) =>
  vi.mocked(api.get).mock.calls.filter(([url]) => String(url).endsWith(`/api/workflow-runs/${id}`)).length;

/** The facts of the run itself, not of any action card. */
function runFacts() {
  return screen.getByText('Trigger', { selector: 'dt' }).closest('dl') as HTMLElement;
}

async function openParked(run: Record<string, unknown> = parkedRun()) {
  renderRuns([run], { statusCounts: countsWith({ Parked: 1 }) });
  return screen.findByRole('list', { name: 'Actions' });
}

describe('the Waiting chip', () => {
  it('shows the Parked count when counts carry Parked', async () => {
    renderRuns([parkedRun()], { statusCounts: countsWith({ Parked: 2, Running: 1, Failed: 4 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).getByRole('button', { name: 'Waiting, 2 runs' })).toBeInTheDocument();
    // The visible text is part of the name, with a space before the count, or axe flags the chip.
    expect(within(chips()).getByRole('button', { name: 'Waiting, 2 runs' })).toHaveTextContent('Waiting 2');
    expect(within(chips()).getByTestId('count-Parked')).toHaveTextContent('2');
    // Every status already sums all of them, Parked included.
    expect(within(chips()).getByTestId('count-all')).toHaveTextContent('7');
    expect(within(chips()).getAllByRole('button').map((b) => b.textContent?.replace(/\d+$/, ''))).toEqual([
      'Every status', 'Running', 'Waiting', 'Failed', 'Partly failed', 'Succeeded', 'Cancelled',
    ]);
  });

  it('shows the chip with a count of zero, since a 6.0 API sends every status', async () => {
    renderRuns([parkedRun()], { statusCounts: countsWith() });
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).getByRole('button', { name: 'Waiting, 0 runs' })).toBeInTheDocument();
  });

  it('shows no Waiting chip when counts have no Parked key, as on a 5.x API', async () => {
    renderRuns([{ ...parkedRun(), status: 'Running', wait: undefined }], { statusCounts: countsWithoutParked({ Running: 1 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).getAllByRole('button')).toHaveLength(6);
    expect(within(chips()).queryByRole('button', { name: /Waiting/ })).toBeNull();
    expect(within(chips()).queryByTestId('count-Parked')).toBeNull();
  });

  it('shows no Waiting chip against an API that sends no counts at all', async () => {
    renderRuns([parkedRun()]);
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).queryByRole('button', { name: /Waiting/ })).toBeNull();
  });

  it('choosing Waiting asks status=Parked from page 1 and marks the chip pressed', async () => {
    renderRuns([parkedRun()], { statusCounts: countsWith({ Parked: 1 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });
    expect(askedParams().some((params) => params?.status === 'Parked')).toBe(false);

    fireEvent.click(within(chips()).getByRole('button', { name: /^Waiting/ }));

    await waitFor(() => expect(askedParams().some((params) => params?.status === 'Parked' && params?.page === 1)).toBe(true));
    expect(within(chips()).getByRole('button', { name: /^Waiting/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips()).getByRole('button', { name: /^Every status/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the chip, and the focus on it, while the first read for Waiting has not landed', async () => {
    renderRuns([parkedRun()], { statusCounts: countsWith({ Parked: 1 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });
    // The read for status=Parked never lands in this test: a list read that carries a status filter waits.
    const answer = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(((url: string, config?: { params?: Record<string, unknown> }) =>
      config?.params?.status === 'Parked' ? new Promise(() => {}) : answer(url, config)) as typeof api.get);

    const waiting = within(chips()).getByRole('button', { name: /^Waiting/ });
    waiting.focus();
    fireEvent.click(waiting);

    await waitFor(() => expect(askedParams().some((params) => params?.status === 'Parked')).toBe(true));
    const after = within(chips()).getByRole('button', { name: /^Waiting/ });
    expect(after).toBe(waiting);
    expect(after).toHaveFocus();
    expect(after).toHaveAttribute('aria-pressed', 'true');
  });

  it('?status=Parked in the address is ignored, since a 5.x API answers it with a 400', async () => {
    searchParams = new URLSearchParams('status=Parked');
    renderRuns([parkedRun()], { statusCounts: countsWith({ Parked: 1 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).getByRole('button', { name: /^Every status/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips()).getByRole('button', { name: /^Waiting/ })).toHaveAttribute('aria-pressed', 'false');
    const lists = askedParams().filter((params) => params && 'pageSize' in params);
    expect(lists.length).toBeGreaterThan(0);
    expect(lists.some((params) => params?.status === 'Parked')).toBe(false);
  });

  it('?status=Failed in the address still opens that filter', async () => {
    searchParams = new URLSearchParams('status=Failed');
    renderRuns([parkedRun()], { statusCounts: countsWith({ Parked: 1 }) });
    await screen.findByRole('button', { name: /Approve the claim/ });

    expect(within(chips()).getByRole('button', { name: /^Failed/ })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('a run that waits', () => {
  it('reads Waiting in the list and in the open run, and says Parked nowhere', async () => {
    await openParked();

    const list = screen.getByRole('list', { name: 'Runs' });
    expect(within(list).getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Approve the claim' }).parentElement).toHaveTextContent('Waiting');
    expect(screen.queryByText('Parked')).toBeNull();
    expect(screen.getByRole('img', { name: '3 actions: 1 succeeded, 1 waiting, 1 pending' })).toBeInTheDocument();
  });

  it('shows what the run waits for and until when', async () => {
    const wait = waitBody({ deadline: new Date(Date.now() + 3.5 * 3_600_000).toISOString() });
    await openParked(parkedRun({ wait }));

    const facts = within(runFacts());
    expect(facts.getByText('Waiting for', { selector: 'dt' })).toBeInTheDocument();
    expect(facts.getByText("the entry to reach the state 'Published'")).toBeInTheDocument();
    expect(facts.getByText('Expects', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Published');
    expect(facts.getByText('Until', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/, in 3h$/);
    expect(facts.getByText('Waiting since', { selector: 'dt' })).toBeInTheDocument();
  });

  it('offers Cancel run and no Retry', async () => {
    await openParked();

    expect(screen.getByRole('button', { name: 'Cancel run' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
  });

  it('offers no Cancel run to a caller without manage_workflows', async () => {
    access = accessFrom(
      { userId: 'u', username: 'u', tenant: 't', roles: [{ id: 'r', name: 'Editor' }], capabilities: ['retry_workflow_actions'] },
      ['Editor'],
    );
    await openParked();

    expect(screen.queryByRole('button', { name: 'Cancel run' })).toBeNull();
  });

  it('cancelling a waiting run calls the cancel route and the confirm text names the wait', async () => {
    await openParked();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('The wait ends and nothing after it runs. A cancelled run cannot be retried.');
    expect(dialog).not.toHaveTextContent(/already out finishes/);
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, cancel the run' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/workflow-runs/run-parked/cancel', {}));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Run cancelled. The wait is over.'));
  });

  it('keeps the older confirm text on a run that is Running, whatever its later steps do', async () => {
    const running = parkedRun({ status: 'Running', wait: null, actions: [parkedAction(1, 'Running'), parkedAction(2, 'Parked')] });
    await openParked(running);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('One already out finishes and its outcome is kept.');
  });

  it('reads the run again when the dialog is open, so a run that turns Waiting meanwhile gets the wait text and toast', async () => {
    const running = parkedRun({ status: 'Running', wait: null, actions: [parkedAction(1, 'Running'), parkedAction(2, 'Pending')] });
    await openParked(running);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('One already out finishes and its outcome is kept.');

    const parked = parkedRun();
    vi.mocked(api.get).mockImplementation((async (url: string) =>
      url === '/api/workflow-runs'
        ? { data: { items: [parked], page: 1, pageSize: 25, totalItems: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false } }
        : { data: parked }) as typeof api.get);
    await act(async () => {
      await client.refetchQueries({ queryKey: ['workflow-runs'] });
      await client.refetchQueries({ queryKey: ['workflow-run'] });
    });

    await waitFor(() => expect(screen.getByRole('alertdialog')).toHaveTextContent('The wait ends and nothing after it runs.'));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, cancel the run' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Run cancelled. The wait is over.'));
  });

  it('shows core\'s own refusal when the wait ended a moment ago, and reads the run again', async () => {
    await openParked();
    vi.mocked(api.post).mockRejectedValue(httpError(409, 'The run is no longer waiting.'));
    const before = detailReads('run-parked');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel run' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, cancel the run' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The run is no longer waiting.'));
    await waitFor(() => expect(detailReads('run-parked')).toBeGreaterThan(before));
  });

  it('shows the waiting step with the Waiting badge and its wait facts', async () => {
    const list = await openParked();

    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[1]).getByText('Waiting')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Waiting for', { selector: 'dt' })).toBeInTheDocument();
    expect(within(cards[1]).getByText("the entry to reach the state 'Published'")).toBeInTheDocument();
    expect(within(cards[1]).queryByRole('button', { name: /Retry/ })).toBeNull();
    expect(within(cards[0]).queryByText('Waiting for', { selector: 'dt' })).toBeNull();
    expect(within(cards[0]).getByText('Succeeded')).toBeInTheDocument();
  });

  it('reads Running while an earlier step runs and a later step is parked, and the parked step reads Waiting', async () => {
    const list = await openParked(runningRunWithParkedStep());

    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('Running')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Waiting')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Runs' })).getByText('Running')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Runs' })).queryByText('Waiting')).toBeNull();
    // Core sends the run's wait here too, so the run's own facts say what holds the later step.
    expect(within(runFacts()).getByText('Waiting for', { selector: 'dt' })).toBeInTheDocument();
    expect(within(runFacts()).getByText('Until', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByTestId('run-note')).toHaveTextContent(/^Live\./);
  });

  it('a Cancelled step that kept its wait says nothing about the clock, and the run has no wait facts', async () => {
    const list = await openParked(cancelledParkedRun());

    const cards = within(list).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[1]).getByText('Cancelled')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Waiting for', { selector: 'dt' })).toBeInTheDocument();
    expect(within(cards[1]).getByText('Deadline', { selector: 'dt' })).toBeInTheDocument();
    expect(within(cards[1]).getByText('Parked at', { selector: 'dt' })).toBeInTheDocument();
    expect(within(cards[1]).queryByText('Until', { selector: 'dt' })).toBeNull();
    expect(within(cards[1]).queryByText('Waiting since', { selector: 'dt' })).toBeNull();
    expect(cards[1]).not.toHaveTextContent(/, in \d|deadline passed/);
    expect(within(runFacts()).queryByText('Waiting for', { selector: 'dt' })).toBeNull();
  });

  it('a Cancelled step whose deadline is already behind it does not say the deadline passed', async () => {
    const past = waitBody({ deadline: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    const run = cancelledParkedRun();
    const list = await openParked({ ...run, actions: [run.actions[0], { ...run.actions[1], wait: past }, run.actions[2]] });

    const card = within(list).getAllByRole('listitem')[1];
    expect(within(card).getByText('Deadline', { selector: 'dt' })).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/deadline passed|, in \d/);
  });

  it('a Parked run that carries no wait object still reads Waiting and the note is shown', async () => {
    await openParked(parkedRun({ wait: null, actions: [parkedAction(1, 'Succeeded'), parkedAction(2, 'Parked')] }));

    expect(within(screen.getByRole('list', { name: 'Runs' })).getByText('Waiting')).toBeInTheDocument();
    const note = screen.getByTestId('run-note');
    expect(note).toHaveTextContent(
      'Waiting. Nothing is running. The run carries on when what it waits for happens or its deadline passes. The waiting action cannot be retried. Cancel the run to end the wait.',
    );
    expect(within(runFacts()).queryByText('Waiting for', { selector: 'dt' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel run' })).toBeInTheDocument();
  });

  it('says what it waits for first in the note, and never mentions the idempotency key', async () => {
    await openParked();

    const note = screen.getByTestId('run-note');
    expect(note).toHaveTextContent(/^Waiting for the entry to reach the state 'Published'\. Nothing is running\./);
    expect(note).not.toHaveTextContent(/idempotency|same key/i);
  });

  it('keeps a long unbroken description from stretching the note', async () => {
    await openParked(parkedRun({ wait: waitBody({ description: 'z'.repeat(300) }) }));

    expect(screen.getByTestId('run-note')).toHaveClass('break-words');
    expect(screen.getByTestId('run-note')).toHaveTextContent(`Waiting for ${'z'.repeat(300)}. Nothing is running.`);
  });

  it('says the waiting step cannot be retried but still offers Retry on an earlier failed step that continued', async () => {
    const run = parkedRun({
      actions: [
        parkedAction(1, 'Failed', { retryable: true, error: 'Bad gateway', onFailure: 'Continue' }),
        parkedAction(2, 'Parked', { wait: waitBody() }),
      ],
    });
    await openParked(run);

    expect(screen.getByRole('button', { name: /Retry action 1/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry action 2/ })).toBeNull();
    expect(screen.getByTestId('run-note')).toHaveTextContent('The waiting action cannot be retried.');
    expect(screen.getByTestId('run-note')).not.toHaveTextContent(/Retry is not offered/);
  });

  it('keeps the idempotency note for an Unknown step ahead of a parked one', async () => {
    const run = parkedRun({
      actions: [parkedAction(1, 'Unknown', { error: 'Timed out.' }), parkedAction(2, 'Parked', { wait: waitBody() })],
    });
    await openParked(run);

    expect(screen.getByTestId('run-note')).toHaveTextContent('A retry sends the same idempotency key');
  });

  it('renders a wait with no dates, an unknown kind and extra members, and its text as text', async () => {
    const wait = {
      kind: 'Acme.<b>Shipment</b>',
      description: '<a href="https://evil.example/">approve</a><img src=x onerror=alert(1)>',
      expect: 'javascript:alert(1)',
      deadline: null,
      parkedAt: null,
      extra: { nested: true },
      score: 3,
    };
    await openParked(parkedRun({ wait, actions: [parkedAction(1, 'Parked', { wait })] }));

    const facts = within(runFacts());
    expect(facts.getByText('<a href="https://evil.example/">approve</a><img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(facts.getByText('Acme.<b>Shipment</b>')).toBeInTheDocument();
    expect(facts.getByText('javascript:alert(1)')).toBeInTheDocument();
    expect(facts.queryByText('Until', { selector: 'dt' })).toBeNull();
    expect(facts.queryByText('Waiting since', { selector: 'dt' })).toBeNull();
    expect(document.body.querySelector('a[href*="evil"], img, b')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Invalid Date|NaN/);
  });

  it('a long unbroken description is cut at 300 characters', async () => {
    await openParked(parkedRun({ wait: waitBody({ description: 'y'.repeat(900) }) }));

    expect(within(runFacts()).getByText(`${'y'.repeat(300)}...`)).toBeInTheDocument();
  });
});

describe('a run from a 5.x API', () => {
  it('has no chip, no wait facts and the note it always had', async () => {
    const older = {
      id: 'run-old',
      workflowDefinitionId: 'wf-1',
      workflowName: 'Tidy the index',
      contentId: '11111111-1111-1111-1111-111111111111',
      contentType: 'article',
      triggerEvent: 'ContentPublished',
      status: 'Failed',
      createdAt: '2026-09-03T10:00:00Z',
      completedAt: '2026-09-03T10:00:05Z',
      actions: [{ ordinal: 1, actionType: 'Webhook', status: 'Failed', attempts: 1, error: 'Bad gateway' }],
    };
    renderRuns([older], { statusCounts: countsWithoutParked({ Failed: 1 }) });
    await screen.findByRole('list', { name: 'Actions' });

    expect(within(chips()).queryByRole('button', { name: /Waiting/ })).toBeNull();
    expect(screen.queryByText('Waiting for', { selector: 'dt' })).toBeNull();
    expect(screen.queryByText('Until', { selector: 'dt' })).toBeNull();
    expect(screen.getByTestId('run-note')).toHaveTextContent('A retry sends the same idempotency key');
  });
});
