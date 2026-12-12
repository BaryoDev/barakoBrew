'use client';

import { useRef } from 'react';
import { ConfirmDialog } from '@/components/patterns/confirm-dialog';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Button } from '@/components/ui/button';
import { IconRefresh } from '@/components/icons';
import { cn } from '@/lib/utils';
import { exactTime, momentLabel } from '@/lib/relative-time';
import { extraActionLabel } from '@/lib/workflow-parameters';
import { waitFacts, waitIsOpen } from '@/lib/run-wait';
import { useNow } from '@/hooks/use-now';
import {
  FAILURE_KINDS,
  attemptLabel,
  attemptStatusLabel,
  failureKind,
  formatDuration,
  isRetryable,
  toneForAttemptStatus,
  type ActionCompensation,
  type AttemptEntry,
  type WorkflowActionAttempt,
} from '@/hooks/use-workflow-runs';

/** A timestamp in the reader's locale, or nothing at all. A row for a date nobody has is noise. */
function formatMoment(value: string | null | undefined): string {
  if (!value) return '';
  return Number.isNaN(new Date(value).getTime()) ? '' : momentLabel(value);
}

/** The full timestamp for a title, or nothing when there is no date. */
function momentTitle(value: string | null | undefined): string | undefined {
  return formatMoment(value) ? exactTime(value!) : undefined;
}

interface AttemptCardProps {
  attempt: WorkflowActionAttempt;
  onRetry: (ordinal: number) => void;
  /**
   * True while a retry is in flight anywhere in the run. It disables the button once React has
   * rendered it, which is too late for the second click of a double click, so the page's `onRetry`
   * also refuses a retry while one is in flight.
   */
  retrying: boolean;
  /** False on a stopped run, where the API refuses every retry. */
  canRetry?: boolean;
}

/**
 * The rest of the props go onto the button, because the dialog hands its trigger a click handler
 * and a ref of its own.
 */
function RetryButton({
  attempt,
  retrying,
  ...props
}: Pick<AttemptCardProps, 'attempt' | 'retrying'> & React.ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      className="ml-auto max-rail:min-h-11"
      size="sm"
      variant="outline"
      disabled={retrying}
      aria-label={`Retry action ${attempt.ordinal}, ${attempt.actionType}`}
    >
      <IconRefresh />
      {retrying ? 'Queueing...' : 'Retry'}
    </Button>
  );
}

/**
 * One action of a run: what it was, how it went, and the retry button when retrying it is safe.
 *
 * The button's presence is `isRetryable` and nothing else, which is why that lives in the hook with
 * its own tests. Offering it on a succeeded action is the hazard the idempotency key was added for.
 *
 * A failure the API calls permanent keeps the button and asks first. The request it then sends is
 * the same one: the server works out for its audit entry whether the failure was permanent.
 */
export function AttemptCard({ attempt, onRetry, retrying, canRetry = true }: AttemptCardProps) {
  const now = useNow(waitIsOpen(attempt.wait, attempt.status));
  const facts: { label: string; value: string; title?: string; prose?: boolean }[] = [
    { label: 'Attempts', value: String(attempt.attempts) },
    { label: 'Took', value: formatDuration(attempt.durationMs) },
  ];

  if (attempt.responseStatus !== null && attempt.responseStatus !== undefined) {
    facts.push({ label: 'Response', value: String(attempt.responseStatus) });
  }

  const finished = formatMoment(attempt.completedAt);
  if (finished) facts.push({ label: 'Finished', value: finished, title: momentTitle(attempt.completedAt) });

  const next = formatMoment(attempt.nextAttemptAt);
  if (next) facts.push({ label: 'Next attempt', value: next, title: momentTitle(attempt.nextAttemptAt) });

  if (attempt.onFailure === 'Halt') facts.push({ label: 'If it fails', value: 'Stops the run' });
  if (typeof attempt.haltedBy === 'number') {
    // Retrying this one is refused; retrying the action that halted the run queues it again.
    facts.push({ label: 'Skipped because', value: `action ${attempt.haltedBy} failed` });
  }

  facts.push(...waitFacts(attempt.wait, attempt.status, new Date(now)));

  if (attempt.compensation) facts.push({ label: 'Undo', value: undoText(attempt.compensation) });
  const outputs = Object.keys(attempt.outputs ?? {});
  if (outputs.length > 0) facts.push({ label: 'Kept outputs', value: outputs.join(', ') });

  const kind = failureKind(attempt);

  // One retry for each time the question is asked. "Retry anyway" stays on screen and pressable
  // while the dialog animates out, so a second press, or a held Enter, would otherwise retry again
  // once a quick answer had cleared the page's in-flight flag.
  const asked = useRef(false);

  function onConfirmed() {
    if (!asked.current) return;
    asked.current = false;
    onRetry(attempt.ordinal);
  }

  function onAsk() {
    asked.current = true;
  }

  return (
    <li className="group grid grid-cols-[28px_minmax(0,1fr)] gap-3">
      <div aria-hidden className="flex flex-col items-center">
        <span
          data-testid="timeline-node"
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-full font-mono text-[12px] font-medium tabular-nums',
            nodeTone(attempt),
          )}
        >
          {attempt.ordinal}
        </span>
        <span className="bg-border mt-1 w-0.5 flex-1 group-last:hidden" />
      </div>
      <div className="mb-3 min-w-0 rounded-xl border p-4 group-last:mb-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-primary font-mono text-[12px] font-medium">{attempt.actionType}</span>
          {(attemptLabel(attempt) ?? extraActionLabel(attempt.actionType)) && (
            <span className="text-[14.5px] font-semibold">{attemptLabel(attempt) ?? extraActionLabel(attempt.actionType)}</span>
          )}
          <StatusBadge tone={toneForAttemptStatus(attempt.status)}>{attemptStatusLabel(attempt.status)}</StatusBadge>

          {kind && (
            <StatusBadge tone={FAILURE_KINDS[kind].tone} dot={false}>
              {FAILURE_KINDS[kind].label}
            </StatusBadge>
          )}

          {canRetry && isRetryable(attempt) &&
            (kind === 'permanent' ? (
              <ConfirmDialog
                trigger={<RetryButton attempt={attempt} retrying={retrying} onClick={onAsk} />}
                title={`Retry action ${attempt.ordinal}, ${attempt.actionType}?`}
                description="This failure will not fix itself by retrying. Retry anyway?"
                confirmLabel="Retry anyway"
                onConfirm={onConfirmed}
              />
            ) : (
              <RetryButton attempt={attempt} retrying={retrying} onClick={() => onRetry(attempt.ordinal)} />
            ))}
        </div>

        <dl className="mt-3 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 justify-between gap-3">
              <dt className="text-muted-foreground">{fact.label}</dt>
              <dd
                title={fact.title}
                className={cn('min-w-0 text-right break-words', fact.prose ? 'font-sans' : 'font-mono tabular-nums')}
              >
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>

        {showsHistory(attempt) ? (
          <TryList attempt={attempt} />
        ) : (
          attempt.error && (
            <pre className="bg-muted mt-3 max-h-40 overflow-auto rounded-md p-3 text-[12px] whitespace-pre-wrap">
              {attempt.error}
            </pre>
          )
        )}
      </div>
    </li>
  );
}

/** The tint of an action's numbered node on the timeline. The number carries the order, the tint the outcome. */
function nodeTone(attempt: Pick<WorkflowActionAttempt, 'status' | 'nextAttemptAt'>): string {
  switch (attempt.status) {
    case 'Succeeded':
      return 'bg-success text-white';
    case 'Failed':
      return attempt.nextAttemptAt ? 'bg-[var(--warning-soft)] text-warning border border-warning' : 'bg-destructive text-white';
    case 'Unknown':
      return 'bg-[var(--warning-soft)] text-warning border border-warning';
    case 'Running':
      return 'bg-primary text-primary-foreground pulse';
    case 'Parked':
      return 'bg-accent text-accent-foreground border border-primary';
    default:
      return 'bg-secondary text-muted-foreground';
  }
}

/** How this action's undoing went: what undid it and how, or that nothing undoes it, with any error. */
export function undoText(compensation: ActionCompensation): string {
  const outcome =
    compensation.status === 'NotDeclared'
      ? 'Nothing undoes it'
      : compensation.actionType
        ? `${compensation.actionType}, ${compensation.status}`
        : compensation.status;
  return compensation.error ? `${outcome}: ${compensation.error}` : outcome;
}

/**
 * Whether the card lists every try. A single try is what the fields above already say, and the API
 * builds one for a run stored before it kept history, so listing it would only say it twice. More
 * than one try, or tries dropped to stay within the cap, is what the list is for.
 */
export function showsHistory(attempt: Pick<WorkflowActionAttempt, 'history' | 'droppedAttempts'>): boolean {
  return (attempt.history?.length ?? 0) > 1 || (attempt.droppedAttempts ?? 0) > 0;
}

function tryFacts(entry: AttemptEntry): string {
  const parts: string[] = [];
  if (entry.responseStatus !== null && entry.responseStatus !== undefined) parts.push(String(entry.responseStatus));
  if (entry.durationMs !== null && entry.durationMs !== undefined) parts.push(formatDuration(entry.durationMs));
  const started = formatMoment(entry.startedAt);
  if (started) parts.push(started);
  return parts.join(', ');
}

/**
 * Every try of the action, oldest first as the API sends them. The error is text: it came from a
 * remote system, so it is never given to anything that reads markup.
 */
function TryList({ attempt }: { attempt: WorkflowActionAttempt }) {
  const dropped = attempt.droppedAttempts ?? 0;

  return (
    <div className="mt-3">
      <h4 className="text-[12px] font-bold">Tries</h4>
      {dropped > 0 && (
        <p className="text-muted-foreground mt-1 text-[12px]">
          {dropped === 1 ? '1 earlier try is' : `${dropped} earlier tries are`} no longer kept.
        </p>
      )}
      <ol aria-label={`Tries of action ${attempt.ordinal}`} className="mt-1 space-y-2">
        {(attempt.history ?? []).map((entry) => (
          <li key={entry.number} className="rounded-md border p-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-medium tabular-nums">Try {entry.number}</span>
              <StatusBadge tone={toneForAttemptStatus(entry.outcome)}>{attemptStatusLabel(entry.outcome)}</StatusBadge>
              <span className="text-muted-foreground font-mono tabular-nums">{tryFacts(entry)}</span>
            </div>
            {entry.error && (
              <pre className="bg-muted mt-2 max-h-32 overflow-auto rounded-md p-2 whitespace-pre-wrap">
                {entry.error}
              </pre>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
