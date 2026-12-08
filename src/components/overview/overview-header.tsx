'use client';

import { useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useCurrentTenant, useMyTenants } from '@/hooks/use-tenants';
import { useOverviewSummary } from '@/hooks/use-overview-summary';
import { useNeedsYou } from '@/hooks/use-needs-you';
import { RANGES, VERDICT_UNKNOWN, firstName, greeting, todayLabel, verdictFromCore, type Range } from '@/lib/overview';
import { cn } from '@/lib/utils';

export function RangeSwitch({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  return (
    <div role="group" aria-label="Range" className="bg-secondary flex gap-1 rounded-[11px] p-1">
      {RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          onClick={() => onChange(range)}
          className={cn(
            'h-8 rounded-lg px-3 text-[13px] font-semibold transition-colors duration-150 outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-95',
            value === range
              ? 'bg-card text-foreground shadow-[var(--shadow-thumb)]'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {range} days
        </button>
      ))}
    </div>
  );
}

/** The tenant and the date, the greeting, a sentence on how things stand, and the range switch. */
export function OverviewHeader({ range, onRange }: { range: Range; onRange: (range: Range) => void }) {
  const { user } = useAuth();
  const slug = useCurrentTenant();
  const tenants = useMyTenants();
  const needs = useNeedsYou();
  const overview = useOverviewSummary();
  const tenant = tenants.data?.find((t) => t.slug === slug)?.name ?? slug;
  const name = firstName(user?.username);
  const now = new Date();
  const hello = greeting(now.getHours());

  // Only core's verdict is shown. While the first answer is pending the line is left out, so it
  // never flashes "unknown". A summary already read stays on screen when a later refetch fails.
  // With no summary after core answered 404 or 403, or the request or its body failed, the line
  // says the status is unknown, but not while a request is in flight: coming back to an errored
  // query refetches it with no data, and core may be about to answer. Once unknown is on screen
  // for this tenant it stays through the 30 second poll, and goes when an answer arrives or the
  // tenant changes.
  const tenantKey = slug ?? '';
  const [unknownFor, setUnknownFor] = useState<string | null>(null);
  const failed = !overview.summary && (overview.unavailable || overview.isError);
  const showUnknown = failed && (!overview.isFetching || unknownFor === tenantKey);
  if ((showUnknown ? tenantKey : null) !== unknownFor) setUnknownFor(showUnknown ? tenantKey : null);
  const verdict = overview.summary
    ? verdictFromCore(overview.summary, needs.rows.length)
    : showUnknown
      ? VERDICT_UNKNOWN
      : null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="grid min-w-[min(100%,320px)] flex-1 gap-1.5">
        <span className="text-muted-foreground text-[13.5px]">
          {tenant ? `${tenant} · ` : ''}
          {todayLabel(now)}
        </span>
        <h1 className="font-display text-[32px] font-semibold tracking-[-0.035em]">
          {name ? `${hello}, ${name}` : hello}
        </h1>
        {/* Always mounted, so a screen reader hears the text when it arrives. */}
        <p role="status" className="text-secondary-foreground flex min-h-6 items-center gap-[9px] text-[15px]">
          {verdict && (
            <>
              <span
                aria-hidden
                data-testid="verdict-dot"
                className={cn(
                  'size-[9px] shrink-0 rounded-full',
                  verdict.tone === 'ok' && 'bg-success',
                  verdict.tone === 'warn' && 'bg-warning',
                  verdict.tone === 'bad' && 'bg-destructive',
                  verdict.tone === 'unknown' && 'bg-muted-foreground',
                )}
              />
              {verdict.text}
            </>
          )}
        </p>
      </div>
      <RangeSwitch value={range} onChange={onRange} />
    </div>
  );
}
