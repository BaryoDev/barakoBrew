import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DynamicForm } from './dynamic-form';
import { readStrings, withPendingDrafts } from './string-list-field';
import type { FieldDefinition } from '@/types/schema';

const field = (over: Partial<FieldDefinition> = {}): FieldDefinition => ({
    name: 'tenantSlugs',
    displayName: 'Tenant slugs',
    type: 'array',
    isRequired: false,
    editor: 'strings',
    ...over,
});

function Harness({ initial, onValues, definition = field() }: {
    initial: unknown;
    onValues?: (v: Record<string, unknown>) => void;
    definition?: FieldDefinition;
}) {
    const [values, setValues] = useState<Record<string, unknown>>({ tenantSlugs: initial });
    return (
        <DynamicForm
            fields={[definition]}
            values={values}
            onChange={(v) => {
                setValues(v);
                onValues?.(v);
            }}
        />
    );
}

describe('the string list editor', () => {
    it('draws a row for each value instead of a JSON box', () => {
        render(<Harness initial={['north', 'south']} />);
        expect(screen.getByText('north')).toBeInTheDocument();
        expect(screen.getByText('south')).toBeInTheDocument();
        expect(screen.queryByText(/JSON list/)).toBeNull();
        expect(document.querySelector('textarea')).toBeNull();
    });

    it('adds a trimmed value with the button and clears the box', async () => {
        const seen = vi.fn();
        render(<Harness initial={[]} onValues={seen} />);
        const box = screen.getByLabelText('Add to Tenant slugs');
        await userEvent.type(box, '  east  ');
        await userEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(seen).toHaveBeenLastCalledWith({ tenantSlugs: ['east'] });
        expect(box).toHaveValue('');
    });

    it('adds with Enter and does not submit the form around it', async () => {
        const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
        const seen = vi.fn();
        render(
            <form onSubmit={submit}>
                <Harness initial={['a']} onValues={seen} />
            </form>,
        );
        await userEvent.type(screen.getByLabelText('Add to Tenant slugs'), 'b{Enter}');
        expect(seen).toHaveBeenLastCalledWith({ tenantSlugs: ['a', 'b'] });
        expect(submit).not.toHaveBeenCalled();
    });

    it('keeps a value once and ignores a blank one', async () => {
        const seen = vi.fn();
        render(<Harness initial={['a']} onValues={seen} />);
        const box = screen.getByLabelText('Add to Tenant slugs');
        await userEvent.type(box, 'a{Enter}');
        expect(seen).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    });

    it('removes the value whose button is pressed', async () => {
        const seen = vi.fn();
        render(<Harness initial={['a', 'b', 'c']} onValues={seen} />);
        await userEvent.click(screen.getByRole('button', { name: 'Remove b from Tenant slugs' }));
        expect(seen).toHaveBeenLastCalledWith({ tenantSlugs: ['a', 'c'] });
    });

    it('starts empty when the value is not a list', () => {
        render(<Harness initial={'oops'} />);
        expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    });
});

describe('text typed and not yet added', () => {
    it('is added when the box loses focus', async () => {
        const seen = vi.fn();
        render(
            <>
                <Harness initial={['a']} onValues={seen} />
                <button type="button">elsewhere</button>
            </>,
        );
        await userEvent.type(screen.getByLabelText('Add to Tenant slugs'), 'b');
        expect(seen).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }));
        expect(seen).toHaveBeenLastCalledWith({ tenantSlugs: ['a', 'b'] });
        expect(screen.getByLabelText('Add to Tenant slugs')).toHaveValue('');
    });

    it('is not added twice when it is already in the list', async () => {
        const seen = vi.fn();
        render(
            <>
                <Harness initial={['a']} onValues={seen} />
                <button type="button">elsewhere</button>
            </>,
        );
        await userEvent.type(screen.getByLabelText('Add to Tenant slugs'), 'a');
        await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }));
        expect(seen).not.toHaveBeenCalled();
    });

    it('is folded into the values a form saves, once and trimmed', () => {
        const drafts = new Map([['tenantSlugs', '  north '], ['userEmails', '   '], ['other', 'x']]);
        expect(withPendingDrafts({ tenantSlugs: ['a'], userEmails: ['u'] }, drafts)).toEqual({
            tenantSlugs: ['a', 'north'],
            userEmails: ['u'],
            other: ['x'],
        });
        expect(withPendingDrafts({ tenantSlugs: ['north'] }, new Map([['tenantSlugs', 'north']]))).toEqual({ tenantSlugs: ['north'] });
    });
});

describe('an array field without the strings hint', () => {
    it('keeps the JSON editor', () => {
        render(<Harness initial={['a']} definition={field({ editor: undefined })} />);
        expect(screen.getByText(/JSON list/)).toBeInTheDocument();
        expect(screen.queryByLabelText('Add to Tenant slugs')).toBeNull();
    });
});

describe('readStrings', () => {
    it('keeps only the strings of a list', () => {
        expect(readStrings(['a', 1, null, 'b'])).toEqual(['a', 'b']);
        expect(readStrings(undefined)).toEqual([]);
        expect(readStrings({})).toEqual([]);
    });
});
