'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isConflict, isForbidden, isNotFound, tenantOfToken, tokenStore, type Paginated } from '@/lib/api';
import { siteWriteRequest } from '@/hooks/use-site';
import { SITE_MODE_FIELD } from '@/lib/site-mode';
import { SITE_TYPE } from '@/lib/site-settings';
import type { ContentDetail, ContentDetailRead, ContentListItem } from '@/types/content';
import type { ContentTypeDefinition } from '@/types/schema';

export type TenantSiteState =
    | { kind: 'loading' }
    /** The API refused the read, which is also what a session that is not this tenant's gets. */
    | { kind: 'forbidden' }
    | { kind: 'error'; retry: () => void }
    | { kind: 'no-type' }
    | { kind: 'no-entry'; schema: ContentTypeDefinition }
    | { kind: 'entry'; schema: ContentTypeDefinition; entry: ContentDetailRead };

/** Every query of one tenant's site entry sits under this, so the handle is always in the key. */
const siteKey = (handle: string) => ['tenant-edit', handle, 'site'] as const;
const entryKey = (handle: string, id: string) => [...siteKey(handle), 'entry', id] as const;

// A refusal and a missing route are answers, and asking again changes neither.
const retryOnce = (count: number, error: unknown) => !isForbidden(error) && !isNotFound(error) && count < 1;

/**
 * The `site` entry of the tenant being edited, found the way the Site screen finds its own: the
 * type, then the list filtered by it, oldest first, then the entry. Every call names the tenant, so
 * it is read for that tenant and not for the one the operator signed in to.
 */
export function useTenantSiteEntry(handle: string, enabled = true): TenantSiteState {
    const on = enabled && handle !== '';

    const schemas = useQuery({
        queryKey: [...siteKey(handle), 'type'],
        queryFn: async () =>
            (await api.get<Paginated<ContentTypeDefinition>>('/api/content-types', { forTenant: handle })).data.items,
        enabled: on,
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
    });
    const schema = schemas.data?.find((s) => s.name === SITE_TYPE);

    const list = useQuery({
        queryKey: [...siteKey(handle), 'list'],
        queryFn: async () =>
            (
                await api.get<Paginated<ContentListItem>>('/api/contents', {
                    params: { contentType: SITE_TYPE, page: 1, pageSize: 2, sortOrder: 'asc' },
                    forTenant: handle,
                })
            ).data,
        enabled: on && schema !== undefined,
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
    });
    const id = list.data?.items[0]?.id ?? '';

    const detail = useQuery({
        queryKey: entryKey(handle, id),
        queryFn: async (): Promise<ContentDetailRead> => {
            const response = await api.get<ContentDetail>(`/api/contents/${id}`, { forTenant: handle });
            return { ...response.data, etag: response.headers?.etag };
        },
        enabled: on && id !== '',
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
    });

    if (!on) return { kind: 'loading' };
    if (schemas.isLoading) return { kind: 'loading' };
    if (schemas.isError && isForbidden(schemas.error)) return { kind: 'forbidden' };
    if (schemas.isError || !schemas.data) return { kind: 'error', retry: () => void schemas.refetch() };
    if (!schema) return { kind: 'no-type' };

    if (list.isLoading) return { kind: 'loading' };
    if (list.isError && isForbidden(list.error)) return { kind: 'forbidden' };
    if (list.isError || !list.data) return { kind: 'error', retry: () => void list.refetch() };
    if (!id) return { kind: 'no-entry', schema };

    if (detail.isLoading) return { kind: 'loading' };
    if (detail.isError && isForbidden(detail.error)) return { kind: 'forbidden' };
    if (detail.isError || !detail.data) return { kind: 'error', retry: () => void detail.refetch() };
    return { kind: 'entry', schema, entry: detail.data };
}

/**
 * Writes one tenant's site mode to that tenant's site entry, the way the Site screen writes it: the
 * stored document with the mode laid over it, the entry's status kept, `If-Match` from the read. One
 * write, never retried here: a refused one comes back to the caller.
 */
export function useSaveTenantSiteMode() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ handle, entry, mode }: { handle: string; entry: ContentDetailRead; mode: string }) => {
            const request = siteWriteRequest({ entry, changes: { [SITE_MODE_FIELD]: mode } });
            const { data } = await api.put<{ id: string; version: number }>(request.url, request.body, {
                forTenant: handle,
                headers: request.etag ? { 'If-Match': request.etag } : undefined,
            });
            return data;
        },
        onError: (error, { handle }) => {
            // A refused write means the entry moved on. Read it again so the next save is written against it.
            if (isConflict(error)) void queryClient.invalidateQueries({ queryKey: siteKey(handle) });
        },
        onSuccess: (written, { handle, entry, mode }) => {
            // What was written is what the rail shows now. The entry is read again for its new ETag.
            queryClient.setQueryData<ContentDetailRead>(entryKey(handle, entry.id), {
                ...entry,
                data: { ...entry.data, [SITE_MODE_FIELD]: mode },
                version: typeof written?.version === 'number' ? written.version : entry.version,
            });
            void queryClient.invalidateQueries({ queryKey: entryKey(handle, entry.id), exact: true });
            // The tenants table reads the mode of each tenant's published entry.
            void queryClient.invalidateQueries({ queryKey: ['tenants'], exact: true });
            // The Site screen holds the session's own tenant's entry. Another tenant's save leaves it alone.
            if (handle === tenantOfToken(tokenStore.token)) {
                void queryClient.invalidateQueries({ queryKey: ['contents'] });
            }
        },
    });
}
