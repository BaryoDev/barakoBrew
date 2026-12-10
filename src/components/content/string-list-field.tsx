'use client';

import { createContext, useContext, useState, type MutableRefObject, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { IconPlus, IconTimes } from '@/components/icons';
import { FieldError } from '@/components/content/field-error';
import type { FieldDefinition } from '@/types/schema';

/** The list as strings: anything in the value that is not one is left out, and a non-list is empty. */
export function readStrings(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * Where a string list reports the text typed and not yet added, by field name. A form that provides
 * one can fold those into its values when it saves, so a value typed and never added is not lost.
 */
export const PendingDraftsContext = createContext<MutableRefObject<Map<string, string>> | null>(null);

/** `values` with each pending draft added to its list, trimmed and once. A list that has it is left alone. */
export function withPendingDrafts(values: Record<string, unknown>, drafts: ReadonlyMap<string, string>): Record<string, unknown> {
    const out = { ...values };
    for (const [name, draft] of drafts) {
        const text = draft.trim();
        if (!text) continue;
        const items = readStrings(out[name]);
        if (!items.includes(text)) out[name] = [...items, text];
    }
    return out;
}

/**
 * A list of text values, one row each, instead of the JSON box an `array` field gets. For fields
 * whose items are plain strings, such as the tenant slugs and user emails of a flag. A value is added
 * with Enter, the Add button or by leaving the box, trimmed, and kept once.
 */
export function StringListField({
    field,
    label,
    value,
    error,
    onChange,
}: {
    field: FieldDefinition;
    label: ReactNode;
    value: unknown;
    error?: string;
    onChange: (value: string[]) => void;
}) {
    const items = readStrings(value);
    const [draft, setDraft] = useState('');
    const pending = useContext(PendingDraftsContext);
    const name = field.displayName || field.name;

    function type(text: string) {
        setDraft(text);
        pending?.current.set(field.name, text);
    }

    function add() {
        const next = draft.trim();
        if (!next) return;
        if (!items.includes(next)) onChange([...items, next]);
        setDraft('');
        pending?.current.delete(field.name);
    }

    return (
        <div className="space-y-2" role="group" aria-labelledby={`${field.name}-label`}>
            <div id={`${field.name}-label`}>{label}</div>
            {items.length > 0 && (
                <ul className="space-y-1.5">
                    {items.map((item, i) => (
                        <li key={`${i}:${item}`} className="flex items-center gap-2">
                            <span className="border-input min-h-9 flex-1 rounded-md border px-3 py-1.5 font-mono text-sm break-all">
                                {item}
                            </span>
                            <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={`Remove ${item} from ${name}`}
                                onClick={() => onChange(items.filter((_, at) => at !== i))}
                            >
                                <IconTimes className="size-4" />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
            <div className="flex items-center gap-2">
                <Input
                    id={field.name}
                    aria-label={`Add to ${name}`}
                    value={draft}
                    onChange={(e) => type(e.target.value)}
                    onBlur={add}
                    onKeyDown={(e) => {
                        if (e.key !== 'Enter') return;
                        // Enter adds a value; it must not submit the form around it.
                        e.preventDefault();
                        add();
                    }}
                    className="font-mono"
                />
                <Button type="button" variant="outline" onClick={add} disabled={!draft.trim()}>
                    <IconPlus className="size-4" />
                    Add
                </Button>
            </div>
            <FieldError message={error} />
        </div>
    );
}
