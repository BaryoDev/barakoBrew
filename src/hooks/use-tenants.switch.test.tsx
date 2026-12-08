import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * What stays on screen when the tenant changes or the person signs out.
 *
 * `useRequests` and `useConnectorOptions` are the two reads whose keys carry no tenant, so they are
 * the ones a switch used to leave showing the previous tenant's rows until the next answer landed.
 * Every case runs the real hooks against a stubbed `api`, with the answer chosen by whichever
 * tenant the token names at the moment the request is made.
 */
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } };
});

const { api, tokenStore, tenantOfToken, __resetSessionBootstrapForTests } = await import('@/lib/api');
const { useRequests, useConnectorOptions } = await import('./use-requests');
const { useMyTenants, useSwitchTenant } = await import('./use-tenants');
const { useAuth } = await import('./use-auth');

/** An unsigned token carrying only the claims the client reads. Nothing here verifies it. */
function tokenFor(tenant: string, user = 'u1'): string {
  return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ UserId: user, tenant }))}.sig`;
}

function page<T>(items: T[]) {
  return { items, page: 1, pageSize: 20, totalItems: items.length, totalPages: 1, hasNextPage: false, hasPreviousPage: false };
}

function requestNamed(name: string) {
  return {
    id: name,
    name,
    slug: name.toLowerCase().replace(/ /g, '-'),
    connectorSlug: 'c',
    method: 'GET',
    pathTemplate: '/',
    headerTemplates: {},
    bodyTemplate: null,
    bodyContentType: 'application/json',
    querySlug: null,
    success: 'TwoHundred',
    successJsonPath: null,
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface Call {
  url: string;
  tenant: string | null;
}

let calls: Call[] = [];
let answer: (url: string, tenant: string | null, nth: number) => unknown;

/** What each tenant's API would say, for the three reads under test. */
function answerFor(url: string, tenant: string | null): unknown {
  const who = tenant === 'globex' ? 'Globex' : 'Acme';
  if (url === '/api/requests') return page([requestNamed(`${who} request`)]);
  if (url === '/api/connectors') return page([{ slug: 'c', name: `${who} connector`, baseUrl: 'https://x.example', enabled: true }]);
  if (url === '/api/me/tenants') {
    return page([
      { slug: 'acme', name: 'North club', branding: {} },
      { slug: 'globex', name: 'South club', branding: {} },
    ]);
  }
  throw new Error(`unexpected GET ${url}`);
}

function Requests() {
  const requests = useRequests();
  const options = useConnectorOptions();
  return (
    <div>
      <p>{`Requests: ${requests.status} ${requests.fetchStatus}`}</p>
      <p>{`Requests error: ${requests.error ? requests.error.message : 'none'}`}</p>
      <ul aria-label="Requests">
        {(requests.data?.items ?? []).map((r) => (
          <li key={r.id}>{r.name}</li>
        ))}
      </ul>
      <ul aria-label="Connectors">
        {(options.data ?? []).map((c) => (
          <li key={c.slug}>{c.name}</li>
        ))}
      </ul>
    </div>
  );
}

function Memberships() {
  const mine = useMyTenants();
  return <p>{`Memberships: ${(mine.data ?? []).map((t) => t.name).join(', ') || 'none'}`}</p>;
}

function SwitchButton() {
  const switcher = useSwitchTenant();
  return (
    <button type="button" onClick={() => switcher.mutate('globex')}>
      Switch
    </button>
  );
}

function SignOutButton() {
  const { logout } = useAuth();
  return (
    <button type="button" onClick={() => void logout()}>
      Sign out
    </button>
  );
}

function App({ client, showRequests = true }: { client: QueryClient; showRequests?: boolean }) {
  return (
    <QueryClientProvider client={client}>
      <SwitchButton />
      <SignOutButton />
      <Memberships />
      {showRequests && <Requests />}
    </QueryClientProvider>
  );
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

async function clickAndSettle(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

beforeEach(() => {
  calls = [];
  answer = answerFor;
  push.mockReset();
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
  vi.mocked(api.get).mockImplementation((async (url: string) => {
    const tenant = tenantOfToken(tokenStore.token);
    calls.push({ url, tenant });
    return { data: await answer(url, tenant, calls.filter((c) => c.url === url).length) };
  }) as typeof api.get);
  vi.mocked(api.post).mockImplementation((async (url: string) => {
    if (url === '/api/me/switch') {
      return { data: { token: tokenFor('globex'), expiry: '', refreshToken: '', refreshTokenExpiry: '' } };
    }
    return { data: {} };
  }) as typeof api.post);
  tokenStore.set(tokenFor('acme'));
  __resetSessionBootstrapForTests();
});

afterEach(() => {
  tokenStore.clear();
});

describe('switching tenant', () => {
  it('shows none of the first tenant rows while the new answer is pending', async () => {
    const client = newClient();
    render(<App client={client} />);
    await screen.findByText('Acme request');
    await screen.findByText('Acme connector');

    const held = deferred<unknown>();
    answer = (url, tenant) => (tenant === 'globex' && url !== '/api/me/tenants' ? held.promise : answerFor(url, tenant));
    const before = calls.length;
    await clickAndSettle('Switch');

    await screen.findByText('Requests: pending fetching');
    expect(screen.queryByText('Acme request')).not.toBeInTheDocument();
    expect(screen.queryByText('Acme connector')).not.toBeInTheDocument();
    expect(screen.getByText('Requests error: none')).toBeInTheDocument();

    // Every read made after the switch went out under the new tenant, none under the old one.
    const after = calls.slice(before).filter((c) => c.url === '/api/requests' || c.url === '/api/connectors');
    expect(after).toHaveLength(2);
    expect(after.every((c) => c.tenant === 'globex')).toBe(true);
  });

  it('shows none of the first tenant rows when the new answer fails', async () => {
    render(<App client={newClient()} />);
    await screen.findByText('Acme request');
    await screen.findByText('Acme connector');

    answer = (url, tenant) => {
      if (tenant === 'globex' && url !== '/api/me/tenants') throw new Error('globex is down');
      return answerFor(url, tenant);
    };
    await clickAndSettle('Switch');

    await screen.findByText('Requests: error idle');
    expect(screen.getByText('Requests error: globex is down')).toBeInTheDocument();
    expect(screen.queryByText('Acme request')).not.toBeInTheDocument();
    expect(screen.queryByText('Acme connector')).not.toBeInTheDocument();
  });

  it('drops an answer for the first tenant that arrives after the switch, and does not cache it', async () => {
    const lateAcme = deferred<unknown>();
    answer = (url, tenant, nth) => (url === '/api/requests' && tenant === 'acme' && nth === 1 ? lateAcme.promise : answerFor(url, tenant));
    const client = newClient();
    const view = render(<App client={client} />);
    await waitFor(() => expect(calls.some((c) => c.url === '/api/requests')).toBe(true));

    // The screen is left with its read still out, so no observer is there to be told it was dropped.
    view.rerender(<App client={client} showRequests={false} />);
    await clickAndSettle('Switch');
    await waitFor(() => expect(tenantOfToken(tokenStore.token)).toBe('globex'));

    lateAcme.resolve(page([requestNamed('Stale acme request')]));
    await act(async () => {
      await Promise.resolve();
    });
    expect(client.getQueryData(['requests', 'list'])).toBeUndefined();

    view.rerender(<App client={client} showRequests />);
    await screen.findByText('Globex request');
    expect(screen.queryByText('Stale acme request')).not.toBeInTheDocument();
  });

  it('keeps the memberships on screen and reads them again under the new token', async () => {
    render(<App client={newClient()} />);
    await screen.findByText('Memberships: North club, South club');

    const reread = deferred<unknown>();
    answer = (url, tenant, nth) => (url === '/api/me/tenants' && nth === 2 ? reread.promise : answerFor(url, tenant));
    await clickAndSettle('Switch');

    await waitFor(() => expect(calls.filter((c) => c.url === '/api/me/tenants')).toHaveLength(2));
    expect(calls.filter((c) => c.url === '/api/me/tenants')[1].tenant).toBe('globex');
    expect(screen.getByText('Memberships: North club, South club')).toBeInTheDocument();

    reread.resolve(page([{ slug: 'globex', name: 'South club only', branding: {} }]));
    await screen.findByText('Memberships: South club only');
  });
});

describe('signing out', () => {
  it('leaves nothing cached for the next person who signs in on the same tab', async () => {
    const client = newClient();
    const view = render(<App client={client} />);
    await screen.findByText('Acme request');
    await screen.findByText('Acme connector');

    await clickAndSettle('Sign out');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));
    expect(tokenStore.token).toBeNull();
    expect(client.getQueryData(['requests', 'list'])).toBeUndefined();
    expect(client.getQueryData(['connectors', 'options'])).toBeUndefined();

    // Someone else signs in, in the same tenant, and opens the same screen with their read held.
    view.rerender(<App client={client} showRequests={false} />);
    const held = deferred<unknown>();
    answer = () => held.promise;
    tokenStore.set(tokenFor('acme', 'u2'));
    view.rerender(<App client={client} showRequests />);

    await screen.findByText('Requests: pending fetching');
    expect(screen.queryByText('Acme request')).not.toBeInTheDocument();
    expect(screen.queryByText('Acme connector')).not.toBeInTheDocument();
    expect(screen.getByText('Requests error: none')).toBeInTheDocument();
  });

  it('drops an answer for the person who left that arrives after sign-out, and does not cache it', async () => {
    const late = deferred<unknown>();
    answer = (url, tenant, nth) => (url === '/api/requests' && nth === 1 ? late.promise : answerFor(url, tenant));
    const client = newClient();
    const view = render(<App client={client} />);
    await waitFor(() => expect(calls.some((c) => c.url === '/api/requests')).toBe(true));

    view.rerender(<App client={client} showRequests={false} />);
    await clickAndSettle('Sign out');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/login'));

    late.resolve(page([requestNamed('Stale acme request')]));
    await act(async () => {
      await Promise.resolve();
    });
    expect(client.getQueryData(['requests', 'list'])).toBeUndefined();
  });
});
