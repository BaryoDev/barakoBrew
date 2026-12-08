/**
 * Site mode, the holding page and share links, as barakoCMS documents them for the `site` type.
 *
 * Live and Holding are presentation for the site's renderer: the API hides nothing because of them.
 * Private is enforced by the API, which answers 404 on every public route unless the request carries
 * a site share key or a signed-in viewer who may read `site`. Private exists only on site types whose
 * Mode field options include it, so it is not in DEFAULT_MODES.
 */
import { isAbsoluteHttpUrl } from '@/lib/site-settings';
import type { ShareLinkScope } from '@/lib/share-links';
import type { PageTreeState } from '@/hooks/use-pages';
import type { FieldDefinition, FieldOption } from '@/types/schema';

export const SITE_MODE_FIELD = 'Mode';
export const HOLDING_PATH_FIELD = 'HoldingPath';

export const LIVE = 'Live';
export const HOLDING = 'Holding';
export const PRIVATE = 'Private';

/** One line per mode, shown under the Mode control. */
export const MODE_NOTES: Record<string, string> = {
    [LIVE]: 'Visitors see the site. Delivery answers as published.',
    [HOLDING]: 'Visitors see the holding page. Nothing is hidden at the API; a renderer decides what to show.',
    [PRIVATE]:
        'Every public route answers 404 unless the request carries a share key or a signed-in viewer who may read the site.',
};

/** What the Site screen and the tenant rail say when a tenant holds more than one site entry. */
export const multipleSiteEntriesNote = (count: number) =>
    `This tenant holds ${count} site entries. This screen edits the oldest, and a renderer may read another.`;

/** The mode as it is written in the labels above, whatever its case when stored. Any other value as stored. */
export function modeLabel(value: string): string {
    return [LIVE, HOLDING, PRIVATE].find((label) => sameMode(label, value)) ?? value;
}

const DEFAULT_MODES: FieldOption[] = [
    { value: LIVE, label: LIVE },
    { value: HOLDING, label: HOLDING },
];

/** Core compares Mode without regard to case, so every match here does the same. */
export const sameMode = (a: unknown, b: unknown): boolean =>
    typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The note for a stored or picked mode, whatever its case. Undefined for a mode with no note. */
export function modeNote(value: unknown): string | undefined {
    const key = Object.keys(MODE_NOTES).find((k) => sameMode(k, readMode(value)));
    return key ? MODE_NOTES[key] : undefined;
}

/** Unset means Live. Any other stored string is kept as it is, so opening the screen changes nothing. */
export function readMode(value: unknown): string {
    return typeof value === 'string' && value.trim() !== '' ? value : LIVE;
}

/**
 * The options the Mode control offers: the field's own when it is a choice field with options, Live
 * and Holding otherwise, and the stored value when neither list has it.
 */
export function modeOptions(field: FieldDefinition | undefined, stored: unknown): FieldOption[] {
    const options = field?.options?.length ? field.options : DEFAULT_MODES;
    const current = readMode(stored);
    return options.some((o) => sameMode(o.value, current)) ? options : [...options, { value: current, label: current }];
}

export interface HoldingPageOption {
    path: string;
    label: string;
}

const published = (status: string | null) => status?.toLowerCase() === 'published';

/**
 * Every published page with a path, in tree order, labelled with its depth. Empty while the tree is
 * unknown. A draft is left out because barakoPress resolves only published pages, so a holding path
 * pointing at one would not render.
 */
export function holdingPageOptions(state: PageTreeState | undefined): HoldingPageOption[] {
    if (!state || state.kind === 'disabled') return [];
    if (state.kind === 'flat') {
        return state.rows
            .filter(
                (row): row is typeof row & { path: string } =>
                    typeof row.path === 'string' && row.path !== '' && published(row.status),
            )
            .map((row) => ({ path: row.path, label: `${row.title ?? row.slug ?? row.path} (${row.path})` }));
    }

    const out: HoldingPageOption[] = [];
    const visit = (id: string) => {
        const node = state.forest.byId.get(id);
        if (!node) return;
        if (node.path && published(node.status)) {
            // Non-breaking, because a select collapses ordinary leading spaces and the nesting would vanish.
            const indent = '\u00A0\u00A0'.repeat(node.depth);
            out.push({ path: node.path, label: `${indent}${node.title ?? node.slug ?? node.path} (${node.path})` });
        }
        node.childIds.forEach(visit);
    };
    state.forest.rootIds.forEach(visit);
    return out;
}

/**
 * The site's own share links: the whole holding site, at the endpoint barakoCMS 4.2.0 shipped.
 *
 * `siteUrl` is the stored address, not the unsaved one, since a link built from an address nobody
 * saved would point at a site that does not answer to it.
 */
export function siteShareScope(siteUrl: unknown): ShareLinkScope {
    return {
        key: ['site'],
        path: '/api/site/share-links',
        description:
            'Let someone see the site while it is holding or private. A link works until it expires or is revoked, and is not saved with the changes above.',
        revokeWarning:
            'Anyone opening this link loses access: a holding site shows the holding page again, and a private site answers 404. This cannot be undone.',
        link: (key) => {
            const url = shareLinkUrl(siteUrl, key);
            return url ? { value: url, complete: true } : { value: `/_share#${key}`, complete: false };
        },
        incompleteNote: 'The site has no saved address, so this is only the part that goes after it.',
    };
}

/**
 * Links to one entry, or to one page when a path is given. Same `{site Url}/_share#{key}` link as
 * the site's: the renderer opens it and the API answers with what the key is for.
 *
 * Only a caller who may update the entry can list or make these, so a 403 hides the panel. Against
 * an API before 4.6 the route does not exist and the 404 hides it the same way the site panel hides.
 */
export function entryShareScope(entryId: string, siteUrl: unknown): ShareLinkScope {
    return {
        key: ['entry', entryId],
        path: `/api/contents/${encodeURIComponent(entryId)}/share-links`,
        description:
            'Let someone see this entry, whatever its status, without opening the rest of the site. Only fields marked Public are shown. Give a page path to make it a link to that page.',
        revokeWarning: 'Anyone opening this link loses access to this entry. This cannot be undone.',
        link: (key) => {
            const url = shareLinkUrl(siteUrl, key);
            return url ? { value: url, complete: true } : { value: `/_share#${key}`, complete: false };
        },
        incompleteNote: 'The site has no saved address, so this is only the part that goes after it.',
        acceptsPath: true,
        hideWhenForbidden: true,
    };
}

/** The site address without a trailing slash, or null when it is not an absolute http(s) URL. */
export function siteBaseUrl(siteUrl: unknown): string | null {
    if (typeof siteUrl !== 'string' || !isAbsoluteHttpUrl(siteUrl)) return null;
    return siteUrl.trim().replace(/\/+$/, '');
}

/**
 * The link a client is given: `{site Url}/_share#{key}`. The key sits in the fragment so it never
 * reaches a server log or a referrer. Null when the site has no usable address.
 */
export function shareLinkUrl(siteUrl: unknown, key: string): string | null {
    if (typeof siteUrl !== 'string' || !isAbsoluteHttpUrl(siteUrl)) return null;
    return `${siteUrl.trim().replace(/\/+$/, '')}/_share#${key}`;
}
