'use client';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { api, isForbidden, isNotFound, parseResponse } from '@/lib/api';
import { useCurrentTenant } from '@/hooks/use-tenants';
import { BAR_DAYS, binBuckets, windowParams, type Range } from '@/lib/overview';

/**
 * What GET /api/contents/counts says with a window (barakoCMS 5.6.0 on). Every field is optional
 * on purpose: a field the answer does not have makes the number that needs it unknown, and does not
 * fail the whole read. `window` is only on an answer that counted one, so it is what tells it from a
 * core that ignored the parameters and counted every entry there is.
 */
const entryWindowSchema = z.looseObject({
  published: z.number().nullish(),
  draft: z.number().nullish(),
  uncountedTypes: z.array(z.string()).nullish(),
  window: z.looseObject({ from: z.string(), to: z.string() }).nullish(),
  previous: z.looseObject({ published: z.number().nullish(), draft: z.number().nullish() }).nullish(),
  series: z.array(z.looseObject({ published: z.number().nullish(), draft: z.number().nullish() })).nullish(),
});

/** One number for a window, with the one before it and bars when core gave them. */
export type EntryCount =
  | {
      known: true;
      current: number;
      /** Null when core sent no earlier window or none for this status, so no change is drawn. */
      previous: number | null;
      /** Undefined when core sent no series, or a bucket with no number for this status. */
      bars: number[] | undefined;
    }
  | { known: false; reason: string };

export interface EntryWindow {
  /** Entries created in the window that are now Published. */
  published: EntryCount;
  /** Entries created in the window that are still Draft. Scheduled entries are their own status. */
  drafts: EntryCount;
  /** Types the caller may read some of that core left out of every number, by name. */
  uncountedTypes: string[];
}

const NO_ROUTE = 'This API does not count entries';
const NOT_ALLOWED = 'You may not read the entry counts';
const NO_WINDOW = 'Needs barakoCMS 5.6.0 or later';

const unavailable = (reason: string): EntryWindow => ({
  published: { known: false, reason },
  drafts: { known: false, reason },
  uncountedTypes: [],
});

/**
 * The entry counts for a range, for the Published and Drafts cards: one request to
 * GET /api/contents/counts with the window and a series by day. Core counts entries by the time
 * they were created and by the status they have now, so a count is not "published in the range".
 *
 * Each card is unknown, with a reason, when the route is missing (404), the caller is refused (403),
 * the answer has no window (a core before 5.6.0, which counted every entry and would be mislabelled
 * as the range), or the answer has no number for that card's status. The earlier window and the
 * bars are left out when core did not send them, and nothing is made up for them. A failing route is
 * a query error, which the cards also read as unknown.
 */
export function useEntryWindow(range: Range) {
  const tenant = useCurrentTenant();
  return useQuery({
    queryKey: ['entry-window', tenant, range],
    queryFn: async (): Promise<EntryWindow> => {
      let response;
      try {
        response = await api.get<unknown>('/api/contents/counts', { params: { series: 'day', ...windowParams(range) } });
      } catch (error) {
        if (isNotFound(error)) return unavailable(NO_ROUTE);
        if (isForbidden(error)) return unavailable(NOT_ALLOWED);
        throw error;
      }
      const body = parseResponse(entryWindowSchema, response.data, 'GET /api/contents/counts');
      if (!body.window) return unavailable(NO_WINDOW);

      const count = (status: 'published' | 'draft', noun: string): EntryCount => {
        const current = body[status];
        if (current == null) return { known: false, reason: `The API did not count ${noun}` };
        // Core sends one bucket for each day. A bucket more than the range has is the oldest, partly
        // outside it, and goes.
        const days = body.series?.map((b) => b[status]);
        const whole = days && days.every((n): n is number => typeof n === 'number') ? days : undefined;
        return {
          known: true,
          current,
          previous: body.previous?.[status] ?? null,
          bars: whole && binBuckets(whole.slice(-range), BAR_DAYS[range]),
        };
      };
      return {
        published: count('published', 'published entries'),
        drafts: count('draft', 'draft entries'),
        uncountedTypes: body.uncountedTypes ?? [],
      };
    },
    retry: false,
    staleTime: 30 * 1000,
  });
}
