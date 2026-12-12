import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttemptCard, undoText } from './attempt-card';
import type { WorkflowActionAttempt } from '@/hooks/use-workflow-runs';
import { endedWaitBody, waitBody } from '@/test/parked-run-fixture';

// Radix sizes its dialog with one, and jsdom ships no implementation.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const QUESTION = 'This failure will not fix itself by retrying. Retry anyway?';

function attempt(overrides: Partial<WorkflowActionAttempt> = {}): WorkflowActionAttempt {
  return {
    ordinal: 2,
    actionType: 'Webhook',
    status: 'Failed',
    attempts: 3,
    durationMs: 1240,
    responseStatus: 503,
    error: 'Service Unavailable',
    completedAt: null,
    nextAttemptAt: null,
    ...overrides,
  };
}

function renderCard(a: WorkflowActionAttempt, onRetry = vi.fn(), retrying = false) {
  render(
    <ol>
      <AttemptCard attempt={a} onRetry={onRetry} retrying={retrying} />
    </ol>,
  );
  return onRetry;
}

describe('AttemptCard', () => {
  it('offers a retry on a failed action and reports the ordinal it belongs to', () => {
    const onRetry = renderCard(attempt());

    fireEvent.click(screen.getByRole('button', { name: /retry action 2/i }));

    // The ordinal, not the array index. The endpoint addresses the action by ordinal, so sending
    // the wrong one retries a different action than the one the operator pressed.
    expect(onRetry).toHaveBeenCalledWith(2);
  });

  it('offers a retry on an unknown action, the timeout only a person can judge', () => {
    renderCard(attempt({ status: 'Unknown', error: 'The request timed out.' }));

    expect(screen.getByRole('button', { name: /retry action 2/i })).toBeInTheDocument();
  });

  it('does not offer a retry on a succeeded action', () => {
    // The hazard the idempotency key exists for: retrying a succeeded action sends it a second
    // time. The UI must not put the button on screen at all.
    renderCard(attempt({ status: 'Succeeded', error: null, responseStatus: 200 }));

    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('does not offer a retry while the action is running', () => {
    renderCard(attempt({ status: 'Running', error: null, responseStatus: null }));

    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('does not offer a retry on an action that is already queued or was skipped', () => {
    renderCard(attempt({ status: 'Pending', error: null, responseStatus: null }));
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();

    renderCard(attempt({ ordinal: 3, status: 'Skipped', error: null, responseStatus: null }));
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('disables the button while a retry is in flight, so it cannot be pressed twice', () => {
    renderCard(attempt(), vi.fn(), true);

    expect(screen.getByRole('button', { name: /retry action 2/i })).toBeDisabled();
  });

  it('shows the attempt count, the duration and the response status', () => {
    renderCard(attempt());

    expect(screen.getByText('Attempts')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('1.2 s')).toBeInTheDocument();
    expect(screen.getByText('503')).toBeInTheDocument();
  });

  it('shows the error when there is one', () => {
    renderCard(attempt({ error: 'Connection refused by hooks.example.com' }));

    expect(screen.getByText('Connection refused by hooks.example.com')).toBeInTheDocument();
  });

  it('leaves out the rows for facts the run does not carry', () => {
    renderCard(attempt({ responseStatus: null, completedAt: null, nextAttemptAt: null }));

    // A label with nothing under it reads as missing data rather than as a fact that does not apply.
    expect(screen.queryByText('Response')).not.toBeInTheDocument();
    expect(screen.queryByText('Finished')).not.toBeInTheDocument();
    expect(screen.queryByText('Next attempt')).not.toBeInTheDocument();
  });

  it('shows when the next automatic attempt is due', () => {
    renderCard(attempt({ status: 'Pending', nextAttemptAt: '2026-09-03T10:15:00Z' }));

    expect(screen.getByText('Next attempt')).toBeInTheDocument();
  });

  it('labels a failed action the API calls retryable as Temporary and retries it without asking', () => {
    const onRetry = renderCard(attempt({ retryable: true }));

    expect(screen.getByText('Temporary')).toBeInTheDocument();
    expect(screen.queryByText('Permanent')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry action 2/i }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(2);
  });

  it('labels a failed action the API calls not retryable as Permanent and asks before retrying it', async () => {
    const onRetry = renderCard(attempt({ retryable: false }));

    expect(screen.getByText('Permanent')).toBeInTheDocument();
    expect(screen.queryByText('Temporary')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry action 2/i }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(QUESTION);
    expect(onRetry).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry anyway' }));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(2);
  });

  it('retries nothing when the question is cancelled', async () => {
    const onRetry = renderCard(attempt({ retryable: false }));

    fireEvent.click(screen.getByRole('button', { name: /retry action 2/i }));
    await screen.findByRole('alertdialog');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('shows neither label and retries without asking when the API sent no retryable', () => {
    // An older API. Treating the missing field as permanent would make every failure on it look
    // permanent and put a question in front of every retry.
    for (const [ordinal, retryable] of [[7, undefined], [8, null]] as const) {
      const onRetry = renderCard(attempt({ ordinal, retryable }));

      fireEvent.click(screen.getByRole('button', { name: new RegExp(`retry action ${ordinal}`, 'i') }));

      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(onRetry).toHaveBeenCalledWith(ordinal);
    }

    expect(screen.queryByText('Temporary')).not.toBeInTheDocument();
    expect(screen.queryByText('Permanent')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('labels only a failed action, even when another status carries retryable', () => {
    const others = ['Succeeded', 'Skipped', 'Running', 'Pending', 'Unknown'];
    others.forEach((status, i) => renderCard(attempt({ ordinal: 10 + i, status, retryable: false })));

    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.queryByText('Permanent')).not.toBeInTheDocument();
    expect(screen.queryByText('Temporary')).not.toBeInTheDocument();
  });

  it('retries a timeout without the permanent question, whatever retryable holds', () => {
    const onRetry = renderCard(attempt({ status: 'Unknown', retryable: false }));

    fireEvent.click(screen.getByRole('button', { name: /retry action 2/i }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps an error that looks like markup as text', () => {
    renderCard(attempt({ retryable: false, error: '<img src=x onerror=alert(1)><b>bold</b>' }));

    expect(screen.getByText('<img src=x onerror=alert(1)><b>bold</b>')).toBeInTheDocument();
    expect(document.querySelector('li img')).toBeNull();
    expect(document.querySelector('li b')).toBeNull();
  });
});

describe('AttemptCard on a halting run', () => {
  it('offers no retry on a failed action of a stopped run', () => {
    render(
      <ol>
        <AttemptCard attempt={attempt()} onRetry={vi.fn()} retrying={false} canRetry={false} />
      </ol>,
    );

    expect(screen.queryByRole('button', { name: /retry action 2/i })).toBeNull();
  });

  it('says which action halted the run on an action skipped behind it', () => {
    renderCard(attempt({ ordinal: 3, status: 'Skipped', haltedBy: 1, error: null, responseStatus: null }));

    expect(screen.getByText('action 1 failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry action 3/i })).toBeNull();
  });

  it('says a halting action stops the run if it fails', () => {
    renderCard(attempt({ onFailure: 'Halt' }));

    expect(screen.getByText('Stops the run')).toBeInTheDocument();
  });
});

describe('AttemptCard tries', () => {
  const history = [
    { number: 1, outcome: 'Failed', responseStatus: 502, error: 'first' },
    { number: 2, outcome: 'Failed', responseStatus: 503, error: 'second' },
    { number: 3, outcome: 'Succeeded', responseStatus: 200 },
  ];

  it('lists the tries in order when there is more than one', () => {
    renderCard(attempt({ attempts: 3, status: 'Succeeded', error: null, history }));

    const tries = screen.getByRole('list', { name: 'Tries of action 2' });
    const items = Array.from(tries.querySelectorAll('li')).map((li) => li.textContent ?? '');
    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Try 1');
    expect(items[1]).toContain('Try 2');
    expect(items[2]).toContain('Try 3');
  });

  it('shows the count and last error alone when no history came', () => {
    renderCard(attempt({ attempts: 3, error: 'Service Unavailable' }));

    expect(screen.queryByRole('list', { name: /Tries of action/ })).toBeNull();
    expect(screen.getByText('Service Unavailable')).toBeInTheDocument();
  });

  it('shows markup in a try as text', () => {
    const markup = '<img src=x onerror="window.pwned=1">';
    renderCard(attempt({ attempts: 2, history: [{ number: 1, outcome: 'Failed', error: markup }, { number: 2, outcome: 'Failed', error: 'x' }] }));

    expect(screen.getByText(markup)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('undoText', () => {
  it('says nothing undoes an action that declares no compensation, rather than printing NotDeclared', () => {
    expect(undoText({ actionType: null, status: 'NotDeclared', attempts: 0 })).toBe('Nothing undoes it');
  });

  it('names what undid the action and how it went', () => {
    expect(undoText({ actionType: 'Webhook', status: 'Succeeded', attempts: 1 })).toBe('Webhook, Succeeded');
  });

  it('carries the error of an undoing that failed', () => {
    expect(undoText({ actionType: 'Webhook', status: 'Failed', attempts: 3, error: 'refund refused' })).toBe(
      'Webhook, Failed: refund refused',
    );
  });

  it('lets a long fact value wrap inside the card instead of widening it', () => {
    renderCard(attempt({ status: 'Skipped', error: null, compensation: { status: 'Failed', attempts: 1, error: 'x'.repeat(200) } }));

    const dd = screen.getByText(/xxxxxxxx/);
    expect(dd).toHaveClass('min-w-0', 'break-words', 'text-right');
    expect(dd.parentElement).toHaveClass('min-w-0');
  });
});

describe('AttemptCard heading', () => {
  it('shows the label core sent for the action in place of the catalog label', () => {
    renderCard(attempt({ label: 'Post to Slack' }));
    expect(screen.getByText('Post to Slack')).toBeInTheDocument();
  });

  it('falls back to the catalog label when no label is sent', () => {
    renderCard(attempt({ actionType: 'Webhook', label: null }));
    expect(screen.queryByText('Post to Slack')).toBeNull();
    expect(screen.getByText('Webhook')).toBeInTheDocument();
  });
});

describe('AttemptCard for a step that waits', () => {
  const parked = (overrides: Partial<WorkflowActionAttempt> = {}) =>
    attempt({ status: 'Parked', attempts: 0, error: null, responseStatus: null, durationMs: null, wait: waitBody(), ...overrides });

  it('reads Waiting, never Parked, and offers no retry', () => {
    renderCard(parked());

    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.queryByText('Parked')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('shows what it waits for, what it expects and until when', () => {
    renderCard(parked());

    expect(screen.getByText('Waiting for')).toBeInTheDocument();
    expect(screen.getByText("the entry to reach the state 'Published'")).toBeInTheDocument();
    expect(screen.getByText('Expects')).toBeInTheDocument();
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(screen.getByText('Until')).toBeInTheDocument();
    expect(screen.getByText('Waiting since')).toBeInTheDocument();
  });

  it('draws the accent node for the step', () => {
    renderCard(parked());

    expect(screen.getByTestId('timeline-node')).toHaveClass('bg-accent');
  });

  it('keeps the wait after it ended and says how it ended and what was answered', () => {
    renderCard(attempt({ status: 'Succeeded', error: null, wait: endedWaitBody({ kind: 'Decision', answer: 'approve' }) }));

    expect(screen.getByText('How it ended')).toBeInTheDocument();
    expect(screen.getByText('Condition met')).toBeInTheDocument();
    expect(screen.getByText('Ended at')).toBeInTheDocument();
    expect(screen.getByText('Answer')).toBeInTheDocument();
    expect(screen.getByText('approve')).toBeInTheDocument();
  });

  it('adds no wait rows to a step that never waited', () => {
    renderCard(attempt({ wait: null }));
    expect(screen.queryByText('Waiting for')).not.toBeInTheDocument();
    expect(screen.queryByText('Until')).not.toBeInTheDocument();
  });

  it('shows the text of a wait as text, and never as a link or markup', () => {
    const { container } = render(
      <ol>
        <AttemptCard
          attempt={parked({ wait: { kind: '<b>x</b>', description: '<a href="https://evil.example">go</a>', expect: '<script>1</script>' } })}
          onRetry={vi.fn()}
          retrying={false}
        />
      </ol>,
    );

    expect(screen.getByText('<a href="https://evil.example">go</a>')).toBeInTheDocument();
    expect(container.querySelector('a, script, b')).toBeNull();
  });

  describe('as the clock moves', () => {
    afterEach(() => vi.useRealTimers());

    it('says the deadline passed once the clock goes past it on a page left open', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
      vi.setSystemTime(new Date('2026-12-12T12:00:00'));
      const deadline = new Date(Date.now() + 60_000).toISOString();
      renderCard(parked({ wait: waitBody({ deadline }) }));

      expect(screen.getByText(/, in 1 min$/)).toBeInTheDocument();
      expect(screen.queryByText(/deadline passed/)).toBeNull();

      act(() => {
        vi.advanceTimersByTime(90_000);
      });

      expect(screen.getByText(/, deadline passed$/)).toBeInTheDocument();
      expect(screen.queryByText(/, in 1 min$/)).toBeNull();
    });

    it('does not tick for a step that is not waiting', () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
      renderCard(attempt({ status: 'Cancelled', wait: waitBody() }));

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('a Cancelled step that kept an open wait shows the deadline and when it was parked, and no clock words', () => {
    renderCard(attempt({ status: 'Cancelled', error: null, wait: waitBody({ deadline: new Date(Date.now() - 3_600_000).toISOString() }) }));

    expect(screen.getByText('Deadline')).toBeInTheDocument();
    expect(screen.getByText('Parked at')).toBeInTheDocument();
    expect(screen.queryByText('Until')).not.toBeInTheDocument();
    expect(screen.queryByText(/deadline passed/)).not.toBeInTheDocument();
  });
});
