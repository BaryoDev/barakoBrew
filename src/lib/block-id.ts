/**
 * The name a block of an entry's blocks field can be given, so a post body can place it with a
 * line that is exactly `{{block:ID}}`.
 *
 * The shape mirrors barakoPress `src/blocks/block-id.ts` (`isBlockId`), for a fast answer in the
 * field. The API decides what is stored and the site decides what is drawn. The id is author text:
 * it is compared and shown as text here, and is never a React key, an element id or an attribute.
 */

import { definitionFor, validateBlock, type BlockSchema } from '@/lib/blocks';

/** Longest id, in characters. */
export const MAX_BLOCK_ID = 64;

const BLOCK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** A letter or digit first, then letters, digits, `_` and `-`, at most 64 long. Not trimmed, as the site does not. */
export function isBlockId(value: unknown): value is string {
    return typeof value === 'string' && value.length <= MAX_BLOCK_ID && BLOCK_ID.test(value);
}

export const ID_RULE = 'Use a letter or number first, then letters, numbers, dashes or underscores, up to 64.';
export const ID_TAKEN = 'Another block in this list has this id. The site places only the first.';
export const ID_TAKEN_LATER = 'A later block has this id. Change that one first.';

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

/** A stored id as text to show: one that passes the rule as it is, anything else as the JSON it is, so a stray space shows. */
export function shownId(raw: unknown): string {
    return isBlockId(raw) ? raw : (JSON.stringify(raw) ?? String(raw));
}

/*
 * The site names only blocks of the list it can draw. A block of a type the schema lists holds
 * the id it carries for the other blocks; one the schema does not list holds none.
 */
function claims(schema: BlockSchema, item: unknown, id: string): boolean {
    return definitionFor(schema, item) !== null && idOf(item) === id;
}

/*
 * The site also skips a block whose props fail the check behind the problems badge, before it
 * names it, so such a block does not take the id from a later one.
 */
function places(schema: BlockSchema, item: unknown, id: string): boolean {
    const type = definitionFor(schema, item);
    return type !== null && idOf(item) === id && Object.keys(validateBlock(schema, type, item)).length === 0;
}

function perViewer(schema: BlockSchema, item: unknown): boolean {
    return definitionFor(schema, item)?.perViewer === true;
}

/**
 * How the site reads the id a block carries.
 *
 * - `none`: no id.
 * - `ignored`: a block of a type the site cannot draw. The site never reads its id.
 * - `invalid`: not an id. The site ignores it.
 * - `unplaced`: the block has problems, so the site skips it before it names it.
 * - `repeated`: an earlier block the site places has the id.
 * - `viewer`: a block drawn only for a signed-in viewer, with an id no other block has.
 * - `varies`: this block and a per-viewer one share the id, and which one the site places depends on the viewer.
 * - `ok`: the site places this block.
 */
export type IdState = 'none' | 'ignored' | 'invalid' | 'unplaced' | 'repeated' | 'viewer' | 'varies' | 'ok';

export function idState(schema: BlockSchema, list: readonly unknown[], index: number): IdState {
    const item = list[index];
    const raw = idOf(item);
    if (raw === undefined) return 'none';
    const type = definitionFor(schema, item);
    if (type === null) return 'ignored';
    if (!isBlockId(raw)) return 'invalid';
    if (Object.keys(validateBlock(schema, type, item)).length > 0) return 'unplaced';

    const mine = type.perViewer;
    const earlier = list.slice(0, index).filter((other) => places(schema, other, raw));
    const later = list.slice(index + 1).filter((other) => places(schema, other, raw));
    // A shared page draws no per-viewer block, and a signed-in viewer sees all of them in order.
    if (earlier.some((other) => !perViewer(schema, other))) return 'repeated';
    if (earlier.length > 0) return mine ? 'repeated' : 'varies';
    if (mine) return later.some((other) => !perViewer(schema, other)) ? 'varies' : 'viewer';
    return 'ok';
}

/** Why this text cannot be the id of the block at `index`, or null when it can. */
export function idRefusal(schema: BlockSchema, list: readonly unknown[], index: number, draft: string): string | null {
    if (!isBlockId(draft)) return ID_RULE;
    if (list.some((other, i) => i < index && claims(schema, other, draft))) return ID_TAKEN;
    return list.some((other, i) => i > index && claims(schema, other, draft)) ? ID_TAKEN_LATER : null;
}
