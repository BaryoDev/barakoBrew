import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkflowActionMetadata } from '@/types/workflow';

/**
 * The new workflow form, for the barakoPress cache invalidation workflow: a Published trigger and
 * one Webhook action with a Url and a Secret. Before this, neither half could be entered.
 */
vi.mock('@/lib/api', async () => {
    const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
    return { ...actual, api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { api } = await import('@/lib/api');
const { default: NewWorkflowPage } = await import('./page');
const { __resetContractForTests, recordContractVersion } = await import('@/lib/api-contract');

// Radix sizes its dialog with one, and jsdom ships no implementation.
globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
};

// As GET /api/workflows/actions returns WebhookAction on barakoCMS master.
const ACTIONS: WorkflowActionMetadata[] = [
    {
        type: 'Webhook',
        description: 'Send HTTP POST requests to external webhooks, signed when a Secret is set',
        requiredParameters: ['Url'],
        exampleConfiguration:
            '{"Type":"Webhook","Parameters":{"Url":"https://example.com/webhook","Secret":"a shared secret, optional"}}',
    },
];

function page<T>(items: T[]) {
    return { items, page: 1, pageSize: 100, totalItems: items.length, totalPages: 1, hasNextPage: false, hasPreviousPage: false };
}

beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
    __resetContractForTests();
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.get).mockImplementation((async (url: string) => {
        if (url === '/api/content-types') return { data: page([{ name: 'post', displayName: 'Post', fields: [] }]) };
        if (url === '/api/workflows/actions') return { data: ACTIONS };
        if (url === '/api/workflows/variables') return { data: { systemVariables: [], dataFields: [] } };
        throw new Error(`unexpected GET ${url}`);
    }) as typeof api.get);
    vi.mocked(api.post).mockResolvedValue({ data: {} });
});

function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<NewWorkflowPage />, {
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
    });
}

/** Radix opens from the keyboard, which jsdom can drive, and selects on Enter. */
async function choose(combobox: string | RegExp, option: string) {
    fireEvent.keyDown(screen.getByRole('combobox', { name: combobox }), { key: 'ArrowDown' });
    const item = await within(screen.getByRole('listbox')).findByRole('option', { name: option });
    fireEvent.keyDown(item, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

async function addWebhook() {
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
    await choose('Add an action', 'Webhook');
    return screen.findByLabelText(/^Url/);
}

describe('the action picker', () => {
    const grouped: WorkflowActionMetadata[] = [
        { ...ACTIONS[0], group: 'Delivery' },
        { type: 'Conditional', description: '', requiredParameters: ['Condition'], exampleConfiguration: '{}', group: 'Flow' },
        { type: 'Email', description: '', requiredParameters: ['To'], exampleConfiguration: '{}', group: 'Comms' },
        { type: 'Custom', description: '', requiredParameters: ['Thing'], exampleConfiguration: '{}', group: null },
    ];

    function serve(actions: WorkflowActionMetadata[]) {
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
            url === '/api/workflows/actions'
                ? { data: actions }
                : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);
    }

    async function openPicker() {
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
        fireEvent.keyDown(screen.getByRole('combobox', { name: 'Add an action' }), { key: 'ArrowDown' });
        return within(await screen.findByRole('listbox'));
    }

    it('lists the kinds under their groups in library order, with an ungrouped kind under Other', async () => {
        serve(grouped);
        renderPage();
        const listbox = await openPicker();

        const groups = listbox.getAllByRole('group');
        expect(groups).toHaveLength(4);
        expect(groups.map((g) => [
            g.querySelector('[data-slot="select-label"]')?.textContent,
            within(g).getAllByRole('option').map((o) => o.textContent),
        ])).toEqual([
            ['Delivery', ['Webhook']],
            ['Comms', ['Email']],
            ['Flow', ['Conditional']],
            ['Other', ['Custom']],
        ]);
    });

    it('still offers every kind, without group headings, when the API sends no group', async () => {
        serve([
            ACTIONS[0],
            { type: 'Email', description: '', requiredParameters: ['To'], exampleConfiguration: '{}' },
        ]);
        renderPage();
        const listbox = await openPicker();

        const options = listbox.getAllByRole('option');
        expect(options).toHaveLength(2);
        expect(options.map((o) => o.textContent)).toEqual(['Webhook', 'Email']);
        expect(document.querySelectorAll('[data-slot="select-label"]')).toHaveLength(0);
    });

    it('adds a kind picked from a group, with its own required parameters', async () => {
        serve(grouped);
        renderPage();
        await openPicker();
        fireEvent.keyDown(screen.getByRole('option', { name: 'Custom' }), { key: 'Enter' });

        expect(await screen.findByLabelText(/^Thing/)).toBeInTheDocument();
    });
});

describe('the new workflow form', () => {
    it('offers Published as a trigger, alongside Created and Updated', async () => {
        renderPage();
        fireEvent.keyDown(screen.getByRole('combobox', { name: /is$/ }), { key: 'ArrowDown' });
        const options = within(await screen.findByRole('listbox')).getAllByRole('option');

        expect(options).toHaveLength(3);
        expect(options.map((o) => o.textContent)).toEqual(['Created', 'Updated', 'Published']);
    });

    it('renders the Webhook Secret as a masked, optional input', async () => {
        renderPage();
        await addWebhook();

        const secret = screen.getByLabelText(/^Secret/);
        expect(secret).toHaveAttribute('type', 'password');
        expect(secret).toHaveAttribute('autocomplete', 'new-password');
        expect(screen.getByText('(optional)')).toBeInTheDocument();
        expect(screen.getByLabelText(/^Url/)).toHaveAttribute('type', 'text');
    });

    it('masks a parameter by a word the API publishes and the console copy lacks', async () => {
        // An action whose example names a Signature. "signature" is not in the fallback list, so
        // only the words from GET /api/meta/describe can mask it.
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) => {
            if (url === '/api/meta/describe') return { data: { credentialNameParts: ['secret', 'signature'] } };
            if (url === '/api/workflows/actions') {
                return {
                    data: [
                        {
                            ...ACTIONS[0],
                            exampleConfiguration:
                                '{"Type":"Webhook","Parameters":{"Url":"https://example.com/webhook","Signature":"optional"}}',
                        },
                    ],
                };
            }
            return (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest);
        }) as typeof api.get);

        renderPage();
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/meta/describe'));
        await addWebhook();

        await waitFor(() => expect(screen.getByLabelText(/^Signature/)).toHaveAttribute('type', 'password'));
        expect(screen.getByLabelText(/^Url/)).toHaveAttribute('type', 'text');
    });

    it('keeps masking by the console copy when the API publishes no words', async () => {
        renderPage();
        await addWebhook();

        expect(screen.getByLabelText(/^Secret/)).toHaveAttribute('type', 'password');
    });

    it('sends a Published trigger and the typed Secret when the workflow is created', async () => {
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Invalidate the site cache' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose('When an entry of type…', 'Post');
        await choose('…is', 'Published');
        const url = await addWebhook();
        fireEvent.change(url, { target: { value: 'https://site.example/api/revalidate' } });
        fireEvent.change(screen.getByLabelText(/^Secret/), { target: { value: 'shared-s3cret' } });

        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        expect(vi.mocked(api.post).mock.calls[0]).toEqual([
            '/api/workflows',
            {
                name: 'Invalidate the site cache',
                triggerContentType: 'post',
                triggerEvent: 'Published',
                conditions: {},
                actions: [
                    {
                        type: 'Webhook',
                        parameters: { Url: 'https://site.example/api/revalidate', Secret: 'shared-s3cret' },
                    },
                ],
            },
        ]);
    });

    it('does not send an empty Secret when one was typed and then cleared', async () => {
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Unsigned hook' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose('When an entry of type…', 'Post');
        const url = await addWebhook();
        fireEvent.change(url, { target: { value: 'https://site.example/hook' } });
        // Typed and cleared, so the form state holds Secret: '' rather than no Secret at all.
        fireEvent.change(screen.getByLabelText(/^Secret/), { target: { value: 'oops' } });
        fireEvent.change(screen.getByLabelText(/^Secret/), { target: { value: '' } });

        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        const body = vi.mocked(api.post).mock.calls[0][1] as { actions: { parameters: Record<string, string> }[] };
        expect(body.actions).toHaveLength(1);
        expect(body.actions[0].parameters).toEqual({ Url: 'https://site.example/hook' });
    });
});

describe('stopping the run when an action fails', () => {
    it('sends onFailure Halt for an action set to stop the run, and nothing for one that is not', async () => {
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Post then file' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose('When an entry of type…', 'Post');
        fireEvent.change(await addWebhook(), { target: { value: 'https://a.example/hook' } });
        await choose('Add an action', 'Webhook');
        const urls = screen.getAllByLabelText(/^Url/);
        expect(urls).toHaveLength(2);
        fireEvent.change(urls[1], { target: { value: 'https://b.example/hook' } });

        const halts = screen.getAllByLabelText('Stop the actions after this one if it fails');
        expect(halts).toHaveLength(2);
        fireEvent.click(halts[0]);

        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        const body = vi.mocked(api.post).mock.calls[0][1] as { actions: Record<string, unknown>[] };
        expect(body.actions).toHaveLength(2);
        expect(body.actions[0].onFailure).toBe('Halt');
        expect('onFailure' in body.actions[1]).toBe(false);
    });
});

describe('the placeholder help', () => {
    it('lists the names and the formats the API reports', async () => {
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
            url === '/api/workflows/variables'
                ? {
                      data: {
                          systemVariables: [
                              { name: '{{createdBy.email}}', description: 'The author', example: 'a@example.com', type: 'string' },
                              { name: '{{transition.at}}', description: 'When', example: '', type: 'datetime' },
                          ],
                          dataFields: [],
                          formats: [
                              {
                                  name: '{{createdAt | date "MMM d, h:mm tt"}}',
                                  description: "A date in the site's time zone",
                                  example: 'Dec 16, 6:00 PM',
                                  type: 'string',
                              },
                              { name: '{{duration createdAt updatedAt}}', description: 'The time between two dates', example: '8 hours 30 minutes', type: 'string' },
                          ],
                      },
                  }
                : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);

        renderPage();

        expect(await screen.findByText('{{createdBy.email}}')).toBeInTheDocument();
        expect(screen.getByText('{{transition.at}}')).toBeInTheDocument();
        const formats = screen.getByLabelText('Formats and durations');
        expect(within(formats).getAllByRole('term', { hidden: true })).toHaveLength(2);
        expect(screen.getByText('{{createdAt | date "MMM d, h:mm tt"}}')).toBeInTheDocument();
        expect(screen.getByText(/For example: 8 hours 30 minutes/)).toBeInTheDocument();
    });
});

describe('the builder timeline', () => {
    it('lays the form out as When, Only when and Then do, in that order', async () => {
        renderPage();
        await screen.findByRole('heading', { name: 'Action library' });

        const steps = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
        expect(steps).toEqual(['When', 'Only when', 'Then do', 'Action library']);
    });

    it('adds an action from the library beside the builder', async () => {
        renderPage();

        fireEvent.click(await screen.findByRole('button', { name: 'Add Webhook' }));

        expect(await screen.findByLabelText(/^Url/)).toBeInTheDocument();
    });
});

describe('the Request action', () => {
    // As GET /api/workflows/actions returns RequestAction on barakoCMS 5.0.
    const REQUEST_META: WorkflowActionMetadata = {
        type: 'Request',
        description: 'Send a configured request through a configured connector',
        requiredParameters: ['Request'],
        exampleConfiguration: '{"Type":"Request","Parameters":{"Request":"post-to-facebook"}}',
        group: 'Delivery',
    };

    // Two definitions as GET /api/requests returns them, so choosing the second cannot pass by default.
    const REQUESTS = [
        {
            id: 'r1', name: 'Ping Slack', slug: 'ping-slack', connectorSlug: 'slack', method: 'POST',
            pathTemplate: '/hooks/abc', headerTemplates: {}, bodyTemplate: '{"text":"{{data.Title}}"}',
            bodyContentType: 'application/json', querySlug: null, success: 'TwoHundredRange', successJsonPath: null,
            createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
        },
        {
            id: 'r2', name: 'Post to Facebook', slug: 'post-to-facebook', connectorSlug: 'facebook', method: 'PUT',
            pathTemplate: '/v19.0/{{data.PageId}}/feed', headerTemplates: { 'X-Trace': '{{id}}' }, bodyTemplate: null,
            bodyContentType: 'application/json', querySlug: null, success: 'TwoHundredRange', successJsonPath: null,
            createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
        },
    ];

    function serve(requests: () => unknown) {
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) => {
            if (url === '/api/workflows/actions') return { data: [REQUEST_META] };
            if (url === '/api/requests') return requests();
            return (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest);
        }) as typeof api.get);
    }

    it('picks a configured request, shows what it sends, and saves its slug', async () => {
        serve(() => ({ data: page(REQUESTS) }));
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Share on publish' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose('When an entry of type…', 'Post');
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
        await choose('Add an action', 'Request');
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/requests'));
        await choose('Request', 'Post to Facebook (post-to-facebook)');

        const sends = screen.getByLabelText('What this request sends');
        expect(within(sends).getAllByRole('definition', { hidden: true }).map((d) => d.textContent)).toEqual([
            'PUT',
            'facebook',
            '/v19.0/{{data.PageId}}/feed',
            'X-Trace',
        ]);

        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        const body = vi.mocked(api.post).mock.calls[0][1] as { actions: unknown[] };
        expect(body.actions).toEqual([{ type: 'Request', parameters: { Request: 'post-to-facebook' } }]);
    });

    it('takes a typed slug when the requests cannot be listed', async () => {
        serve(() => Promise.reject(Object.assign(new Error('Forbidden'), { response: { status: 403 } })));
        renderPage();
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
        await choose('Add an action', 'Request');

        const input = await screen.findByRole('textbox', { name: 'Request' });
        fireEvent.change(input, { target: { value: 'ping-slack' } });

        expect(input).toHaveValue('ping-slack');
        expect(screen.getByText(/could not be listed/)).toBeInTheDocument();
    });
});

describe('the Email action template', () => {
    // As GET /api/workflows/actions returns EmailAction on barakoCMS 5.0, Template among its optional parameters.
    const EMAIL_META: WorkflowActionMetadata = {
        type: 'Email',
        description: 'Send email notifications',
        requiredParameters: ['To', 'Subject', 'Body'],
        optionalParameters: ['Attachments', 'Template'],
        exampleConfiguration:
            '{"Type":"Email","Parameters":{"To":"admin@example.com","Subject":"Workflow Triggered","Body":"Content {{id}} was updated"}}',
        group: 'Comms',
    };

    const TEMPLATES = [
        { id: 't1', contentType: 'email-template', status: 'Published', data: { Name: 'Receipt', Slug: 'receipt' } },
        { id: 't2', contentType: 'email-template', status: 'Published', data: { Name: 'Welcome', Slug: 'welcome' } },
    ];

    function serve(meta: WorkflowActionMetadata) {
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) => {
            if (url === '/api/workflows/actions') return { data: [meta] };
            if (url === '/api/contents') return { data: page(TEMPLATES) };
            return (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest);
        }) as typeof api.get);
    }

    async function addEmail() {
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
        await choose('Add an action', 'Email');
        return screen.findByLabelText(/^To/);
    }

    it('sends the chosen template by slug, with no Subject or Body beside it', async () => {
        serve(EMAIL_META);
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Welcome a booker' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose('When an entry of type…', 'Post');
        fireEvent.change(await addEmail(), { target: { value: '{{createdBy.email}}' } });
        fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Typed before the template' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/contents', expect.anything()));
        await choose('Template (optional)', 'Welcome');

        expect(screen.queryByLabelText(/^Subject/)).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/^Body/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        const body = vi.mocked(api.post).mock.calls[0][1] as { actions: unknown[] };
        expect(body.actions).toEqual([
            { type: 'Email', parameters: { To: '{{createdBy.email}}', Template: 'welcome' } },
        ]);
    });

    it('saves an inline subject and body as a draft template', async () => {
        serve(EMAIL_META);
        renderPage();
        await addEmail();
        fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Booked' } });
        fireEvent.change(screen.getByLabelText(/^Body/), { target: { value: 'See you {{data.Date}}' } });

        fireEvent.click(screen.getByRole('button', { name: 'save this subject and body as a template' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Booked' } });
        fireEvent.change(within(dialog).getByLabelText('Slug'), { target: { value: 'booked' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));

        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        expect(vi.mocked(api.post).mock.calls[0]).toEqual([
            '/api/contents',
            {
                contentType: 'email-template',
                status: 'Draft',
                data: { Name: 'Booked', Slug: 'booked', Subject: 'Booked', Body: 'See you {{data.Date}}' },
            },
        ]);
    });

    it('brings back the typed subject and body when the template is set back to none', async () => {
        serve(EMAIL_META);
        renderPage();
        await addEmail();
        fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Booked' } });
        fireEvent.change(screen.getByLabelText(/^Body/), { target: { value: 'See you {{data.Date}}' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/contents', expect.anything()));

        await choose('Template (optional)', 'Welcome');
        expect(screen.queryByLabelText(/^Subject/)).not.toBeInTheDocument();
        await choose('Template (optional)', 'None, write the subject and body here');

        expect(screen.getByLabelText(/^Subject/)).toHaveValue('Booked');
        expect(screen.getByLabelText(/^Body/)).toHaveValue('See you {{data.Date}}');
    });

    it('offers no template picker to an API whose Email action takes no Template', async () => {
        serve({ ...EMAIL_META, optionalParameters: undefined });
        renderPage();
        await addEmail();

        expect(screen.getByLabelText(/^Subject/)).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: 'Template (optional)' })).not.toBeInTheDocument();
    });
});

describe('outputs and undo', () => {
    const VOID_INVOICE: WorkflowActionMetadata = {
        type: 'VoidInvoice',
        description: 'Void an invoice',
        requiredParameters: ['InvoiceId'],
        exampleConfiguration: '{}',
    };
    const CONDITIONAL: WorkflowActionMetadata = {
        type: 'Conditional',
        description: '',
        requiredParameters: ['Condition'],
        exampleConfiguration: '{}',
    };

    beforeEach(() => {
        recordContractVersion('8');
        const fallback = vi.mocked(api.get).getMockImplementation()!;
        vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
            url === '/api/workflows/actions'
                ? { data: [ACTIONS[0], VOID_INVOICE, CONDITIONAL] }
                : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);
    });

    /** A named workflow on Post with `count` webhooks added. */
    async function startChain(count: number) {
        renderPage();
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bill and tell' } });
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/content-types'));
        await choose(/When an entry of type/, 'Post');
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/workflows/actions'));
        for (let i = 0; i < count; i++) await choose('Add an action', 'Webhook');
        await waitFor(() => expect(screen.getAllByLabelText(/^Url/)).toHaveLength(count));
    }

    const urls = () => screen.getAllByLabelText(/^Url/) as HTMLInputElement[];

    function setUrl(index: number, value: string) {
        fireEvent.change(urls()[index], { target: { value } });
    }

    /** The inputs and buttons of the output controls carry the action's number in their names. */
    const keepInput = (n: number) => screen.getByLabelText(`Outputs this action keeps for action ${n}`);

    function keepOutput(index: number, name: string) {
        fireEvent.change(keepInput(index + 1), { target: { value: name } });
        fireEvent.click(screen.getByRole('button', { name: `Keep output for action ${index + 1}` }));
    }

    /** Opens a picker and returns the options it lists, then chooses `option`. */
    async function pickFrom(trigger: HTMLElement, option: string) {
        fireEvent.keyDown(trigger, { key: 'ArrowDown' });
        const listbox = within(await screen.findByRole('listbox'));
        const listed = listbox.getAllByRole('option').map((o) => o.textContent);
        fireEvent.keyDown(await listbox.findByRole('option', { name: option }), { key: 'Enter' });
        await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
        return listed;
    }

    /** The picker on the Url of action `n`, counted from one, or null when that action has none. */
    const urlPicker = (n: number) =>
        screen.queryByRole('combobox', { name: `Insert an earlier output into Url in action ${n}` });

    async function create() {
        fireEvent.click(screen.getByRole('button', { name: 'Create workflow' }));
        await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
        return vi.mocked(api.post).mock.calls[0][1] as { actions: Record<string, unknown>[] };
    }

    describe('the output picker', () => {
        it('offers each action the names kept by the actions before it, and the first action nothing', async () => {
            await startChain(3);
            keepOutput(0, 'reference');
            keepOutput(1, 'total');

            expect(urlPicker(1)).toBeNull();

            const forSecond = await pickFrom(urlPicker(2)!, 'Action 1, Webhook: {{actions.0.reference}}');
            expect(forSecond).toEqual(['Action 1, Webhook: {{actions.0.reference}}']);
            expect(urls()[1]).toHaveValue('{{actions.0.reference}}');

            const forThird = await pickFrom(urlPicker(3)!, 'Action 2, Webhook: {{actions.1.total}}');
            expect(forThird).toEqual([
                'Action 1, Webhook: {{actions.0.reference}}',
                'Action 2, Webhook: {{actions.1.total}}',
            ]);
            expect(urls()[2]).toHaveValue('{{actions.1.total}}');
            expect(urls()[0]).toHaveValue('');
        });

        it('offers nothing while no earlier action keeps an output', async () => {
            await startChain(2);
            expect(urlPicker(1)).toBeNull();
            expect(urlPicker(2)).toBeNull();
        });

        it('offers no picker on a credential, only on the parameters that carry text', async () => {
            await startChain(2);
            keepOutput(0, 'reference');

            expect(screen.getAllByLabelText(/^Secret/)).toHaveLength(2);
            expect(urlPicker(2)).not.toBeNull();
            expect(screen.queryByRole('combobox', { name: 'Insert an earlier output into Secret in action 2' })).not.toBeInTheDocument();
        });

        it('offers no picker on a parameter the catalog says the action resolves itself', async () => {
            const fallback = vi.mocked(api.get).getMockImplementation()!;
            vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
                url === '/api/workflows/actions'
                    ? { data: [{ ...ACTIONS[0], optionalParameters: ['RawBody'], selfResolvedParameters: ['rawbody'] }] }
                    : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);
            await startChain(2);
            keepOutput(0, 'reference');

            expect(screen.getAllByLabelText(/^RawBody/)).toHaveLength(2);
            expect(urlPicker(2)).not.toBeNull();
            expect(
                screen.queryByRole('combobox', { name: 'Insert an earlier output into RawBody in action 2' })
            ).not.toBeInTheDocument();
        });

        it('keeps the picker on the same parameter when the catalog does not list any', async () => {
            const fallback = vi.mocked(api.get).getMockImplementation()!;
            vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
                url === '/api/workflows/actions'
                    ? { data: [{ ...ACTIONS[0], optionalParameters: ['RawBody'] }] }
                    : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);
            await startChain(2);
            keepOutput(0, 'reference');

            expect(
                screen.getByRole('combobox', { name: 'Insert an earlier output into RawBody in action 2' })
            ).toBeInTheDocument();
        });

        it('does not offer a name that was removed from the capture list', async () => {
            await startChain(2);
            keepOutput(0, 'reference');
            expect(urlPicker(2)).not.toBeNull();

            fireEvent.click(screen.getByRole('button', { name: 'Stop keeping reference in action 1' }));

            expect(urlPicker(2)).toBeNull();
        });

        it('keeps what was typed for an action with that action when the one above it is removed', async () => {
            await startChain(2);
            fireEvent.change(keepInput(2), { target: { value: 'pending' } });

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[0]);

            await waitFor(() => expect(urls()).toHaveLength(1));
            expect(keepInput(1)).toHaveValue('pending');
        });

        it('keeps a refusal with its own action when the one above it is removed', async () => {
            await startChain(2);
            fireEvent.change(keepInput(2), { target: { value: 'bad name' } });
            fireEvent.click(screen.getByRole('button', { name: 'Keep output for action 2' }));
            expect(screen.getByRole('alert')).toBeInTheDocument();

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[0]);

            await waitFor(() => expect(urls()).toHaveLength(1));
            expect(screen.getByRole('alert')).toHaveTextContent('An output name is letters');
            expect(keepInput(1)).toHaveAttribute('aria-invalid', 'true');
        });
    });

    describe('what a save sends', () => {
        it('sends the kept outputs and an undo that reads the action it undoes', async () => {
            await startChain(2);
            setUrl(0, 'https://billing.example/invoices');
            setUrl(1, 'https://notify.example/sent');
            keepOutput(0, 'reference');

            fireEvent.click(screen.getByRole('button', { name: 'Add an undo for action 1' }));
            await pickFrom(screen.getByRole('combobox', { name: 'Undo action kind for action 1' }), 'VoidInvoice');
            await pickFrom(
                screen.getByRole('combobox', { name: 'Insert an earlier output into InvoiceId in the undo of action 1' }),
                'Action 1, Webhook: {{actions.0.reference}}'
            );

            const body = await create();

            expect(body.actions).toEqual([
                {
                    type: 'Webhook',
                    parameters: { Url: 'https://billing.example/invoices' },
                    capture: ['reference'],
                    compensate: { type: 'VoidInvoice', parameters: { InvoiceId: '{{actions.0.reference}}' } },
                },
                { type: 'Webhook', parameters: { Url: 'https://notify.example/sent' } },
            ]);
        });

        it('sends a workflow with neither field as it always sent it', async () => {
            await startChain(1);
            setUrl(0, 'https://site.example/hook');

            const body = await create();

            expect(body.actions).toEqual([{ type: 'Webhook', parameters: { Url: 'https://site.example/hook' } }]);
            expect(Object.keys(body.actions[0])).toEqual(['type', 'parameters']);
        });

        it('sends no capture for a list that was filled and emptied', async () => {
            await startChain(1);
            setUrl(0, 'https://site.example/hook');
            keepOutput(0, 'total');
            fireEvent.click(screen.getByRole('button', { name: 'Stop keeping total in action 1' }));

            const body = await create();

            expect('capture' in body.actions[0]).toBe(false);
        });

        it('sends compensate null for an undo that was added and removed', async () => {
            await startChain(1);
            setUrl(0, 'https://site.example/hook');
            fireEvent.click(screen.getByRole('button', { name: 'Add an undo for action 1' }));
            fireEvent.click(screen.getByRole('button', { name: 'Remove the undo of action 1' }));

            const body = await create();

            expect(body.actions[0].compensate).toBeNull();
        });

        it('offers no Conditional as an undo', async () => {
            await startChain(1);
            fireEvent.click(screen.getByRole('button', { name: 'Add an undo for action 1' }));
            fireEvent.keyDown(screen.getByRole('combobox', { name: 'Undo action kind for action 1' }), { key: 'ArrowDown' });

            const options = within(await screen.findByRole('listbox')).getAllByRole('option');
            expect(options.map((o) => o.textContent)).toEqual(['Webhook', 'VoidInvoice']);
        });
    });

    describe('against an API from before contract 8', () => {
        it('has no capture list and no undo, and sends the body it always sent', async () => {
            __resetContractForTests();
            recordContractVersion('7');
            await startChain(1);
            setUrl(0, 'https://site.example/hook');

            expect(screen.queryByRole('button', { name: 'Keep output for action 1' })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Add an undo for action 1' })).not.toBeInTheDocument();

            const body = await create();
            expect(body.actions).toEqual([{ type: 'Webhook', parameters: { Url: 'https://site.example/hook' } }]);
        });

        it('drops what was entered when the API turns out to be older, so a save sends neither field', async () => {
            await startChain(1);
            setUrl(0, 'https://site.example/hook');
            keepOutput(0, 'total');
            fireEvent.click(screen.getByRole('button', { name: 'Add an undo for action 1' }));

            act(() => recordContractVersion('7'));
            expect(screen.queryByRole('button', { name: 'Keep output for action 1' })).not.toBeInTheDocument();

            const body = await create();
            expect(body.actions).toEqual([{ type: 'Webhook', parameters: { Url: 'https://site.example/hook' } }]);
            expect('capture' in body.actions[0]).toBe(false);
            expect('compensate' in body.actions[0]).toBe(false);
        });
    });

    describe('removing an action that later ones read', () => {
        it('warns, names the reader, and leaves its text alone when the author goes on', async () => {
            await startChain(3);
            keepOutput(0, 'total');
            setUrl(1, '{{actions.0.total}}');

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[0]);

            const dialog = await screen.findByRole('alertdialog');
            expect(within(dialog).getByText('Remove action 1?')).toBeInTheDocument();
            expect(within(dialog).getByText(/action 2 reads \{\{actions\.0\.total\}\} \(Action 1, Webhook\)/)).toBeInTheDocument();
            // A label query does not use the accessibility tree the open dialog hides the page from.
            expect(urls()).toHaveLength(3);

            fireEvent.click(within(dialog).getByRole('button', { name: 'Remove anyway' }));

            await waitFor(() => expect(urls()).toHaveLength(2));
            expect(urls()[0]).toHaveValue('{{actions.0.total}}');
        });

        it('keeps the action when the author backs out', async () => {
            await startChain(2);
            keepOutput(0, 'total');
            setUrl(1, '{{actions.0.total}}');

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[0]);
            const dialog = await screen.findByRole('alertdialog');
            fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(urls()).toHaveLength(2);
        });

        it('names a reader of a later action, which would read a different one after the move', async () => {
            await startChain(3);
            setUrl(2, '{{actions.1.total}}');

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[0]);

            const dialog = await screen.findByRole('alertdialog');
            expect(within(dialog).getByText(/action 3 reads \{\{actions\.1\.total\}\}/)).toBeInTheDocument();
        });

        it('does not count text the API sends as written, or that the page does not send', async () => {
            const conditional = { type: 'Conditional', description: '', requiredParameters: ['Condition'], exampleConfiguration: '{}' };
            const fallback = vi.mocked(api.get).getMockImplementation()!;
            vi.mocked(api.get).mockImplementation((async (url: string, ...rest: unknown[]) =>
                url === '/api/workflows/actions'
                    ? { data: [ACTIONS[0], conditional] }
                    : (fallback as (u: string, ...r: unknown[]) => unknown)(url, ...rest)) as typeof api.get);
            await startChain(1);
            await choose('Add an action', 'Conditional');
            keepOutput(0, 'total');
            fireEvent.change(screen.getByLabelText(/^Condition/), { target: { value: '{{actions.0.total}} > 3' } });

            fireEvent.click(screen.getAllByRole('button', { name: /^Remove .* action$/ })[0]);

            expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
            expect(screen.queryByLabelText(/^Condition/)).toBeInTheDocument();
        });

        it('removes at once when nothing reads it', async () => {
            await startChain(3);
            keepOutput(0, 'total');
            setUrl(1, '{{actions.0.total}}');

            fireEvent.click(screen.getAllByRole('button', { name: 'Remove Webhook action' })[2]);

            expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
            expect(urls()).toHaveLength(2);
        });
    });

    describe('stopping keeping a name that is read', () => {
        it('warns, names the reader and the action it reads, and keeps the text as it is', async () => {
            await startChain(2);
            keepOutput(0, 'total');
            setUrl(1, '{{actions.0.total}}');

            fireEvent.click(screen.getByRole('button', { name: 'Stop keeping total in action 1' }));

            // The dialog hides the page from the accessibility tree while it is open, so what it
            // says is read through the dialog and the page is read once it has closed.
            const dialog = await screen.findByRole('alertdialog');
            expect(within(dialog).getByText('Stop keeping total in action 1?')).toBeInTheDocument();
            expect(within(dialog).getByText(/action 2 reads \{\{actions\.0\.total\}\} \(Action 1, Webhook\)/)).toBeInTheDocument();

            fireEvent.click(within(dialog).getByRole('button', { name: 'Stop keeping it' }));

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(screen.queryByRole('list', { name: 'Kept outputs of action 1' })).not.toBeInTheDocument();
            expect(urls()[1]).toHaveValue('{{actions.0.total}}');
        });

        it('keeps the name when the author backs out', async () => {
            await startChain(2);
            keepOutput(0, 'total');
            setUrl(1, '{{actions.0.total}}');

            fireEvent.click(screen.getByRole('button', { name: 'Stop keeping total in action 1' }));
            const dialog = await screen.findByRole('alertdialog');
            fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(within(screen.getByRole('list', { name: 'Kept outputs of action 1' })).getAllByRole('listitem')).toHaveLength(1);
        });

        it('warns for an undo that reads its own action', async () => {
            await startChain(1);
            keepOutput(0, 'reference');
            fireEvent.click(screen.getByRole('button', { name: 'Add an undo for action 1' }));
            await pickFrom(screen.getByRole('combobox', { name: 'Undo action kind for action 1' }), 'VoidInvoice');
            await pickFrom(
                screen.getByRole('combobox', { name: 'Insert an earlier output into InvoiceId in the undo of action 1' }),
                'Action 1, Webhook: {{actions.0.reference}}'
            );

            fireEvent.click(screen.getByRole('button', { name: 'Stop keeping reference in action 1' }));

            const dialog = await screen.findByRole('alertdialog');
            expect(within(dialog).getByText('Stop keeping reference in action 1?')).toBeInTheDocument();
            expect(within(dialog).getByText(/action 1 \(undo\) reads \{\{actions\.0\.reference\}\}/)).toBeInTheDocument();
        });
    });
});
