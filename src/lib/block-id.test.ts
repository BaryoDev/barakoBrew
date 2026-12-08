import { describe, expect, it } from 'vitest';
import { ID_RULE, ID_TAKEN, MAX_BLOCK_ID, idOf, idRefusal, idState, isBlockId, markerFor, shownId } from '@/lib/block-id';
import { setId, withoutId, type BlockSchema } from '@/lib/blocks';

const SCHEMA: BlockSchema = {
    version: 1,
    bindings: null,
    blocks: [{ type: 'text', label: 'Text', layer: 'block', perViewer: false, fields: [] }],
};

const text = (id?: unknown) => ({ type: 'text', ...(id !== undefined && { id }), props: {} });

describe('isBlockId', () => {
    it('accepts what barakoPress accepts', () => {
        for (const ok of ['a', 'A1', 'intro-2', 'hero_band', '0', 'Z', 'Hero', '9-', 'a_', 'x'.repeat(MAX_BLOCK_ID)]) {
            expect(isBlockId(ok), ok).toBe(true);
        }
    });

    it('refuses what barakoPress refuses', () => {
        const bad = [
            '',
            ' ',
            ' a',
            'a ',
            'a b',
            '-a',
            '_a',
            'a.b',
            'a/b',
            'a\n',
            '\na',
            'é',
            '\uff41',
            'a{b',
            '"><script>',
            'x'.repeat(MAX_BLOCK_ID + 1),
        ];
        for (const value of bad) expect(isBlockId(value), JSON.stringify(value)).toBe(false);
    });

    it('refuses anything that is not a string', () => {
        for (const value of [7, null, undefined, {}, ['a'], true]) expect(isBlockId(value)).toBe(false);
    });
});

describe('markerFor and shownId', () => {
    it('writes the body line', () => {
        expect(markerFor('hero-band')).toBe('{{block:hero-band}}');
    });

    it('shows a stored id as text, and anything else as the JSON it is', () => {
        expect(shownId('intro')).toBe('intro');
        expect(shownId('')).toBe('""');
        expect(shownId(7)).toBe('7');
        expect(shownId(null)).toBe('null');
        expect(shownId({ a: 1 })).toBe('{"a":1}');
    });
});

describe('what the site makes of a stored id', () => {
    it('reads no id, a good one, a repeated one and a bad one', () => {
        const list = [text(), text('a'), text('a'), text('b c'), text(5), text('A')];
        expect(list.map((_, i) => idState(SCHEMA, list, i))).toEqual(['none', 'ok', 'repeated', 'invalid', 'invalid', 'ok']);
    });

    it('does not count a block the site cannot draw as holding an id', () => {
        const list = [{ type: 'pricing', id: 'a', props: {} }, text('a')];
        expect(idState(SCHEMA, list, 1)).toBe('ok');
    });

    it('reads the id of a stored block as stored', () => {
        expect(idOf(text('a'))).toBe('a');
        expect(idOf(text())).toBeUndefined();
        expect(idOf('not a block')).toBeUndefined();
        expect(idOf(null)).toBeUndefined();
        expect(idOf([])).toBeUndefined();
    });
});

describe('refusing an id', () => {
    const list = [text('a'), text(), text('b')];

    it('refuses a bad shape with the rule', () => {
        expect(idRefusal(SCHEMA, list, 1, 'a b')).toBe(ID_RULE);
        expect(idRefusal(SCHEMA, list, 1, '')).toBe(ID_RULE);
    });

    it('refuses an id another block holds, before or after it, and allows the block its own', () => {
        expect(idRefusal(SCHEMA, list, 1, 'a')).toBe(ID_TAKEN);
        expect(idRefusal(SCHEMA, list, 1, 'b')).toBe(ID_TAKEN);
        expect(idRefusal(SCHEMA, list, 0, 'a')).toBeNull();
        expect(idRefusal(SCHEMA, list, 1, 'A')).toBeNull();
        expect(idRefusal(SCHEMA, list, 1, 'c')).toBeNull();
    });
});

describe('setId and withoutId', () => {
    it('adds the key, and keeps every other key of the block', () => {
        const block = { type: 'text', props: { value: 'x' }, extra: 1 };
        expect(setId(block, 'a')).toEqual({ type: 'text', props: { value: 'x' }, extra: 1, id: 'a' });
        expect(block).toEqual({ type: 'text', props: { value: 'x' }, extra: 1 });
    });

    it('removes the key when cleared, so the block is saved as it was before it had one', () => {
        const cleared = setId(text('a'), undefined);
        expect('id' in cleared).toBe(false);
        expect(JSON.stringify(cleared)).toBe(JSON.stringify({ type: 'text', props: {} }));
    });

    it('never writes an empty id key', () => {
        expect(JSON.stringify(setId({ type: 'text', props: {} }, undefined))).toBe('{"type":"text","props":{}}');
    });

    it('copies a block without its id', () => {
        const block = text('a');
        expect(withoutId(block)).toEqual({ type: 'text', props: {} });
        expect('id' in (withoutId(block) as object)).toBe(false);
        expect(block.id).toBe('a');
        const plain = text();
        expect(withoutId(plain)).toBe(plain);
    });
});
