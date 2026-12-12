/**
 * A run that waits, in the shape barakoCMS 6.0 serves it (`RunResponse`, `AttemptResponse` and
 * `WaitResponse` in Features/WorkflowRuns/Endpoints.cs). Pure data, shared by the unit tests and the
 * Playwright packs, so no mocks in here.
 */

const HOUR = 3_600_000;

/** `WaitResponse`. The signal key is never served, so it is not here. */
export interface WaitBody {
  kind: string;
  description: string;
  expect: string | null;
  deadline: string | null;
  parkedAt: string | null;
  resumedBy: 'ConditionMet' | 'TimedOut' | null;
  resumedAt: string | null;
  answer: string | null;
}

/** An open wait on an entry reaching a state: a deadline in three hours, parked an hour ago. */
export function waitBody(extra: Partial<WaitBody> = {}, at: number = Date.now()): WaitBody {
  return {
    kind: 'EntryState',
    description: "the entry to reach the state 'Published'",
    expect: 'Published',
    deadline: new Date(at + 3 * HOUR).toISOString(),
    parkedAt: new Date(at - HOUR).toISOString(),
    resumedBy: null,
    resumedAt: null,
    answer: null,
    ...extra,
  };
}

/** A wait that has ended, the way an action keeps it after it resumed. */
export function endedWaitBody(extra: Partial<WaitBody> = {}, at: number = Date.now()): WaitBody {
  return waitBody({ resumedBy: 'ConditionMet', resumedAt: new Date(at - HOUR / 2).toISOString(), ...extra }, at);
}

/** `AttemptResponse`. `wait` is null for a step that never waited. */
export function parkedAction(ordinal: number, status: string, extra: Record<string, unknown> = {}) {
  return {
    ordinal,
    actionType: 'Webhook',
    label: null,
    status,
    attempts: status === 'Pending' || status === 'Parked' ? 0 : 1,
    nextAttemptAt: null,
    responseStatus: null,
    error: null,
    retryable: null,
    completedAt: null,
    durationMs: null,
    onFailure: 'Halt',
    haltedBy: null,
    wait: null,
    ...extra,
  };
}

/** `RunResponse` for a run whose second step waits and whose first step is done. */
export function parkedRun(extra: Record<string, unknown> = {}, at: number = Date.now()) {
  return {
    id: 'run-parked',
    workflowDefinitionId: 'wf-1',
    workflowName: 'Approve the claim',
    contentId: '11111111-1111-1111-1111-111111111111',
    contentType: 'claim',
    contentTitle: null,
    triggerEvent: 'ContentCreated',
    status: 'Parked',
    createdAt: new Date(at - 2 * HOUR).toISOString(),
    completedAt: null,
    cancelledAt: null,
    abandonedAt: null,
    compensation: null,
    executor: null,
    updatedAt: new Date(at - HOUR).toISOString(),
    actions: [
      parkedAction(1, 'Succeeded', { completedAt: new Date(at - 2 * HOUR).toISOString(), durationMs: 120 }),
      parkedAction(2, 'Parked', { wait: waitBody({}, at) }),
      parkedAction(3, 'Pending'),
    ],
    wait: waitBody({}, at),
    ...extra,
  };
}

/**
 * A run that still reads Running because its first step runs, while the second is parked. Core
 * sends the run's `wait` here too (it takes it from the first parked action), whatever the status.
 */
export function runningRunWithParkedStep(extra: Record<string, unknown> = {}, at: number = Date.now()) {
  return parkedRun(
    {
      status: 'Running',
      actions: [parkedAction(1, 'Running', { attempts: 1 }), parkedAction(2, 'Parked', { wait: waitBody({}, at) })],
      ...extra,
    },
    at,
  );
}

/**
 * What core serves once a parked run is cancelled: the run reads Cancelled with no wait, and the
 * step that was parked reads Cancelled but keeps its wait as it was, with no `resumedBy` and no
 * `resumedAt`, since core has no value for "cancelled" and never closes the wait.
 */
export function cancelledParkedRun(extra: Record<string, unknown> = {}, at: number = Date.now()) {
  return parkedRun(
    {
      status: 'Cancelled',
      cancelledAt: new Date(at - HOUR / 4).toISOString(),
      completedAt: new Date(at - HOUR / 4).toISOString(),
      wait: null,
      actions: [
        parkedAction(1, 'Succeeded', { completedAt: new Date(at - 2 * HOUR).toISOString(), durationMs: 120 }),
        parkedAction(2, 'Cancelled', { completedAt: new Date(at - HOUR / 4).toISOString(), wait: waitBody({}, at) }),
        parkedAction(3, 'Cancelled', { completedAt: new Date(at - HOUR / 4).toISOString() }),
      ],
      ...extra,
    },
    at,
  );
}

/** The `statusCounts` of a 6.0 list: every status present, zero where there are none. */
export function countsWith(counts: Record<string, number> = {}): Record<string, number> {
  return {
    Pending: 0,
    Running: 0,
    Succeeded: 0,
    Failed: 0,
    PartiallyFailed: 0,
    Cancelled: 0,
    Parked: 0,
    ...counts,
  };
}

/** The `statusCounts` of a 5.x list, which has no Parked key. */
export function countsWithoutParked(counts: Record<string, number> = {}): Record<string, number> {
  return Object.fromEntries(Object.entries(countsWith(counts)).filter(([status]) => status !== 'Parked'));
}
