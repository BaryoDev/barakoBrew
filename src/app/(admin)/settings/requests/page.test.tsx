import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders } from 'axios';
import type { RequestDefinition } from '@/hooks/use-requests';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const { api } = await import('@/lib/api');
const { default: RequestsPage } = await import('./page');

const page = <T,>(items: T[], totalItems = items.length) => ({
  items,
  page: 1,
  pageSize: 100,
  totalItems,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
});

const REQUEST: RequestDefinition = {
  id: '9f8c1f4e-0000-4000-8000-000000000001',
  name: 'Post to the status page',
  slug: 'status-page',
  connectorSlug: 'statuspage',
  method: 'POST',
  pathTemplate: '/v1/incidents',
  headerTemplates: {},
  bodyTemplate: null,
  bodyContentType: 'application/json',
  querySlug: null,
  success: 'TwoHundredRange',
  successJsonPath: null,
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-02T00:00:00Z',
};

const CONNECTOR = { slug: 'statuspage', name: 'Status page', baseUrl: 'https://status.example', enabled: true };

function queryDefinition(slug: string, name: string) {
  return {
    id: `id-${slug}`,
    name,
    slug,
    contentType: 'Subscriber',
    filters: [{ field: 'Email', op: 'eq', value: 'filter-value-that-must-not-show' }],
    sortField: null,
    descending: false,
    limit: 100,
    fields: ['Email'],
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
  };
}

const OPEN_INCIDENTS = queryDefinition('open-incidents', 'Open incidents');
const SUBSCRIBERS = queryDefinition('active-subscribers', 'Active subscribers');

function refusal(status: number) {
  return new AxiosError('refused', 'ERR_BAD_REQUEST', undefined, undefined, {
    status,
    data: {},
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

type Queries = unknown | 'loading' | { status: number };

function renderWith(
  request: RequestDefinition,
  queries: Queries,
  configure: (client: QueryClient) => void = () => {},
) {
  vi.mocked(api.get).mockImplementation((async (url: string) => {
    if (url === '/api/requests') return { data: page([request]) };
    if (url === '/api/connectors') return { data: page([CONNECTOR]) };
    if (url === '/api/contents') return { data: page([]) };
    if (url === '/api/queries') {
      if (queries === 'loading') return new Promise(() => {});
      if (typeof queries === 'object' && queries !== null && 'status' in queries) {
        throw refusal((queries as { status: number }).status);
      }
      return { data: queries };
    }
    throw new Error(`unexpected GET ${url}`);
  }) as typeof api.get);
  vi.mocked(api.post).mockResolvedValue({ data: request });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  configure(client);

  render(
    <QueryClientProvider client={client}>
      <RequestsPage />
    </QueryClientProvider>,
  );
}

async function openEditor() {
  fireEvent.click(await screen.findByRole('button', { name: `Edit ${REQUEST.name}` }));
  return screen.findByRole('button', { name: 'Save changes' });
}

function postedBody(): Record<string, unknown> {
  const call = vi.mocked(api.post).mock.calls.find(([url]) => url === '/api/requests');
  expect(call).toBeDefined();
  return call![1] as Record<string, unknown>;
}

afterEach(() => {
  onlineManager.setOnline(true);
});

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
});

describe('the named query on a request', () => {
  it('picks one of the tenant\'s queries and saves its slug', async () => {
    renderWith(REQUEST, page([OPEN_INCIDENTS, SUBSCRIBERS]));
    const save = await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['None', 'Open incidents (open-incidents)', 'Active subscribers (active-subscribers)']);
    expect(select).toHaveValue('');

    fireEvent.change(select, { target: { value: 'open-incidents' } });
    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('open-incidents');
  });

  it('clears the query with None and saves null', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, page([OPEN_INCIDENTS, SUBSCRIBERS]));
    const save = await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue('open-incidents');

    fireEvent.change(select, { target: { value: '' } });
    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBeNull();
  });

  it('shows the select when the request has no query yet', async () => {
    renderWith(REQUEST, page([OPEN_INCIDENTS]));
    await openEditor();

    expect(await screen.findByRole('combobox', { name: 'Named query' })).toHaveValue('');
  });

  it('lists names and slugs only, never what a query filters on', async () => {
    renderWith(REQUEST, page([OPEN_INCIDENTS]));
    await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    expect(document.body.textContent).not.toContain('filter-value-that-must-not-show');
  });

  it.each([404, 403])('swaps the select for the stored slug when the list answers %i, and posts it back', async (status) => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, { status });
    const save = await openEditor();

    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Named query' })).toBeNull());
    // The rest of the form is still there, so the select is gone for a reason and not by accident.
    expect(screen.getByRole('combobox', { name: 'Connector' })).toBeInTheDocument();
    // The operator can still see which query the request uses.
    const stored = screen.getByRole('textbox', { name: 'Named query' });
    expect(stored).toHaveValue('open-incidents');
    expect(stored).toHaveAttribute('readonly');
    expect(screen.getByText(/queries cannot be listed here/)).toBeInTheDocument();

    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('open-incidents');
  });

  it('shows nothing about queries when the list answers 404 and no query is stored', async () => {
    renderWith(REQUEST, { status: 404 });
    const save = await openEditor();

    await waitFor(() => expect(screen.queryByText('Loading queries...')).toBeNull());
    expect(screen.getByRole('combobox', { name: 'Connector' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Named query')).toBeNull();
    expect(screen.queryByText(/queries cannot be listed/)).toBeNull();
    expect(screen.queryByText(/No queries yet/)).toBeNull();

    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBeNull();
  });

  it('keeps a stored slug that is not in the list, marked not found, and saves it unchanged', async () => {
    renderWith({ ...REQUEST, querySlug: 'deleted-query' }, page([OPEN_INCIDENTS]));
    const save = await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    expect(screen.getByRole('option', { name: 'deleted-query (not found)' })).toBeInTheDocument();
    expect(select).toHaveValue('deleted-query');

    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('deleted-query');
  });

  it('does not call a slug missing when the list is only the first page', async () => {
    renderWith({ ...REQUEST, querySlug: 'on-page-two' }, page([OPEN_INCIDENTS], 140));
    await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    expect(screen.getByRole('option', { name: 'on-page-two' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /not found/ })).toBeNull();
    expect(screen.getByText(/Showing the first 1 of 140/)).toBeInTheDocument();
  });

  it('keeps the stored slug selected and saves it while the list is still loading', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, 'loading');
    const save = await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    expect(select).toBeDisabled();
    // Not None, and not marked missing: the list has not said anything yet.
    expect(select).toHaveValue('open-incidents');
    expect(screen.getByRole('option', { name: 'open-incidents' })).toBeInTheDocument();
    expect(screen.getByText('Loading queries...')).toBeInTheDocument();

    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('open-incidents');
  });

  it('keeps the stored slug when the list fails for another reason, and says it could not be listed', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, { status: 500 });
    const save = await openEditor();

    expect(await screen.findByText(/could not be listed/)).toBeInTheDocument();
    const select = screen.getByRole('combobox', { name: 'Named query' });
    expect(select).toBeDisabled();
    expect(select).toHaveValue('open-incidents');

    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('open-incidents');
  });

  it('says there are no queries yet and points at the Queries screen', async () => {
    renderWith(REQUEST, page([]));
    await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    expect(await screen.findByText(/No queries yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Build one under Queries' })).toHaveAttribute('href', '/queries');
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['None']);
  });

  it('no longer warns that a template cannot read a query', async () => {
    renderWith({ ...REQUEST, bodyTemplate: '{"rows": {{query.rows}}}', querySlug: 'open-incidents' }, page([OPEN_INCIDENTS]));
    await openEditor();

    expect(await screen.findByText('query.rows')).toBeInTheDocument();
    expect(screen.queryByText(/cannot read a named query/)).toBeNull();
    expect(screen.queryByText(/cannot read a query/)).toBeNull();
  });

  it('lists a stored slug that is in the list once, not again as a missing one', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, page([OPEN_INCIDENTS, SUBSCRIBERS]));
    await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    const values = within(select)
      .getAllByRole('option')
      .map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['', 'open-incidents', 'active-subscribers']);
    expect(select).toHaveValue('open-incidents');
  });

  it('saves the other query when one stored as A is switched to B', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, page([OPEN_INCIDENTS, SUBSCRIBERS]));
    const save = await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    await waitFor(() => expect(select).toBeEnabled());
    fireEvent.change(select, { target: { value: 'active-subscribers' } });
    fireEvent.click(save);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(postedBody().querySlug).toBe('active-subscribers');
  });

  it('treats a list that has not started, such as one paused offline, as loading and not as empty', async () => {
    renderWith({ ...REQUEST, querySlug: 'open-incidents' }, page([OPEN_INCIDENTS]), (client) => {
      // Everything else on the page runs as normal. Only the queries list waits for the network.
      client.setDefaultOptions({ queries: { retry: false, networkMode: 'always' } });
      client.setQueryDefaults(['queries'], { networkMode: 'online' });
      onlineManager.setOnline(false);
    });
    await openEditor();

    const select = await screen.findByRole('combobox', { name: 'Named query' });
    expect(select).toBeDisabled();
    expect(select).toHaveValue('open-incidents');
    expect(screen.getByText('Loading queries...')).toBeInTheDocument();
    expect(screen.queryByText(/No queries yet/)).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/api/queries', expect.anything());
  });
});
