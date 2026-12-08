import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { DynamicForm } from './dynamic-form';
import { ID_RULE, ID_TAKEN, ID_TAKEN_LATER } from '@/lib/block-id';
import type { FieldDefinition } from '@/types/schema';

/**
 * The id a block can be given so a post body can place it, in the Blocks field. Driven through the
 * real DynamicForm with the site's schema on a stubbed fetch. The assertions are on the value that
 * reaches `onChange`, which is what the entry editor saves.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', async (original) => ({ ...(await original<typeof import('sonner')>()), toast }));

const SCHEMA = {
    version: 1,
    blocks: [
        {
            type: 'richText',
            label: 'Rich text',
            perViewer: false,
            fields: [{ name: 'markdown', kind: 'markdown', label: 'Text', required: true }],
        },
        {
            type: 'image',
            label: 'Image',
            perViewer: false,
            fields: [
                { name: 'src', kind: 'url', label: 'Image URL', required: true },
                { name: 'alt', kind: 'text', label: 'Alternative text' },
            ],
        },
        {
            type: 'members',
            label: 'Members only',
            perViewer: true,
            fields: [{ name: 'text', kind: 'text', label: 'Words' }],
        },
        {
            type: 'columns',
            label: 'Columns',
            perViewer: false,
            fields: [{ name: 'columns', kind: 'slots', label: 'Columns', required: true, min: 1, max: 4 }],
        },
    ],
};

const FIELDS: FieldDefinition[] = [{ name: 'Blocks', displayName: 'Blocks', type: 'json', isRequired: false }];

type Stored = Record<string, unknown>;

function renderBlocks(initial: unknown) {
    const saved: { current: unknown; calls: number } = { current: initial, calls: 0 };
    function Harness() {
        const [values, setValues] = useState<Record<string, unknown>>({ Blocks: initial });
        return (
            <DynamicForm
                contentType="page"
                fields={FIELDS}
                values={values}
                onChange={(next) => {
                    saved.current = next.Blocks;
                    saved.calls++;
                    setValues(next);
                }}
            />
        );
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <Harness />
        </QueryClientProvider>,
    );
    return saved;
}

const blocksOf = (saved: { current: unknown }) => saved.current as Stored[];

const rich = (markdown: string, id?: unknown): Stored => ({
    type: 'richText',
    ...(id !== undefined && { id }),
    props: { markdown },
});
const image = (src: string, id?: unknown): Stored => ({ type: 'image', ...(id !== undefined && { id }), props: { src } });
const members = (id?: unknown): Stored => ({ type: 'members', ...(id !== undefined && { id }), props: {} });
/** An image with no src, which the site skips and the row counts as a problem. */
const broken = (id?: unknown): Stored => ({ type: 'image', ...(id !== undefined && { id }), props: {} });

/** Opens a row and sets its id through the control, as an author would. */
async function setId(name: string, text: string) {
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name.split(',')[0]}`) }));
    fireEvent.click(screen.getByRole('button', { name: `Set an id for ${name}` }));
    const group = screen.getByRole('group', { name: `Id of ${name}` });
    fireEvent.change(within(group).getByLabelText('Id'), { target: { value: text } });
    return group;
}

beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_PRESS_URL', 'https://site.example/');
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, status: 200, json: async () => SCHEMA })),
    );
    toast.success.mockReset();
    toast.error.mockReset();
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('setting an id', () => {
    it('shows no id and no copy control for a block without one, and saves nothing on load', async () => {
        const initial = [rich('One'), image('/two.png')];
        const saved = renderBlocks(initial);
        await screen.findByRole('button', { name: /^Rich text/ });

        expect(document.querySelectorAll('[data-block-id]')).toHaveLength(0);
        expect(screen.queryByRole('button', { name: /^Copy the body marker/ })).toBeNull();
        expect(saved.calls).toBe(0);
        expect(saved.current).toBe(initial);
    });

    it('writes the id on that block only, and shows it on the row', async () => {
        const saved = renderBlocks([rich('One'), image('/two.png')]);
        const group = await setId('Image, block 2', 'hero');
        fireEvent.click(within(group).getByRole('button', { name: 'Set id' }));

        expect(saved.current).toEqual([rich('One'), { type: 'image', id: 'hero', props: { src: '/two.png' } }]);
        expect('id' in blocksOf(saved)[0]).toBe(false);
        expect(Object.keys(blocksOf(saved)[1])).toEqual(['id', 'type', 'props']);
        expect(document.querySelector('[data-block-id]')).toHaveTextContent('hero');
        expect(document.querySelectorAll('[data-block-id]')).toHaveLength(1);
    });

    it('writes the id when Enter is pressed in the box, and takes the key press so nothing else acts on it', async () => {
        const saved = renderBlocks([rich('One')]);
        const group = await setId('Rich text, block 1', 'intro');
        const box = within(group).getByLabelText('Id');
        expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);

        expect(saved.current).toEqual([rich('One', 'intro')]);
        expect(screen.getByRole('button', { name: 'Change id of Rich text, block 1' })).toHaveFocus();
    });

    it('leaves the value alone when the box is cancelled', async () => {
        const initial = [rich('One')];
        const saved = renderBlocks(initial);
        const group = await setId('Rich text, block 1', 'intro');
        fireEvent.click(within(group).getByRole('button', { name: 'Cancel' }));

        expect(saved.current).toBe(initial);
        expect(saved.calls).toBe(0);
    });

    it('changes an id', async () => {
        const saved = renderBlocks([rich('One', 'old')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Rich text/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Change id of Rich text, block 1' }));
        const group = screen.getByRole('group', { name: 'Id of Rich text, block 1' });
        expect(within(group).getByLabelText('Id')).toHaveValue('old');
        fireEvent.change(within(group).getByLabelText('Id'), { target: { value: 'new' } });
        fireEvent.click(within(group).getByRole('button', { name: 'Set id' }));

        expect(saved.current).toEqual([rich('One', 'new')]);
    });

    it('clears an id by removing the key', async () => {
        const saved = renderBlocks([rich('One', 'intro'), image('/two.png', 'hero')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Rich text/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Clear id of Rich text, block 1' }));

        expect(saved.current).toEqual([rich('One'), image('/two.png', 'hero')]);
        expect('id' in blocksOf(saved)[0]).toBe(false);
        expect(Object.keys(blocksOf(saved)[0])).toEqual(['type', 'props']);
    });

    it('keeps the id when another prop of the block is edited', async () => {
        const saved = renderBlocks([image('/two.png', 'hero')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Image/ }));
        fireEvent.change(screen.getByLabelText(/^Alternative text/), { target: { value: 'A harbour' } });

        expect(saved.current).toEqual([{ type: 'image', id: 'hero', props: { src: '/two.png', alt: 'A harbour' } }]);
    });
});

describe('refusing an id', () => {
    it('refuses an id that does not fit the rule, says so in one line, and writes nothing', async () => {
        const initial = [rich('One')];
        const saved = renderBlocks(initial);
        const group = await setId('Rich text, block 1', 'not ok');

        expect(within(group).getByText(ID_RULE)).toBeInTheDocument();
        expect(within(group).getByLabelText('Id')).toHaveAttribute('aria-invalid', 'true');
        expect(within(group).getByRole('button', { name: 'Set id' })).toBeDisabled();
        fireEvent.keyDown(within(group).getByLabelText('Id'), { key: 'Enter' });

        expect(saved.current).toBe(initial);
        expect(saved.calls).toBe(0);
        expect(screen.getByRole('group', { name: 'Id of Rich text, block 1' })).toBeInTheDocument();
    });

    it('refuses a leading dash or underscore, a space either side, and a 65th character', async () => {
        const saved = renderBlocks([rich('One')]);
        const group = await setId('Rich text, block 1', '-a');
        const box = within(group).getByLabelText('Id');
        const set = within(group).getByRole('button', { name: 'Set id' });

        for (const bad of ['-a', '_a', ' a', 'a ', 'a b', 'é', 'x'.repeat(65)]) {
            fireEvent.change(box, { target: { value: bad } });
            expect(set).toBeDisabled();
            expect(within(group).getByText(ID_RULE)).toBeInTheDocument();
        }
        fireEvent.change(box, { target: { value: 'x'.repeat(64) } });
        expect(set).toBeEnabled();
        expect(saved.calls).toBe(0);
    });

    it('refuses an id another block of the list has, and says the first one is placed', async () => {
        const initial = [rich('One', 'hero'), image('/two.png')];
        const saved = renderBlocks(initial);
        const group = await setId('Image, block 2', 'hero');

        expect(within(group).getByText(ID_TAKEN)).toBeInTheDocument();
        expect(within(group).getByRole('button', { name: 'Set id' })).toBeDisabled();
        expect(saved.current).toBe(initial);
    });

    it('says a later block has the id when that is where it is, and writes nothing', async () => {
        const initial = [rich('One'), image('/two.png', 'hero')];
        const saved = renderBlocks(initial);
        const group = await setId('Rich text, block 1', 'hero');

        expect(within(group).getByText(ID_TAKEN_LATER)).toBeInTheDocument();
        expect(within(group).getByRole('button', { name: 'Set id' })).toBeDisabled();
        expect(saved.current).toBe(initial);
    });

    it('compares exactly, so another case is another id', async () => {
        const saved = renderBlocks([rich('One', 'hero'), image('/two.png')]);
        const group = await setId('Image, block 2', 'Hero');
        expect(within(group).queryByText(ID_TAKEN)).toBeNull();
        fireEvent.click(within(group).getByRole('button', { name: 'Set id' }));

        expect(saved.current).toEqual([rich('One', 'hero'), image('/two.png', 'Hero')]);
    });

    it('takes an id back once the block that had it clears it', async () => {
        const saved = renderBlocks([rich('One', 'hero'), image('/two.png')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Rich text/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Clear id of Rich text, block 1' }));
        const group = await setId('Image, block 2', 'hero');
        fireEvent.click(within(group).getByRole('button', { name: 'Set id' }));

        expect(saved.current).toEqual([rich('One'), image('/two.png', 'hero')]);
    });
});

describe('an entry that already holds odd ids', () => {
    const stored = () => [
        rich('One', 'intro'),
        image('/two.png', 'intro'),
        rich('Three', 'not ok'),
        image('/four.png', 7),
        rich('Five', ''),
    ];

    it('shows each id as stored and flags the ones the site would not use, without rewriting any', async () => {
        const initial = stored();
        const saved = renderBlocks(initial);
        expect(await screen.findAllByRole('button', { name: /^Rich text/ })).toHaveLength(3);

        const shown = [...document.querySelectorAll('[data-block-id]')].map((el) => el.textContent);
        expect(shown).toEqual(['intro', 'intro', '"not ok"', '7', '""']);
        expect(screen.getAllByText('Id repeated')).toHaveLength(1);
        expect(screen.getAllByText('Id not valid')).toHaveLength(3);
        expect(saved.calls).toBe(0);
        expect(saved.current).toBe(initial);
    });

    it('offers a copy control only for the id the site would place', async () => {
        renderBlocks(stored());
        expect(await screen.findAllByRole('button', { name: /^Rich text/ })).toHaveLength(3);

        const copies = screen.getAllByRole('button', { name: /^Copy the body marker/ });
        expect(copies).toHaveLength(1);
        expect(copies[0]).toHaveAccessibleName('Copy the body marker for intro on Rich text, block 1');
    });

    it('leaves every stored id as it was through an unrelated edit', async () => {
        const initial = stored();
        const saved = renderBlocks(initial);
        fireEvent.click(await screen.findByRole('button', { name: 'Remove Image, block 4' }));

        const after = blocksOf(saved);
        expect(after).toHaveLength(4);
        expect(after.map((b) => b.id)).toEqual(['intro', 'intro', 'not ok', '']);
        expect(after[0]).toBe(initial[0]);
        expect(after[1]).toBe(initial[1]);
        expect(after[2]).toBe(initial[2]);
    });

    it('lets an author fix a repeated id from the block', async () => {
        const saved = renderBlocks([rich('One', 'intro'), image('/two.png', 'intro')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Image/ }));
        expect(screen.getByText(/An earlier block has this id/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Change id of Image, block 2' }));
        const group = screen.getByRole('group', { name: 'Id of Image, block 2' });
        expect(within(group).getByText(ID_TAKEN)).toBeInTheDocument();
        fireEvent.change(within(group).getByLabelText('Id'), { target: { value: 'intro-2' } });
        fireEvent.click(within(group).getByRole('button', { name: 'Set id' }));

        expect(saved.current).toEqual([rich('One', 'intro'), image('/two.png', 'intro-2')]);
    });
});

describe('the id box', () => {
    it('takes focus when it opens, and is labelled and described by what it says', async () => {
        renderBlocks([rich('One')]);
        const group = await setId('Rich text, block 1', 'not ok');
        const box = within(group).getByLabelText('Id');

        expect(box).toHaveFocus();
        const refusal = within(group).getByRole('alert');
        expect(refusal).toHaveTextContent(ID_RULE);
        expect(box.getAttribute('aria-describedby')).toBe(refusal.id);
        expect(refusal.id).not.toBe('');

        fireEvent.change(box, { target: { value: 'fine' } });
        expect(within(group).queryByRole('alert')).toBeNull();
        expect(box).not.toHaveAttribute('aria-describedby');
    });

    it('shows a refusal as soon as it opens on a repeated id of its own', async () => {
        renderBlocks([rich('One', 'intro'), image('/two.png', 'intro')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Image/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Change id of Image, block 2' }));

        expect(within(screen.getByRole('group', { name: 'Id of Image, block 2' })).getByRole('alert')).toHaveTextContent(ID_TAKEN);
    });

    it('closes on Escape without writing, and puts focus back on its button', async () => {
        const initial = [rich('One')];
        const saved = renderBlocks(initial);
        const group = await setId('Rich text, block 1', 'intro');
        fireEvent.keyDown(within(group).getByLabelText('Id'), { key: 'Escape' });

        expect(screen.queryByRole('group', { name: 'Id of Rich text, block 1' })).toBeNull();
        expect(saved.calls).toBe(0);
        expect(saved.current).toBe(initial);
        expect(screen.getByRole('button', { name: 'Set an id for Rich text, block 1' })).toHaveFocus();
    });

    it('puts focus back on its button after Cancel and after Clear', async () => {
        renderBlocks([rich('One', 'intro')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Rich text/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Change id of Rich text, block 1' }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.getByRole('button', { name: 'Change id of Rich text, block 1' })).toHaveFocus();

        fireEvent.click(screen.getByRole('button', { name: 'Clear id of Rich text, block 1' }));
        expect(screen.getByRole('button', { name: 'Set an id for Rich text, block 1' })).toHaveFocus();
    });

    it('labels the id on the row for a screen reader', async () => {
        renderBlocks([rich('One', 'intro')]);
        await screen.findByRole('button', { name: /^Rich text/ });

        const chip = document.querySelector('[data-block-id-chip]');
        expect(chip?.textContent).toBe('Id: intro');
        expect(document.querySelector('[data-block-id]')?.textContent).toBe('intro');
    });
});

describe('which block the site places', () => {
    it('does not place a block with problems, so it has no copy control and takes the id from nobody', async () => {
        renderBlocks([broken('a'), image('/two.png', 'a')]);
        expect(await screen.findAllByRole('button', { name: /^Image/ })).toHaveLength(2);

        expect(screen.getByText('Id not placed')).toBeInTheDocument();
        expect(screen.queryByText('Id repeated')).toBeNull();
        const copies = screen.getAllByRole('button', { name: /^Copy the body marker/ });
        expect(copies).toHaveLength(1);
        expect(copies[0]).toHaveAccessibleName('Copy the body marker for a on Image, block 2');
    });

    it('says in the open block that the site cannot place it until its problems are fixed', async () => {
        renderBlocks([broken('a')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Image/ }));
        expect(screen.getByText('The site cannot place this block until its problems are fixed.')).toBeInTheDocument();
    });

    it('keeps the copy control on a per-viewer block and says it is drawn for a signed-in viewer', async () => {
        renderBlocks([members('vip')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Members only/ }));

        expect(screen.getByRole('button', { name: 'Copy the body marker for vip on Members only, block 1' })).toBeInTheDocument();
        expect(screen.getByText('The site places this block only for a signed-in viewer.')).toBeInTheDocument();
        expect(screen.queryByText(/^Id /)).toBeNull();
    });

    it('does not call either block ok when a per-viewer block shares an id with a later ordinary one', async () => {
        renderBlocks([members('a'), image('/two.png', 'a')]);
        await screen.findByRole('button', { name: /^Image/ });

        expect(screen.getAllByText('Id depends on viewer')).toHaveLength(2);
        expect(screen.queryByText('Id repeated')).toBeNull();
        expect(screen.getAllByRole('button', { name: /^Copy the body marker/ })).toHaveLength(2);
    });

    it('says an ordinary block that shares an id with an earlier ordinary one is repeated, per-viewer or not', async () => {
        renderBlocks([image('/one.png', 'a'), members('a')]);
        await screen.findByRole('button', { name: /^Image/ });

        expect(screen.getAllByText('Id repeated')).toHaveLength(1);
        expect(screen.getAllByRole('button', { name: /^Copy the body marker/ })).toHaveLength(1);
    });

    it('still refuses a new id that a per-viewer block holds', async () => {
        const initial = [members('a'), image('/two.png')];
        const saved = renderBlocks(initial);
        const group = await setId('Image, block 2', 'a');

        expect(within(group).getByText(ID_TAKEN)).toBeInTheDocument();
        expect(saved.current).toBe(initial);
    });

    it('gives a block of a type the site cannot draw no flag and no copy, and it does not make a later block repeated', async () => {
        renderBlocks([{ type: 'pricing', id: 'a', props: {} }, image('/two.png', 'a')]);
        await screen.findByRole('button', { name: /^Image/ });

        expect([...document.querySelectorAll('[data-block-id]')].map((el) => el.textContent)).toEqual(['a', 'a']);
        expect(screen.queryByText(/^Id (repeated|not valid|not placed)/)).toBeNull();
        const copies = screen.getAllByRole('button', { name: /^Copy the body marker/ });
        expect(copies).toHaveLength(1);
        expect(copies[0]).toHaveAccessibleName('Copy the body marker for a on Image, block 2');
    });

    it('gives an unknown block that repeats an earlier known id no flag', async () => {
        renderBlocks([image('/one.png', 'a'), { type: 'pricing', id: 'a', props: {} }]);
        await screen.findByRole('button', { name: /^Image/ });

        expect(screen.queryByText('Id repeated')).toBeNull();
        expect(screen.getAllByRole('button', { name: /^Copy the body marker/ })).toHaveLength(1);
    });
});

describe('moving blocks that hold ids', () => {
    it('keeps each id on its own block when blocks are reordered', async () => {
        const saved = renderBlocks([rich('One', 'a'), image('/two.png', 'b'), rich('Three')]);
        fireEvent.click(await screen.findByRole('button', { name: 'Move Image, block 2 up' }));

        expect(saved.current).toEqual([image('/two.png', 'b'), rich('One', 'a'), rich('Three')]);
        expect([...document.querySelectorAll('[data-block-id]')].map((el) => el.textContent)).toEqual(['b', 'a']);
    });

    it('keeps the id of the block that stays when its neighbour is removed', async () => {
        const saved = renderBlocks([rich('One', 'a'), image('/two.png', 'b')]);
        fireEvent.click(await screen.findByRole('button', { name: 'Remove Rich text, block 1' }));

        expect(saved.current).toEqual([image('/two.png', 'b')]);
    });
});

describe('copying the marker', () => {
    it('copies the body line for a block with an id, and says so', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        renderBlocks([rich('One'), image('/two.png', 'hero-band')]);
        fireEvent.click(await screen.findByRole('button', { name: 'Copy the body marker for hero-band on Image, block 2' }));

        expect(writeText).toHaveBeenCalledWith('{{block:hero-band}}');
        await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied {{block:hero-band}}'));
        expect(writeText).toHaveBeenCalledTimes(1);
    });

    it('gives the line to copy by hand when the clipboard refuses', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('denied'));
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        renderBlocks([image('/two.png', 'hero')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Copy the body marker/ }));

        await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not copy. The line is {{block:hero}}'));
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('has no copy control on a block without an id', async () => {
        renderBlocks([rich('One'), image('/two.png', 'hero')]);
        await screen.findByRole('button', { name: /^Rich text/ });

        const copies = screen.getAllByRole('button', { name: /^Copy the body marker/ });
        expect(copies).toHaveLength(1);
        expect(copies[0]).toHaveAccessibleName('Copy the body marker for hero on Image, block 2');
    });
});

describe('where an id is offered', () => {
    const nested = () => [
        {
            type: 'columns',
            props: { columns: [[{ type: 'image', id: 'inner', props: { src: '/in.png' } }]] },
        },
    ];

    it('offers it on the entry blocks only, since the site places no block from inside another', async () => {
        renderBlocks(nested());
        fireEvent.click(await screen.findByRole('button', { name: /^Columns/ }));

        const region = screen.getByRole('region', { name: 'Columns 1' });
        fireEvent.click(within(region).getByRole('button', { name: /^Image/ }));
        expect(within(region).queryByRole('button', { name: /^Set an id for|^Change id of/ })).toBeNull();
        expect(within(region).queryByText('inner')).toBeNull();
        expect(within(region).queryByRole('button', { name: /^Copy the body marker/ })).toBeNull();
        expect(screen.getByRole('button', { name: 'Set an id for Columns, block 1' })).toBeInTheDocument();
    });

    it('keeps the id on a nested block as stored when something beside it is edited', async () => {
        const saved = renderBlocks(nested());
        fireEvent.click(await screen.findByRole('button', { name: /^Columns/ }));
        const region = screen.getByRole('region', { name: 'Columns 1' });
        fireEvent.click(within(region).getByRole('button', { name: /^Image/ }));
        fireEvent.change(within(region).getByLabelText(/^Alternative text/), { target: { value: 'In' } });

        expect(saved.current).toEqual([
            { type: 'columns', props: { columns: [[{ type: 'image', id: 'inner', props: { src: '/in.png', alt: 'In' } }]] } },
        ]);
    });

    it('shows the id of a block the site cannot draw, but offers no way to edit it', async () => {
        renderBlocks([{ type: 'pricing', id: 'plan', props: {} }]);
        fireEvent.click(await screen.findByRole('button', { name: /^Unknown block/ }));

        expect(document.querySelector('[data-block-id]')).toHaveTextContent('plan');
        expect(screen.queryByRole('button', { name: /^Set an id for|^Change id of/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Copy the body marker/ })).toBeNull();
    });
});

describe('the id is only ever text', () => {
    it('never becomes an element id or the key of a row', async () => {
        renderBlocks([rich('One', 'hero-band'), image('/two.png', 'hero-band-2')]);
        fireEvent.click(await screen.findByRole('button', { name: /^Rich text/ }));

        expect(document.querySelectorAll('[id*="hero-band"]')).toHaveLength(0);
        expect(document.querySelectorAll('[data-block-key*="hero-band"]')).toHaveLength(0);
        expect(screen.getAllByText('hero-band').length).toBeGreaterThan(0);
    });

    it('shows markup in a stored id as text', async () => {
        renderBlocks([rich('One', '"><img src=x onerror=alert(1)>')]);
        await screen.findByRole('button', { name: /^Rich text/ });

        expect(document.querySelector('img')).toBeNull();
        expect(document.querySelector('[data-block-id]')?.textContent).toBe(JSON.stringify('"><img src=x onerror=alert(1)>'));
        expect(screen.getByText('Id not valid')).toBeInTheDocument();
    });
});
