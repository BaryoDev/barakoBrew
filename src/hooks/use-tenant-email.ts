'use client';

import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiErrorList, apiErrorMessage, isForbidden, isNotFound, tenantOfToken, tokenStore } from '@/lib/api';
import { saysDefaultTenant } from '@/lib/tenant-email';
import { sessionBound } from '@/lib/session-bound';

/**
 * What `/api/tenant-settings/email` says about the signed-in tenant's mail sender. There is no field
 * for the API key, only whether one is set, and the console never asks for it.
 */
export interface TenantEmailSettings {
    tenant: string;
    apiKeySet: boolean;
    fromAddress: string;
    updatedAt?: string | null;
    updatedBy?: string | null;
}

export type TenantEmailState =
    /** An API without the route (404), or a caller without the capability (403). */
    | { kind: 'unavailable'; /** Which answer it was, when the by-handle route says why. */ status?: 403 | 404 }
    /** The default tenant, which has no override: the API answers 400 and its mail settings are the host's. */
    | { kind: 'default' }
    | { kind: 'ready'; settings: TenantEmailSettings };

/**
 * The key of one tenant's sender. The handle is in it, so a sender read for one tenant never sits
 * under another's rail, including after the session moves to another tenant.
 */
export const tenantEmailKey = (handle: string) => ['tenant-edit', handle, 'email'] as const;

/**
 * The key of one tenant's sender read by handle. Apart from `tenantEmailKey` on purpose: the session
 * route and the by-handle route are different reads, and one answer never stands in for the other.
 */
export const tenantEmailByHandleKey = (handle: string) => ['tenant-by-handle', handle, 'email'] as const;

/** Turns what a read of a tenant's sender answered into the state the rail draws. */
async function readSender(path: string): Promise<TenantEmailState> {
    try {
        const { data } = await api.get<TenantEmailSettings>(path);
        return { kind: 'ready', settings: data };
    } catch (error) {
        if (isNotFound(error)) return { kind: 'unavailable', status: 404 };
        if (isForbidden(error)) return { kind: 'unavailable', status: 403 };
        // Only the default tenant's own answer. Any other 400 is a failure to read.
        if (
            axios.isAxiosError(error) &&
            error.response?.status === 400 &&
            saysDefaultTenant([...apiErrorList(error), apiErrorMessage(error, '')])
        ) {
            return { kind: 'default' };
        }
        throw error;
    }
}

/**
 * The sender of the tenant the session is in. The API reads the tenant from the session, so this is
 * asked only when the rail's tenant is that one: a call for any other tenant is refused.
 */
export function useTenantEmail(handle: string, enabled = true) {
    return useQuery({
        queryKey: tenantEmailKey(handle),
        queryFn: () => readSender('/api/tenant-settings/email'),
        enabled: enabled && handle !== '',
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
    });
}

/**
 * Sets or clears the sender. Only `fromAddress` is ever sent: leaving `apiKey` out leaves the stored
 * key alone, and an empty `fromAddress` hands the tenant back to the host default.
 */
export function useSaveTenantEmail() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ fromAddress }: { handle: string; fromAddress: string }) =>
            (await api.put<TenantEmailSettings>('/api/tenant-settings/email', { fromAddress })).data,
        ...sessionBound((settings: TenantEmailSettings, { handle }: { handle: string }) => {
            // The answer is the whole sender as stored, so it replaces what the rail read.
            const next: TenantEmailState = { kind: 'ready', settings };
            queryClient.setQueryData(tenantEmailKey(handle), next);
        }),
    });
}

/**
 * The sender of the named tenant, read through `GET /api/tenants/{handle}/email` (contract 17). It is
 * asked for whichever tenant the rail shows, the session's or not. A tenant the caller does not
 * manage answers 404, and that is left out the way a 403 is.
 */
export function useTenantEmailByHandle(handle: string, enabled = true) {
    return useQuery({
        queryKey: tenantEmailByHandleKey(handle),
        queryFn: () => readSender(`/api/tenants/${encodeURIComponent(handle)}/email`),
        enabled: enabled && handle !== '',
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
    });
}

/**
 * Sets or clears the named tenant's sender through `PUT /api/tenants/{handle}/email`. The body is the
 * one the session route takes: only `fromAddress`, so the stored key is left alone. When the handle
 * is the tenant the session is in, the session read is refreshed too.
 */
export function useSaveTenantEmailByHandle() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ handle, fromAddress }: { handle: string; fromAddress: string }) =>
            (await api.put<TenantEmailSettings>(`/api/tenants/${encodeURIComponent(handle)}/email`, { fromAddress })).data,
        ...sessionBound((settings: TenantEmailSettings, { handle }: { handle: string; fromAddress: string }) => {
            const next: TenantEmailState = { kind: 'ready', settings };
            queryClient.setQueryData(tenantEmailByHandleKey(handle), next);
            void queryClient.invalidateQueries({ queryKey: tenantEmailByHandleKey(handle), exact: true });
            if (tenantOfToken(tokenStore.token) === handle) {
                void queryClient.invalidateQueries({ queryKey: tenantEmailKey(handle), exact: true });
            }
        }),
    });
}
