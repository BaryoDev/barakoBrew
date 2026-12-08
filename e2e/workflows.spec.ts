import { expect, test } from '@playwright/test';
import { authed, pageOf, stubContentTypes, stubShell } from './helpers';

/**
 * Creating the workflow barakoPress asks a site owner for: Published on the post type, one Webhook
 * with a Url and a Secret. The unit tests cover the form; this covers the wiring to the API and that
 * the saved workflow says a Secret is set without ever showing one.
 */

const WEBHOOK_META = {
    type: 'Webhook',
    description: 'Send HTTP POST requests to external webhooks, signed when a Secret is set',
    requiredParameters: ['Url'],
    exampleConfiguration:
        '{"Type":"Webhook","Parameters":{"Url":"https://example.com/webhook","Secret":"a shared secret, optional"}}',
};

// What the API returns for a saved webhook workflow: the Secret removed, secretSet in its place.
const SAVED = {
    id: 'wf-press',
    name: 'Invalidate the site cache',
    triggerContentType: 'post',
    triggerEvent: 'Published',
    conditions: {},
    actions: [{ type: 'Webhook', parameters: { Url: 'https://site.example/api/revalidate' }, secretSet: true }],
};

test('a Published webhook workflow with a Secret can be created, and the Secret is not shown after', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) => r.fulfill({ json: [WEBHOOK_META] }));
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );

    let created: unknown = null;
    await page.route(/\/api\/workflows(\?|$)/, (r) => {
        if (r.request().method() === 'POST') {
            created = r.request().postDataJSON();
            return r.fulfill({ json: SAVED });
        }
        return r.fulfill({ json: pageOf(created ? [SAVED] : []) });
    });

    await page.goto('/workflows/new');
    await page.getByLabel('Name').fill('Invalidate the site cache');

    await page.getByRole('combobox', { name: /When an entry of type/ }).click();
    await page.getByRole('option', { name: 'Post' }).click();
    await page.getByRole('combobox', { name: /is$/ }).click();
    await page.getByRole('option', { name: 'Published' }).click();

    await page.getByRole('combobox', { name: 'Add an action' }).click();
    await page.getByRole('option', { name: 'Webhook' }).click();
    await page.getByLabel(/^Url/).fill('https://site.example/api/revalidate');
    const secret = page.getByLabel(/^Secret/);
    await expect(secret).toHaveAttribute('type', 'password');
    await secret.fill('shared-s3cret');

    await page.getByRole('button', { name: 'Create workflow' }).click();
    await expect(page).toHaveURL(/\/workflows$/);

    expect(created).toEqual({
        name: 'Invalidate the site cache',
        triggerContentType: 'post',
        triggerEvent: 'Published',
        conditions: {},
        actions: [
            { type: 'Webhook', parameters: { Url: 'https://site.example/api/revalidate', Secret: 'shared-s3cret' } },
        ],
    });

    await page.goto('/workflows/wf-press');
    await expect(page.getByText('Secret: set, not shown')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('https://site.example/api/revalidate')).toBeVisible();
    await expect(page.getByText('shared-s3cret')).toHaveCount(0);
});

test('the action picker lists kinds under the group the API reports, ungrouped ones under Other', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) =>
        r.fulfill({
            json: [
                { ...WEBHOOK_META, group: 'Delivery' },
                { type: 'Conditional', description: '', requiredParameters: ['Condition'], exampleConfiguration: '{}', group: 'Flow' },
                { type: 'Email', description: '', requiredParameters: ['To'], exampleConfiguration: '{}', group: 'Comms' },
                { type: 'Custom', description: '', requiredParameters: ['Thing'], exampleConfiguration: '{}', group: null },
            ],
        })
    );
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );

    await page.goto('/workflows/new');
    await page.getByRole('combobox', { name: 'Add an action' }).click();

    const listbox = page.getByRole('listbox');
    await expect(listbox.getByRole('option')).toHaveCount(4);
    await expect(listbox.getByRole('group')).toHaveCount(4);
    for (const [group, kind] of [['Delivery', 'Webhook'], ['Comms', 'Email'], ['Flow', 'Conditional'], ['Other', 'Custom']]) {
        await expect(listbox.getByRole('group', { name: group }).getByRole('option', { name: kind })).toBeVisible();
    }
    await expect(listbox.getByRole('group')).toHaveText(['DeliveryWebhook', 'CommsEmail', 'FlowConditional', 'OtherCustom']);

    await listbox.getByRole('option', { name: 'Custom' }).click();
    await expect(page.getByLabel(/^Thing/)).toBeVisible();
});

// As GET /api/workflows/actions returns RequestAction on barakoCMS 5.0, and GET /api/requests a definition.
const REQUEST_META = {
    type: 'Request',
    description: 'Send a configured request through a configured connector',
    requiredParameters: ['Request'],
    exampleConfiguration: '{"Type":"Request","Parameters":{"Request":"post-to-facebook"}}',
    group: 'Delivery',
};

const FACEBOOK_REQUEST = {
    id: 'r2',
    name: 'Post to Facebook',
    slug: 'post-to-facebook',
    connectorSlug: 'facebook',
    method: 'POST',
    pathTemplate: '/v19.0/{{data.PageId}}/feed',
    headerTemplates: {},
    bodyTemplate: '{"message":"{{data.Title}}"}',
    bodyContentType: 'application/json',
    querySlug: null,
    success: 'TwoHundredRange',
    successJsonPath: null,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
};

test('a Request action is created by picking a configured request, not by typing its slug', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) => r.fulfill({ json: [REQUEST_META] }));
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );
    await page.route(/\/api\/requests(\?|$)/, (r) => r.fulfill({ json: pageOf([FACEBOOK_REQUEST]) }));

    let created: unknown = null;
    await page.route(/\/api\/workflows(\?|$)/, (r) => {
        if (r.request().method() === 'POST') {
            created = r.request().postDataJSON();
            return r.fulfill({ json: { ...(created as object), id: 'wf-share' } });
        }
        return r.fulfill({ json: pageOf([]) });
    });

    await page.goto('/workflows/new');
    await page.getByLabel('Name').fill('Share on publish');
    await page.getByRole('combobox', { name: /When an entry of type/ }).click();
    await page.getByRole('option', { name: 'Post' }).click();

    await page.getByRole('button', { name: 'Add Request' }).click();
    await page.getByRole('combobox', { name: 'Request', exact: true }).click();
    await page.getByRole('option', { name: 'Post to Facebook (post-to-facebook)' }).click();
    const sends = page.getByLabel('What this request sends');
    await expect(sends).toContainText('POST');
    await expect(sends).toContainText('/v19.0/{{data.PageId}}/feed');

    await page.getByRole('button', { name: 'Create workflow' }).click();
    await expect(page).toHaveURL(/\/workflows$/);

    expect(created).toEqual({
        name: 'Share on publish',
        triggerContentType: 'post',
        triggerEvent: 'Created',
        conditions: {},
        actions: [{ type: 'Request', parameters: { Request: 'post-to-facebook' } }],
    });
});

test('switching a workflow off writes enabled false to the API', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    await page.route('**/api/workflow-runs**', (r) => r.fulfill({ json: pageOf([]) }));

    let workflow = { ...SAVED, enabled: true };
    let written: unknown = null;
    await page.route(/\/api\/workflows\/wf-press\/enabled$/, (r) => {
        written = r.request().postDataJSON();
        workflow = { ...workflow, enabled: (written as { enabled: boolean }).enabled };
        return r.fulfill({ json: workflow });
    });
    await page.route(/\/api\/workflows(\?|$)/, (r) => r.fulfill({ json: pageOf([workflow]) }));

    await page.goto('/workflows');
    const toggle = page.getByRole('switch', { name: 'Invalidate the site cache is on' });
    await expect(toggle).toBeChecked({ timeout: 15000 });
    await toggle.click();

    await expect.poll(() => written).toEqual({ enabled: false });
    await expect(toggle).not.toBeChecked();
});

test('the workflows page is a list and a pane, and a recent run opens in Workflow runs', async ({ page }) => {
    await authed(page);
    await stubShell(page);
    const run = {
        id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
        workflowDefinitionId: 'wf-press',
        workflowName: SAVED.name,
        contentId: '11111111-1111-1111-1111-111111111111',
        contentType: 'post',
        triggerEvent: 'Published',
        status: 'PartiallyFailed',
        createdAt: '2026-10-19T10:00:00Z',
        completedAt: null,
        actions: [{ ordinal: 1, actionType: 'Webhook', status: 'Succeeded', attempts: 1 }],
    };
    await page.route(/\/api\/workflows(\?|$)/, (r) => r.fulfill({ json: pageOf([{ ...SAVED, enabled: true }]) }));
    await page.route('**/api/workflows/health**', (r) =>
        r.fulfill({
            json: {
                ...pageOf([
                    { workflowId: 'wf-press', name: SAVED.name, enabled: true, lastOutcomes: [], successRate: 1, finishedRuns: 1, averageActionDurationMs: 108 },
                ]),
                windowDays: 30,
            },
        }),
    );
    await page.route(/\/api\/workflow-runs\/3f2504e0-4f89-11d3-9a0c-0305e82c3301$/, (r) => r.fulfill({ json: run }));
    await page.route(/\/api\/workflow-runs(\?|$)/, (r) => r.fulfill({ json: pageOf([run]) }));

    await page.goto('/workflows');

    await expect(page.getByRole('heading', { name: SAVED.name })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(page.getByText('Runs here')).toBeVisible();
    await expect(page.getByText('Avg. action')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run now' })).toBeVisible();

    await page.getByRole('list', { name: 'Recent runs' }).getByRole('button').click();

    await expect(page).toHaveURL(/\/workflow-runs\?run=3f2504e0-4f89-11d3-9a0c-0305e82c3301$/);
    await expect(page.getByRole('heading', { name: SAVED.name })).toBeVisible({ timeout: 15000 });
});

// Two kinds a billing module registers: one keeps a reference, the other undoes it.
const BILLING_META = {
    type: 'PostInvoice',
    description: 'Post an invoice',
    requiredParameters: ['Customer'],
    exampleConfiguration: '{"Type":"PostInvoice","Parameters":{"Customer":"acme"}}',
};
const VOID_META = {
    type: 'VoidInvoice',
    description: 'Void an invoice',
    requiredParameters: ['InvoiceId'],
    exampleConfiguration: '{"Type":"VoidInvoice","Parameters":{"InvoiceId":"INV-1"}}',
};
const NOTIFY_META = {
    type: 'Notify',
    description: 'Tell the team',
    requiredParameters: ['Message'],
    exampleConfiguration: '{"Type":"Notify","Parameters":{"Message":"Done"}}',
};

test('a two step chain keeps an output, reads it in the next step, saves one undo, and reads back the same', async ({ page }) => {
    await authed(page, 8);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) =>
        r.fulfill({ json: [BILLING_META, VOID_META, NOTIFY_META] })
    );
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );
    await page.route('**/api/workflow-runs**', (r) => r.fulfill({ json: pageOf([]) }));

    // The API answers a save with what it stored, and the list with the same.
    let stored: Record<string, unknown> | null = null;
    let created: unknown = null;
    await page.route(/\/api\/workflows(\?|$)/, (r) => {
        if (r.request().method() === 'POST') {
            created = r.request().postDataJSON();
            stored = { ...(created as object), id: 'wf-chain', enabled: true };
            return r.fulfill({ json: stored });
        }
        return r.fulfill({ json: pageOf(stored ? [stored] : []) });
    });

    await page.goto('/workflows/new');
    await page.getByLabel('Name').fill('Bill and tell');
    await page.getByRole('combobox', { name: /When an entry of type/ }).click();
    await page.getByRole('option', { name: 'Post' }).click();

    // Step 1 keeps a reference and is undone by voiding the invoice it made.
    await page.getByRole('button', { name: 'Add PostInvoice' }).click();
    await page.getByLabel(/^Customer/).fill('acme');
    await page.getByLabel(/Outputs this action keeps/).fill('invoiceId');
    await page.getByRole('button', { name: 'Keep output for action 1' }).click();
    await expect(page.getByRole('list', { name: 'Kept outputs of action 1' })).toContainText('invoiceId');
    await page.getByRole('button', { name: 'Add an undo for action 1' }).click();
    await page.getByRole('combobox', { name: 'Undo action kind for action 1' }).click();
    await page.getByRole('option', { name: 'VoidInvoice' }).click();
    await page.getByRole('combobox', { name: 'Insert an earlier output into InvoiceId in the undo of action 1' }).click();
    await page.getByRole('option', { name: 'Action 1, PostInvoice: {{actions.0.invoiceId}}' }).click();
    await expect(page.getByLabel(/^InvoiceId/)).toHaveValue('{{actions.0.invoiceId}}');

    // Step 2 reads it. The first step has no picker, since nothing runs before it.
    await expect(page.getByRole('combobox', { name: /Insert an earlier output into (Customer|Message)/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add Notify' }).click();
    await page.getByRole('combobox', { name: 'Insert an earlier output into Message in action 2' }).click();
    await page.getByRole('option', { name: 'Action 1, PostInvoice: {{actions.0.invoiceId}}' }).click();
    await expect(page.getByLabel(/^Message/)).toHaveValue('{{actions.0.invoiceId}}');

    await page.getByRole('button', { name: 'Create workflow' }).click();
    await expect(page).toHaveURL(/\/workflows$/);

    expect(created).toEqual({
        name: 'Bill and tell',
        triggerContentType: 'post',
        triggerEvent: 'Created',
        conditions: {},
        actions: [
            {
                type: 'PostInvoice',
                parameters: { Customer: 'acme' },
                capture: ['invoiceId'],
                compensate: { type: 'VoidInvoice', parameters: { InvoiceId: '{{actions.0.invoiceId}}' } },
            },
            { type: 'Notify', parameters: { Message: '{{actions.0.invoiceId}}' } },
        ],
    });

    // Read back from what the API stored: the same capture and undo.
    await page.goto('/workflows/wf-chain');
    await expect(page.getByText('Kept outputs: invoiceId')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Undo: VoidInvoice')).toBeVisible();
    await expect(page.getByText('InvoiceId: {{actions.0.invoiceId}}')).toBeVisible();
    await expect(page.locator('dd', { hasText: '{{actions.0.invoiceId}}' })).toHaveCount(1);
});

test('a name the API would refuse is refused before the save, and the page does not send it', async ({ page }) => {
    await authed(page, 8);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) => r.fulfill({ json: [BILLING_META] }));
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );

    await page.goto('/workflows/new');
    await page.getByRole('button', { name: 'Add PostInvoice' }).click();
    await page.getByLabel(/Outputs this action keeps/).fill('invoice id');
    await page.getByRole('button', { name: 'Keep output for action 1' }).click();

    await expect(
        page.getByRole('alert').filter({ hasText: 'An output name is letters, digits and underscores, at most 64 characters' })
    ).toBeVisible();
    await expect(page.getByRole('list', { name: 'Kept outputs of action 1' })).toHaveCount(0);
});

test('an API from before contract 8 gets no capture list and no undo', async ({ page }) => {
    await authed(page, 7);
    await stubShell(page);
    await stubContentTypes(page, [{ id: 's1', name: 'post', displayName: 'Post', fields: [] }]);
    await page.route('**/api/workflows/actions', (r) => r.fulfill({ json: [BILLING_META] }));
    await page.route('**/api/workflows/variables**', (r) =>
        r.fulfill({ json: { systemVariables: [], dataFields: [] } })
    );

    await page.goto('/workflows/new');
    await page.getByRole('button', { name: 'Add PostInvoice' }).click();

    await expect(page.getByLabel(/^Customer/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keep output for action 1' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add an undo for action 1' })).toHaveCount(0);
});
