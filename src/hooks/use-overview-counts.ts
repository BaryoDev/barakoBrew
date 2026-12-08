'use client';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, isForbidden, isNotFound, parseResponse } from '@/lib/api';
import { getContractState, isBelowContract } from '@/lib/api-contract';
import { useCurrentTenant } from '@/hooks/use-tenants';
import type { Range } from '@/lib/overview';

/**
 * The first API contract of a core that takes `range` on GET /api/overview. Adding the parameter did
 * not move the contract, and a core without it ignores the parameter and answers 24 hours, so the
 * body alone cannot say which window it counted. The contract is what is left to go by: 17 is the
 * number the release that carries the range sends, and no release sends it before.
 */
export const OVERVIEW_RANGE_CONTRACT = 17;

/** The window names core accepts, for the ranges the Overview offers. */
const RANGE_PARAM: Record<Range, string> = { 7: '7d', 30: '30d', 90: '90d' };

const periodCount = z.looseObject({ current: z.number(), prior: z.number().nullish() });

const countsSchema = z.looseObject({
  counts: z.looseObject({ failedRuns: periodCount.nullish() }),
  workflows: z.looseObject({ runs24h: z.number() }).nullish(),
});

export interface FailedRunCount {
  /** Failed and partly failed runs created in the range. */
  current: number;
  /** The same count for the window of the same length before the range. Null when core sends none. */
  prior: number | null;
}

export type OverviewCounts =
  | {
      available: true;
      /** Null when the caller may not read workflow runs: unknown, not zero. */
      failedRuns: FailedRunCount | null;
      /** Runs in the last 24 hours whatever the range is. Null when the caller may not read runs. */
      runs24h: number | null;
    }
  | { available: false };

/**
 * The counts of GET /api/overview for a range, for the Workflow runs and Failures cards. Separate
 * from `useOverviewSummary` so a change of range asks again for these and leaves the verdict, the
 * strip and Needs you alone.
 *
 * `available: false` is a core with no route (404), a caller it refuses (403), or a core older than
 * the range. A failing route is a query error. The cards read both as unknown.
 */
export function useOverviewCounts(range: Range) {
  const tenant = useCurrentTenant();
  return useQuery({
    queryKey: ['overview-counts', tenant, range],
    queryFn: async (): Promise<OverviewCounts> => {
      let response;
      try {
        response = await api.get<unknown>('/api/overview', { params: { range: RANGE_PARAM[range] } });
      } catch (error) {
        if (isNotFound(error) || isForbidden(error)) return { available: false };
        throw error;
      }
      // The response has been seen by now, so the contract it carried is the one on record.
      if (isBelowContract(getContractState(), OVERVIEW_RANGE_CONTRACT)) return { available: false };
      const body = parseResponse(countsSchema, response.data, 'GET /api/overview');
      const failed = body.counts.failedRuns;
      return {
        available: true,
        failedRuns: failed ? { current: failed.current, prior: failed.prior ?? null } : null,
        runs24h: body.workflows?.runs24h ?? null,
      };
    },
    retry: false,
    staleTime: 30 * 1000,
  });
}
