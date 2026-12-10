'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/patterns/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { AddWebsiteDialog } from '@/components/analytics/add-website-dialog';
import { BarChart, type BarPoint } from '@/components/analytics/bar-chart';
import { MetricMark } from '@/components/analytics/marks';
import { IconAnalytics, IconRefresh } from '@/components/icons';
import { sharesOf } from '@/lib/analytics-shares';
import {
  useAnalyticsWebsites,
  useAnalyticsSummary,
  useAnalyticsSeries,
  useAnalyticsMetric,
  useSiteStatus,
  type AnalyticsRange,
  type MetricType,
  type SeriesPoint,
  type StatValue,
} from '@/hooks/use-analytics';

const RANGES: Array<{ value: AnalyticsRange; label: string }> = [
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
];

const nf = new Intl.NumberFormat();

function formatDuration(seconds: number): string {
  if (!seconds || seconds < 1) return '0s';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** Regional-indicator flag for a 2-letter ISO country code (best-effort; blank for unknown). */
function flag(code: string): string {
  if (!/^[a-zA-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export default function AnalyticsPage() {
  const websites = useAnalyticsWebsites();
  const [selectedId, setSelectedId] = useState<string>();
  const [range, setRange] = useState<AnalyticsRange>('7d');

  // Derive the active site: the user's pick, else the first tracked one — no effect needed.
  const websiteId = selectedId ?? websites.data?.websites?.[0]?.id;
  const setWebsiteId = setSelectedId;

  // The endpoint 404s on a deployment without the Umami module (e.g. an app host that doesn't
  // install it). Show a clear "not available here" state rather than a broken "add a website" flow.
  const unavailable = websites.isError;
  const notConfigured = websites.data && !websites.data.configured;
  const hasSites = !!websites.data?.websites?.length;
  const current = websites.data?.websites?.find((w) => w.id === websiteId);

  return (
    <>
      <PageHeader
        title="Analytics"
        description="From Umami, proxied through barakoCMS."
        actions={
          !unavailable && hasSites && (
            <div className="flex items-center gap-2">
              <SegmentedControl
                aria-label="Date range"
                size="sm"
                value={range}
                onValueChange={(v) => setRange(v as AnalyticsRange)}
              >
                {RANGES.map((r) => (
                  <SegmentedControlItem key={r.value} value={r.value}>
                    {r.label}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
              <AddWebsiteDialog onCreated={setWebsiteId} />
            </div>
          )
        }
      />

      {unavailable && <NotAvailable />}

      {!unavailable && notConfigured && <NotConfigured />}

      {!unavailable && !notConfigured && !hasSites && !websites.isLoading && <NoSites />}

      {!unavailable && websites.isLoading && <Skeleton className="h-40 w-full" />}

      {!unavailable && hasSites && (
        <>
          {websites.data!.websites.length > 1 && (
            <div className="mb-4">
              <Select value={websiteId} onValueChange={setWebsiteId}>
                <SelectTrigger className="w-64">
                  <SelectValue placeholder="Choose a website" />
                </SelectTrigger>
                <SelectContent>
                  {websites.data!.websites.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name} · {w.domain}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <InstallBanner websiteId={websiteId} />
          <Summary websiteId={websiteId} range={range} />
          <Trend websiteId={websiteId} range={range} />

          <div className="mt-3 grid grid-cols-1 gap-3.5 lg:grid-cols-3">
            <MetricCard title="Top pages" websiteId={websiteId} range={range} type="path" mono />
            <MetricCard title="Referrers" websiteId={websiteId} range={range} type="referrer" empty="Direct visits only" />
            <MetricCard title="Countries" websiteId={websiteId} range={range} type="country" country />
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-3.5 lg:grid-cols-3">
            <MetricCard title="Devices" websiteId={websiteId} range={range} type="device" />
            <MetricCard title="Operating systems" websiteId={websiteId} range={range} type="os" />
            <MetricCard title="Browsers" websiteId={websiteId} range={range} type="browser" />
          </div>

          {current && (
            <p className="text-muted-foreground mt-6 text-xs">
              Showing {current.name} ({current.domain}). A percentage is that row&apos;s share of the rows listed
              in its card.
            </p>
          )}
        </>
      )}
    </>
  );
}

function delta(s?: StatValue): { pct: number; up: boolean } | null {
  if (!s || !s.previous) return null;
  const pct = ((s.value - s.previous) / s.previous) * 100;
  if (!isFinite(pct) || Math.abs(pct) < 0.5) return null;
  return { pct: Math.round(pct), up: pct >= 0 };
}

function StatCard({ label, value, s }: { label: string; value: string; s?: StatValue }) {
  const d = delta(s);
  return (
    <Card className="gap-2 py-[18px]">
      <CardHeader>
        <CardTitle className="text-muted-foreground text-[13px] font-normal">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="font-display text-[30px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{value}</p>
        {d && (
          <p className={`mt-2 text-xs ${d.up ? 'text-success' : 'text-destructive'}`}>
            {d.up ? '▲' : '▼'} {Math.abs(d.pct)}% vs previous
          </p>
        )}
      </CardContent>
    </Card>
  );
}

const STAT_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3';

function Summary({ websiteId, range }: { websiteId?: string; range: AnalyticsRange }) {
  const { data, isLoading } = useAnalyticsSummary(websiteId, range);
  if (isLoading) {
    return (
      <div className={STAT_GRID}>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  const visits = data?.visits.value ?? 0;
  const bounceRate = visits > 0 ? Math.round(((data?.bounces.value ?? 0) / visits) * 100) : 0;
  const avgTime = visits > 0 ? (data?.totalTime.value ?? 0) / visits : 0;
  return (
    <div className={STAT_GRID} data-testid="stats">
      <StatCard label="Visitors" value={nf.format(data?.visitors.value ?? 0)} s={data?.visitors} />
      <StatCard label="Page views" value={nf.format(data?.pageviews.value ?? 0)} s={data?.pageviews} />
      <StatCard label="Bounce rate" value={`${bounceRate}%`} />
      <StatCard label="Avg. visit" value={formatDuration(avgTime)} />
    </div>
  );
}

/** A bucket's time as a short label. Unparseable input is shown as the API sent it. */
function bucketLabel(x: string, unit?: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(x);
  const d = new Date(x);
  if (Number.isNaN(d.getTime())) return x;
  const hourly = unit === 'hour' || unit === 'minute';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(hourly ? { hour: 'numeric', minute: unit === 'minute' ? '2-digit' : undefined } : {}),
    ...(dateOnly ? { timeZone: 'UTC' } : {}),
  });
}

/** One bar for each point, with the point at the same place in the window before it, when sent. */
function barPoints(current: SeriesPoint[], previous: SeriesPoint[] | undefined, unit?: string): BarPoint[] {
  return current.map((p, i) => {
    const before = previous?.[i];
    return {
      label: bucketLabel(p.x, unit),
      value: p.y,
      ...(before ? { previous: before.y, previousLabel: bucketLabel(before.x, unit) } : {}),
    };
  });
}

function Trend({ websiteId, range }: { websiteId?: string; range: AnalyticsRange }) {
  const { data, isLoading } = useAnalyticsSeries(websiteId, range, { comparePrevious: true });
  return (
    <Card className="mt-3 gap-3 py-5">
      <CardHeader>
        <CardTitle className="text-[15px] font-semibold">Pageviews over time</CardTitle>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : data && data.pageviews.length > 0 ? (
          <BarChart
            points={barPoints(data.pageviews, data.previous?.pageviews, data.unit)}
            noun="pageviews"
          />
        ) : (
          <p className="text-muted-foreground text-sm">No visits in this period yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

function MetricCard({
  title,
  websiteId,
  range,
  type,
  mono,
  country,
  empty = 'No data yet',
}: {
  title: string;
  websiteId?: string;
  range: AnalyticsRange;
  type: MetricType;
  mono?: boolean;
  country?: boolean;
  empty?: string;
}) {
  const { data, isLoading } = useAnalyticsMetric(websiteId, type, range, 8);
  const shares = sharesOf(data?.map((r) => r.y) ?? []);
  return (
    <Card className="gap-3 py-[18px]">
      <CardHeader>
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1">
        {isLoading ? (
          Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)
        ) : data && data.length > 0 ? (
          data.map((row, i) => {
            const label = row.x || (type === 'referrer' ? 'Direct' : '(none)');
            return (
              <div
                key={label}
                data-testid="metric-row"
                className="relative flex items-center justify-between gap-2 overflow-hidden rounded-lg px-2.5 py-[7px] text-[13.5px]"
              >
                {/* Proportional bar behind the row: its share of the rows listed. */}
                <span
                  className="bg-accent absolute inset-y-0 left-0"
                  style={{ width: `${shares[i]}%` }}
                  aria-hidden
                />
                <span className={`relative z-10 flex min-w-0 items-center gap-2 ${mono ? 'font-mono text-xs' : ''}`}>
                  <MetricMark type={type} name={row.x} />
                  {country && flag(row.x) ? <span className="mr-1.5">{flag(row.x)}</span> : null}
                  <span className="truncate">{label}</span>
                </span>
                <span className="relative z-10 flex shrink-0 items-baseline gap-2 font-mono text-xs tabular-nums">
                  <span data-testid="metric-count">{nf.format(row.y)}</span>
                  <span data-testid="metric-share" className="text-muted-foreground w-9 text-right">
                    {shares[i]}%
                  </span>
                </span>
              </div>
            );
          })
        ) : (
          <p className="text-muted-foreground py-2 text-sm">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}

function InstallBanner({ websiteId }: { websiteId?: string }) {
  const { data, isLoading, isRefetching, refetch } = useSiteStatus(websiteId);
  // Only nag when Umami has genuinely received nothing for this site yet.
  if (isLoading || !data || data.installed) return null;
  return (
    <Card className="mb-6 border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30">
      <CardHeader>
        <CardTitle className="text-sm font-medium text-amber-800 dark:text-amber-300">
          Not sending data yet
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Paste this into the <code className="text-xs">&lt;head&gt;</code> of every page on this site, then deploy.
          Data shows up within a minute of the first visit.
        </p>
        <pre className="bg-muted overflow-x-auto rounded-md p-3 text-xs">{data.snippet}</pre>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isRefetching}>
            <IconRefresh className="size-4" />
            {isRefetching ? 'Checking…' : 'Check again'}
          </Button>
          <span className="text-muted-foreground text-xs">
            {data.activeNow > 0
              ? `${data.activeNow} active now`
              : 'No hits detected yet — open the site once, then check.'}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function NotAvailable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <IconAnalytics className="text-primary size-4" />
          Analytics isn&apos;t available here
        </CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground space-y-2 text-sm">
        <p>
          This deployment doesn&apos;t have the Umami analytics module installed, so there&apos;s
          nothing to show. Visitor analytics live on the platform admin that runs Umami.
        </p>
        <p>
          To track a site, add it there, then paste its snippet into that site&apos;s pages.
        </p>
      </CardContent>
    </Card>
  );
}

function NotConfigured() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <IconAnalytics className="text-primary size-4" />
          Connect Umami
        </CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground space-y-2 text-sm">
        <p>
          The analytics module is installed but not connected. Set these on the API host and restart:
        </p>
        <pre className="bg-muted overflow-x-auto rounded-md p-3 text-xs">
{`Umami__Enabled=true
Umami__BaseUrl=http://umami:3000
Umami__Username=admin
Umami__Password=•••••
Umami__PublicUrl=https://playground.baryo.dev/analytics`}
        </pre>
      </CardContent>
    </Card>
  );
}

function NoSites() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">No websites yet</CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground flex flex-col items-start gap-3 text-sm">
        <p>Umami isn&apos;t tracking any sites. Add one to get a snippet and start collecting visits.</p>
        <AddWebsiteDialog />
      </CardContent>
    </Card>
  );
}
