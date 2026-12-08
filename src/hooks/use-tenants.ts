'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  useQuery,
  useMutation,
  useQueryClient,
  notifyManager,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import axios from 'axios';
import { api, apiErrorMessage, tokenStore, subscribeToAuth, tenantOfToken, type Paginated } from '@/lib/api';
import { tenantWriteBody, type Tenant, type TenantWrite } from '@/types/tenant';
import { SECRET_MUTATION } from '@/lib/secrets';
import { MODULES_KEY } from '@/hooks/use-modules';
import { REACHABILITY_KEY } from '@/hooks/use-instance-reachability';

export {
  TENANT_STATUSES,
  tenantWriteBody,
  SIGN_UPS,
  type DomainState,
  type TenantWrite,
  tenantStatusLabel,
  type Tenant,
  type TenantStatus,
} from '@/types/tenant';

export interface TenantSummary {
  slug: string;
  name: string;
  logoUrl?: string | null;
  branding: Record<string, string>;
  /** The caller's roles in that tenant. Absent from an API before contract 8. */
  roles?: { id: string; name: string }[];
}

interface SwitchResponse {
  token: string;
  expiry: string;
  refreshToken: string;
  refreshTokenExpiry: string;
}

/** Every tenant on the deployment (platform admin). Distinct from useMyTenants (only the caller's). */
export function useTenants({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['tenants'],
    queryFn: async () => (await api.get<Paginated<Tenant>>('/api/tenants')).data.items,
    enabled,
  });
}

/** Create a tenant. The API also provisions the creator as an active admin member, so the new
 * tenant is immediately usable (and login to it isn't blocked by the cross-tenant token guard). */
export function useCreateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TenantWrite) =>
      (await api.post<Tenant>('/api/tenants', tenantWriteBody(input))).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tenants'] });
      queryClient.invalidateQueries({ queryKey: ['me', 'tenants'] });
    },
  });
}

/** Where the signed-in person's own memberships are cached. */
export const MY_TENANTS_KEY = ['me', 'tenants'] as const;

/**
 * What a tenant switch leaves in the cache. Everything else is emptied, so this is the one list to
 * touch when a query is not tenant data: a new tenant key needs nothing, a new deployment-wide key
 * has to be added here with its reason.
 *
 * `reread` entries are fetched again at once under the new token. Their keys carry no tenant, so
 * that read cannot be filed under the old one. `ifRereadFails` says what to do with the kept answer
 * when that read fails: an answer about the caller's reach in the tenant they left must not stay
 * once the tenant they are in could not confirm it.
 */
export const SURVIVES_SWITCH = [
  {
    key: MY_TENANTS_KEY,
    reread: true,
    reason:
      'The caller\'s memberships across all tenants; the switcher draws nothing without them. It is the person\'s own list, which a failed read says nothing about, so the last answer stays.',
    ifRereadFails: 'keep',
  },
  {
    key: MODULES_KEY,
    reread: true,
    reason:
      'GET /api/modules reads the module catalogue built at start, the same in every tenant. Whether the caller may read it depends on their role in the tenant, so it is read again, and a read that fails leaves the report unreadable rather than the previous tenant\'s.',
    ifRereadFails: 'unreadable',
  },
  {
    key: REACHABILITY_KEY,
    reread: false,
    reason: 'GET /health, asked with no token and no tenant, and refreshed on its own interval.',
    ifRereadFails: 'keep',
  },
] as const;

const sameKey = (a: QueryKey, b: readonly unknown[]) => a.length === b.length && a.every((part, i) => part === b[i]);

const survives = (key: QueryKey) => SURVIVES_SWITCH.some((entry) => sameKey(key, entry.key));

/** True when `tenant` appears anywhere in the key after its first part, which is the name of the read. */
function keyNamesTenant(key: QueryKey, tenant: string): boolean {
  const mentions = (value: unknown): boolean => {
    if (value === tenant) return true;
    if (Array.isArray(value)) return value.some(mentions);
    if (value && typeof value === 'object') return Object.values(value).some(mentions);
    return false;
  };
  return key.slice(1).some(mentions);
}

interface Emptied {
  /** The tenants left since the last refetch, so a key naming one of them is never read again. */
  left: Set<string>;
  queries: Set<Query>;
}

/** What a switch emptied that still has a screen on it, until the screens have moved to the new tenant. */
const awaitingRefetch = new WeakMap<QueryClient, Emptied>();
let switchCount = 0;
const switchListeners = new Set<() => void>();

/**
 * Empties everything cached for the tenant the caller just left, so none of it can be drawn under
 * the next one. Most keys do not carry the tenant, so this works from what is cached rather than
 * from a list of keys.
 *
 * It refetches nothing for the emptied queries. React has only been told the token changed: a hook
 * that carries the tenant in its key is still attached to the old key until it renders again, and a
 * refetch now would fill that old key with the new tenant's rows and a fresh timestamp. The refetch
 * of what is on screen is `useRefetchAfterTenantSwitch`, once the screens have moved.
 *
 * Run it after the new token is stored, passing the tenant the old token named. Emptying cancels
 * what is in flight, so an answer for the old tenant is dropped when it arrives and never cached. A
 * query with a screen on it is reset, so the screen shows its loading state at once; one with none
 * is removed.
 */
export function dropCachedTenantData(queryClient: QueryClient, leftTenant: string | null) {
  emptyCache(queryClient, leftTenant, { keepPersonData: true });
}

/**
 * Empties everything cached, for a session that is now another person's. Nothing survives: the
 * person's own list of tenants is theirs and not the next person's. It runs the same way a tenant
 * switch does (what has a screen on it is reset and read again once the screens have moved).
 *
 * The module list's `unreadable` marker is not applied here. That marker exists so a failed read does
 * not leave the previous answer in place, and on a person change there is no previous answer: the
 * entry is reset or removed, so a failed read leaves it without data.
 *
 * Run it after the new token is stored.
 */
export function dropCachedPersonData(queryClient: QueryClient) {
  emptyCache(queryClient, null, { keepPersonData: false });
}

function emptyCache(queryClient: QueryClient, leftTenant: string | null, { keepPersonData }: { keepPersonData: boolean }) {
  const cache = queryClient.getQueryCache();
  const emptied = awaitingRefetch.get(queryClient) ?? { left: new Set<string>(), queries: new Set<Query>() };
  if (leftTenant) emptied.left.add(leftTenant);
  try {
    notifyManager.batch(() => {
      for (const query of cache.findAll()) {
        if (keepPersonData && survives(query.queryKey)) continue;
        if (query.getObserversCount() > 0) {
          query.reset();
          emptied.queries.add(query);
        } else {
          cache.remove(query);
        }
      }
    });
    for (const entry of keepPersonData ? SURVIVES_SWITCH : []) {
      if (!entry.reread) continue;
      void queryClient.invalidateQueries({ queryKey: entry.key, exact: true }).then(() => {
        if (entry.ifRereadFails !== 'unreadable') return;
        if (queryClient.getQueryState(entry.key)?.status !== 'error') return;
        // Stale at once, so the next focus or mount reads it again.
        queryClient.setQueryData(entry.key, { kind: 'unreadable' }, { updatedAt: 0 });
      });
    }
  } finally {
    // Whatever threw above, the queries already reset must still get their read.
    awaitingRefetch.set(queryClient, emptied);
    switchCount += 1;
    switchListeners.forEach((listener) => listener());
  }
}

function subscribeToSwitches(listener: () => void) {
  switchListeners.add(listener);
  return () => {
    switchListeners.delete(listener);
  };
}

/**
 * Starts the reads a switch emptied, once React has committed the new tenant. Mount it once, in a
 * component above the routes: a parent's effect runs after its children's, so by then each hook
 * that carries the tenant in its key has moved to its new key and started that read itself, and
 * what is left to start is the queries whose key never changed. A query already fetching is left alone.
 *
 * A query whose key names a tenant that was left, and not the one now current, is never started
 * here, whatever put it on screen: reading it would file the new tenant's rows under the old
 * tenant's key. It is left empty and idle, not removed, because removing it would make its observer
 * build the same key afresh and read it at its next render.
 */
export function useRefetchAfterTenantSwitch(queryClient: QueryClient) {
  const switches = useSyncExternalStore(subscribeToSwitches, () => switchCount, () => 0);
  useEffect(() => {
    const emptied = awaitingRefetch.get(queryClient);
    if (!emptied) return;
    awaitingRefetch.delete(queryClient);
    const now = tenantOfToken(tokenStore.token);
    const stale = [...emptied.left].filter((tenant) => tenant !== now);
    void queryClient.refetchQueries(
      {
        type: 'active',
        predicate: (query) =>
          emptied.queries.has(query) &&
          query.state.fetchStatus === 'idle' &&
          !stale.some((tenant) => keyNamesTenant(query.queryKey, tenant)),
      },
      { cancelRefetch: false },
    );
  }, [queryClient, switches]);
}

/** The tenants the signed-in user belongs to (their active memberships). Empty on a single-tenant
 * deployment or for a user with no memberships. */
export function useMyTenants() {
  return useQuery({
    queryKey: MY_TENANTS_KEY,
    queryFn: async () => (await api.get<Paginated<TenantSummary>>('/api/me/tenants')).data.items,
    staleTime: 5 * 60 * 1000,
  });
}

/** The tenant the current token is scoped to (its `tenant` claim), reactive to sign-in/switch. */
export function useCurrentTenant(): string | null {
  return useSyncExternalStore(
    subscribeToAuth,
    () => tenantOfToken(tokenStore.token),
    () => null,
  );
}

/**
 * The body of `POST /api/me/switch`. barakoCMS 4.6 takes `Tenant` and keeps `Club` as an alias, and
 * an older API knows only `Club`, so both carry the handle. The same handle in both is not a
 * disagreement the API refuses.
 */
export function switchTenantBody(slug: string) {
  return { Tenant: slug, Club: slug };
}

/** Swap the session token for one scoped to another tenant the user belongs to (no re-auth). The new
 * token carries the tenant claim, so every subsequent request's X-Tenant follows automatically. */
export function useSwitchTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    // The response holds the new tokens. The token store has them, and nothing here needs to keep
    // a second copy in the mutation cache.
    ...SECRET_MUTATION,
    mutationFn: async (slug: string): Promise<void> => {
      const { data } = await api.post<SwitchResponse>('/api/me/switch', switchTenantBody(slug));
      const left = tenantOfToken(tokenStore.token);
      tokenStore.set(data.token);
      dropCachedTenantData(queryClient, left);
    },
  });
}

/** How many domains the API lets one tenant hold (`TenantDomains.MaxPerTenant`). */
export const MAX_TENANT_DOMAINS = 20;

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether .NET's `IPAddress.TryParse` reads the host as IPv4: one to four parts, each decimal, `0x`
 * hex or `0` octal, with the last part filling the bytes that are left. So `127.1` and `0x7f.1` are
 * addresses, and `999.1` and `1.2.3.4.5` are not.
 */
function isIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length > 4) return false;
  return parts.every((part, i) => {
    const value = /^0x[0-9a-f]+$/.test(part)
      ? Number.parseInt(part.slice(2), 16)
      : /^0[0-7]*$/.test(part)
        ? Number.parseInt(part, 8)
        : /^[1-9]\d*$/.test(part)
          ? Number(part)
          : Number.NaN;
    const max = i < parts.length - 1 ? 255 : 256 ** (5 - parts.length) - 1;
    return value <= max;
  });
}

/**
 * Why the API would refuse these domains, one message per problem, mirroring
 * `TenantDomains.Normalise`. A copy that can drift; the server still decides.
 *
 * A host is compared the way `TenantDomainMap.Normalise` stores it: trailing dots and a leading
 * `www.` dropped, so `www.example.com` and `example.com` count as one domain. A host the API parses
 * as an IPv4 address, short forms like `1.2` and `127.1` included, is refused.
 */
export function domainProblems(domains: readonly string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const raw of domains) {
    const typed = raw.trim();
    if (typed === '') {
      problems.push('A domain cannot be empty.');
      continue;
    }
    if (/[:/\\*@?# ]/.test(typed)) {
      problems.push(`'${typed}' is not a bare host. Enter it like example.com, without a scheme, port, path or wildcard.`);
      continue;
    }
    const host = typed.toLowerCase().replace(/\.+$/, '').replace(/^www\./, '');
    if (
      host.length > 253 ||
      isIPv4(host) ||
      !host.includes('.') ||
      !host.split('.').every((label) => DOMAIN_LABEL.test(label))
    ) {
      problems.push(`'${typed}' is not a valid domain name.`);
      continue;
    }
    seen.add(host);
  }
  if (seen.size > MAX_TENANT_DOMAINS) problems.push(`A tenant can have at most ${MAX_TENANT_DOMAINS} domains.`);
  return problems;
}

/** Save a tenant: `PUT /api/tenants/{handle}`. */
export function useUpdateTenant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ slug, input }: { slug: string; input: TenantWrite }) =>
      (await api.put<Tenant>(`/api/tenants/${encodeURIComponent(slug)}`, tenantWriteBody(input))).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tenants'] });
    },
  });
}

export interface DomainVerifyResult {
  domain: string;
  status: string;
  cnameFound?: boolean;
  txtFound?: boolean;
  timedOut?: boolean;
  cnameTarget?: string | null;
  txtName?: string | null;
  verifiedAt?: string | null;
}

/** Check a domain's DNS now. A failed check still answers 200 with status Pending. */
export function useVerifyDomain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ slug, domain }: { slug: string; domain: string }) =>
      (
        await api.post<DomainVerifyResult>(
          `/api/tenants/${encodeURIComponent(slug)}/domains/${encodeURIComponent(domain)}/verify`,
        )
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tenants'] });
    },
  });
}

/** The API's own sentence when another tenant already holds a domain, otherwise null. */
export function domainClash(error: unknown): string | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return null;
  return apiErrorMessage(error, 'Another tenant already holds one of these domains.');
}
