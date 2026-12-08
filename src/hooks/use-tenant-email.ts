'use client';

import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isForbidden, isNotFound } from '@/lib/api';

/**
 * What `/api/tenant-settings/email` says about a tenant's mail sender. There is no field for the API
 * key, only whether one is set, and the console never asks for it.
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
    | { kind: 'unavailable' }
    /** The default tenant, which has no override: the API answers 400 and its mail settings are the host's. */
    | { kind: 'default' }
    | { kind: 'ready'; settings: TenantEmailSettings };

/**
 * The key of one tenant's sender. The handle is in it, so a sender read for one tenant never sits
 * under another's rail while the other's answer is on its way.
 */
export const tenantEmailKey = (handle: string) => ['tenant-edit', handle, 'email'] as const;

/**
 * The sender of the tenant being edited, read for that tenant and not for the session's. The API
 * resolves the tenant from the request, so the handle goes in `X-Tenant` on this call alone.
 */
export function useTenantEmail(handle: string, enabled = true) {
    return useQuery({
        queryKey: tenantEmailKey(handle),
        queryFn: async (): Promise<TenantEmailState> => {
            try {
                const { data } = await api.get<TenantEmailSettings>('/api/tenant-settings/email', { forTenant: handle });
                return { kind: 'ready', settings: data };
            } catch (error) {
                if (isNotFound(error) || isForbidden(error)) return { kind: 'unavailable' };
                if (axios.isAxiosError(error) && error.response?.status === 400) return { kind: 'default' };
                throw error;
            }
        },
        enabled: enabled && handle !== '',
        staleTime: 0,
        refetchOnMount: 'always',
    });
}

/**
 * Sets or clears a tenant's sender. Only `fromAddress` is ever sent: leaving `apiKey` out leaves the
 * stored key alone, and an empty `fromAddress` hands the tenant back to the host default.
 */
export function useSaveTenantEmail() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ handle, fromAddress }: { handle: string; fromAddress: string }) =>
            (await api.put<TenantEmailSettings>('/api/tenant-settings/email', { fromAddress }, { forTenant: handle })).data,
        onSuccess: (settings, { handle }) => {
            // The answer is the whole sender as stored, so it replaces what the rail read.
            const next: TenantEmailState = { kind: 'ready', settings };
            queryClient.setQueryData(tenantEmailKey(handle), next);
        },
    });
}
