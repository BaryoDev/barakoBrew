'use client';

import { useSyncExternalStore } from 'react';
import { useQuery, useMutation, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import axios from 'axios';
import { api, apiErrorMessage, tokenStore, subscribeToAuth, tenantOfToken, type Paginated } from '@/lib/api';
import { tenantWriteBody, type Tenant, type TenantWrite } from '@/types/tenant';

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

const isMyTenants = (key: QueryKey) => key.length === MY_TENANTS_KEY.length && key.every((part, i) => part === MY_TENANTS_KEY[i]);

/**
 * Throws away everything cached for the tenant the caller just left, so none of it can be drawn
 * under the next one. Most keys do not carry the tenant, so this works from what is cached rather
 * than from a list of keys, and a key added later is covered with no change here.
 *
 * Run it after the new token is stored and in the same turn: the reset cancels what is in flight
 * (an answer for the old tenant is dropped when it arrives, never cached) and refetches what is on
 * screen, and that refetch has to go out with the new tenant's header. A reset query has no data, so
 * a screen shows its loading or error state, not the old rows.
 *
 * The caller's memberships are the one thing kept: they belong to the person, the tenant switcher
 * draws nothing without them, and they are read again in the background.
 */
export function dropCachedTenantData(queryClient: QueryClient) {
  void queryClient.resetQueries({ predicate: (query) => !isMyTenants(query.queryKey) });
  void queryClient.invalidateQueries({ queryKey: MY_TENANTS_KEY, exact: true });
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
    mutationFn: async (slug: string) => {
      const { data } = await api.post<SwitchResponse>('/api/me/switch', switchTenantBody(slug));
      tokenStore.set(data.token);
      // Right after the token and before anything else can run, so no request leaves for the new
      // tenant with the old one's answers still cached.
      dropCachedTenantData(queryClient);
      return data;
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
