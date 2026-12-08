/**
 * The name a block of an entry's blocks field can be given, so a post body can place it with a
 * line that is exactly `{{block:ID}}`.
 *
 * The shape mirrors barakoPress `src/blocks/block-id.ts` (`isBlockId`), for a fast answer in the
 * field. The API decides what is stored and the site decides what is drawn. The id is author text:
 * it is compared and shown as text here, and is never a React key, an element id or an attribute.
 */

import { definitionFor, type BlockSchema } from '@/lib/blocks';

/** Longest id, in characters. */
export const MAX_BLOCK_ID = 64;

const BLOCK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** A letter or digit first, then letters, digits, `_` and `-`, at most 64 long. Not trimmed, as the site does not. */
export function isBlockId(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_BLOCK_ID && BLOCK_ID.test(value);
}

export const ID_RULE = 'Use a letter or number first, then letters, numbers, dashes or underscores, up to 64.';
export const ID_TAKEN = 'Another block in this list has this id. The site places only the first.';

/** The body line that places a block. */
export function markerFor(id: string): string {
    return `{{block:${id}}}`;
}

/** The `id` a stored block carries, as stored, or undefined when it has none. */
export function idOf(item: unknown): unknown {
    return typeof item === 'object' && item !== null && !Array.isArray(item)
        ? (item as Record<string, unknown>).id
        : undefined;
}

/** A stored id as text to show: a string as it is, anything else (or an empty string) as JSON. */
export function shownId(raw: unknown): string {
    return typeof raw === 'string' && raw !== '' ? raw : (JSON.stringify(raw) ?? String(raw));
}

/*
 * The site names only blocks of the list it can draw, so only those hold an id here. Compared
 * exactly: the same characters, case and all.
 */
function holds(schema: BlockSchema, item: unknown, id: string): boolean {
    return definitionFor(schema, item) !== null && idOf(item) === id;
}

export type IdState = 'none' | 'ok' | 'invalid' | 'repeated';

/**
 * What the site makes of the id a block already carries. `invalid` is ignored by the site;
 * `repeated` has the id of an earlier block, which the site places instead.
 */
export function idState(schema: BlockSchema, list: readonly unknown[], index: number): IdState {
    const raw = idOf(list[index]);
    if (raw === undefined) return 'none';
    if (!isBlockId(raw)) return 'invalid';
    return list.slice(0, index).some((other) => holds(schema, other, raw)) ? 'repeated' : 'ok';
}

/** Why this text cannot be the id of the block at `index`, or null when it can. */
export function idRefusal(schema: BlockSchema, list: readonly unknown[], index: number, draft: string): string | null {
    if (!isBlockId(draft)) return ID_RULE;
    return list.some((other, i) => i !== index && holds(schema, other, draft)) ? ID_TAKEN : null;
}
