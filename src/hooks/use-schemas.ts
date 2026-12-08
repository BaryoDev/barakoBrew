import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { api, type Paginated } from '@/lib/api';
import { sessionBound } from '@/lib/session-bound';
import { useCurrentTenant } from '@/hooks/use-tenants';
import { findType } from '@/lib/lines';
import type {
    ContentTypeDefinition,
    ContentTypeIcon,
    CreateSchemaRequest,
    FieldOption,
    LifecycleBlocker,
    LifecycleDefinition,
    LinesDefinition,
    SetLifecycleResult,
    UniquenessRule,
} from '@/types/schema';

// enabled is for chrome that only needs the list when the caller may read it. The default is every
// existing caller's behaviour.
export function useSchemas(enabled = true) {
    // The tenant is in the key, so a list read under one tenant is never filed under another. A
    // switch also empties the cache (dropCachedTenantData), and this hook's own observer then reads
    // the new key when it renders with the new tenant. After the 'schemas' prefix the mutations
    // invalidate on.
    const tenant = useCurrentTenant();
    return useQuery({
        queryKey: ['schemas', 'list', tenant],
        queryFn: async () => {
            const response = await api.get<Paginated<ContentTypeDefinition>>('/api/content-types');
            // The envelope stops here. Every caller wants the list, and unwrapping once in the hook
            // keeps the page components out of the pagination contract entirely.
            return response.data.items;
        },
        enabled,
    });
}

const FIND_PAGE_SIZE = 100;
const FIND_MAX_PAGES = 20;

/**
 * One type by name, read from the list page by page. For a type the first page did not carry,
 * since the API has no route that answers for one type. Null when no page has it. Only asked for
 * when `enabled`, which is when the cached list lacks the name.
 */
export function useFindType(name: string | null | undefined, enabled: boolean) {
    const tenant = useCurrentTenant();
    return useQuery({
        queryKey: ['schemas', 'find', tenant, name?.toLowerCase() ?? null],
        queryFn: async () => {
            for (let page = 1; page <= FIND_MAX_PAGES; page++) {
                const response = await api.get<Paginated<ContentTypeDefinition>>('/api/content-types', {
                    params: { page, pageSize: FIND_PAGE_SIZE },
                });
                const hit = findType(response.data.items, name);
                if (hit) return hit;
                if (!response.data.hasNextPage) break;
            }
            return null;
        },
        enabled: enabled && !!name,
        retry: false,
    });
}

// The backend has no single-schema endpoint; select from the cached list.
export function useSchema(name: string) {
    const query = useSchemas();
    return {
        ...query,
        data: query.data?.find((s) => s.name === name),
    };
}

// Public delivery is the one property of an existing content type that can be changed. Everything
// else about a type is create-only, which is why this is its own endpoint rather than part of a
// general update: turning on anonymous access to a whole type is a decision worth making on purpose.
export function useSetPublicDelivery(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (enabled: boolean) => {
            const response = await api.put<{ name: string; isPubliclyDeliverable: boolean }>(
                `/api/content-types/${encodeURIComponent(name)}/public-delivery`,
                { enabled },
            );
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

// Content types are otherwise create-only on the API — no general update or delete endpoints exist.
export function useCreateSchema() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (data: CreateSchemaRequest) => {
            const response = await api.post<{ id: string; name: string }>('/api/content-types', data);
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

export interface SetFieldOptionsResult {
    name: string;
    field: string;
    options: FieldOption[];
    /** Values that were options before the call and are not now. */
    removed: string[];
    /** Entries holding a removed value. Zero unless the call was forced. */
    entriesHoldingRemoved: number;
}

/**
 * Replaces a choice field's options with the full ordered list.
 *
 * Removing an option that entries hold is a 409 naming how many, unless `force` is set. Those
 * entries keep their value and are refused on their next save until a value still offered is picked.
 */
export function useSetFieldOptions(name: string, field: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ options, force }: { options: FieldOption[]; force: boolean }) => {
            const response = await api.put<SetFieldOptionsResult>(
                `/api/content-types/${encodeURIComponent(name)}/fields/${encodeURIComponent(field)}/options`,
                { options, force },
            );
            return response.data;
        },
        onSuccess: () => {
            invalidateAfterFieldEdit(queryClient);
        },
    });
}

/**
 * Reads the types again, and the field changes with them. A field edit can start a change on the
 * type (sensitivity, currency, options and the like), and the panel on the type's page should show
 * it running without waiting for its next read.
 */
function invalidateAfterFieldEdit(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: ['schemas'] });
    queryClient.invalidateQueries({ queryKey: ['field-changes'] });
}

const typePath = (name: string) => `/api/content-types/${encodeURIComponent(name)}`;
const fieldPath = (name: string, field: string) => `${typePath(name)}/fields/${encodeURIComponent(field)}`;

export interface FieldPresentation {
    editor: string | null;
    section: string | null;
    role: string | null;
}

/**
 * Sets a stored field's editor hint, section and role. The three go together: one left out is
 * cleared, so the caller sends the two it is not changing as they stand.
 */
export function useSetFieldPresentation(name: string, field: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (presentation: FieldPresentation) => {
            const response = await api.put<FieldPresentation & { name: string; field: string }>(
                `${fieldPath(name, field)}/presentation`,
                presentation,
            );
            return response.data;
        },
        onSuccess: () => {
            invalidateAfterFieldEdit(queryClient);
        },
    });
}

/** Sets or clears where a type's entries live on the site. Null clears it. */
export function useSetRouteTemplate(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (routeTemplate: string | null) => {
            const response = await api.put<{ name: string; routeTemplate: string | null }>(
                `${typePath(name)}/route-template`,
                { routeTemplate },
            );
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

export interface SetFieldCurrencyResult {
    name: string;
    field: string;
    currency: string | null;
    scale: number | null;
    /** Entries holding an amount the scale refuses. Zero unless the call was forced. */
    entriesNotFitting: number;
    /** Entries holding an amount stored under another code. Zero unless the call was forced. */
    entriesRelabelled: number;
}

/**
 * Declares, changes or clears a money field's currency. A change entries do not fit is a 409 that
 * says how many, unless `force` is set; no entry is rewritten either way.
 */
export function useSetFieldCurrency(name: string, field: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (body: { currency: string | null; scale: number | null; force: boolean }) => {
            const response = await api.put<SetFieldCurrencyResult>(`${fieldPath(name, field)}/currency`, body);
            return response.data;
        },
        onSuccess: () => {
            invalidateAfterFieldEdit(queryClient);
        },
    });
}

export interface SetUniquenessResult {
    name: string;
    uniqueness: UniquenessRule[] | null;
    /** For each rule added or changed, how many entries already share their values. */
    duplicates: { rule: string; entries: number }[];
}

/**
 * Replaces a type's uniqueness rules with the full list; an empty list removes them. A rule entries
 * already break is a 409 with the count per rule, unless `force` is set.
 */
export function useSetUniqueness(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ uniqueness, force }: { uniqueness: UniquenessRule[]; force: boolean }) => {
            const response = await api.put<SetUniquenessResult>(`${typePath(name)}/uniqueness`, {
                uniqueness,
                force,
            });
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

/**
 * Sets a type's lines, or clears them with null. The refusals (a line type that does not exist, a
 * parent field that is not a single reference back, a total without an amount) come back as 400s
 * that name the reason, and a field change in progress is a 409.
 */
export function useSetLines(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (lines: LinesDefinition | null) => {
            const response = await api.put<{ name: string; lines: LinesDefinition | null }>(
                `${typePath(name)}/lines`,
                { lines },
            );
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

/** One entry sharing its values under a rule with another. Ids and times only, never values. */
export interface DuplicateEntry {
    id: string;
    createdAt: string;
}

export const DUPLICATES_PAGE_SIZE = 20;

/** The entries sharing their values under a rule, oldest first, a page at a time. */
export function useUniquenessDuplicates(name: string, rule: string, page: number, enabled = true) {
    return useQuery({
        queryKey: ['schemas', 'uniqueness-duplicates', name, rule, page],
        queryFn: async () =>
            (
                await api.get<Paginated<DuplicateEntry>>(
                    `${typePath(name)}/uniqueness/${encodeURIComponent(rule)}/duplicates`,
                    { params: { page, pageSize: DUPLICATES_PAGE_SIZE } },
                )
            ).data,
        enabled,
    });
}

/**
 * Sets or clears the icon a type is drawn with. A glyph is `{ name }` and custom markup is
 * `{ svg }`; null clears it. The API sanitises the markup and answers with what it stored, and a
 * refusal comes back as an error whose message is the reason.
 */
export function useSetIcon(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (icon: ContentTypeIcon | null) => {
            const response = await api.put<{ name: string; icon: ContentTypeIcon | null }>(
                `${typePath(name)}/icon`,
                { icon },
            );
            return response.data;
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['schemas'] });
        },
    });
}

/** What a field is sent with when it is added to a type that already exists. */
export interface AddFieldRequest {
    fieldName: string;
    displayName: string;
    type: string;
    isRequired: boolean;
    referenceType?: string;
    options?: FieldOption[];
    itemType?: string;
}

/**
 * Adds one field to a type that already exists, POST /api/content-types/{name}/fields. The API
 * refuses a name the type has, a required field with no default on a type that holds entries, and
 * anything the create validator would, and says why; the message is the caller's to show.
 */
export function useAddField(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (field: AddFieldRequest) => {
            const response = await api.post<{ contentType: string; added: string; fields: string[] }>(
                `${typePath(name)}/fields`,
                field,
            );
            return response.data;
        },
        onSuccess: () => {
            invalidateAfterFieldEdit(queryClient);
        },
    });
}

export interface SetFieldSensitivityResult {
    name: string;
    field: string;
    from: string;
    to: string;
    /** Present when the change is still applying to entries in the background. */
    change?: { status?: string } | null;
}

/**
 * Sets a field's sensitivity, PUT .../fields/{field}/sensitivity. Lowering it makes values already
 * written readable to more callers, so the API refuses unless `acknowledgeDisclosure` is set and
 * says how many entries are affected.
 */
export function useSetFieldSensitivity(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({
            field,
            sensitivity,
            acknowledgeDisclosure,
            visibleToRoles,
            mask,
        }: {
            field: string;
            sensitivity: string;
            acknowledgeDisclosure: boolean;
            /** Sent with every change: the API replaces the field's list with what it is given. */
            visibleToRoles: string[];
            mask?: string;
        }) => {
            const response = await api.put<SetFieldSensitivityResult>(`${fieldPath(name, field)}/sensitivity`, {
                sensitivity,
                acknowledgeDisclosure,
                visibleToRoles,
                ...(mask ? { mask } : {}),
            });
            return response.data;
        },
        onSuccess: () => {
            invalidateAfterFieldEdit(queryClient);
        },
    });
}

/** What a lifecycle edit came back with, other than an error the caller has no use for. */
export type SetLifecycleOutcome =
    | { kind: 'answered'; result: SetLifecycleResult }
    /** 409: the edit would strand something, or a field change is running. */
    | { kind: 'blocked'; errors: string[]; blockers: LifecycleBlocker[]; warnings: LifecycleBlocker[] }
    /** 412: the lifecycle changed since the edit started. Carries what is stored now. */
    | { kind: 'stale'; errors: string[]; lifecycle: LifecycleDefinition | null; version: string };

function reasons(data: unknown): string[] {
    const errors = (data as { errors?: { reason?: string }[] } | undefined)?.errors;
    return Array.isArray(errors) ? errors.map((e) => e?.reason ?? '').filter(Boolean) : [];
}

/**
 * Edits a stored type's lifecycle, PUT /api/content-types/{name}/lifecycle. A dry run runs every check
 * and stores nothing, and needs no version. A save sends the version the edit started from as a
 * quoted If-Match, which core answers with 428 when it is missing and 412 when it is stale.
 *
 * A 409 and a 412 are answers with a body the page shows, so they are returned, not thrown. Every
 * other refusal (400, 403, 404, 428) throws, and `apiErrorMessage` reads its sentence.
 */
export function useSetLifecycle(name: string) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({
            lifecycle,
            dryRun,
            version,
        }: {
            lifecycle: LifecycleDefinition;
            dryRun: boolean;
            /** The version the edit started from. Sent as If-Match on a save, never on a dry run. */
            version?: string | null;
        }): Promise<SetLifecycleOutcome> => {
            const headers = !dryRun && version ? { 'If-Match': `"${version}"` } : undefined;
            try {
                const response = await api.put<SetLifecycleResult>(
                    `${typePath(name)}/lifecycle`,
                    { lifecycle, dryRun },
                    headers ? { headers } : undefined,
                );
                return { kind: 'answered', result: response.data };
            } catch (error) {
                if (axios.isAxiosError(error) && error.response?.status === 409) {
                    const data = error.response.data as {
                        blockers?: LifecycleBlocker[];
                        warnings?: LifecycleBlocker[];
                    };
                    return {
                        kind: 'blocked',
                        errors: reasons(data),
                        blockers: data?.blockers ?? [],
                        warnings: data?.warnings ?? [],
                    };
                }
                if (axios.isAxiosError(error) && error.response?.status === 412) {
                    const data = error.response.data as
                        | { lifecycle?: LifecycleDefinition | null; version?: string }
                        | undefined;
                    // Without the version there is nothing to start again from, so it is an error.
                    if (!data?.version) throw error;
                    return {
                        kind: 'stale',
                        errors: reasons(data),
                        lifecycle: data?.lifecycle ?? null,
                        version: data.version,
                    };
                }
                throw error;
            }
        },
        ...sessionBound((outcome: SetLifecycleOutcome, variables: { dryRun: boolean }) => {
            const stored = outcome.kind === 'answered' && !variables.dryRun && outcome.result.changed;
            if (stored) {
                // Before the refetch lands, so a second edit started at once begins from this save's
                // version and not the one it replaced.
                const { lifecycle, version } = outcome.result;
                queryClient.setQueriesData<ContentTypeDefinition[]>({ queryKey: ['schemas', 'list'] }, (types) =>
                    types?.map((t) => (t.name === name ? { ...t, lifecycle, version } : t)),
                );
            }
            if (stored || outcome.kind === 'stale') {
                queryClient.invalidateQueries({ queryKey: ['schemas'] });
            }
        }),
    });
}
