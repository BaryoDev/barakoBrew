'use client';

import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { DynamicForm } from '@/components/content/dynamic-form';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { apiErrorList, apiErrorMessage } from '@/lib/api';
import { formAction, placeholdersOf, type ModuleScreen, type ScreenField } from '@/lib/module-screens';
import { resolveFieldType, type FieldDefinition } from '@/types/schema';
import type { ModuleSummary } from '@/types/modules';
import { callAction, isBool, useRefreshScreens } from './screen-data';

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

/** A form screen: the fields through the content form, saved by the screen's first writing action. */
export function FormScreen({ module, screen }: { module: ModuleSummary; screen: ModuleScreen }) {
    const action = formAction(screen);
    const refresh = useRefreshScreens(module.name);
    const [fresh] = useState(() => initialValues(screen.fields));
    const [values, setValues] = useState<Record<string, unknown>>(fresh);
    const [problems, setProblems] = useState<string[]>([]);
    const [saving, setSaving] = useState(false);
    if (!action) return null;

    async function submit(e: FormEvent) {
        e.preventDefault();
        if (!action || saving) return;
        const body = payloadOf(screen.fields, values);
        const missing = placeholdersOf(action.path).filter((name) => {
            const v = body[name];
            return (typeof v !== 'string' && typeof v !== 'number') || v === '';
        });
        if (missing.length > 0) {
            const names = screen.fields.filter((f) => missing.includes(f.name)).map((f) => f.label);
            setProblems([`${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} needed.`]);
            return;
        }
        setSaving(true);
        setProblems([]);
        try {
            await callAction(action, body, body);
            toast.success(`${action.label} done`);
            setValues(fresh);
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
                    <DynamicForm fields={toDefinitions(screen.fields)} values={values} onChange={setValues} />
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
