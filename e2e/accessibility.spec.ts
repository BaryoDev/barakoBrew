import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { authed, unauthed, stubShell, stubContentTypes, EMPTY_PAGE, pageOf } from './helpers';
import { countsWith, parkedRun } from '../src/test/parked-run-fixture';

/**
 * Accessibility checks on the routes an editor actually lives in.
 *
 * WCAG 2.2 AA and EN 301 549 are procurement gates for public-sector and large-enterprise buyers,
 * so this is a gate rather than a preference. There was none before: no axe, no jsx-a11y beyond the
 * six rules Next enables by default, nothing.
 *
 * Two honest limits, stated so nobody reads a green run as more than it is:
 *
 * 1. These specs mock the API, so axe sees markup rendered from fixtures. That is fine for the
 *    rules it checks, which are about the rendered document, but it is not a test of real content.
 * 2. Automated tooling catches roughly half of WCAG. Keyboard order and focus management through
 *    the Radix dialogs and dropdowns need a person, and no assertion here substitutes for that.
 *
 * Failing on serious and critical only, deliberately. A gate that fails on every minor contrast
 * nit gets switched off within a week, and a gate everyone ignores is worse than none.
 */

const SCHEMA = {
    id: 's1',
    name: 'article',
    displayName: 'Article',
    fields: [{ name: 'Title', displayName: 'Title', type: 'Text', isRequired: true }],
};

/** A type with a Sensitive field, so the builder has something it must leave out of the form. */
const SUBSCRIBER = {
    id: 's2',
    name: 'Subscriber',
    displayName: 'Subscriber',
    fields: [
        { name: 'Email', displayName: 'Email', type: 'email', isRequired: true },
        { name: 'Status', displayName: 'Status', type: 'string', isRequired: false },
        { name: 'Salary', displayName: 'Salary', type: 'money', isRequired: false, sensitivity: 'Sensitive' },
    ],
};

const SAVED_QUERY = {
    id: 'q1',
    name: 'Active subscribers',
    slug: 'active-subscribers',
    contentType: 'Subscriber',
    filters: [{ field: 'Status', op: 'eq', value: 'Active' }],
    sortField: 'Email',
    descending: false,
    limit: 100,
    fields: ['Email', 'Status'],
    createdAt: new Date(Date.now() - 86400_000).toISOString(),
    updatedAt: new Date(Date.now() - 3600_000).toISOString(),
};

function device(id: string, description: string, status: string, current: boolean) {
    return {
        id,
        description,
        status,
        current,
        lastSeenIp: '203.0.113.24',
        lastUsedAt: new Date(Date.now() - 3600_000).toISOString(),
    };
}

/** A run with an action in every state, so the badge tones and the retry button are all rendered. */
function workflowRun() {
    return {
        id: 'r1',
        workflowDefinitionId: 'wf-1',
        workflowName: 'Announce a post',
        contentId: '11111111-1111-1111-1111-111111111111',
        contentType: 'article',
        triggerEvent: 'ContentPublished',
        status: 'PartiallyFailed',
        createdAt: new Date(Date.now() - 3600_000).toISOString(),
        completedAt: new Date().toISOString(),
        actions: [
            { ordinal: 1, actionType: 'Email', status: 'Succeeded', attempts: 1, responseStatus: 202, durationMs: 420, error: null, completedAt: new Date().toISOString(), nextAttemptAt: null },
            { ordinal: 2, actionType: 'Webhook', status: 'Failed', attempts: 3, responseStatus: 503, durationMs: 15_400, error: 'Service Unavailable from hooks.example.com', retryable: false, completedAt: null, nextAttemptAt: null },
            { ordinal: 3, actionType: 'Webhook', status: 'Unknown', attempts: 1, responseStatus: null, durationMs: null, error: 'The request timed out.', completedAt: null, nextAttemptAt: null },
            { ordinal: 4, actionType: 'Email', status: 'Running', attempts: 1, responseStatus: null, durationMs: null, error: null, completedAt: null, nextAttemptAt: null },
            { ordinal: 5, actionType: 'Email', status: 'Skipped', attempts: 0, responseStatus: null, durationMs: null, error: null, completedAt: null, nextAttemptAt: null },
        ],
    };
}

function row(id: string, contentType: string, status: string, title: string, version = 3) {
    return {
        id,
        contentType,
        data: { Title: title },
        status,
        sensitivity: 'Public',
        version,
        createdAt: new Date(Date.now() - 3600_000).toISOString(),
        updatedAt: new Date(Date.now() - 3600_000).toISOString(),
    };
}

/**
 * Serious and critical only. Minor and moderate are reported in the failure message, not failed on.
 *
 * `exclude` is for a frame axe cannot enter, such as the email preview: a sandbox with no scripts,
 * holding HTML the API rendered rather than markup of the console's.
 */
async function scan(page: import('@playwright/test').Page, exclude?: string) {
    // Refuse to audit a page that is still moving, rather than trusting every caller to remember.
    // The first check fails a scan run outside the reduced-motion context below, which is how a case
    // copied into another file would lose it. The second covers the frame between an animation
    // starting and its 0.01ms duration elapsing, and anything driven from script rather than CSS.
    expect(
        await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
        'scan() ran without reducedMotion: reduce, so it would read colours mid-animation'
    ).toBe(true);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));

    const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
    const results = await (exclude ? builder.exclude(exclude) : builder).analyze();

    const blocking = results.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical'
    );

    const describe = (v: (typeof results.violations)[number]) =>
        `${v.impact} ${v.id}: ${v.help} (${v.nodes.length} node${v.nodes.length === 1 ? '' : 's'})` +
        `\n      first: ${v.nodes[0]?.html?.slice(0, 160) ?? '?'}`;

    expect(
        blocking.map(describe).join('\n    '),
        `serious or critical accessibility violations.\n  Also present, not failed on: ` +
            (results.violations
                .filter((v) => v.impact !== 'serious' && v.impact !== 'critical')
                .map((v) => `${v.impact} ${v.id}`)
                .join(', ') || 'none')
    ).toBe('');
}

/**
 * Every scan in this file runs in a reduced-motion context, so the audit sees the resting page.
 *
 * axe reads the colour an element actually composites to. A Radix dialog or a button coming back
 * from disabled is mid-animation for the first hundred or so milliseconds, drawn at partial opacity
 * over whatever is behind it, and a scan that lands there reports contrast failures the settled page
 * does not have. That is the worst kind of gate: red often enough to be switched off. It cost a
 * two-in-three failure rate on the entry form picker, on chromium and on Mobile Chrome.
 *
 * `globals.css` honours `prefers-reduced-motion` by cutting animations to 0.01ms rather than to
 * none, so enter and exit still complete and dialogs still unmount. The resting state is the state
 * worth auditing anyway, and putting this here rather than in one test covers every animated thing
 * added to these routes later. scan() checks the setting is in effect, so it cannot be lost quietly. It stays out of `playwright.config.ts` on purpose: the other specs
 * test behaviour, not composited colour, and they should keep running the animations a person sees.
 */
test.use({ reducedMotion: 'reduce' });

/** A 1x1 transparent PNG, for the screens that need a real image rather than a name. */
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
);

test.describe('accessibility', () => {
    test('the sign-in page', async ({ page }) => {
        await stubShell(page);
        await page.goto('/login');
        await expect(page.getByLabel('Username')).toBeVisible();
        await scan(page);
    });

    test('the sign-in page with a registered method tab open', async ({ page }) => {
        // Signed out, with the contract version on the first response, as on a real sign-in page.
        await page.addInitScript(() => window.localStorage.clear());
        await unauthed(page);
        await stubShell(page);
        await page.route('**/api/auth/methods', (r) => r.fulfill({ json: { methods: ['password', 'dev-qr'] } }));
        await page.route('**/api/dev-fixture/qr/create', (r) =>
            r.fulfill({
                json: {
                    qrPayload: 'request:r1',
                    matchNumber: '482913',
                    secret: 'browser-secret-xyz',
                    requestId: 'r1',
                    expiresInSeconds: 120,
                    intervalSeconds: 5,
                },
            }),
        );
        await page.route('**/api/dev-fixture/qr/poll', (r) => r.fulfill({ json: { status: 'pending' } }));
        await page.goto('/login');
        await page.getByRole('tab', { name: 'Phone' }).click();
        await expect(page.getByRole('img', { name: /QR code/i })).toBeVisible();
        await scan(page);
    });

    /**
     * Rows, not an empty page.
     *
     * This stubbed EMPTY_PAGE, so the table body never rendered and the gate had never once seen a
     * status badge. It was missing a real failure: the badge tones built their background from an
     * alpha wash and took their text colour from `--warning-foreground`, which is white, so a
     * warning badge was white on a 10% wash of white. Every status the table can show is here, plus
     * a row of a type that is not publicly deliverable, so the Private pill is scanned too.
     *
     * Every status means every one in the vocabulary, not only the four the enum has. Draft and
     * Archived share a ground and differ in ink, so both greys are rows rather than one.
     */
    test('the content list, with a row of every status', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [
            SCHEMA,
            { id: 's2', name: 'member', displayName: 'Member', fields: [], isPubliclyDeliverable: false },
        ]);
        await page.route('**/api/contents**', (r) =>
            r.fulfill({
                json: pageOf([
                    // Titles deliberately share no word with a badge label, so an assertion on a
                    // pill cannot be satisfied by an entry title instead.
                    row('c1', 'article', 'Draft', 'Spring roast notes'),
                    row('c2', 'article', 'Published', 'Roast curve reference'),
                    row('c3', 'article', 'Archived', 'Old landing copy'),
                    // Private sits beside the status rather than replacing it, so both pills scan.
                    row('c4', 'member', 'Published', 'Member, A. Reyes'),
                    // A status this admin does not know. statusMeta renders the raw value in the
                    // muted tone rather than inventing one, and that path needs contrast too.
                    row('c5', 'article', 'Posted', 'Journal entry JE-2044'),
                    // Scheduled uses the accent tint, which is a pair no other badge on this page
                    // uses, so leaving it out would mean the one new colour is the one never scanned.
                    row('c6', 'article', 'Scheduled', 'Autumn blend announcement'),
                    // In review is in the vocabulary ahead of the API, so no real server sends it
                    // yet. It is the only warning pair on this page now that Draft is grey, and a
                    // state nothing renders is a state nothing scans.
                    row('c7', 'article', 'InReview', 'Single-origin tasting piece'),
                ]),
            })
        );

        await page.goto('/content');
        await expect(page.getByRole('heading', { name: 'Entries', exact: true })).toBeVisible({ timeout: 15000 });
        // The badges are the point of this case, so fail loudly if the table did not render them
        // rather than scanning an empty page and calling it a pass.
        //
        // Scoped to the table. The filter bar above it has buttons reading Draft, Published,
        // Scheduled and Archived, so an unscoped exact-text match now finds two elements and a
        // strict-mode violation reads as a broken selector rather than as what it is.
        const rows = page.getByRole('table');
        await expect(rows.getByText('Private', { exact: true })).toBeVisible();
        await expect(rows.getByText('Draft', { exact: true })).toBeVisible();
        await expect(rows.getByText('Scheduled', { exact: true })).toBeVisible();
        await expect(rows.getByText('Posted', { exact: true })).toBeVisible();
        // The label, not the wire value: the vocabulary spells this one differently on purpose.
        await expect(rows.getByText('In review', { exact: true })).toBeVisible();

        // And the controls themselves, which this case now covers: an empty filter bar would let
        // the scan pass without ever looking at the search box or the segmented control.
        await expect(page.getByLabel('Search entries')).toBeVisible();
        await expect(page.getByRole('group', { name: 'Filter by status' })).toBeVisible();

        await scan(page);
    });

    test('the content list, empty', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SCHEMA]);
        await page.route('**/api/contents**', (r) => r.fulfill({ json: EMPTY_PAGE }));

        await page.goto('/content');
        await expect(page.getByRole('heading', { name: 'Entries', exact: true })).toBeVisible({ timeout: 15000 });
        await scan(page);
    });

    test('the storage screen, with S3 chosen and a failed test shown', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await page.route(/\/api\/settings\/storage\/test$/, (r) =>
            r.fulfill({
                json: { ok: false, step: 'put', errorCode: 'NoSuchBucket', message: 'The specified bucket does not exist.' },
            })
        );
        await page.route(/\/api\/settings\/storage$/, (r) =>
            r.fulfill({
                json: {
                    provider: 's3',
                    activeProvider: 's3',
                    readOnly: false,
                    environmentKeys: [],
                    availableProviders: ['postgres', 's3'],
                    s3: {
                        bucket: 'media',
                        region: 'eu-west-1',
                        usePublicReadAcl: false,
                        forcePathStyle: true,
                        accessKey: 'AKIAEXAMPLE',
                        secretSet: true,
                    },
                },
            })
        );

        await page.goto('/settings/storage');
        await expect(page.getByRole('heading', { name: 'Storage', exact: true })).toBeVisible({ timeout: 15000 });
        await page.getByRole('button', { name: 'Test connection' }).click();
        await expect(page.getByTestId('storage-test-result')).toContainText('NoSuchBucket');
        await scan(page);
    });

    test('the devices list, with a row of every status', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await page.route('**/api/devices**', (r) =>
            r.fulfill({
                json: pageOf([
                    device('d1', 'Chrome on macOS', 'Trusted', true),
                    device('d2', 'Safari on iPhone', 'Trusted', false),
                    device('d3', 'Firefox on Windows', 'Pending', false),
                    device('d4', 'Edge on Windows', 'Revoked', false),
                ]),
            })
        );

        await page.goto('/settings/devices');
        await expect(page.getByRole('heading', { name: 'Devices', exact: true })).toBeVisible({ timeout: 15000 });

        // Every badge tone this screen can draw, so the scan sees the colours rather than an empty
        // table. The accent pill on the current device is the one no other row uses.
        const rows = page.getByRole('table');
        await expect(rows.getByText('This device', { exact: true })).toBeVisible();
        await expect(rows.getByText('Pending', { exact: true })).toBeVisible();
        await expect(rows.getByText('Revoked', { exact: true }).first()).toBeVisible();
        await scan(page);
    });

    test('export and import, with a bundle chosen and a report shown', async ({ page }) => {
        // A core that has the config routes, which is where this page plans and applies.
        await authed(page, 8);
        await stubShell(page);
        // The page counts entries whose type is in neither the bundle nor the CMS from the full type
        // list. The shell's count stub never ends, so the page would rightly show no count.
        await stubContentTypes(page, [{ name: 'page', displayName: 'Page', fields: [] }]);
        await page.route('**/api/config/plan', (r) =>
            r.fulfill({
                json: {
                    applied: false,
                    errors: [],
                    refusals: [],
                    sections: [
                        {
                            section: 'contentTypes',
                            changes: [
                                { key: 'article', kind: 'create', summary: 'create the type', details: [] },
                                { key: 'member', kind: 'create', summary: 'create the type', details: [] },
                                { key: 'page', kind: 'change', summary: 'change the type', details: [] },
                            ],
                            errors: [],
                            refusals: [],
                            conflicts: [],
                        },
                        {
                            section: 'contents',
                            changes: [{ key: '#0', kind: 'create', summary: "create a 'ghost' entry", details: [] }],
                            errors: ["'#1': that entry is not valid"],
                            refusals: [],
                            conflicts: [],
                        },
                    ],
                },
            })
        );

        await page.goto('/settings/portability');
        await expect(page.getByRole('heading', { name: 'Export and import' })).toBeVisible({ timeout: 15000 });

        await page.getByLabel('Choose a bundle file').setInputFiles({
            name: 'bundle.json',
            mimeType: 'application/json',
            buffer: Buffer.from(
                JSON.stringify({
                    contentTypes: [{ name: 'article' }],
                    contents: Array.from({ length: 3 }, () => ({ contentType: 'ghost', data: {}, status: 'Draft' })),
                })
            ),
        });
        await page.getByRole('button', { name: 'Preview' }).click();

        // The warning and the error lines are the two things on this page in a tone of their own,
        // and they are the reason the report exists, so scanning without them would miss the
        // contrast pairs that matter.
        await expect(page.getByText('nothing knows which of their fields are public', { exact: false })).toBeVisible();
        await expect(page.getByText("contents: '#1': that entry is not valid")).toBeVisible();
        await scan(page);
    });

    /** The Files list with a public image and a private PDF on it. */
    async function filesScreen(page: Page) {
        await authed(page);
        await stubShell(page);
        const file = (id: string, fileName: string, isPublic: boolean, contentType: string) => ({
            id,
            fileName,
            contentType,
            size: 482_133,
            isPublic,
            publicUrl: null,
            alt: null,
            caption: null,
            uploadedBy: '00000000-0000-0000-0000-000000000001',
            createdAt: new Date(Date.now() - 3600_000).toISOString(),
        });
        await page.route(/\/api\/files(\?|$)/, (r) =>
            r.fulfill({
                json: pageOf([
                    file('f1', 'spring-roast-cover.jpg', true, 'image/jpeg'),
                    file('f2', 'guild-bylaws-2026.pdf', false, 'application/pdf'),
                ]),
            })
        );

        await page.goto('/files');
        await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeVisible({ timeout: 15000 });
    }

    test('the files screen, with a public and a private file and the upload dialog open', async ({ page }) => {
        await filesScreen(page);

        // Both visibility pills and the row actions, so the scan sees each tone and every button.
        const rows = page.getByRole('table');
        await expect(rows.getByText('Public', { exact: true })).toBeVisible();
        await expect(rows.getByText('Private', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Copy link to spring-roast-cover.jpg' })).toBeVisible();
        await scan(page);

        await page.getByRole('button', { name: 'Upload file' }).click();
        await expect(page.getByLabel('Choose a file')).toBeVisible();
        await page.getByLabel('Choose a file').setInputFiles({
            name: 'notes.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('not an image'),
        });
        // The refusal is the one piece of text in the destructive tone in the dialog.
        await expect(page.getByRole('alert')).toBeVisible();
        await scan(page);
    });

    test('the upload preview and the progress tray', async ({ page }) => {
        await filesScreen(page);

        await page.getByRole('button', { name: 'Upload file' }).click();
        await page.getByLabel('Choose a file').setInputFiles({
            name: 'cover.png',
            mimeType: 'image/png',
            buffer: PNG,
        });
        await expect(page.getByRole('img', { name: 'Preview of cover.png' })).toBeVisible();
        await scan(page);

        // One upload in flight that never answers, so the tray holds a progress row.
        await page.route(/\/api\/files$/, async (route) => {
            if (route.request().method() !== 'POST') return route.fallback();
            await new Promise(() => {});
        });
        await page.getByRole('button', { name: 'Upload', exact: true }).click();
        await expect(page.getByRole('region', { name: 'Uploads' })).toBeVisible();
        // The toast the upload raises is sonner's, it fades out on its own, and a scan that lands
        // mid-fade reports the contrast of a half-transparent element. Wait it out.
        await expect(page.getByText('Uploading cover.png')).toBeHidden({ timeout: 15000 });
        await scan(page);
    });

    test('the image viewer, over the list', async ({ page }) => {
        await filesScreen(page);
        await page.route(/\/api\/public\/files\/[^/?]+(\?.*)?$/, (route) =>
            route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
        );

        await page.getByRole('button', { name: 'View spring-roast-cover.jpg' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await scan(page);
    });

    test('the content types list', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SCHEMA]);

        await page.goto('/schemas');
        await expect(page.getByRole('link', { name: /^Article/ })).toBeVisible({ timeout: 15000 });
        await scan(page);
    });

    test('the content type builder, with two field rows and a Sensitive one open for editing', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SCHEMA]);

        await page.goto('/schemas/new');
        for (const name of ['Headline', 'Salary']) {
            await page.getByRole('button', { name: 'Add field' }).first().click();
            const form = page.getByRole('group', { name: 'New field' });
            await form.getByLabel('Display name').fill(name);
            await form.getByRole('button', { name: 'Add field' }).click();
        }
        // Not Public, so the scan sees the row's mask summary and, reopened, the Mask picker and the
        // roles input, which render only for a field that is not Public.
        await page.getByRole('button', { name: 'Edit Salary' }).click();
        const salary = page.getByRole('group', { name: 'Edit Salary' });
        await salary.getByLabel('Sensitivity').click();
        await page.getByRole('option', { name: /Sensitive/ }).click();
        await salary.getByRole('button', { name: 'Save field' }).click();
        await expect(salary).toHaveCount(0);
        await page.getByRole('button', { name: 'Edit Salary' }).click();
        // By text, not by label, so a lost label is the scan's finding rather than this wait's.
        await expect(salary.getByText('Mask', { exact: true })).toBeVisible();
        await expect(salary.getByText('Visible to roles', { exact: true })).toBeVisible();
        await scan(page);
    });

    test('the workflow runs screen, with a run open and every badge tone on screen', async ({ page }) => {
        await authed(page);
        await stubShell(page);

        const detail = workflowRun();
        await page.route(/\/api\/workflow-runs(\?|$)/, (r) =>
            r.fulfill({
                json: pageOf([
                    detail,
                    { ...detail, id: 'r2', workflowName: 'Tidy the index', status: 'Succeeded' },
                    { ...detail, id: 'r3', workflowName: 'Push to the CDN', status: 'Failed' },
                    { ...detail, id: 'r4', workflowName: 'Notify the desk', status: 'Running' },
                    { ...detail, id: 'r5', workflowName: 'Archive the draft', status: 'Pending' },
                ]),
            })
        );
        await page.route(/\/api\/workflow-runs\/[^/]+$/, (r) => r.fulfill({ json: detail }));

        await page.goto('/workflow-runs');
        await expect(page.getByRole('heading', { name: 'Workflow runs' })).toBeVisible({ timeout: 15000 });

        // Opened, so the scan sees the action list, the error block and the retry button rather than
        // an empty panel. Every badge tone this screen can draw is on the page at once.
        await page.getByRole('button', { name: /Announce a post/ }).click();
        await expect(page.getByRole('button', { name: /Retry action 2/ })).toBeVisible();
        await expect(page.getByRole('list', { name: 'Actions' }).getByText('Permanent', { exact: true })).toBeVisible();
        await scan(page);

        // The question a permanent failure asks before it retries.
        await page.getByRole('button', { name: /Retry action 2/ }).click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
        await scan(page);
    });

    test('the workflow runs screen, with a waiting run open', async ({ page }) => {
        await authed(page);
        await stubShell(page);

        const waiting = parkedRun({ id: 'run-waiting' });
        await page.route(/\/api\/workflow-runs(\?|$)/, (r) =>
            r.fulfill({ json: { ...pageOf([waiting]), statusCounts: countsWith({ Parked: 1 }) } })
        );
        await page.route(/\/api\/workflow-runs\/[^/]+$/, (r) => r.fulfill({ json: waiting }));

        await page.goto('/workflow-runs');
        await expect(page.getByRole('heading', { name: 'Workflow runs' })).toBeVisible({ timeout: 15000 });

        // Opened, so the scan sees the accent Waiting badge (the run's and the step's), the wait
        // facts, the note and Cancel run, and the Waiting chip with its count.
        await page.getByRole('button', { name: /Approve the claim/ }).click();
        await expect(page.getByRole('list', { name: 'Actions' }).getByRole('listitem')).toHaveCount(3);
        await expect(page.getByRole('button', { name: 'Cancel run' })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Waiting, 1 run$/ })).toBeVisible();
        await scan(page);
    });

    test('the workflow builder, with a Request action open and the library beside it', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SCHEMA]);
        await page.route('**/api/workflows/actions', (r) =>
            r.fulfill({
                json: [
                    {
                        type: 'Request',
                        description: 'Send a configured request through a configured connector',
                        requiredParameters: ['Request'],
                        exampleConfiguration: '{"Type":"Request","Parameters":{"Request":"ping"}}',
                        group: 'Delivery',
                    },
                    { type: 'Email', description: 'Send an email', requiredParameters: ['To'], exampleConfiguration: '{}', group: 'Comms' },
                ],
            })
        );
        await page.route('**/api/workflows/variables**', (r) =>
            r.fulfill({ json: { systemVariables: [], dataFields: [] } })
        );
        await page.route(/\/api\/requests(\?|$)/, (r) =>
            r.fulfill({
                json: pageOf([
                    {
                        id: 'r1', name: 'Ping', slug: 'ping', connectorSlug: 'slack', method: 'POST',
                        pathTemplate: '/hooks/abc', headerTemplates: { 'X-Trace': '{{id}}' }, bodyTemplate: '{}',
                        bodyContentType: 'application/json', querySlug: null, success: 'TwoHundredRange',
                        successJsonPath: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                    },
                ]),
            })
        );

        await page.goto('/workflows/new');
        await page.getByRole('button', { name: 'Add Request' }).click();
        await page.getByRole('combobox', { name: 'Request', exact: true }).click();
        await page.getByRole('option', { name: 'Ping (ping)' }).click();
        await expect(page.getByLabel('What this request sends')).toBeVisible();
        await scan(page);
    });

    test('the email template editor, with placeholders offered and a preview rendered', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SCHEMA]);
        const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
        await page.route(new RegExp(`/api/contents/${id}$`), (r) =>
            r.fulfill({
                json: {
                    id, contentType: 'email-template', status: 'Draft', sensitivity: 'Public', version: 1,
                    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
                    data: { Name: 'Welcome', Slug: 'welcome', Subject: 'Hello', Body: 'Thanks for writing.' },
                },
            })
        );
        await page.route(/\/api\/contents(\?|$)/, (r) =>
            r.fulfill({ json: pageOf([{ id: 'a1', contentType: 'article', status: 'Published', data: { Title: 'Spring menu' } }]) })
        );
        await page.route('**/api/workflows/variables**', (r) =>
            r.fulfill({ json: { systemVariables: [], dataFields: [{ name: '{{data.Title}}', description: 'Title', example: '', type: 'string' }] } })
        );
        await page.route(new RegExp(`/api/email-templates/${id}/preview$`), (r) =>
            r.fulfill({
                json: {
                    subject: 'Hello', html: '<!DOCTYPE html><html><body><p>Thanks for writing.</p></body></html>',
                    status: 'Draft', sendable: false, problem: 'The template is Draft. Only a published template is sent.',
                    warnings: [{ field: 'Body', message: 'A placeholder is sent as written.' }], notes: [],
                },
            })
        );

        await page.goto(`/email-templates/${id}`);
        await page.getByRole('combobox', { name: 'Sent for entries of type' }).click();
        await page.getByRole('option', { name: 'Article' }).click();
        await page.getByRole('combobox', { name: 'Against the entry' }).click();
        await page.getByRole('option', { name: 'Spring menu' }).click();
        await page.getByRole('button', { name: 'Preview' }).click();
        await expect(page.getByTitle('Email preview')).toBeVisible();
        await scan(page, 'iframe[title="Email preview"]');
    });

    test('the image fields: an upload dialog, the picker over Files, and an inline image', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [
            {
                id: 's9',
                name: 'story',
                displayName: 'Story',
                fields: [
                    { name: 'Title', displayName: 'Title', type: 'string', isRequired: true },
                    { name: 'Cover', displayName: 'Cover', type: 'file', editor: 'image', isRequired: false },
                    { name: 'Badge', displayName: 'Badge', type: 'inlineimage', isRequired: false },
                ],
            },
        ]);
        await page.route(/\/api\/files(\?|$)/, (r) =>
            r.fulfill({
                json: pageOf(
                    [
                        { id: 'f1', fileName: 'jetty.png', contentType: 'image/png', size: 68, isPublic: true, publicUrl: null, alt: 'A jetty', caption: null, uploadedBy: 'u', createdAt: new Date().toISOString() },
                    ],
                    20
                ),
            })
        );
        await page.route(/\/api\/public\/files\/.*/, (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));

        await page.goto('/content/new?type=story');
        await expect(page.locator('#Title')).toBeVisible({ timeout: 15000 });
        await page.locator('#Badge').setInputFiles({ name: 'star.png', mimeType: 'image/png', buffer: PNG });
        await expect(page.getByLabel('Alt text', { exact: true })).toBeVisible();
        // The size meter is in this scan: it is drawn once an image is stored.
        await expect(page.getByRole('meter', { name: 'Inline image size' })).toBeVisible();
        await scan(page);

        await page.getByRole('button', { name: 'Upload an image for Cover' }).click();
        await page.getByRole('dialog').getByLabel('Choose a file').setInputFiles({ name: 'harbour.png', mimeType: 'image/png', buffer: PNG });
        await expect(page.getByRole('dialog').getByLabel('Alt text')).toBeVisible();
        await scan(page);
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

        await page.getByRole('button', { name: 'Choose image for Cover' }).click();
        await expect(page.getByRole('dialog').getByRole('button', { name: /A jetty/ })).toBeVisible();
        await scan(page);
    });

    test('the queries screen, with the builder open and a preview rendered', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [SUBSCRIBER]);
        await page.route(/\/api\/queries(\?|$)/, (r) => r.fulfill({ json: pageOf([SAVED_QUERY]) }));
        await page.route('**/api/queries/active-subscribers', (r) => r.fulfill({ json: SAVED_QUERY }));
        await page.route('**/api/queries/active-subscribers/preview', (r) =>
            r.fulfill({
                json: {
                    ok: true,
                    count: 2,
                    rows: [
                        { Email: 'ana@example.com', Status: 'Active' },
                        { Email: 'ben@example.com', Status: 'Active' },
                    ],
                },
            })
        );

        await page.goto('/queries');
        await expect(page.getByRole('heading', { name: 'Queries' })).toBeVisible({ timeout: 15000 });

        // The builder is where the controls are: three kinds of select, a checkbox group, a switch
        // and a radio inside a table cell. Scanning the list alone would miss all of them.
        await page.getByLabel('Open Active subscribers').check();
        await expect(page.getByLabel('Content type')).toBeVisible();

        // Pinned by name rather than left to the scan. axe accepts a placeholder as an accessible
        // name, so a filter row whose controls lost their aria-labels would still pass it, named
        // after the placeholder text that vanishes the moment somebody types.
        await expect(page.getByLabel('Field for filter 1')).toBeVisible();
        await expect(page.getByLabel('Operator for filter 1')).toBeVisible();
        await expect(page.getByLabel('Value for filter 1')).toBeVisible();
        await expect(page.getByLabel('Remove filter 1')).toBeVisible();

        // The other two controls that carry a placeholder, and the same trap for the same reason.
        // Both survived a mutation that cut their label link, because axe then named them after the
        // placeholder. Their labels are what a screen reader has to read once a value is typed.
        await expect(page.getByLabel('Name')).toBeVisible();
        await expect(page.getByLabel('Slug')).toBeVisible();

        // The screen's headline claim, and until now nothing checked it. SUBSCRIBER carries a
        // Sensitive Salary field, and the builder must not offer it anywhere: not as a projection
        // checkbox, and not in the filter-field or sort-by selects, since filtering or sorting on a
        // field the rows cannot show reads it without printing it. projectableFields is tested on
        // its own; this is the line that connects it to the form.
        await expect(page.getByRole('checkbox', { name: /Salary/ })).toHaveCount(0);
        await expect(page.locator('option', { hasText: 'Salary' })).toHaveCount(0);
        // Paired with the negatives so they cannot pass on a form that rendered no fields at all.
        await expect(page.getByRole('checkbox', { name: /Email/ })).toHaveCount(1);
        await expect(page.locator('option', { hasText: 'Email' })).toHaveCount(2);

        await page.getByRole('button', { name: 'Preview' }).click();
        await expect(page.getByRole('cell', { name: 'ana@example.com' })).toBeVisible();

        // The Run again button comes back from disabled when the rows land, and Button transitions
        // opacity, so mid-transition axe measures 4.09:1 against the card. scan() waits that out.
        await scan(page);
    });

    test('the entry form, which is the page an editor spends the most time in', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        // With a reference field on it, because the picker that field renders is a dialog over a
        // list and is the newest thing on this page that a keyboard has to get through.
        await stubContentTypes(page, [
            {
                ...SCHEMA,
                fields: [
                    ...SCHEMA.fields,
                    {
                        name: 'Author',
                        displayName: 'Author',
                        type: 'reference',
                        referenceType: 'article',
                        isRequired: false,
                    },
                    // And a markdown field, whose composer has a tab list, a toolbar and a preview
                    // that puts rendered markup into the form.
                    { name: 'Body', displayName: 'Body', type: 'markdown', isRequired: false },
                ],
            },
        ]);
        await page.route('**/api/contents**', (r) =>
            r.fulfill({
                json: pageOf([
                    {
                        id: '11111111-1111-4111-8111-111111111111',
                        contentType: 'article',
                        data: { Title: 'An earlier article' },
                        status: 'Published',
                        sensitivity: 'Public',
                        version: 1,
                        createdAt: '2026-09-01T00:00:00Z',
                        updatedAt: '2026-09-01T00:00:00Z',
                    },
                ]),
            })
        );

        await page.goto('/content/new?type=article');
        // The form only appears once the schema resolves.
        await expect(page.locator('#Title')).toBeVisible({ timeout: 15000 });
        await scan(page);

        // And again with the picker open, since a dialog's own markup is not on the page until it is.
        await page.locator('#Author').click();
        await expect(page.getByRole('option', { name: /An earlier article/ })).toBeVisible();
        await scan(page);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('option', { name: /An earlier article/ })).toHaveCount(0);

        // And with the markdown preview showing, since its rendered markup is not on the page until then.
        await page.locator('#Body').fill(
            '# Spring roast\n\nSome **bold** text, a [link](https://example.com) and `code`.\n\n- one\n- two\n\n```\nconst x = 1;\n```\n'
        );
        await page.getByRole('tab', { name: 'Preview' }).click();
        await expect(
            page.getByRole('tabpanel', { name: 'Preview' }).getByRole('heading', { name: 'Spring roast' })
        ).toBeVisible();
        await scan(page);
    });

    test('the theme screen and the style recipes screen, with tokens, a tone and a recipe filled in', async ({ page }) => {
        const id = '3e8b1d2c-5f4a-4b6c-9d7e-1a2b3c4d5e6f';
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [
            {
                id: 'ct-site',
                name: 'site',
                displayName: 'Site',
                isSingleton: true,
                fields: ['Name', 'Colors', 'Fonts', 'Radii', 'Layout', 'Variants', 'OptionColors', 'Tokens', 'Tones', 'StyleRecipes'].map(
                    (name) => ({ name, displayName: name, type: name === 'Name' ? 'string' : 'json', isRequired: name === 'Name' })
                ),
            },
        ]);
        const entry = {
            id,
            contentType: 'site',
            data: {
                Name: 'barakocms.com',
                Colors: { pageBg: '#FFFFFF', ink: '#101223', accent: '#1D3A8A', accentInk: '#FFFFFF' },
                Tokens: { 'cms-ink': '#1D3A8A', 'cms-bg': '#E8EEFD', gutter: '24px', serif: "'Zilla Slab', Georgia, serif" },
                Tones: { cms: { ink: 'cms-ink', bg: 'cms-bg', edge: '#B9C8F5' } },
                StyleRecipes: {
                    card: { class: 'lift', style: { padding: '22px 24px', border: '1px solid {colors.hairline}', 'border-radius': '16px' } },
                },
            },
            status: 'Published',
            sensitivity: 'Public',
            version: 2,
            createdAt: '2026-09-01T00:00:00Z',
            updatedAt: '2026-09-01T00:00:00Z',
        };
        await page.route(/\/api\/contents(\?|$)/, (r) => r.fulfill({ json: pageOf([entry]) }));
        await page.route(`**/api/contents/${id}`, (r) => r.fulfill({ json: entry }));

        await page.goto('/site/theme');
        await expect(page.getByTestId('tone-chip')).toBeVisible({ timeout: 15000 });
        await scan(page);

        await page.goto('/site/recipes');
        await expect(page.getByTestId('recipe-preview')).toBeVisible({ timeout: 15000 });
        await scan(page);
    });

    test('the menu editor, with a submenu open', async ({ page }) => {
        const id = '5f1d7c2a-3b4e-4a6f-8c9d-0e1f2a3b4c5d';
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, [
            {
                id: 'ct-menu',
                name: 'menu',
                displayName: 'Menu',
                fields: [
                    { name: 'Name', displayName: 'Name', type: 'string', isRequired: true },
                    { name: 'Items', displayName: 'Items', type: 'json', isRequired: false },
                ],
            },
        ]);
        await page.route(`**/api/contents/${id}`, (r) =>
            r.fulfill({
                json: {
                    id,
                    contentType: 'menu',
                    data: {
                        Name: 'Main',
                        Items: [
                            { Label: 'Blog', Url: '/blog', OpenInNewTab: false },
                            { Label: 'Docs', Url: '/docs', Children: [{ Label: 'Guide', Url: '/docs/guide' }] },
                        ],
                    },
                    status: 'Published',
                    sensitivity: 'Public',
                    version: 1,
                    createdAt: '2026-09-01T00:00:00Z',
                    updatedAt: '2026-09-01T00:00:00Z',
                },
            })
        );
        await page.route(`**/api/contents/${id}/history**`, (r) => r.fulfill({ json: EMPTY_PAGE }));

        await page.goto(`/content/${id}`);
        await expect(page.getByRole('button', { name: 'Move Guide out of Docs' })).toBeVisible({ timeout: 15000 });
        await scan(page);
    });

    test('the sidebar drawer at 900px, open', async ({ page }) => {
        await authed(page);
        await stubShell(page);
        await stubContentTypes(page, []);
        await page.setViewportSize({ width: 900, height: 800 });
        await page.goto('/api-keys');
        await expect(page.getByRole('heading', { name: 'API keys' })).toBeVisible({ timeout: 15000 });

        await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
        await expect(page.getByRole('dialog').getByRole('link', { name: 'Overview' })).toBeVisible();
        await scan(page);
    });
});
