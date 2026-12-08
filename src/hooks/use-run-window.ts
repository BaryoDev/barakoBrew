'use client';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, isForbidden, isNotFound, paginatedSchema, parseResponse } from '@/lib/api';
import { canonicalCounts } from '@/hooks/use-workflow-runs';
import { useCurrentTenant } from '@/hooks/use-tenants';
import { BAR_DAYS, binBuckets, keptSince, type Range } from '@/lib/overview';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Core takes `range` as 24h, 7d or 30d on GET /api/workflow-runs and stops there, so 90 days goes
 * as a `from` and a `to` exactly 90 days apart. Core accepts a window of up to 90 days (it refuses
 * one longer, CountWindow.Resolve) and never compares it with its own clock, so a browser clock that
 * is a little off moves the window and cannot make core refuse it.
 */
function windowParams(range: Range): Record<string, string> {
  if (range === 90) {
    const to = Date.now();
    return { from: new Date(to - 90 * DAY_MS).toISOString(), to: new Date(to).toISOString() };
  }
  return { range: `${range}d` };
}

const counts = z.record(z.string(), z.number());

/**
 * What a read with a window adds to the list page (barakoCMS 5.6.0 on). `window` and
 * `previousStatusCounts` are only on an answer that counted a window, so they are what tells it
 * from a core that ignored the parameters and counted every run there is. A windowed read is never
 * capped (core counts it with no limit), so there is no cap to read.
 */
const runWindowSchema = paginatedSchema(z.looseObject({})).extend({
  statusCounts: counts.nullish(),
  previousStatusCounts: counts.nullish(),
  window: z.looseObject({ from: z.string(), to: z.string() }).nullish(),
  series: z.array(z.looseObject({ start: z.string(), total: z.number(), counts })).nullish(),
  succeededRetainedFrom: z.string().nullish(),
  failedRetainedFrom: z.string().nullish(),
});

/**
 * One number for a window that core still holds whole, with the one before it when that is whole
 * too, and bars when core sent a series. A window part of which retention has removed is not a
 * number: it is unknown, with the reason.
 */
export type RunCount =
  | {
      known: true;
      current: number;
      /** Null when the earlier window is not whole, so a change against it would read short. */
      previous: number | null;
      bars: number[] | undefined;
    }
  | { known: false; reason: string };

export type RunWindow =
  | {
      available: true;
      /** Every run created in the window: the sum of `statusCounts`. */
      runs: RunCount;
      /** Failed and Partly failed runs created in the window. */
      failed: RunCount;
    }
  | { available: false };

const FAILED = ['Failed', 'PartiallyFailed'];

function sum(of: Record<string, number>, only?: readonly string[]) {
  return Object.entries(of).reduce((total, [status, n]) => (!only || only.includes(status) ? total + n : total), 0);
}

/**
 * Why a window is not whole: the kind of run core keeps for a shorter time than the window, and how
 * many days that is as of the window's end, rounded down. Words that do not name days when the
 * time cannot be read. The retention time is core's clock and the end is core's for a `range` read
 * and the browser's for the 90 day one, with nothing else in the answer to say core's now, so a
 * browser clock off by days moves the number of days by the same.
 */
function keptWords(kind: string, retainedFrom: string | null | undefined, end: number): string {
  const days = Math.floor((end - Date.parse(retainedFrom ?? '')) / DAY_MS);
  if (!Number.isFinite(days) || days < 0) return 'Older runs are not kept';
  return `${kind} runs are kept ${days} ${days === 1 ? 'day' : 'days'}`;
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

      // The earlier window is the one of the same length that ends where this one starts.
      const start = Date.parse(body.window.from);
      const end = Date.parse(body.window.to);
      const earlier = start - (end - start);
      const buckets = body.series?.map((b) => ({ total: b.total, counts: canonicalCounts(b.counts) }));

      /** `kept` is each sweep that removes a kind of run the count includes, with the name of the kind. */
      const count = (only: readonly string[] | undefined, kept: [string, string | null | undefined][]): RunCount => {
        const lost = kept.find(([, at]) => !keptSince(at, start));
        if (lost) return { known: false, reason: keptWords(lost[0], lost[1], end) };
        return {
          known: true,
          current: sum(current, only),
          previous: kept.every(([, at]) => keptSince(at, earlier)) ? sum(previous, only) : null,
          // Core sends one bucket for each day. A bucket more than the range has is the oldest, partly
          // outside it, and goes.
          bars: buckets && binBuckets(buckets.slice(-range).map((b) => (only ? sum(b.counts, only) : b.total)), BAR_DAYS[range]),
        };
      };
      return {
        available: true,
        runs: count(undefined, [
          ['Succeeded', body.succeededRetainedFrom],
          ['Failed', body.failedRetainedFrom],
        ]),
        failed: count(FAILED, [['Failed', body.failedRetainedFrom]]),
      };
    },
    retry: false,
    staleTime: 30 * 1000,
  });
}
