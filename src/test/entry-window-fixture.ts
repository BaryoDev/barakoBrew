/**
 * The answer GET /api/contents/counts gives to a read with a window, as barakoCMS 5.6.0 and later
 * send it, for the tests of the entry counts. Pure data: no mocks in here.
 */

export type EntryCounts = Partial<Record<'draft' | 'published' | 'archived' | 'scheduled', number>>;

const DAY = 86_400_000;

/** Every status present, zero where the test names none, as core sends them, with the total. */
export const entryStatuses = (counts: EntryCounts = {}) => {
  const all = { draft: counts.draft ?? 0, published: counts.published ?? 0, archived: counts.archived ?? 0, scheduled: counts.scheduled ?? 0 };
  return { total: all.draft + all.published + all.archived + all.scheduled, ...all };
};

export interface EntriesAnswer {
  /** Entries by status created in the window. */
  current: EntryCounts;
  /** Entries by status in the window before it. Left out, none. */
  previous?: EntryCounts;
  /** One entry per day bucket, oldest first. Left out, no series is sent. */
  series?: EntryCounts[];
  /** Types core left out of the numbers. */
  uncountedTypes?: string[];
  /** A core before 5.6.0: it ignores the window and counts every entry there is. */
  older?: boolean;
}

/**
 * The body for a read asking for `days` days ending at `now`. A read that named its own `from` and
 * `to` gets that window back, as core echoes it.
 */
export function entryWindowBody(answer: EntriesAnswer, days: number, now: number, asked?: { from?: string; to?: string }) {
  const base = { ...entryStatuses(answer.current), uncountedTypes: answer.uncountedTypes ?? [] };
  if (answer.older) return base;
  return {
    ...base,
    window: {
      from: asked?.from ?? new Date(now - days * DAY).toISOString(),
      to: asked?.to ?? new Date(now).toISOString(),
    },
    previous: entryStatuses(answer.previous),
    ...(answer.series && {
      series: answer.series.map((counts, i) => ({
        start: new Date(now - (answer.series!.length - i) * DAY).toISOString(),
        ...entryStatuses(counts),
      })),
    }),
  };
}
