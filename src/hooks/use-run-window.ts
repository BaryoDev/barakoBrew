'use client';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, isForbidden, isNotFound, paginatedSchema, parseResponse } from '@/lib/api';
import { canonicalCounts } from '@/hooks/use-workflow-runs';
import { useCurrentTenant } from '@/hooks/use-tenants';
import { binBuckets, keptSince, type Range } from '@/lib/overview';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Core takes `range` as 24h, 7d or 30d on GET /api/workflow-runs and a `from` for anything up to 90
 * days, so the 90 day range goes as a `from`. Core refuses a window longer than 90 days, and reads
 * its own clock a moment after this one, so `from` is a few minutes inside the 90 days: a browser
 * clock that runs behind core's by less than that is still taken.
 */
const FROM_MARGIN_MS = 10 * 60 * 1000;

function windowParams(range: Range): Record<string, string> {
  if (range === 90) return { from: new Date(Date.now() - 90 * DAY_MS + FROM_MARGIN_MS).toISOString() };
  return { range: `${range}d` };
}

const counts = z.record(z.string(), z.number());

/**
 * What a read with a window adds to the list page (barakoCMS 5.6.0 on). `window` and
 * `previousStatusCounts` are only on an answer that counted a window, so they are what tells it
 * from a core that ignored the parameters and counted every run there is.
 */
const runWindowSchema = paginatedSchema(z.looseObject({})).extend({
  statusCounts: counts.nullish(),
  previousStatusCounts: counts.nullish(),
  window: z.looseObject({ from: z.string(), to: z.string() }).nullish(),
  series: z.array(z.looseObject({ start: z.string(), total: z.number(), counts })).nullish(),
  // Only an unwindowed read is capped. Read anyway, so a capped number is never shown as exact.
  statusCountsCapped: z.array(z.string()).nullish(),
  succeededRetainedFrom: z.string().nullish(),
  failedRetainedFrom: z.string().nullish(),
});

/** One number for the window, with the one before it when that is fully kept, and bars when core sent a series. */
export interface RunMetric {
  current: number;
  /** Null when the earlier window is not fully kept, so a change against it would read short. */
  previous: number | null;
  /** True when part of the window itself is gone, so the count is of the runs kept. */
  partial: boolean;
  bars: number[] | undefined;
}

export type RunWindow =
  | {
      available: true;
      /** Every run created in the window: the sum of `statusCounts`. Null when a status was capped. */
      runs: RunMetric | null;
      /** Failed and Partly failed runs created in the window. Null when one of them was capped. */
      failed: RunMetric | null;
    }
  | { available: false };

const FAILED = ['Failed', 'PartiallyFailed'];

function sum(of: Record<string, number>, only?: readonly string[]) {
  return Object.entries(of).reduce((total, [status, n]) => (!only || only.includes(status) ? total + n : total), 0);
}

/**
 * The run counts for a range, for the Workflow runs and Failures cards: one request to
 * GET /api/workflow-runs with the window, a series by day and a page of one row.
 *
 * `available: false` is a core with no route (404), a caller it refuses (403), or one that answered
 * without a window, which is a core before 5.6.0 that counted every run and would be mislabelled
 * as the range. A failing route is a query error. The cards read all of these as unknown.
 */
export function useRunWindow(range: Range) {
  const tenant = useCurrentTenant();
  return useQuery({
    queryKey: ['run-window', tenant, range],
    queryFn: async (): Promise<RunWindow> => {
      let response;
      try {
        response = await api.get<unknown>('/api/workflow-runs', {
          params: { page: 1, pageSize: 1, series: 'day', ...windowParams(range) },
        });
      } catch (error) {
        if (isNotFound(error) || isForbidden(error)) return { available: false };
        throw error;
      }
      const body = parseResponse(runWindowSchema, response.data, 'GET /api/workflow-runs');
      if (!body.window || !body.statusCounts || !body.previousStatusCounts) return { available: false };

      const current = canonicalCounts(body.statusCounts);
      const previous = canonicalCounts(body.previousStatusCounts);
      const capped = (body.statusCountsCapped ?? []).map((s) => s.toLowerCase());
      const isCapped = (only?: readonly string[]) =>
        capped.some((s) => !only || only.some((o) => o.toLowerCase() === s));

      // The earlier window is the one of the same length that ends where this one starts.
      const start = Date.parse(body.window.from);
      const earlier = start - (Date.parse(body.window.to) - start);
      const buckets = body.series?.map((b) => ({ total: b.total, counts: canonicalCounts(b.counts) }));

      const metric = (only: readonly string[] | undefined, kept: (string | null | undefined)[]): RunMetric | null => {
        if (isCapped(only)) return null;
        return {
          current: sum(current, only),
          previous: kept.every((at) => keptSince(at, earlier)) ? sum(previous, only) : null,
          partial: !kept.every((at) => keptSince(at, start)),
          bars: buckets && binBuckets(buckets.map((b) => (only ? sum(b.counts, only) : b.total))),
        };
      };
      return {
        available: true,
        runs: metric(undefined, [body.succeededRetainedFrom, body.failedRetainedFrom]),
        failed: metric(FAILED, [body.failedRetainedFrom]),
      };
    },
    retry: false,
    staleTime: 30 * 1000,
  });
}
