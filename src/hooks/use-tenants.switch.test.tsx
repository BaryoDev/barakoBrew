import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useQuery, type QueryClient } from '@tanstack/react-query';

/**
 * What stays on screen when the tenant changes or the person signs out.
 *
 * `useRequests` and `useConnectorOptions` are the two reads whose keys carry no tenant, so they are
 * the ones a switch used to leave showing the previous tenant's rows until the next answer landed.
 * Every case runs the real hooks against a stubbed `api`, with the answer chosen by whichever
 * tenant the token names at the moment the request is made, inside the app's own provider and
 * client defaults (a 60 second stale time and one retry). A test that overrides one says why.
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
const { useSchemas } = await import('./use-schemas');
const { useModules } = await import('./use-modules');
const { REACHABILITY_KEY } = await import('./use-instance-reachability');
const { useMyTenants, useSwitchTenant, SURVIVES_SWITCH } = await import('./use-tenants');
const { useAuth } = await import('./use-auth');
const { default: QueryProvider, createAppQueryClient } = await import('@/components/query-provider');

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
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface Call {
  url: string;
  tenant: string | null;
}

let calls: Call[] = [];
let answer: (url: string, tenant: string | null, nth: number) => unknown;

/** What each tenant's API would say, for the three reads under test. */
function answerFor(url: string, tenant: string | null): unknown {
  const who = tenant ? tenant[0].toUpperCase() + tenant.slice(1) : 'Acme';
  if (url === '/api/requests') return page([requestNamed(`${who} request`)]);
  if (url === '/api/connectors') return page([{ slug: 'c', name: `${who} connector`, baseUrl: 'https://x.example', enabled: true }]);
  if (url === '/api/content-types') return page([{ name: 'a', displayName: `${who} type`, fields: [] }]);
  if (url === '/api/pinned') return { label: `${who} pinned` };
  if (url === '/api/modules') return page([{ name: 'Press', enabled: true }]);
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

function Types() {
  const types = useSchemas();
  return (
    <ul aria-label="Types">
      {(types.data ?? []).map((t) => (
        <li key={t.name}>{t.displayName}</li>
      ))}
    </ul>
  );
}

/** A screen that takes its tenant from a prop that never changes, so it stays on the first tenant's key. */
function Pinned({ tenant }: { tenant: string }) {
  const pinned = useQuery({
    queryKey: ['pinned', tenant],
    queryFn: async () => (await api.get<{ label: string }>('/api/pinned')).data.label,
  });
  return <p>{`Pinned: ${pinned.data ?? 'none'}`}</p>;
}

function Modules() {
  const modules = useModules();
  const report = modules.data;
  return <p>{`Modules: ${report?.kind === 'modules' ? report.modules.map((m) => m.name).join(', ') : 'none'}`}</p>;
}

function Memberships() {
  const mine = useMyTenants();
  return <p>{`Memberships: ${(mine.data ?? []).map((t) => t.name).join(', ') || 'none'}`}</p>;
}

function SwitchButton() {
  const switcher = useSwitchTenant();
  return (
    <>
      <button type="button" onClick={() => switcher.mutate('globex')}>
        Switch
      </button>
      <button type="button" onClick={() => switcher.mutate('acme')}>
        Switch back
      </button>
      <button
        type="button"
        onClick={() => {
          switcher.mutate('globex');
          switcher.mutate('initech');
        }}
      >
        Switch twice
      </button>
    </>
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

function App({
  client,
  showRequests = true,
  showPinned = false,
}: {
  client: QueryClient;
  showRequests?: boolean;
  showPinned?: boolean;
}) {
  return (
    <QueryProvider client={client}>
      <SwitchButton />
      <SignOutButton />
      <Memberships />
      <Modules />
      {showRequests && <Requests />}
      {showRequests && <Types />}
      {showPinned && <Pinned tenant="acme" />}
    </QueryProvider>
  );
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
  vi.mocked(api.post).mockImplementation((async (url: string, body?: { Tenant?: string }) => {
    if (url === '/api/me/switch') {
      return { data: { token: tokenFor(body?.Tenant ?? 'globex'), expiry: '', refreshToken: 'REFRESH-1', refreshTokenExpiry: '' } };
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
    const client = createAppQueryClient();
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
    // Only the wait between the app's two attempts is overridden, so the failure shows without a
    // one second pause. The retry itself stays on.
    render(<App client={createAppQueryClient({ retryDelay: 0 })} />);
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
    const client = createAppQueryClient();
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

  it('reads each key once after the switch, under the new tenant, and files nothing under the old key', async () => {
    const client = createAppQueryClient();
    render(<App client={client} />);
    await screen.findByText('Acme type');
    await screen.findByText('Acme request');
    expect(client.getQueryData(['schemas', 'list', 'acme'])).toHaveLength(1);

    const before = calls.length;
    await clickAndSettle('Switch');
    await screen.findByText('Globex type');
    await screen.findByText('Globex request');

    // One read for the key that names the tenant, one for the key that does not. A refetch of the
    // old tenant's key made before React moved the screen to the new one would be a second read,
    // and would leave the new tenant's rows under the old tenant's key.
    const after = calls.slice(before);
    const types = after.filter((c) => c.url === '/api/content-types');
    const requests = after.filter((c) => c.url === '/api/requests');
    expect(types).toEqual([{ url: '/api/content-types', tenant: 'globex' }]);
    expect(requests).toEqual([{ url: '/api/requests', tenant: 'globex' }]);
    expect(client.getQueryData(['schemas', 'list', 'acme'])).toBeUndefined();
    expect(client.getQueryData(['schemas', 'list', 'globex'])).toHaveLength(1);
    expect(screen.queryByText('Acme type')).not.toBeInTheDocument();

    // Back inside the 60 second stale time: the first tenant's own rows, not the second's.
    await clickAndSettle('Switch back');
    await screen.findByText('Acme type');
    await screen.findByText('Acme request');
    expect(screen.queryByText('Globex type')).not.toBeInTheDocument();
    expect(screen.queryByText('Globex request')).not.toBeInTheDocument();
    expect(client.getQueryData(['schemas', 'list', 'globex'])).toBeUndefined();
  });

  it('never reads a key that names the tenant it left, even for a screen pinned to it', async () => {
    const client = createAppQueryClient();
    render(<App client={client} showPinned />);
    await screen.findByText('Pinned: Acme pinned');

    const before = calls.length;
    await clickAndSettle('Switch');
    await screen.findByText('Globex request');

    expect(calls.slice(before).filter((c) => c.url === '/api/pinned')).toEqual([]);
    await screen.findByText('Pinned: none');
    expect(client.getQueryData(['pinned', 'acme'])).toBeUndefined();
  });

  it('reads once under the new tenant for a hook that mounts after the switch', async () => {
    const client = createAppQueryClient();
    const view = render(<App client={client} />);
    await screen.findByText('Acme type');
    view.rerender(<App client={client} showRequests={false} />);

    await clickAndSettle('Switch');
    await waitFor(() => expect(tenantOfToken(tokenStore.token)).toBe('globex'));
    const before = calls.length;
    view.rerender(<App client={client} showRequests />);
    await screen.findByText('Globex type');
    await screen.findByText('Globex request');

    const types = calls.slice(before).filter((c) => c.url === '/api/content-types');
    expect(types).toEqual([{ url: '/api/content-types', tenant: 'globex' }]);
    expect(client.getQueryData(['schemas', 'list', 'acme'])).toBeUndefined();
  });

  it('ends with only the last tenant answers when two switches land in one turn', async () => {
    const client = createAppQueryClient();
    render(<App client={client} />);
    await screen.findByText('Acme type');
    await screen.findByText('Acme request');

    const before = calls.length;
    await clickAndSettle('Switch twice');
    await screen.findByText('Initech type');
    await screen.findByText('Initech request');
    await screen.findByText('Initech connector');

    expect(tenantOfToken(tokenStore.token)).toBe('initech');
    expect(screen.queryByText('Acme type')).not.toBeInTheDocument();
    expect(screen.queryByText('Globex type')).not.toBeInTheDocument();
    expect(screen.queryByText('Globex request')).not.toBeInTheDocument();
    expect(client.getQueryData(['schemas', 'list', 'acme'])).toBeUndefined();
    expect(client.getQueryData(['schemas', 'list', 'globex'])).toBeUndefined();
    expect(client.getQueryData(['schemas', 'list', 'initech'])).toHaveLength(1);
    // A read made for the middle tenant, if one got out, is cancelled and never kept. For the last
    // tenant each visible key is read exactly once.
    const last = calls.slice(before).filter((c) => c.tenant === 'initech');
    for (const url of ['/api/content-types', '/api/requests', '/api/connectors']) {
      expect(last.filter((c) => c.url === url)).toHaveLength(1);
    }
  });

  it('still reads what a switch emptied when something in the drop throws', async () => {
    const client = createAppQueryClient();
    render(<App client={client} />);
    await screen.findByText('Acme request');

    vi.spyOn(client, 'invalidateQueries').mockImplementation(() => {
      throw new Error('invalidate failed');
    });
    await clickAndSettle('Switch');

    await screen.findByText('Globex request');
    expect(screen.queryByText('Acme request')).not.toBeInTheDocument();
  });

  it('keeps the memberships on screen and reads them again under the new token', async () => {
    render(<App client={createAppQueryClient()} />);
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

describe('what a switch leaves in the cache', () => {
  it('keeps the module list on screen and reads it again under the new token', async () => {
    render(<App client={createAppQueryClient()} />);
    await screen.findByText('Modules: Press');

    const reread = deferred<unknown>();
    answer = (url, tenant, nth) => (url === '/api/modules' && nth === 2 ? reread.promise : answerFor(url, tenant));
    await clickAndSettle('Switch');

    await waitFor(() => expect(calls.filter((c) => c.url === '/api/modules')).toHaveLength(2));
    expect(calls.filter((c) => c.url === '/api/modules')[1].tenant).toBe('globex');
    expect(screen.getByText('Modules: Press')).toBeInTheDocument();

    reread.resolve(page([{ name: 'Press', enabled: true }, { name: 'Brew', enabled: true }]));
    await screen.findByText('Modules: Press, Brew');
  });

  it('does not keep the module report when reading it again fails', async () => {
    render(<App client={createAppQueryClient()} />);
    await screen.findByText('Modules: Press');

    const reread = deferred<unknown>();
    answer = (url, tenant, nth) => (url === '/api/modules' && nth === 2 ? reread.promise : answerFor(url, tenant));
    await clickAndSettle('Switch');
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/modules')).toHaveLength(2));
    expect(screen.getByText('Modules: Press')).toBeInTheDocument();

    reread.reject(new Error('500'));
    await screen.findByText('Modules: none');
    expect(screen.queryByText('Modules: Press')).not.toBeInTheDocument();
  });

  it('keeps the memberships when reading them again fails, since they are the person own list', async () => {
    // Only the wait before the app's one retry is overridden, so both attempts fail without a pause.
    render(<App client={createAppQueryClient({ retryDelay: 0 })} />);
    await screen.findByText('Memberships: North club, South club');

    answer = (url, tenant, nth) => {
      if (url === '/api/me/tenants' && nth >= 2) throw new Error('500');
      return answerFor(url, tenant);
    };
    await clickAndSettle('Switch');
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/me/tenants')).toHaveLength(3));

    expect(screen.getByText('Memberships: North club, South club')).toBeInTheDocument();
  });

  it('keeps the reachability answer and drops a key nothing lists as deployment wide', async () => {
    const client = createAppQueryClient();
    render(<App client={client} />);
    await screen.findByText('Acme request');
    client.setQueryData(REACHABILITY_KEY, { reachable: true, ms: 12 });
    client.setQueryData(['future', 'screen'], ['kept by mistake']);

    await clickAndSettle('Switch');
    await screen.findByText('Globex request');

    expect(client.getQueryData(REACHABILITY_KEY)).toEqual({ reachable: true, ms: 12 });
    expect(client.getQueryData(['future', 'screen'])).toBeUndefined();
  });

  it('is exactly this list, each entry with its reason', () => {
    expect(SURVIVES_SWITCH.map((entry) => [[...entry.key], entry.ifRereadFails])).toEqual([
      [['me', 'tenants'], 'keep'],
      [['modules'], 'unreadable'],
      [['instance', 'reachability'], 'keep'],
    ]);
    expect(SURVIVES_SWITCH.every((entry) => entry.reason.length > 20)).toBe(true);
  });
});

describe('signing out', () => {
  it('leaves nothing cached for the next person who signs in on the same tab', async () => {
    const client = createAppQueryClient();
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
    const client = createAppQueryClient();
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
