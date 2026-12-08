'use client';

import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { IconArrowRight } from '@/components/icons';
import { useRunSample } from '@/hooks/use-overview';
import { useEntryWindow, type EntryCount } from '@/hooks/use-entry-window';
import { useRunWindow, type RunCount } from '@/hooks/use-run-window';
import { changeBetween, type Change, type Range } from '@/lib/overview';
import { cn } from '@/lib/utils';

export type StatTone = 'normal' | 'alert';

export interface StatCardProps {
  label: string;
  href: string;
  /** `unknown` is a number the API did not give (no route, not allowed, older API): never a zero. */
  state: 'loading' | 'unknown' | 'ready';
  value?: number;
  /** Rows per slice of the range, oldest first. Empty or absent draws no bars. */
  bars?: readonly number[];
  change?: Change | null;
  /** Replaces the change figure, for the Failures card. */
  caption?: string;
  tone?: StatTone;
  /** Why the number is unknown, when the API said. Shown under Unknown. */
  reason?: string;
  /** Where the number comes from, short, shown on the card. */
  source: string;
  /** The same in a sentence, for the tooltip. */
  sourceNote: string;
}

// The design draws bars from 8 to 34px.
const BAR_MIN_PX = 8;
const BAR_SPAN_PX = 26;

function Spark({ bars, tone }: { bars: readonly number[]; tone: StatTone }) {
  const max = Math.max(...bars, 0);
  return (
    <span aria-hidden className="flex h-[34px] items-end gap-0.5" data-testid="spark">
      {bars.map((n, i) => {
        const last = i === bars.length - 1;
        const height = BAR_MIN_PX + (max > 0 ? (n / max) * BAR_SPAN_PX : 0);
        return (
          <span
            key={i}
            style={{ height }}
            className={cn(
              'w-[5px] rounded-[2px] transition-[height] duration-300',
              tone === 'alert' ? (last ? 'bg-destructive' : 'bg-destructive/25') : last ? 'bg-primary' : 'bg-primary/25',
            )}
          />
        );
      })}
    </span>
  );
}

export function StatCard({ label, href, state, value, bars, change, caption, tone = 'normal', reason, source, sourceNote }: StatCardProps) {
  // A caption and a change read together ("5 in 30 days, 2 more"), and either one alone as itself.
  const changeText = caption && change ? change.text.charAt(0).toLowerCase() + change.text.slice(1) : change?.text;
  const captionText = [caption, changeText].filter(Boolean).join(', ') || undefined;
  const shown =
    state === 'loading' ? 'loading' : state === 'unknown' ? 'unknown' : String(value);
  // The source sentence is the tooltip, which a screen reader reads as the description, so the name
  // carries only the short source that is on the card.
  const name = [label, shown, state === 'ready' ? captionText : state === 'unknown' ? reason : undefined, source]
    .filter(Boolean)
    .join('. ');
  const captionClass =
    tone === 'alert'
      ? 'text-destructive'
      : caption
        ? 'text-muted-foreground'
        : change?.direction === 'down'
          ? 'text-destructive'
          : change?.direction === 'flat'
            ? 'text-muted-foreground'
            : 'text-success';

  return (
    <Link
      href={href}
      title={sourceNote}
      aria-label={name}
      className={cn(
        'group border-border bg-card text-card-foreground grid grid-cols-[1fr_auto] items-end gap-x-3 gap-y-2 rounded-2xl border p-[18px] outline-hidden',
        'hover-card rise',
        'focus-visible:ring-ring/50 focus-visible:ring-2',
      )}
    >
      <span className="text-muted-foreground col-span-full flex items-center justify-between text-[13px]">
        {label}
        <IconArrowRight className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
      </span>
      <span className="grid gap-1.5">
        {state === 'loading' ? (
          <Skeleton className="h-8 w-14" />
        ) : state === 'unknown' ? (
          <span className="font-display text-[32px] leading-none font-semibold" aria-hidden>
            {'—'}
          </span>
        ) : (
          <span data-testid="stat-value" className="font-display text-[32px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
            {value}
          </span>
        )}
        {state === 'unknown' ? (
          <span className="grid gap-0.5">
            <span className="text-muted-foreground text-[12.5px] font-semibold">Unknown</span>
            {reason && <span className="text-muted-foreground text-[11.5px]">{reason}</span>}
          </span>
        ) : state === 'ready' && captionText ? (
          <span className={cn('text-[12.5px] font-semibold', captionClass)}>{captionText}</span>
        ) : (
          <span className="h-[18px]" />
        )}
      </span>
      {state === 'ready' && bars && bars.length > 0 ? <Spark bars={bars} tone={tone} /> : <span />}
      <span className="text-muted-foreground col-span-full text-[11px]">{source}</span>
    </Link>
  );
}

/**
 * Published and Drafts read the entry counts of the range from one request to
 * GET /api/contents/counts, and Workflow runs and Failures read the run counts of the range from one
 * request to GET /api/workflow-runs. Each pair has the bars from the series of its read. The run
 * cards also have the change against the window before it. The entry cards have none: core's earlier
 * window counts entries by the status they have now, so an older group has had more time to be
 * published and the two numbers do not compare. A pair is unknown when its read is
 * missing, refused, failing or from a core that does not count a window, and the other pair goes on.
 * An entry count says why when it is unknown.
 *
 * Core removes old runs, so a run window can be partly gone, and a count of what is left is a
 * different number from a count of the range. A run card whose window is not whole is unknown, with
 * the reason core's retention gives, and no change is drawn against an earlier window that is not
 * whole. Entries are not removed, so an entry count has no such case.
 */
export function StatCards({ range }: { range: Range }) {
  const entries = useEntryWindow(range);
  const counts = useRunWindow(range);
  // Only to pick which status the Failures card opens. The number on the card is the window's. The
  // reads are the ones Needs you makes, so they are shared.
  const failedRuns = useRunSample('Failed');
  const partialRuns = useRunSample('PartiallyFailed');

  const entryState = (count: EntryCount | undefined) =>
    entries.isError || (count && !count.known) ? 'unknown' : entries.data ? 'ready' : 'loading';
  // A number the window did not give is unknown whatever the reason: route, permission, older core,
  // or runs that retention removed.
  const windowState = (count: RunCount | undefined) =>
    counts.isError || counts.data?.available === false || (count && !count.known)
      ? 'unknown'
      : counts.data
        ? 'ready'
        : 'loading';

  const publishedCount = entries.data?.published;
  const draftCount = entries.data?.drafts;
  const pub = publishedCount?.known ? publishedCount : undefined;
  const dra = draftCount?.known ? draftCount : undefined;
  // A read that failed has no counts to say why, so it says so.
  const entryReason = (c: EntryCount | undefined) => (c && !c.known ? c.reason : entries.isError ? 'The entry counts could not be read' : undefined);
  // Types core could not count are left out of both numbers, and the card says which.
  const left = entries.data?.uncountedTypes ?? [];
  const leftOut = left.length > 0 ? ` Core left out ${left.length === 1 ? 'a type' : 'types'} it could not count: ${left.join(', ')}.` : '';
  // Said on the card, so it is in the name of the link too, because a number that leaves types out is not the whole.
  const notCounted = left.length > 0 ? `, ${left.length} ${left.length === 1 ? 'type' : 'types'} not counted` : '';
  const counted = counts.data?.available ? counts.data : undefined;
  const known = (c: RunCount | undefined) => (c?.known ? c : undefined);
  const runs = known(counted?.runs);
  const failures = known(counted?.failed);
  const reasonOf = (c: RunCount | undefined) => (c && !c.known ? c.reason : undefined);
  const failed = failures?.current ?? 0;
  const change = (c: { current: number; previous: number | null } | undefined) =>
    c && c.previous != null ? changeBetween(c.current, c.previous) : null;

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
      <StatCard
        label="Published"
        href="/content?status=Published"
        state={entryState(publishedCount)}
        value={pub?.current}
        bars={pub?.bars}
        reason={entryReason(publishedCount)}
        source={`Created in ${range} days, now published${notCounted}`}
        sourceNote={`From the entry counts for the last ${range} days: entries created in that time that are now Published. Counts the entries you may read. The list this card opens shows every Published entry.${leftOut}`}
      />
      <StatCard
        label="Drafts"
        href="/content?status=Draft"
        state={entryState(draftCount)}
        value={dra?.current}
        bars={dra?.bars}
        reason={entryReason(draftCount)}
        source={`Created in ${range} days, still a draft${notCounted}`}
        sourceNote={`From the entry counts for the last ${range} days: entries created in that time that are still Draft. Scheduled entries are not counted. Counts the entries you may read. The list this card opens shows every Draft entry.${leftOut}`}
      />
      <StatCard
        label="Workflow runs"
        // No status in the link: the canvas opens the list on every status.
        href="/workflow-runs"
        state={windowState(counted?.runs)}
        value={runs?.current}
        bars={runs?.bars}
        change={change(runs)}
        caption={`Last ${range} days`}
        reason={reasonOf(counted?.runs)}
        source="Run counts"
        sourceNote={`From the run counts for the last ${range} days: every run created in that time, whatever its status.`}
      />
      <StatCard
        label="Failures"
        // The count adds Failed and Partly failed, and the runs page filters one status, so the card
        // opens the larger of the two (Failed on a tie) and never lands on an empty list when the
        // other one has runs. The canvas opens Partly failed. The list is every run, not the window.
        href={`/workflow-runs?status=${(failedRuns.data?.totalItems ?? 0) >= (partialRuns.data?.totalItems ?? 0) ? 'Failed' : 'PartiallyFailed'}`}
        state={windowState(counted?.failed)}
        value={failures?.current}
        bars={failures?.bars}
        change={change(failures)}
        caption={`${failed > 0 ? failed : 'None'} in ${range} days`}
        tone={failed > 0 ? 'alert' : 'normal'}
        reason={reasonOf(counted?.failed)}
        source="Run counts"
        sourceNote={`From the run counts for the last ${range} days: Failed plus Partly failed runs created in that time.`}
      />
    </div>
  );
}
