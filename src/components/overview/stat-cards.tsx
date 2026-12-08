'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Skeleton } from '@/components/ui/skeleton';
import { IconArrowRight } from '@/components/icons';
import { useEntrySample, useRunSample } from '@/hooks/use-overview';
import { useOverviewCounts } from '@/hooks/use-overview-counts';
import { changeBetween, changeOver, sparkBars, type Change, type Range, type Sample } from '@/lib/overview';
import { cn } from '@/lib/utils';

export type StatTone = 'normal' | 'alert';

export interface StatCardProps {
  label: string;
  href: string;
  /** `unknown` is a number the API did not give (no route, not allowed, older API): never a zero. */
  state: 'loading' | 'error' | 'unknown' | 'ready';
  value?: number;
  /** Rows per slice of the range, oldest first. Empty or absent draws no bars. */
  bars?: readonly number[];
  change?: Change | null;
  /** Replaces the change figure, for the Failures card. */
  caption?: string;
  tone?: StatTone;
  /** Where the number comes from, short, shown on the card. */
  source: string;
  /** The same in a sentence, for the tooltip and the accessible name. */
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

export function StatCard({ label, href, state, value, bars, change, caption, tone = 'normal', source, sourceNote }: StatCardProps) {
  // A caption and a change read together ("2 for you, 1 fewer"), and either one alone as itself.
  const captionText = [caption, change?.text].filter(Boolean).join(', ') || undefined;
  const shown =
    state === 'loading' ? 'loading' : state === 'error' ? 'could not load' : state === 'unknown' ? 'unknown' : String(value);
  const name = [label, shown, state === 'ready' ? captionText : undefined, sourceNote].filter(Boolean).join('. ');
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
        ) : state === 'error' || state === 'unknown' ? (
          <span className="font-display text-[32px] leading-none font-semibold" aria-hidden>
            {'—'}
          </span>
        ) : (
          <span data-testid="stat-value" className="font-display text-[32px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
            {value}
          </span>
        )}
        {state === 'error' ? (
          <span role="alert" className="text-destructive text-[12.5px] font-semibold">
            Could not load
          </span>
        ) : state === 'unknown' ? (
          <span className="text-muted-foreground text-[12.5px] font-semibold">Unknown</span>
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

function fromSample(sample: Sample | undefined, range: Range, now: number) {
  if (!sample) return { bars: undefined, change: null };
  return { bars: sparkBars(sample.rows, range, now), change: changeOver(sample, range, now) };
}

/** Failures read a count against the one before it only where both windows hold the same kind of data. */
const NO_DELTA_RANGE: Range = 90;

/**
 * Published and Drafts read the totals of their lists, with bars and a change drawn from the newest
 * page of each. Workflow runs and Failures read GET /api/overview, so each of those two is unknown
 * when that route is missing, refused, failing or older than the range, and the other cards go on
 * as they are. The summary sends no series, so those two draw no bars.
 *
 * Failures sets the range's count against the window of the same length before it, which core
 * counts. At 90 days that earlier window is older than the 90 days core keeps failed runs for, so
 * it reads short and no change is drawn.
 */
export function StatCards({ range, now: fixedNow }: { range: Range; now?: number }) {
  const [mounted] = useState(() => Date.now());
  const now = fixedNow ?? mounted;
  const published = useEntrySample('Published');
  const drafts = useEntrySample('Draft');
  const counts = useOverviewCounts(range);
  // Only to pick which status the Failures card opens. The number on the card is the summary's.
  const failedRuns = useRunSample('Failed');
  const partialRuns = useRunSample('PartiallyFailed');

  const stateOf = (q: { isError: boolean; data: Sample | undefined }) =>
    q.isError ? 'error' : q.data ? 'ready' : 'loading';
  // A number the summary did not give is unknown whatever the reason: route, permission, older API.
  const summaryState = (value: unknown) =>
    counts.isError || counts.data?.available === false || (counts.data && value == null)
      ? 'unknown'
      : counts.data
        ? 'ready'
        : 'loading';

  const pub = fromSample(published.data, range, now);
  const dra = fromSample(drafts.data, range, now);
  const summary = counts.data?.available ? counts.data : undefined;
  const failures = summary?.failedRuns ?? null;
  const failed = failures?.current ?? 0;
  const failureChange =
    failures && failures.prior != null && range !== NO_DELTA_RANGE ? changeBetween(failures.current, failures.prior) : null;

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
      <StatCard
        label="Published"
        href="/content?status=Published"
        state={stateOf(published)}
        value={published.data?.totalItems}
        bars={pub.bars}
        change={pub.change}
        source="Entries list"
        sourceNote="From the entries list: every entry with status Published."
      />
      <StatCard
        label="Drafts"
        href="/content?status=Draft"
        state={stateOf(drafts)}
        value={drafts.data?.totalItems}
        bars={dra.bars}
        change={dra.change}
        source="Entries list"
        sourceNote="From the entries list: every entry with status Draft."
      />
      <StatCard
        label="Workflow runs"
        // No status in the link: the canvas opens the list on every status.
        href="/workflow-runs"
        state={summaryState(summary?.runs24h)}
        value={summary?.runs24h ?? undefined}
        // The summary counts runs for the last 24 hours only, so the card says so beside a longer range.
        caption="Last 24 hours"
        source="Overview summary"
        sourceNote="From the overview summary: runs in the last 24 hours, whatever the range."
      />
      <StatCard
        label="Failures"
        // The count adds Failed and Partly failed, and the runs page filters one status, so the card
        // opens the larger of the two (Failed on a tie) and never lands on an empty list when the
        // other one has runs. The canvas opens Partly failed.
        href={`/workflow-runs?status=${(failedRuns.data?.totalItems ?? 0) >= (partialRuns.data?.totalItems ?? 0) ? 'Failed' : 'PartiallyFailed'}`}
        state={summaryState(failures)}
        value={failures?.current}
        change={failureChange}
        caption={failed > 0 ? `${failed} for you` : 'None'}
        tone={failed > 0 ? 'alert' : 'normal'}
        source="Overview summary"
        sourceNote={`From the overview summary: failed and partly failed runs in the last ${range} days.`}
      />
    </div>
  );
}
