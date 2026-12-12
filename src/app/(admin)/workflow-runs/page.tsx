'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { EmptyState } from '@/components/patterns/empty-state';
import { ErrorState } from '@/components/patterns/error-state';
import { PageHeader } from '@/components/patterns/page-header';
import { PaginationControls } from '@/components/patterns/pagination-controls';
import { StatusBadge } from '@/components/patterns/status-badge';
import { TableSkeleton } from '@/components/patterns/table-skeleton';
import { Button } from '@/components/ui/button';
import { LiveSwitch } from '@/components/patterns/live-switch';
import { cn } from '@/lib/utils';
import { exactTime, momentLabel } from '@/lib/relative-time';
import { IconWorkflows } from '@/components/icons';
import { RunProgressStrip } from '@/components/workflow/run-progress';
import { ConfirmDialog } from '@/components/patterns/confirm-dialog';
import { apiErrorMessage, isNotFound } from '@/lib/api';
import { useAccess } from '@/hooks/use-access';
import {
  ANY_STATUS,
  FAILURE_KINDS,
  RUN_CAPABILITIES,
  RUN_LEGACY_ROLES,
  parseRunId,
  type LivePause,
  isAbandonable,
  isCancellable,
  runAllowsRetry,
  runEntryLabel,
  runFailureKind,
  runStatusLabel,
  toneForRunStatus,
  triggerLabel,
  useAbandonRun,
  useCancelRun,
  useRetryAttempt,
  useWorkflowRun,
  useWorkflowRuns,
  type WorkflowRun,
  type WorkflowRunList,
} from '@/hooks/use-workflow-runs';
import { AttemptCard } from './attempt-card';
import { RunNote } from './run-note';
import { waitFacts, waitIsOpen } from '@/lib/run-wait';
import { useNow } from '@/hooks/use-now';

// The canvas draws Cancel run and Abandon as a neutral outline with red text and a red border on hover.
const DANGER_OUTLINE = 'text-destructive hover:text-destructive hover:border-destructive';

const CARD = 'min-w-0 bg-card rounded-xl border p-6 shadow-[var(--shadow-card)]';

function formatMoment(value: string | null | undefined): string {
  if (!value) return '';
  return Number.isNaN(new Date(value).getTime()) ? '' : momentLabel(value);
}

/** The full timestamp for a title, or nothing for a date nobody has. */
function momentTitle(value: string | null | undefined): string | undefined {
  return formatMoment(value) ? exactTime(value!) : undefined;
}

function RunFacts({ run }: { run: WorkflowRun }) {
  const now = useNow(waitIsOpen(run.wait, run.status));
  const facts: { label: string; value: string; title?: string; prose?: boolean }[] = [
    { label: 'Trigger', value: triggerLabel(run.triggerEvent) },
    { label: 'Content type', value: run.contentType },
    // The canvas reads "{title} · {id}". With no title sent, the bare id as before.
    { label: 'Content', value: run.contentTitle?.trim() ? `${run.contentTitle.trim()} · ${run.contentId}` : run.contentId },
    { label: 'Started', value: formatMoment(run.createdAt) || 'n/a', title: momentTitle(run.createdAt) },
    ...waitFacts(run.wait, run.status, new Date(now)),
  ];

  const completed = formatMoment(run.completedAt);
  if (completed) facts.push({ label: 'Finished', value: completed, title: momentTitle(run.completedAt) });

  const abandoned = formatMoment(run.abandonedAt);
  if (abandoned) facts.push({ label: 'Abandoned', value: abandoned, title: momentTitle(run.abandonedAt) });
  if (run.compensation) facts.push({ label: 'Rollback', value: run.compensation });
  facts.push({ label: 'Runs on', value: run.executor || 'built-in runner' });
  facts.push({ label: 'Run', value: run.id });

  return (
    <dl className="mt-4 grid gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-2">
      {facts.map((fact) => (
        <div key={fact.label} className="border-border flex justify-between gap-3 border-b pb-1.5">
          <dt className="text-muted-foreground shrink-0">{fact.label}</dt>
          <dd title={fact.title} className={cn('min-w-0 text-right break-words', fact.prose ? 'font-sans' : 'font-mono')}>
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What the filter offers, in the design's words. Pending is not a choice of its own. The API takes one
 * status per request, so Running lists and counts the Running runs only, and a chip never promises
 * more rows than it opens. Pending runs are under Every status.
 */
export const STATUS_SEGMENTS: {
  status: string;
  label: string;
  counts: readonly string[];
  /**
   * Offered only when the list's counts carry this status. A 5.x API sends no Parked count and
   * answers `status=Parked` with a 400, so a chip for it would be a dead end.
   */
  needsCount?: boolean;
}[] = [
  { status: 'Running', label: 'Running', counts: ['Running'] },
  { status: 'Parked', label: 'Waiting', counts: ['Parked'], needsCount: true },
  { status: 'Failed', label: 'Failed', counts: ['Failed'] },
  { status: 'PartiallyFailed', label: 'Partly failed', counts: ['PartiallyFailed'] },
  { status: 'Succeeded', label: 'Succeeded', counts: ['Succeeded'] },
  { status: 'Cancelled', label: 'Cancelled', counts: ['Cancelled'] },
];

/**
 * The status filter as a segmented control, each segment with the count the API gives for it. The
 * count is the server's, taken over every page, so it is right on page 3 and under a filter. An API
 * before barakoCMS#1164 sends none, and then the segments are only filters.
 */
function StatusChips({
  value,
  counts,
  onChange,
}: {
  value: string;
  counts: WorkflowRunList['statusCounts'];
  onChange: (status: string) => void;
}) {
  const total = counts ? Object.values(counts).reduce((sum, n) => sum + n, 0) : null;
  const chips: { status: string; label: string; count: number | null }[] = [
    { status: ANY_STATUS, label: 'Every status', count: total },
    // Kept while it is the chosen one, so it does not unmount (and drop keyboard focus) while its
    // first read is still loading and there are no counts to show.
    ...STATUS_SEGMENTS.filter((segment) => !segment.needsCount || segment.status === value || (counts && segment.status in counts)).map((segment) => ({
      status: segment.status,
      label: segment.label,
      count: counts ? segment.counts.reduce((sum, key) => sum + (counts[key] ?? 0), 0) : null,
    })),
  ];

  return (
    <div
      role="group"
      aria-label="Filter runs by status"
      className="bg-secondary flex w-fit max-w-full flex-nowrap gap-1 overflow-x-auto rounded-[11px] p-1"
    >
      {chips.map((chip) => {
        const on = chip.status === value;
        return (
          <button
            key={chip.status}
            type="button"
            aria-pressed={on}
            aria-label={chip.count !== null ? `${chip.label}, ${chip.count} ${chip.count === 1 ? 'run' : 'runs'}` : undefined}
            onClick={() => onChange(chip.status)}
            className={cn(
              'inline-flex h-8 max-rail:min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[13px] font-semibold outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50',
              on ? 'bg-card text-foreground shadow-[var(--shadow-thumb)]' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {chip.label}
            {chip.count !== null && (
              <span
                // The name already carries the count (aria-label), and the visible text of the button
                // is then the word alone, which the name contains (axe label-content-name-mismatch).
                aria-hidden
                className="font-mono text-[11.5px] tabular-nums opacity-80"
                data-testid={`count-${chip.status}`}
              >
                {chip.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** What the retention sweep keeps, when the API says. Silent about a window it does not know. */
function RetentionNote({ list }: { list: WorkflowRunList }) {
  const succeeded = formatMoment(list.succeededRetainedFrom);
  const failed = formatMoment(list.failedRetainedFrom);
  if (!succeeded && !failed) return null;

  return (
    <p className="text-muted-foreground mt-3 text-[12px]">
      Older runs are removed.
      {succeeded && ` Succeeded runs that finished before ${succeeded} are gone.`}
      {failed && ` Failed, partly failed and cancelled runs before ${failed} are gone.`}
    </p>
  );
}

/** Said when the list is not updating by itself, with when it last did. Text only. */
function PauseNote({ pause, updatedAt }: { pause: LivePause; updatedAt: number }) {
  const when = updatedAt > 0 ? new Date(updatedAt).toLocaleTimeString() : null;
  return (
    <p role="status" className="text-muted-foreground mt-3 text-[12px]">
      Live updates paused{pause.reason === 'stopped' ? ' (sign in again or ask for access to resume)' : ' (retrying)'}.
      {when && ` Last updated ${when}.`}
    </p>
  );
}

function RunFailureKind({ run }: { run: WorkflowRun }) {
  const kind = runFailureKind(run);
  if (!kind) return null;

  return (
    <StatusBadge tone={FAILURE_KINDS[kind].tone} dot={false}>
      {FAILURE_KINDS[kind].label}
    </StatusBadge>
  );
}

/**
 * One run in the list, as a button. A click and the Enter and Space keys all pick it, which a row
 * that only answered a mouse, or a radio inside a table cell, did not give a screen reader.
 */
function RunRow({ row, selected, onSelect }: { row: WorkflowRun; selected: boolean; onSelect: (id: string) => void }) {
  const entry = runEntryLabel(row);

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(row.id)}
      className={cn(
        'grid w-full gap-1.5 rounded-xl border p-3 text-left outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
        selected ? 'border-primary bg-accent' : 'border-transparent hover:bg-secondary',
      )}
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <StatusBadge tone={toneForRunStatus(row.status)} pulse={row.status === 'Running'}>
          {runStatusLabel(row.status)}
        </StatusBadge>
        <RunFailureKind run={row} />
        <span title={momentTitle(row.createdAt)} className="text-muted-foreground ml-auto text-[12px] whitespace-nowrap">
          {formatMoment(row.createdAt) || 'n/a'}
        </span>
      </span>
      <span className="min-w-0 text-[13.5px]">
        <span className="font-bold">{row.workflowName}</span>
        <span className="text-muted-foreground"> · {entry}</span>
      </span>
      <span className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground min-w-0 font-mono text-[12px] break-words">{triggerLabel(row.triggerEvent)}</span>
        <RunProgressStrip actions={row.actions} />
      </span>
    </button>
  );
}

export default function WorkflowRunsPage() {
  const searchParams = useSearchParams();
  // `?status=PartiallyFailed` opens the list on that filter, which is how an Overview card links here.
  // Only a status the chips offer counts, so a mistyped link shows every run rather than none.
  const linkedStatus = searchParams.get('status');
  const [status, setStatus] = useState<string>(
    // A segment that needs a count is not taken from the address: the API may be one that answers it with a 400.
    STATUS_SEGMENTS.some((segment) => segment.status === linkedStatus && !segment.needsCount) ? (linkedStatus as string) : ANY_STATUS,
  );
  const [page, setPage] = useState(1);
  const linked = searchParams.get('run');
  // An id in the address that is not shaped like a run id is answered with "not found" here. The
  // API would answer 400 to it, and there is nothing to ask.
  const [pickedId, setSelectedId] = useState<string | null>(linked ? parseRunId(linked) : null);
  const [badLink, setBadLink] = useState(!!linked && parseRunId(linked) === null);
  // Live or Paused, the person's choice. Paused stops the poll and nothing else: every guard on a
  // retry, cancel or abandon works the same either way.
  const [live, setLive] = useState(true);
  const detail = useRef<HTMLElement | null>(null);
  // Counts picks, so clicking the run that is already open still scrolls to it on one column.
  const [picks, setPicks] = useState(0);
  // The run opened by default, remembered so a poll that puts a newer run first does not change it.
  const [defaultId, setDefaultId] = useState<string | null>(null);
  // Held here, not inside the run's panel, so a poll that changes the run cannot unmount an open dialog.
  const [confirming, setConfirming] = useState<{ kind: 'cancel' | 'abandon'; id: string; name: string; waiting: boolean } | null>(null);
  // What the dialog says, kept through its closing animation once `confirming` is cleared.
  const [shown, setShown] = useState(confirming);
  if (confirming && confirming !== shown) setShown(confirming);
  // The button that opened the dialog, so focus goes back to it on close.
  const opener = useRef<HTMLButtonElement | null>(null);

  function ask(kind: 'cancel' | 'abandon', target: { id: string; workflowName: string; status: string }, button: HTMLButtonElement) {
    opener.current = button;
    setConfirming({ kind, id: target.id, name: target.workflowName, waiting: target.status === 'Parked' });
  }

  // A link from another page, or the address bar, picks the run. Picking one here writes it back,
  // so the address can be shared.
  const [seenLink, setSeenLink] = useState(linked);
  if (seenLink !== linked) {
    setSeenLink(linked);
    // The address catching up with a pick made here is not a new link. The list gave that id, so it
    // is not checked for shape, and the radio stays on the run that was chosen.
    if (!linked || linked !== pickedId) {
      setBadLink(!!linked && parseRunId(linked) === null);
      setSelectedId(linked ? parseRunId(linked) : null);
    }
  }

  // Put the canonical id in the address when the link spelled it another way.
  const canonical = linked ? parseRunId(linked) : null;
  useEffect(() => {
    if (!canonical || canonical === linked) return;
    const next = new URLSearchParams(window.location.search);
    next.set('run', canonical);
    window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}${window.location.hash}`);
  }, [canonical, linked]);

  function select(id: string) {
    setSelectedId(id);
    setBadLink(false);
    setPicks((n) => n + 1);
    const next = new URLSearchParams(window.location.search);
    next.set('run', id);
    window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}${window.location.hash}`);
  }

  const access = useAccess();
  const canRetry = access.can(RUN_CAPABILITIES.retry, RUN_LEGACY_ROLES);
  const canAbandon = access.can(RUN_CAPABILITIES.abandon, RUN_LEGACY_ROLES);
  const canCancel = access.can(RUN_CAPABILITIES.cancel, RUN_LEGACY_ROLES);

  const runs = useWorkflowRuns({ page, pageSize: 25, status }, { live });
  const rows = runs.data?.items ?? [];
  // Nothing picked and no link in the address: the first run in the list is open, so the detail is
  // never an empty "Choose a run" beside a list that has runs. The default sticks to the run it
  // chose: a newer run landing at the top of a live list does not swap the detail under the reader,
  // and it is only chosen again once that run leaves the list (a filter or status change). A link,
  // good or bad, is never overridden, and the default is not written to the address.
  const defaultListed = defaultId !== null && rows.some((row) => row.id === defaultId);
  const firstId = rows[0]?.id ?? null;
  if (!defaultListed && firstId !== defaultId && firstId !== null) setDefaultId(firstId);
  const selectedId = pickedId ?? (linked ? null : defaultListed ? defaultId : firstId);
  // A question about one run must not stay up once another is picked.
  if (confirming && confirming.id !== selectedId) setConfirming(null);
  const run = useWorkflowRun(selectedId);

  // On one column the detail sits below the list, so a pick scrolls to it. After the render, once
  // the section holds the run, and not from a timer.
  useEffect(() => {
    if (picks === 0) return;
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(max-width: 1179px)').matches) return;
    detail.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [picks]);
  const retry = useRetryAttempt();
  const cancel = useCancelRun();
  const abandon = useAbandonRun();

  // A ref, not `retry.isPending`. The second click of a double click arrives before React has
  // rendered the pending state, and a button in a closing dialog never reads it at all, so only a
  // flag set in the same tick as the first click stops the second request.
  const retryInFlight = useRef(false);

  async function onRetry(ordinal: number) {
    if (!selectedId || retryInFlight.current) return;
    retryInFlight.current = true;

    try {
      await retry.mutateAsync({ runId: selectedId, ordinal });
      toast.success('Queued that action to run again.');
    } catch (error) {
      // A 409 lands here, which is the guard working rather than the button breaking: the runner
      // claimed the attempt while the operator was reading. The endpoint's wording says so.
      toast.error(apiErrorMessage(error));
    } finally {
      retryInFlight.current = false;
    }
  }

  async function onConfirm() {
    const target = confirming;
    if (!target) return;
    // The run may have moved on while the dialog was open. Ask the API only about what still applies.
    const current = run.data?.id === target.id ? run.data : null;
    const applies =
      current !== null &&
      (target.kind === 'cancel'
        ? canCancel && isCancellable(current)
        : canAbandon && isAbandonable(current));
    if (!applies) {
      toast.error(`That run changed, so it can no longer be ${target.kind === 'cancel' ? 'cancelled' : 'abandoned'}.`);
      return;
    }
    if (target.kind === 'cancel') await onCancel(target.id, current?.status === 'Parked');
    else await onAbandon(target.id);
  }

  async function onCancel(runId: string, waiting: boolean) {
    try {
      await cancel.mutateAsync(runId);
      toast.success(waiting ? 'Run cancelled. The wait is over.' : 'Run cancelled. An action already out finishes and is recorded.');
    } catch (error) {
      // 409 when the run finished first, or the runner wrote it at the same moment.
      toast.error(apiErrorMessage(error, 'The run could not be cancelled.'));
    }
  }

  async function onAbandon(runId: string) {
    try {
      await abandon.mutateAsync(runId);
      toast.success('Run abandoned. Rollback started, outputs kept.');
    } catch (error) {
      // 409 carries the reason: an action running now, nothing that succeeded, already rolled back.
      toast.error(apiErrorMessage(error, 'The run could not be abandoned.'));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workflow runs"
        description="Every firing of a workflow, newest first. Open one to see what each of its actions did."
        actions={
          <div className="flex items-center gap-2">
            <LiveSwitch live={live} onChange={setLive} stalled={!!runs.pause} label="Live updates" />
          </div>
        }
      />

      <div>
        <StatusChips
          value={status}
          counts={runs.data?.statusCounts}
          onChange={(next) => {
            setStatus(next);
            // Page 3 of "everything" is rarely page 3 of one status, and staying there shows an
            // empty list for a filter that has matches.
            setPage(1);
          }}
        />
        <div aria-live="polite" className="min-h-6">
          {runs.countsBehind && <p className="text-muted-foreground pt-2 text-[12px]">Counts update within a minute</p>}
        </div>
      </div>

      <div className="grid items-start gap-4 grid-cols-1 min-[1180px]:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
        <section aria-label="Runs" className="min-w-0">
          {runs.pause && <PauseNote pause={runs.pause} updatedAt={runs.dataUpdatedAt} />}
          {runs.isError && runs.data && (
            <p role="alert" className="text-destructive mt-3 text-[12px]">
              The runs could not be refreshed, so this is the last list that loaded.{' '}
              <button type="button" className="underline" onClick={() => void runs.refetch()}>
                Try again
              </button>
            </p>
          )}

          {runs.isLoading ? (
            <div className="mt-4">
              <TableSkeleton rows={6} />
            </div>
          ) : runs.isError && !runs.data ? (
            <ErrorState
              className="mt-4"
              entity="workflow runs"
              error={runs.error}
              onRetry={() => void runs.refetch()}
            />
          ) : rows.length === 0 ? (
            <EmptyState
              className="mt-4"
              icon={IconWorkflows}
              title="No runs to show"
              description={
                status === ANY_STATUS
                  ? 'Nothing has fired a workflow yet. A run appears here the moment one does.'
                  : `No run is currently ${STATUS_SEGMENTS.find((segment) => segment.status === status)?.label ?? status}. Try another status.`
              }
            />
          ) : (
            <>
              <ul aria-label="Runs" className="grid gap-2">
                {rows.map((row) => (
                  <li key={row.id}>
                    <RunRow row={row} selected={row.id === selectedId} onSelect={select} />
                  </li>
                ))}
              </ul>
              {runs.data && <PaginationControls page={runs.data} onPageChange={setPage} />}
              {runs.data && <RetentionNote list={runs.data} />}
            </>
          )}
        </section>

        <section ref={detail} className={cn(CARD, 'scroll-mt-20')}>
          {badLink ? (
            <EmptyState
              icon={IconWorkflows}
              title="Run not found"
              description="That is not a run id. Check the link."
            />
          ) : !selectedId ? (
            <EmptyState
              icon={IconWorkflows}
              title="Choose a run"
              description="Its actions appear here in the order they execute, with what each one did and whether it can be retried."
            />
          ) : run.isLoading ? (
            <TableSkeleton rows={4} />
          ) : run.isError && isNotFound(run.error) ? (
            <EmptyState
              icon={IconWorkflows}
              title="Run not found"
              description="No run has that id. It may have been removed by the retention sweep, or the link is wrong."
            />
          ) : run.isError ? (
            <ErrorState entity="that run" error={run.error} onRetry={() => void run.refetch()} />
          ) : run.data ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">{run.data.workflowName}</h2>
                <StatusBadge tone={toneForRunStatus(run.data.status)} pulse={run.data.status === 'Running'}>
                  {runStatusLabel(run.data.status)}
                </StatusBadge>
                {canCancel && isCancellable(run.data) && (
                  <Button
                    className={cn('ml-auto', DANGER_OUTLINE)}
                    size="sm"
                    variant="outline"
                    disabled={cancel.isPending}
                    onClick={(event) => ask('cancel', run.data!, event.currentTarget)}
                  >
                    {cancel.isPending ? 'Cancelling...' : 'Cancel run'}
                  </Button>
                )}
                {canAbandon && isAbandonable(run.data) && (
                  <Button
                    className={cn(isCancellable(run.data) && canCancel ? undefined : 'ml-auto', DANGER_OUTLINE)}
                    size="sm"
                    variant="outline"
                    disabled={abandon.isPending}
                    onClick={(event) => ask('abandon', run.data!, event.currentTarget)}
                  >
                    {abandon.isPending ? 'Abandoning...' : 'Abandon'}
                  </Button>
                )}
              </div>

              <RunFacts run={run.data} />

              <h3 className="mt-6 text-[13px] font-bold">Actions</h3>
              {run.data.actions.length === 0 ? (
                <p className="text-muted-foreground mt-1 text-[13px]">
                  This run carried no actions, so it completed with nothing to do.
                </p>
              ) : (
                <ol aria-label="Actions" className="mt-3 space-y-3">
                  {run.data.actions.map((attempt) => (
                    <AttemptCard
                      key={attempt.ordinal}
                      attempt={attempt}
                      retrying={retry.isPending}
                      canRetry={canRetry && runAllowsRetry(run.data!)}
                      onRetry={(ordinal) => void onRetry(ordinal)}
                    />
                  ))}
                </ol>
              )}

              <RunNote run={run.data} />
            </>
          ) : null}
        </section>
      </div>

      {shown && (
        <ConfirmDialog
          open={confirming !== null}
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          onCloseAutoFocus={(event) => {
            const button = opener.current;
            opener.current = null;
            if (!button?.isConnected || button.disabled) return;
            event.preventDefault();
            button.focus();
          }}
          title={`${shown.kind === 'cancel' ? 'Cancel' : 'Abandon'} this ${shown.name} run?`}
          description={
            shown.kind === 'cancel'
              ? (run.data?.id === shown.id ? run.data.status === 'Parked' : shown.waiting)
                ? 'The wait ends and nothing after it runs. A cancelled run cannot be retried.'
                : 'Actions that have not started will not run. One already out finishes and its outcome is kept. A cancelled run cannot be retried.'
              : 'Nothing in it runs again. What already went out is undone by the compensation each action declares, and an action that declares none is reported as not undone.'
          }
          confirmLabel={shown.kind === 'cancel' ? 'Yes, cancel the run' : 'Yes, abandon the run'}
          cancelLabel="Keep it"
          destructive
          onConfirm={() => void onConfirm()}
        />
      )}
    </div>
  );
}
