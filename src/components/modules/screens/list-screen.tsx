'use client';

import { useMemo } from 'react';
import { apiErrorMessage, isForbidden } from '@/lib/api';
import { moduleDisplayName } from '@/lib/module-catalog';
import { resolvePath, type ModuleScreen, type ScreenAction } from '@/lib/module-screens';
import type { ModuleSummary } from '@/types/modules';
import {
    ModuleBody,
    type ModuleColumn,
    type ModuleRow,
    type RowAction,
    type TableState,
} from '../module-table';
import {
    callAction,
    displayValue,
    isBool,
    isDate,
    isLong,
    isMono,
    isNumber,
    readRows,
    useRefreshScreens,
    useScreenData,
    type Row,
} from './screen-data';

const FORBIDDEN: TableState = {
    kind: 'message',
    text: 'You do not have permission to view this module. Ask an admin for access.',
};
const FAILED: TableState = { kind: 'message', text: 'Could not load this list.' };
const UNREADABLE: TableState = { kind: 'message', text: 'The API sent a list this console cannot read.' };

/**
 * A list screen: the route's rows in the module table. A `toggle` action with a true or false field
 * makes that field the switch; a DELETE action removes the row with an undo; any other action is a
 * button in the row's drawer. Nothing here is specific to a module.
 */
export function ListScreen({ module, screen }: { module: ModuleSummary; screen: ModuleScreen }) {
    const query = useScreenData(module.name, screen);
    const refresh = useRefreshScreens(module.name);
    const list = query.isSuccess ? readRows(query.data) : null;

    const toggle = screen.actions.find((a) => a.name === 'toggle');
    const switchField = toggle ? screen.fields.find(isBool) : undefined;

    const columns = useMemo<ModuleColumn[]>(
        () =>
            screen.fields
                .filter((f) => !isLong(f))
                .map((f) => ({
                    key: f.name,
                    label: f.label,
                    kind:
                        f === switchField ? 'switch'
                        : isBool(f) ? 'status'
                        : isNumber(f) ? 'number'
                        : isDate(f) ? 'date'
                        : isMono(f) ? 'mono'
                        : 'text',
                })),
        [screen.fields, switchField],
    );

    const run = (action: ScreenAction, row: Row) => async () => {
        await callAction(module, action, row);
        await refresh();
    };

    const byId = new Map<string, Row>();
    const rows: ModuleRow[] = (list ?? []).map((raw, at) => {
        const first = screen.fields[0];
        const shownId = displayValue(first, raw[first.name]);
        // The first field names the row. A row with none, or one already taken, is named by place.
        const id = shownId === 'None' || byId.has(shownId) ? `row-${at}` : shownId;
        byId.set(id, raw);
        const cells: Record<string, string | number> = {};
        const sort: Record<string, string | number | null> = {};
        for (const f of screen.fields) {
            const v = raw[f.name];
            cells[f.name] = typeof v === 'number' && isNumber(f) ? v : displayValue(f, v);
            if (isDate(f)) sort[f.name] = typeof v === 'string' ? v : null;
        }
        const on = switchField ? raw[switchField.name] === true : undefined;
        const actions: RowAction[] = [];
        for (const a of screen.actions) {
            if (resolvePath(a.path, raw, module.consoleRoutePrefix) === null) continue;
            if (a === toggle && switchField) {
                actions.push({ kind: 'toggle', label: on ? 'Turn off' : 'Turn on' });
            } else if (a.method === 'DELETE') {
                actions.push({
                    kind: 'remove',
                    label: a.label,
                    commit: run(a, raw),
                    failure: (error) => apiErrorMessage(error, '') || null,
                });
            } else {
                actions.push({ kind: 'run', label: a.label, done: `${a.label} done`, run: run(a, raw) });
            }
        }
        return {
            id,
            title: shownId === 'None' ? `Row ${at + 1}` : shownId,
            cells,
            sort,
            on,
            fields: screen.fields.map((f) => ({
                label: f.label,
                value: displayValue(f, raw[f.name]),
                ...(isBool(f) && { tone: raw[f.name] === true ? ('success' as const) : ('muted' as const) }),
            })),
            actions,
        };
    });

    const state: TableState | undefined = query.isLoading
        ? { kind: 'loading' }
        : query.isError
          ? isForbidden(query.error) ? FORBIDDEN : FAILED
          : list === null ? UNREADABLE : undefined;

    const callFor = (row: ModuleRow) => {
        const values = byId.get(row.id) ?? {};
        for (const a of screen.actions) {
            const url = resolvePath(a.path, values, module.consoleRoutePrefix);
            if (url !== null) return `${a.method} ${url}`;
        }
        return `GET ${screen.route}`;
    };

    return (
        <ModuleBody
            moduleLabel={moduleDisplayName(module)}
            title={screen.title}
            noun={screen.title.toLowerCase()}
            columns={columns}
            rows={rows}
            state={state}
            callFor={callFor}
            onToggle={toggle && switchField ? (row) => run(toggle, byId.get(row.id) ?? {})() : undefined}
        />
    );
}
