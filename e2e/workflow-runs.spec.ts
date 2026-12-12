import { expect, test, type Page } from '@playwright/test';
import { authed, pageOf, stubShell } from './helpers';
import { countsWith, countsWithoutParked, parkedRun } from '../src/test/parked-run-fixture';

/**
 * The workflow runs screen: does the list read at a glance, and is the retry button offered only
 * where retrying is safe.
 *
 * The gating is unit tested on `isRetryable` and on the attempt card, so these specs are about the
 * wiring the unit tests cannot see: that the button reaches the right ordinal on the right run, and
 * that pressing it makes the screen read the run again rather than trust the response body.
 */

interface Attempt {
  ordinal: number;
  actionType: string;
  status: string;
  attempts: number;
  nextAttemptAt?: string | null;
  responseStatus?: number | null;
  error?: string | null;
  retryable?: boolean | null;
  completedAt?: string | null;
  durationMs?: number | null;
}

function attempt(ordinal: number, actionType: string, status: string, extra: Partial<Attempt> = {}): Attempt {
  return {
    ordinal,
    actionType,
    status,
    attempts: 1,
    nextAttemptAt: null,
    responseStatus: null,
    error: null,
    completedAt: null,
    durationMs: 820,
    ...extra,
  };
}

function run(id: string, workflowName: string, status: string, actions: Attempt[]) {
  return {
    id,
    workflowDefinitionId: 'wf-1',
    workflowName,
    contentId: '11111111-1111-1111-1111-111111111111',
    contentType: 'article',
    triggerEvent: 'ContentPublished',
    status,
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    completedAt: status === 'Pending' || status === 'Running' ? null : new Date().toISOString(),
    abandonedAt: null,
    actions,
  };
}

const PARTLY_FAILED = run('run-partly', 'Announce a post', 'PartiallyFailed', [
  attempt(1, 'Email', 'Succeeded', { responseStatus: 202, completedAt: new Date().toISOString() }),
  attempt(2, 'Webhook', 'Failed', {
    attempts: 3,
    responseStatus: 503,
    error: 'Service Unavailable from hooks.example.com',
    durationMs: 15_400,
  }),
  attempt(3, 'Webhook', 'Unknown', { attempts: 1, error: 'The request timed out.' }),
  attempt(4, 'Email', 'Running', { attempts: 1, durationMs: null }),
  attempt(5, 'Email', 'Skipped', { attempts: 0, durationMs: null }),
]);

const RUNS = [
  PARTLY_FAILED,
  run('run-ok', 'Tidy the index', 'Succeeded', [attempt(1, 'Email', 'Succeeded')]),
  run('run-bad', 'Push to the CDN', 'Failed', [attempt(1, 'Webhook', 'Failed', { error: 'Bad gateway' })]),
  run('run-live', 'Notify the desk', 'Running', [attempt(1, 'Email', 'Running')]),
  run('run-queued', 'Archive the draft', 'Pending', [attempt(1, 'Email', 'Pending')]),
];

/** Stubs the three endpoints and reports how many times the detail was read. */
async function stubRuns(
  page: Page,
  options: { retry?: (route: import('@playwright/test').Route) => void | Promise<void> } = {}
) {
  const detailReads: string[] = [];
  const retries: string[] = [];

  // Polling is kept quiet: every poll reports nothing changed, so the only detail reads after the
  // first are the ones the screen makes on purpose. Only a poll carries a cursor, as in the API.
  await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has('changedSince')) return route.fulfill({ json: { ...pageOf([]), cursor: 'quiet' } });
    const status = params.get('status');
    const items = status ? RUNS.filter((r) => r.status === status) : RUNS;
    return route.fulfill({ json: pageOf(items) });
  });

  await page.route(/\/api\/workflow-runs\/[^/]+$/, (route) => {
    const id = route.request().url().split('/').pop() as string;
    detailReads.push(id);
    const found = RUNS.find((r) => r.id === id);
    return found
      ? route.fulfill({ json: found })
      : route.fulfill({ status: 404, json: { message: 'Not found' } });
  });

  await page.route('**/api/workflow-runs/*/actions/*/retry', (route) => {
    retries.push(route.request().url());
    if (options.retry) return options.retry(route);
    return route.fulfill({ json: { ...PARTLY_FAILED, status: 'Running' } });
  });

  return { detailReads, retries };
}

/** The action list of the open run, named so the sidebar's own lists are not caught. */
function actions(page: Page) {
  return page.getByRole('list', { name: 'Actions' }).getByRole('listitem');
}

/** A status chip in the filter group. Its name carries the count when the API sends one. */
function chip(page: Page, status: string) {
  return page
    .getByRole('group', { name: 'Filter runs by status' })
    .getByRole('button', { name: new RegExp(`^${status}\\b`) });
}

async function open(page: Page) {
  await authed(page);
  await stubShell(page);
  const stubs = await stubRuns(page);
  await page.goto('/workflow-runs');
  await expect(page.getByRole('heading', { name: 'Workflow runs' })).toBeVisible({ timeout: 15000 });
  return stubs;
}

test.describe('workflow runs', () => {
  test('lists every run with its status carried by a badge', async ({ page }) => {
    await open(page);

    const table = page.getByRole('list', { name: 'Runs' });
    await expect(table.getByText('Announce a post')).toBeVisible();
    await expect(table.getByText('Partly failed', { exact: true })).toBeVisible();
    await expect(table.getByText('Succeeded', { exact: true })).toBeVisible();
    await expect(table.getByText('Failed', { exact: true })).toBeVisible();
    await expect(table.getByText('Running', { exact: true })).toBeVisible();
    await expect(table.getByText('Pending', { exact: true })).toBeVisible();
  });

  test('a status filter narrows the list to that status', async ({ page }) => {
    await open(page);

    await chip(page, 'Failed').click();

    const table = page.getByRole('list', { name: 'Runs' });
    await expect(table.getByText('Push to the CDN')).toBeVisible();
    await expect(table.getByText('Announce a post')).toBeHidden();
  });

  test('keeps the status filter on one row at 1440 and has a Live pill, not a Refresh button', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);

    const group = page.getByRole('group', { name: 'Filter runs by status' });
    const boxes = await group.getByRole('button').evaluateAll((buttons) =>
      buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
    );
    expect(boxes).toHaveLength(6);
    expect(new Set(boxes).size).toBe(1);
    await expect(page.getByRole('switch', { name: 'Live updates' })).toHaveText('Live');
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
  });

  test('opens a run from the keyboard', async ({ page }) => {
    await open(page);

    await page.getByRole('button', { name: /Announce a post/ }).focus();
    await page.keyboard.press('Enter');

    await expect(actions(page)).toHaveCount(5);
    await expect(page.getByRole('button', { name: /Announce a post/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('opening a run shows its actions in order, with the error on the one that failed', async ({ page }) => {
    await open(page);

    await page.getByRole('button', { name: /Announce a post/ }).click();

    const detail = actions(page);
    await expect(detail).toHaveCount(5);
    await expect(detail.nth(1)).toContainText('Service Unavailable from hooks.example.com');
    await expect(detail.nth(1)).toContainText('15.4 s');
    await expect(detail.nth(1)).toContainText('503');
  });

  test('offers retry on the failed and unknown actions and on nothing else', async ({ page }) => {
    await open(page);

    await page.getByRole('button', { name: /Announce a post/ }).click();
    await expect(actions(page)).toHaveCount(5);

    // Ordinals 2 (Failed) and 3 (Unknown). Ordinal 1 succeeded, so a retry would send it a second
    // time, which is the hazard the idempotency key exists for.
    await expect(page.getByRole('button', { name: /Retry action 2/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Retry action 3/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Retry/ })).toHaveCount(2);
  });

  test('retrying posts to that ordinal and then reads the run again', async ({ page }) => {
    const stubs = await open(page);

    await page.getByRole('button', { name: /Announce a post/ }).click();
    await expect(actions(page)).toHaveCount(5);
    const readsBefore = stubs.detailReads.length;
    expect(readsBefore).toBeGreaterThan(0);

    await page.getByRole('button', { name: /Retry action 2/ }).click();

    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
    expect(stubs.retries).toHaveLength(1);
    // The ordinal, not the array index. Ordinal 2 is the failed webhook; index 2 is the timeout.
    expect(stubs.retries[0]).toContain('/api/workflow-runs/run-partly/actions/2/retry');

    // The response body is discarded, so the only way the screen can be right is a fresh read.
    await expect.poll(() => stubs.detailReads.length).toBe(readsBefore + 1);
  });

  test('a refused retry says so and reads the run again', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const stubs = await stubRuns(page, {
      retry: (route) =>
        route.fulfill({
          status: 409,
          json: { errors: [{ reason: 'That action is running now. Wait for it to finish.' }] },
        }),
    });

    await page.goto('/workflow-runs');
    await page.getByRole('button', { name: /Announce a post/ }).click();
    await expect(actions(page)).toHaveCount(5);
    const readsBefore = stubs.detailReads.length;

    await page.getByRole('button', { name: /Retry action 2/ }).click();

    // A 409 means the screen was wrong about the run, so it reads the run again and keeps the reason.
    await expect.poll(() => stubs.detailReads.length).toBe(readsBefore + 1);
    await expect(page.getByText('That action is running now. Wait for it to finish.')).toBeVisible();
  });

  test('every retry button is disabled while one retry is in flight', async ({ page }) => {
    await authed(page);
    await stubShell(page);

    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    await stubRuns(page, {
      retry: async (route) => {
        await held;
        await route.fulfill({ json: { ...PARTLY_FAILED, status: 'Running' } });
      },
    });

    await page.goto('/workflow-runs');
    await page.getByRole('button', { name: /Announce a post/ }).click();
    await expect(actions(page)).toHaveCount(5);

    const second = page.getByRole('button', { name: /Retry action 2/ });
    const third = page.getByRole('button', { name: /Retry action 3/ });
    await expect(second).toBeEnabled();
    await expect(third).toBeEnabled();

    await second.click();

    // The page has to raise the in-flight flag, not merely pass one the card knows how to honour.
    // Pressing retry twice sends the action twice, and the second post is what the idempotency key
    // is there to absorb rather than something the screen should invite.
    await expect(second).toBeDisabled();
    await expect(third).toBeDisabled();

    release();

    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
    await expect(third).toBeEnabled();
  });

  test('fits a phone screen, so the retry button can be pressed', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 851 });
    await open(page);

    await page.getByRole('button', { name: /Announce a post/ }).click();
    await expect(actions(page)).toHaveCount(5);

    // The two-column grid used to let the table's own width grow the track, so the page scrolled
    // sideways and the detail card sat past the right edge with the retry button on it.
    const width = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(width.scroll).toBe(width.client);

    const retry = page.getByRole('button', { name: /Retry action 2/ });
    const box = await retry.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width.client);

    // The measurement is the diagnosis; the click is the thing an operator could not do.
    await retry.click();
    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
  });
});

/**
 * Temporary and permanent failures. The fixtures above carry no `retryable`, which is what an API
 * older than 4.2.0 sends, so every spec above is also the proof that such an API retries as before.
 */
test.describe('workflow runs, temporary and permanent failures', () => {
  const QUESTION = 'This failure will not fix itself by retrying. Retry anyway?';

  const MIXED = run('run-mixed', 'Sync the catalogue', 'Failed', [
    attempt(1, 'Webhook', 'Failed', { retryable: true, responseStatus: 503, error: 'Service Unavailable' }),
    attempt(2, 'Webhook', 'Failed', { retryable: false, error: 'The URL is not valid.' }),
    attempt(3, 'Email', 'Failed', { error: 'Recorded by an older API.' }),
  ]);

  /** `retryDelayMs` holds the retry answer back, the way a real API under load does. */
  async function openMixed(page: Page, retryDelayMs = 0) {
    await authed(page);
    await stubShell(page);

    const retries: string[] = [];
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => route.fulfill({ json: pageOf([MIXED]) }));
    await page.route(/\/api\/workflow-runs\/[^/]+$/, (route) => route.fulfill({ json: MIXED }));
    await page.route('**/api/workflow-runs/*/actions/*/retry', async (route) => {
      retries.push(new URL(route.request().url()).pathname);
      if (retryDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      await route.fulfill({ json: MIXED });
    });

    await page.goto('/workflow-runs');
    await page.getByRole('button', { name: /Sync the catalogue/ }).click({ timeout: 15000 });
    await expect(actions(page)).toHaveCount(3);
    return retries;
  }

  test('each failed action says whether it is temporary or permanent, and an unmarked one says neither', async ({ page }) => {
    await openMixed(page);

    const detail = actions(page);
    await expect(detail.nth(0).getByText('Temporary', { exact: true })).toBeVisible();
    await expect(detail.nth(1).getByText('Permanent', { exact: true })).toBeVisible();
    await expect(detail.nth(2).getByText('Failed', { exact: true })).toBeVisible();
    await expect(detail.nth(2).getByText(/Temporary|Permanent/)).toHaveCount(0);

    // The list marks the run by its worst failure.
    await expect(page.getByRole('list', { name: 'Runs' }).getByText('Permanent', { exact: true })).toBeVisible();
  });

  test('a permanent failure asks first, from the keyboard, and cancelling sends nothing', async ({ page }) => {
    const retries = await openMixed(page);

    const retry = page.getByRole('button', { name: /Retry action 2/ });
    await retry.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(QUESTION);
    // Cancel takes the focus, so Enter on a dialog nobody read does not retry.
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();

    await page.keyboard.press('Escape');

    await expect(dialog).toBeHidden();
    await expect(retry).toBeFocused();
    expect(retries).toHaveLength(0);
  });

  test('confirming a permanent failure sends the one retry request', async ({ page }) => {
    const retries = await openMixed(page);

    await page.getByRole('button', { name: /Retry action 2/ }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Retry anyway' }).click();

    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
    expect(retries).toEqual(['/api/workflow-runs/run-mixed/actions/2/retry']);
  });

  // The dialog takes 200 ms to animate out, and "Retry anyway" stays pressable for all of it. The
  // unit tests cannot see that: jsdom has no animation, so the button is gone at once.
  for (const retryDelayMs of [800, 0]) {
    test(`a double click on "Retry anyway" sends one retry, with the answer ${retryDelayMs} ms away`, async ({ page }) => {
      const retries = await openMixed(page, retryDelayMs);

      await page.getByRole('button', { name: /Retry action 2/ }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Retry anyway' }).dblclick();

      await expect(page.getByText('Queued that action to run again.')).toBeVisible();
      await expect(page.getByRole('alertdialog')).toBeHidden();
      expect(retries).toEqual(['/api/workflow-runs/run-mixed/actions/2/retry']);
    });
  }

  test('holding Enter on "Retry anyway" sends one retry', async ({ page }) => {
    const retries = await openMixed(page, 800);

    await page.getByRole('button', { name: /Retry action 2/ }).click();
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Retry anyway' });
    await confirm.focus();

    // A held key repeats, and each repeat presses the button again.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(33);
    }
    await page.keyboard.up('Enter');

    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
    expect(retries).toEqual(['/api/workflow-runs/run-mixed/actions/2/retry']);
  });

  test('a double click on a retry that asks nothing sends one retry', async ({ page }) => {
    const retries = await openMixed(page, 800);

    await page.getByRole('button', { name: /Retry action 1/ }).dblclick();

    await expect(page.getByText('Queued that action to run again.')).toBeVisible();
    expect(retries).toEqual(['/api/workflow-runs/run-mixed/actions/1/retry']);
  });

  test('a temporary failure and an unmarked one retry without a question', async ({ page }) => {
    const retries = await openMixed(page);

    await page.getByRole('button', { name: /Retry action 1/ }).click();
    await expect.poll(() => retries).toEqual(['/api/workflow-runs/run-mixed/actions/1/retry']);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    const third = page.getByRole('button', { name: /Retry action 3/ });
    await expect(third).toBeEnabled();
    await third.click();
    await expect
      .poll(() => retries)
      .toEqual(['/api/workflow-runs/run-mixed/actions/1/retry', '/api/workflow-runs/run-mixed/actions/3/retry']);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  });
});

/**
 * Paging, which the single-page fixture above cannot reach: PaginationControls renders nothing when
 * there is only one page, so the page-change handler and the reset-to-page-one both sit unexercised.
 */
test.describe('workflow runs paging', () => {
  /** One run per page, so there is always a next page, and reports the query each read carried. */
  async function stubPagedRuns(page: Page) {
    const asked: URL[] = [];

    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      asked.push(url);

      const status = url.searchParams.get('status');
      const source = status ? RUNS.filter((r) => r.status === status) : RUNS;
      const wanted = Number(url.searchParams.get('page') ?? '1');
      const item = source[wanted - 1];

      return route.fulfill({
        json: {
          items: item ? [item] : [],
          page: wanted,
          pageSize: 1,
          totalItems: source.length,
          totalPages: source.length,
          hasNextPage: wanted < source.length,
          hasPreviousPage: wanted > 1,
        },
      });
    });

    return asked;
  }

  test('next asks the API for the following page', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const asked = await stubPagedRuns(page);

    await page.goto('/workflow-runs');
    const table = page.getByRole('list', { name: 'Runs' });
    await expect(table.getByText('Announce a post')).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await expect(table.getByText('Tidy the index')).toBeVisible();
    await expect(table.getByText('Announce a post')).toBeHidden();
    expect(asked.map((url) => url.searchParams.get('page'))).toContain('2');
  });

  test('choosing a status from page 2 starts the filtered list at page 1', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const asked = await stubPagedRuns(page);

    await page.goto('/workflow-runs');
    await expect(page.getByRole('list', { name: 'Runs' }).getByText('Announce a post')).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByRole('list', { name: 'Runs' }).getByText('Tidy the index')).toBeVisible();

    await chip(page, 'Failed').click();

    // Page 2 of everything is not page 2 of one status. Staying there reads an empty page for a
    // filter that has a match, which is the screen telling the operator nothing is Failed.
    await expect
      .poll(() =>
        asked
          .filter((url) => url.searchParams.get('status') === 'Failed')
          .map((url) => url.searchParams.get('page'))
      )
      .toEqual(['1']);
    await expect(page.getByRole('list', { name: 'Runs' }).getByText('Push to the CDN')).toBeVisible();
  });
});

/**
 * Live runs: the screen polls, a link opens a run, and a run can be abandoned. The polling timing is
 * covered with fake timers in the hook tests; these are about the requests the browser really sends.
 */
test.describe('workflow runs live', () => {
  test('shows the counts the API sends on the status chips', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) =>
      route.fulfill({ json: { ...pageOf(RUNS), statusCounts: { Pending: 1, Running: 1, Succeeded: 30, Failed: 4 } } })
    );
    await page.goto('/workflow-runs');

    await expect(page.getByTestId('count-Succeeded')).toHaveText('30', { timeout: 15000 });
    await expect(page.getByTestId('count-Failed')).toHaveText('4');
  });

  test('polls with the cursor the API sent and shows a run that changed', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const asked: URL[] = [];
    let polls = 0;
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      asked.push(url);
      if (!url.searchParams.has('changedSince')) return route.fulfill({ json: pageOf(RUNS) });
      polls += 1;
      const changed = RUNS.filter((r) => r.id === 'run-live').map((r) => ({ ...r, status: 'Succeeded' }));
      return route.fulfill({ json: { ...pageOf(changed), cursor: `cursor-${polls}` } });
    });
    await page.goto('/workflow-runs');
    await expect(page.getByRole('list', { name: 'Runs' }).getByText('Notify the desk')).toBeVisible({ timeout: 15000 });

    await expect.poll(() => asked.some((url) => url.searchParams.get('changedSince') === 'cursor-1'), { timeout: 15000 }).toBe(true);
    await expect(page.getByRole('listitem').filter({ hasText: 'Notify the desk' }).getByText('Succeeded', { exact: true })).toBeVisible();
  });

  const LINKED_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

  /** The detail of one run under a real-looking id, which is the only kind a link is sent for. */
  async function stubLinked(page: Page, source: ReturnType<typeof run>) {
    const reads: string[] = [];
    await page.route(new RegExp(`/api/workflow-runs/${LINKED_ID}$`), (route) => {
      reads.push(LINKED_ID);
      return route.fulfill({ json: { ...source, id: LINKED_ID } });
    });
    return reads;
  }

  test('opens the run named in the address', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubRuns(page);
    await stubLinked(page, RUNS[2]);
    await page.goto(`/workflow-runs?run=${LINKED_ID}`);

    await expect(page.getByRole('heading', { name: 'Push to the CDN' })).toBeVisible({ timeout: 15000 });
    await expect(actions(page)).toHaveCount(1);
  });

  test('says so when the run in the address does not exist', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubRuns(page);
    await page.goto('/workflow-runs?run=4f2504e0-4f89-11d3-9a0c-0305e82c3309');

    await expect(page.getByText('Run not found')).toBeVisible({ timeout: 15000 });
  });

  test('says not found for an id that is not a GUID without asking the API', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const { detailReads } = await stubRuns(page);
    await page.goto('/workflow-runs?run=abc');

    await expect(page.getByText('Run not found')).toBeVisible({ timeout: 15000 });
    expect(detailReads).toEqual([]);
  });

  test('offers no abandon for a run from an API that does not send abandonedAt', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubRuns(page);
    const older: Record<string, unknown> = { ...PARTLY_FAILED };
    delete older.abandonedAt;
    await stubLinked(page, older as ReturnType<typeof run>);
    await page.goto(`/workflow-runs?run=${LINKED_ID}`);

    await expect(actions(page)).toHaveCount(5, { timeout: 15000 });
    await expect(page.getByRole('button', { name: 'Abandon', exact: true })).toHaveCount(0);
  });

  test('abandons a run after asking, then reads it again', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubRuns(page);
    const abandons: string[] = [];
    const detailReads = await stubLinked(page, PARTLY_FAILED);
    await page.route('**/api/workflow-runs/*/abandon', (route) => {
      abandons.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: { ...PARTLY_FAILED, status: 'Abandoned' } });
    });
    await page.goto(`/workflow-runs?run=${LINKED_ID}`);
    await expect(actions(page)).toHaveCount(5, { timeout: 15000 });
    const before = detailReads.length;

    await page.getByRole('button', { name: 'Abandon', exact: true }).click();
    expect(abandons).toEqual([]);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, abandon the run' }).click();

    await expect.poll(() => abandons).toEqual([`/api/workflow-runs/${LINKED_ID}/abandon`]);
    await expect.poll(() => detailReads.length).toBeGreaterThan(before);
  });
});

test.describe('a run that waits', () => {
  const WAITING = parkedRun({ id: 'run-waiting' });
  const FAILED = run('run-bad', 'Push to the CDN', 'Failed', [attempt(1, 'Webhook', 'Failed', { error: 'Bad gateway' })]);

  /** The list as a 6.0 API serves it, filtered by `status` the way the API does, and a quiet poll. */
  async function stubWaiting(page: Page, counts: Record<string, number>) {
    const asked: URL[] = [];
    const cancels: string[] = [];
    await page.route(/\/api\/workflow-runs(\?|$)/, (route) => {
      const url = new URL(route.request().url());
      asked.push(url);
      if (url.searchParams.has('changedSince')) return route.fulfill({ json: { ...pageOf([]), cursor: 'quiet' } });
      const status = url.searchParams.get('status');
      const all = [WAITING, FAILED];
      return route.fulfill({ json: { ...pageOf(status ? all.filter((r) => r.status === status) : all), statusCounts: counts } });
    });
    await page.route(/\/api\/workflow-runs\/[^/]+$/, (route) => {
      const id = route.request().url().split('/').pop();
      const found = [WAITING, FAILED].find((r) => r.id === id);
      return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404, json: { message: 'Not found' } });
    });
    await page.route('**/api/workflow-runs/*/cancel', (route) => {
      cancels.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: {} });
    });
    return { asked, cancels };
  }

  test('has a Waiting chip with its count, and choosing it asks for status=Parked', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const { asked } = await stubWaiting(page, countsWith({ Parked: 1, Failed: 1 }));
    await page.goto('/workflow-runs');
    await expect(page.getByRole('heading', { name: 'Workflow runs' })).toBeVisible({ timeout: 15000 });

    await expect(chip(page, 'Waiting')).toHaveAccessibleName('Waiting, 1 run');
    await chip(page, 'Waiting').click();

    await expect(chip(page, 'Waiting')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => asked.some((url) => url.searchParams.get('status') === 'Parked')).toBe(true);
    const list = page.getByRole('list', { name: 'Runs' });
    await expect(list.getByText('Approve the claim')).toBeVisible();
    await expect(list.getByText('Push to the CDN')).toBeHidden();
  });

  test('shows what the run waits for and until when, offers Cancel run and no Retry, and cancels after asking', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const { cancels } = await stubWaiting(page, countsWith({ Parked: 1, Failed: 1 }));
    await page.goto('/workflow-runs');
    await page.getByRole('button', { name: /Approve the claim/ }).click();

    await expect(actions(page)).toHaveCount(3, { timeout: 15000 });
    await expect(page.getByRole('main').getByText("the entry to reach the state 'Published'").first()).toBeVisible();
    await expect(page.getByText('Until', { exact: true }).first()).toBeVisible();
    await expect(actions(page).nth(1)).toContainText('Waiting');
    await expect(page.getByRole('button', { name: /Retry/ })).toHaveCount(0);
    await expect(page.getByTestId('run-note')).toContainText('Cancel the run to end the wait.');

    await page.getByRole('button', { name: 'Cancel run' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('The wait ends and nothing after it runs.');
    expect(cancels).toEqual([]);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, cancel the run' }).click();

    await expect.poll(() => cancels).toEqual(['/api/workflow-runs/run-waiting/cancel']);
  });

  test('a list with no Parked count, as a 5.x API sends it, has no Waiting chip', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubWaiting(page, countsWithoutParked({ Failed: 1 }));
    await page.goto('/workflow-runs');
    await expect(page.getByRole('heading', { name: 'Workflow runs' })).toBeVisible({ timeout: 15000 });

    await expect(chip(page, 'Failed')).toBeVisible();
    await expect(chip(page, 'Waiting')).toHaveCount(0);
  });
});

