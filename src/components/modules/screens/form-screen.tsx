'use client';

import { useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { DynamicForm } from '@/components/content/dynamic-form';
import { PendingDraftsContext, withPendingDrafts } from '@/components/content/string-list-field';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api, apiErrorList, apiErrorMessage } from '@/lib/api';
import { formAction, moduleScreens, placeholdersOf, type ModuleScreen, type ScreenField } from '@/lib/module-screens';
import { resolveFieldType, type FieldDefinition } from '@/types/schema';
import type { ModuleSummary } from '@/types/modules';
import { callAction, isBool, readRows, useRefreshScreens } from './screen-data';

/**
 * The form's fields as the content form takes them. A type the console does not know is a text box,
 * and a list is edited as rows of text: the descriptor does not say what a list holds, and a module
 * that wants anything but strings in one is not served by this console yet.
 */
export function toDefinitions(fields: readonly ScreenField[]): FieldDefinition[] {
    return fields.map((f) => {
        const type = resolveFieldType(f.type) ? f.type : 'string';
        return {
            name: f.name,
            displayName: f.label,
            type: type as FieldDefinition['type'],
            isRequired: false,
            ...(resolveFieldType(type) === 'array' && { editor: 'strings' }),
        };
    });
}

function initialValues(fields: readonly ScreenField[]): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const f of fields) {
        if (isBool(f)) values[f.name] = false;
        else if (resolveFieldType(f.type) === 'array') values[f.name] = [];
    }
    return values;
}

/** What is sent: a switch and a list always, anything else only when the person filled it in. */
export function payloadOf(fields: readonly ScreenField[], values: Record<string, unknown>): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    for (const f of fields) {
        const v = values[f.name];
        if (isBool(f)) body[f.name] = v === true;
        else if (resolveFieldType(f.type) === 'array') body[f.name] = Array.isArray(v) ? v : [];
        else if (v !== undefined && v !== null && v !== '') body[f.name] = v;
    }
    return body;
}

/** How a key compares: trimmed and lower-cased, as core stores it. */
const sameKey = (a: unknown, b: unknown) =>
    typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A form that saves by key writes over the row with that key, and what the form leaves blank would
 * go with it. When the module lists rows with a `key` field, a key already listed is refused here:
 * this form creates. Returns the message to show, or null when the key is free or the form has no
 * key to check. A list that cannot be read is a refusal too, since the check could not be made.
 */
async function existingKeyProblem(
    module: ModuleSummary,
    screen: ModuleScreen,
    body: Record<string, unknown>,
): Promise<string | null> {
    const keyField = screen.fields.find((f) => f.name.toLowerCase() === 'key');
    const key = keyField ? body[keyField.name] : undefined;
    if (!keyField || typeof key !== 'string' || key.trim() === '') return null;
    const list = moduleScreens(module).find(
        (s) => s.kind === 'list' && s.route !== null && s.fields.some((f) => f.name === keyField.name),
    );
    if (!list?.route) return null;
    try {
        const rows = readRows((await api.get<unknown>(list.route)).data);
        if (rows === null) return `Could not check whether "${key.trim()}" already exists, so nothing was saved.`;
        return rows.some((r) => sameKey(r[keyField.name], key))
            ? `"${key.trim()}" already exists in ${list.title}, and saving would overwrite it. Use another key.`
            : null;
    } catch {
        return `Could not check whether "${key.trim()}" already exists, so nothing was saved.`;
    }
}

/** A form screen: the fields through the content form, saved by the screen's first writing action. */
export function FormScreen({ module, screen }: { module: ModuleSummary; screen: ModuleScreen }) {
    const action = formAction(screen);
    const refresh = useRefreshScreens(module.name);
    const [fresh] = useState(() => initialValues(screen.fields));
    const [values, setValues] = useState<Record<string, unknown>>(fresh);
    const drafts = useRef(new Map<string, string>());
    // A new key remounts the fields, which clears any text left in a list's box after a save.
    const [saved, setSaved] = useState(0);
    const [problems, setProblems] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);
    if (!action) return null;

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (!action || saving) return;
        const entered = withPendingDrafts(values, drafts.current);
        setValues(entered);
        const body = payloadOf(screen.fields, entered);
        const text = (name: string) => (typeof body[name] === 'string' || typeof body[name] === 'number' ? String(body[name]) : '');
        const wanted = placeholdersOf(action.path);
        const blank = wanted.filter((name) => text(name) === '');
        const dots = wanted.filter((name) => text(name) === '.' || text(name) === '..');
        const label = (names: string[]) => screen.fields.filter((f) => names.includes(f.name)).map((f) => f.label).join(', ');
        if (blank.length > 0 || dots.length > 0) {
            setProblems([
                ...(blank.length > 0 ? [`${label(blank)} ${blank.length === 1 ? 'is' : 'are'} needed.`] : []),
                ...(dots.length > 0 ? [`${label(dots)} cannot be "." or "..".`] : []),
            ]);
            return;
        }
        setSaving(true);
        setProblems([]);
        try {
            const taken = await existingKeyProblem(module, screen, body);
            if (taken) {
                setProblems([taken]);
                return;
            }
            await callAction(module, action, body, body);
            toast.success(`${action.label} done`);
            drafts.current.clear();
            setValues(fresh);
            setSaved((n) => n + 1);
            await refresh();
        } catch (error) {
            const list = apiErrorList(error);
            setProblems(list.length > 0 ? list : [apiErrorMessage(error, `${action.label} failed`)]);
        } finally {
            setSaving(false);
        }
    }

    return (
        <Card className="max-w-2xl">
            <CardContent>
                <form onSubmit={submit} className="space-y-5" noValidate>
                    <PendingDraftsContext.Provider value={drafts}>
                        <DynamicForm key={saved} fields={toDefinitions(screen.fields)} values={values} onChange={setValues} />
                    </PendingDraftsContext.Provider>
                    {problems.length > 0 && (
                        <ul role="alert" className="text-destructive space-y-1 text-sm">
                            {problems.map((p) => (
                                <li key={p}>{p}</li>
                            ))}
                        </ul>
                    )}
                    <Button type="submit" disabled={saving}>
                        {saving ? 'Saving...' : action.label}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}
