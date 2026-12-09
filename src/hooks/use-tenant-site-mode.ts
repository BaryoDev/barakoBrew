'use client';

import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, isConflict, isForbidden, isNotFound, tenantOfToken, tokenStore, type Paginated } from '@/lib/api';
import { siteWriteRequest } from '@/hooks/use-site';
import { SITE_MODE_FIELD } from '@/lib/site-mode';
import { SITE_TYPE } from '@/lib/site-settings';
import { sessionBound } from '@/lib/session-bound';
import type { ContentDetail, ContentDetailRead, ContentListItem } from '@/types/content';
import type { ContentTypeDefinition } from '@/types/schema';

export type TenantSiteState =
    | { kind: 'loading' }
    /** The API refused the read, which is also what a session that is not this tenant's gets. */
    | { kind: 'forbidden' }
    | { kind: 'error'; retry: () => void }
    | { kind: 'no-type' }
    | { kind: 'no-entry'; schema: ContentTypeDefinition }
    | {
          kind: 'entry';
          schema: ContentTypeDefinition;
          entry: ContentDetailRead;
          /** How many site entries the tenant holds. The rail edits the oldest. */
          stored: number;
      };

/** Every query of one tenant's site entry sits under this, so the handle is always in the key. */
const siteKey = (handle: string) => ['tenant-edit', handle, 'site'] as const;
const entryKey = (handle: string, id: string) => [...siteKey(handle), 'entry', id] as const;

// A refusal and a missing route are answers, and asking again changes neither.
const retryOnce = (count: number, error: unknown) => !isForbidden(error) && !isNotFound(error) && count < 1;

/**
 * The `site` entry of the tenant the session is in, found the way the Site screen finds its own:
 * the type, then the list filtered by it, oldest first, then the entry. The API reads the tenant
 * from the session, so this is asked only when the rail's tenant is the session's: a call for any
 * other tenant is refused.
 */
export function useTenantSiteEntry(handle: string, enabled = true): TenantSiteState {
    const on = enabled && handle !== '';

    const schemas = useQuery({
        queryKey: [...siteKey(handle), 'type'],
        queryFn: async () =>
            (await api.get<Paginated<ContentTypeDefinition>>('/api/content-types')).data.items,
        enabled: on,
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
    });
    const schema = schemas.data?.find((s) => s.name === SITE_TYPE);

    const list = useQuery({
        queryKey: [...siteKey(handle), 'list'],
        queryFn: async () =>
            (
                await api.get<Paginated<ContentListItem>>('/api/contents', {
                    params: { contentType: SITE_TYPE, page: 1, pageSize: 2, sortOrder: 'asc' },
                })
            ).data,
        enabled: on && schema !== undefined,
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
    });
    const id = list.data?.items[0]?.id ?? '';

    const detail = useQuery({
        queryKey: entryKey(handle, id),
        queryFn: async (): Promise<ContentDetailRead> => {
            const response = await api.get<ContentDetail>(`/api/contents/${id}`);
            return { ...response.data, etag: response.headers?.etag };
        },
        enabled: on && id !== '',
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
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
    return { kind: 'entry', schema, entry: detail.data, stored: list.data.totalItems };
}

interface SaveSiteModeInput {
    handle: string;
    entry: ContentDetailRead;
    mode: string;
}

/**
 * Writes one tenant's site mode to that tenant's site entry, the way the Site screen writes it: the
 * stored document with the mode laid over it, the entry's status kept, `If-Match` from the read. One
 * write, never retried here: a refused one comes back to the caller.
 */
export function useSaveTenantSiteMode() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ entry, mode }: SaveSiteModeInput) => {
            const request = siteWriteRequest({ entry, changes: { [SITE_MODE_FIELD]: mode } });
            const { data } = await api.put<{ id: string; version: number }>(
                request.url,
                request.body,
                request.etag ? { headers: { 'If-Match': request.etag } } : undefined,
            );
            return data;
        },
        onError: (error, { handle }) => {
            // A refused write means the entry moved on. Read it again so the next save is written against it.
            if (isConflict(error)) void queryClient.invalidateQueries({ queryKey: siteKey(handle) });
        },
        ...sessionBound((written: { id: string; version: number } | undefined, { handle, entry, mode }: SaveSiteModeInput) => {
            // What was written is what the rail shows now. The entry is read again for its new ETag.
            queryClient.setQueryData<ContentDetailRead>(entryKey(handle, entry.id), {
                ...entry,
                data: { ...entry.data, [SITE_MODE_FIELD]: mode },
                version: typeof written?.version === 'number' ? written.version : entry.version,
            });
            void queryClient.invalidateQueries({ queryKey: entryKey(handle, entry.id), exact: true });
            // The tenants table reads the mode of each tenant's published entry.
            void queryClient.invalidateQueries({ queryKey: ['tenants'], exact: true });
            // The entry is the session tenant's, which is the one the Site screen holds.
            void queryClient.invalidateQueries({ queryKey: ['contents'] });
        }),
    });
}

/** What `GET` and `PUT /api/tenants/{handle}/site-mode` answer. */
export interface TenantSiteModeResponse {
    tenant: string;
    /** The site entry the mode is read from and written to, or null when the tenant has no published one. */
    entryId: string | null;
    /** The stored mode, or null when there is none. */
    mode: string | null;
    /** More than one published site entry: a write is refused until one is left. */
    multiplePublished: boolean;
    /** The entry's event stream version, zero when there is none. */
    version: number;
}

export type TenantSiteModeState =
    | { kind: 'loading' }
    /** The API refused the read: the caller does not manage this tenant. */
    | { kind: 'forbidden' }
    /** The API does not know the tenant: it is not registered, or it was erased. */
    | { kind: 'not-found' }
    | { kind: 'error'; retry: () => void }
    | { kind: 'no-entry' }
    | { kind: 'multiple'; mode: string | null }
    | {
          kind: 'ready';
          mode: string | null;
          /** The ETag the read came with, sent back as `If-Match`. */
          etag: string | undefined;
          version: number;
      };

/** Everything read for one tenant through the by-handle site mode route sits under this. */
export const tenantSiteModeKey = (handle: string) => ['tenant-by-handle', handle, 'site-mode'] as const;

interface SiteModeRead {
    body: TenantSiteModeResponse;
    etag: string | undefined;
}

/**
 * The site mode of the named tenant, read through `GET /api/tenants/{handle}/site-mode` (contract 17).
 * It is asked for whichever tenant the rail shows. The route is the rail's alone: the session routes
 * of `useTenantSiteEntry` are never asked for it.
 */
export function useTenantSiteMode(handle: string, enabled = true): TenantSiteModeState {
    const on = enabled && handle !== '';
    const read = useQuery({
        queryKey: tenantSiteModeKey(handle),
        queryFn: async (): Promise<SiteModeRead> => {
            const response = await api.get<TenantSiteModeResponse>(`/api/tenants/${encodeURIComponent(handle)}/site-mode`);
            return { body: response.data, etag: response.headers?.etag };
        },
        enabled: on,
        retry: retryOnce,
        staleTime: 0,
        refetchOnMount: 'always',
        refetchOnWindowFocus: false,
    });

    if (!on || read.isLoading) return { kind: 'loading' };
    if (read.isError && isForbidden(read.error)) return { kind: 'forbidden' };
    if (read.isError && isNotFound(read.error)) return { kind: 'not-found' };
    if (read.isError || !read.data) return { kind: 'error', retry: () => void read.refetch() };
    const { body, etag } = read.data;
    if (body.multiplePublished) return { kind: 'multiple', mode: body.mode ?? null };
    if (!body.entryId) return { kind: 'no-entry' };
    return { kind: 'ready', mode: body.mode ?? null, etag, version: typeof body.version === 'number' ? body.version : 0 };
}

/** The 409 the by-handle write answers: a stale event-sourced version, several published entries, an erase running. */
const isConcurrencyRefusal = (error: unknown) => axios.isAxiosError(error) && error.response?.status === 409;

interface SaveSiteModeByHandleInput {
    handle: string;
    mode: string;
    /** From the read: the ETag goes as `If-Match`, a version above zero in the body. */
    etag: string | undefined;
    version: number;
}

/**
 * Writes the named tenant's site mode through `PUT /api/tenants/{handle}/site-mode`. The body is the
 * mode, and the entry's version when it has one (an event-sourced site type takes it where a document
 * type takes `If-Match`). One write, never retried here. When the handle is the tenant the session is
 * in, the session's site entry reads and the Site screen's queries are refreshed too.
 */
export function useSaveTenantSiteModeByHandle() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ handle, mode, etag, version }: SaveSiteModeByHandleInput) => {
            const response = await api.put<TenantSiteModeResponse>(
                `/api/tenants/${encodeURIComponent(handle)}/site-mode`,
                version > 0 ? { mode, version } : { mode },
                etag ? { headers: { 'If-Match': etag } } : undefined,
            );
            return { body: response.data, etag: response.headers?.etag as string | undefined };
        },
        onError: (error, { handle }) => {
            // A refused write means the entry moved on: 412 for a stale If-Match, 409 for a stale
            // event-sourced version (or several published entries). Read it again, so the next save
            // is written against what is stored and does not send the same stale version again.
            if (isConflict(error) || isConcurrencyRefusal(error)) {
                void queryClient.invalidateQueries({ queryKey: tenantSiteModeKey(handle) });
            }
        },
        ...sessionBound(
            (written: { body: TenantSiteModeResponse; etag: string | undefined }, { handle }: SaveSiteModeByHandleInput) => {
                queryClient.setQueryData<SiteModeRead>(tenantSiteModeKey(handle), written);
                void queryClient.invalidateQueries({ queryKey: tenantSiteModeKey(handle), exact: true });
                // The tenants table reads the mode of each tenant's published entry.
                void queryClient.invalidateQueries({ queryKey: ['tenants'], exact: true });
                if (tenantOfToken(tokenStore.token) === handle) {
                    // The entry is the session tenant's, which is the one the Site screen holds.
                    void queryClient.invalidateQueries({ queryKey: siteKey(handle) });
                    void queryClient.invalidateQueries({ queryKey: ['contents'] });
                }
            },
        ),
    });
}
