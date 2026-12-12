/**
 * The answer GET /api/workflow-runs gives to a read with a window, as barakoCMS 5.6.0 and later send
 * it, for the tests of the run counts. Pure data: no mocks in here.
 */

export const RUN_STATUS_NAMES = ['Pending', 'Running', 'Succeeded', 'Failed', 'PartiallyFailed', 'Cancelled', 'Parked'] as const;
export type RunCounts = Partial<Record<(typeof RUN_STATUS_NAMES)[number], number>>;

const DAY = 86_400_000;

/**
 * Every status present, zero where the test names none, as core 6.0 sends them. `older` is a core
 * before 6.0, which has no Parked status and so sends no Parked key.
 */
export const allStatuses = (counts: RunCounts = {}, older = false) =>
  Object.fromEntries(
    RUN_STATUS_NAMES.filter((s) => !older || s !== 'Parked').map((s) => [s, counts[s] ?? 0]),
  ) as Record<string, number>;

export interface RunsAnswer {
  /** Runs by status created in the window. */
  current: RunCounts;
  /** Runs by status in the window before it. Left out, none. */
  previous?: RunCounts;
  /** One entry per day bucket, oldest first. Left out, no series is sent. */
  series?: RunCounts[];
  /** `null` is a sweep that keeps the kind of run forever. */
  succeededRetainedFrom?: string | null;
  failedRetainedFrom?: string | null;
  /** A core before 5.6.0: it ignores the window and counts every run there is. */
  older?: boolean;
}

/**
 * The body for a read asking for `days` days ending at `now`. A read that named its own `from` and
 * `to` gets that window back, as core echoes it.
 */
export function runWindowBody(answer: RunsAnswer, days: number, now: number, asked?: { from?: string; to?: string }) {
  const base = {
    items: [],
    page: 1,
    pageSize: 1,
    totalItems: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
    succeededRetainedFrom: answer.succeededRetainedFrom ?? null,
    failedRetainedFrom: answer.failedRetainedFrom ?? null,
  };
  if (answer.older) return { ...base, statusCounts: allStatuses(answer.current, true) };
  return {
    ...base,
    statusCounts: allStatuses(answer.current),
    previousStatusCounts: allStatuses(answer.previous),
    window: {
      from: asked?.from ?? new Date(now - days * DAY).toISOString(),
      to: asked?.to ?? new Date(now).toISOString(),
    },
    ...(answer.series && {
      series: answer.series.map((counts, i) => ({
        start: new Date(now - (answer.series!.length - i) * DAY).toISOString(),
        total: Object.values(counts).reduce((a, b) => a + b, 0),
        counts: allStatuses(counts),
      })),
    }),
  };
}

/** A time `n` days before `now`, for a retention time. */
export const daysBefore = (now: number, n: number) => new Date(now - n * DAY).toISOString();
