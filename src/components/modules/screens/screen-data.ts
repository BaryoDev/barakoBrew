'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { resolvePath, type ModuleScreen, type ScreenAction, type ScreenField } from '@/lib/module-screens';
import type { ModuleSummary } from '@/types/modules';
import { useCurrentTenant } from '@/hooks/use-tenants';

export const SCREEN_KEY = 'module-screen';

export type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The rows out of a reply that is a bare list or `{ items }`, or null when it is neither. */
export function readRows(data: unknown): Row[] | null {
    const items = Array.isArray(data) ? data : isRow(data) && Array.isArray(data.items) ? data.items : null;
    return items === null ? null : items.filter(isRow);
}

/** The record out of a reply that is one object, or a list of them (the first), else null. */
export function readRecord(data: unknown): Row | null {
    if (isRow(data) && !Array.isArray(data.items)) return data;
    return readRows(data)?.[0] ?? null;
}

/** What the route sent, for a screen that reads one. Refreshed when any action of the module runs. */
export function useScreenData(moduleName: string, screen: ModuleScreen) {
    const tenant = useCurrentTenant();
    const route = screen.route;
    return useQuery({
        queryKey: [SCREEN_KEY, moduleName, screen.slug, route, tenant],
        queryFn: async () => (await api.get<unknown>(route as string)).data,
        enabled: route !== null,
    });
}

/**
 * Calls an action's route, with `body` for a method that has one. The path is filled from `row` and
 * checked again against the module's prefix, and a call that fails the check is not made.
 */
export async function callAction(module: Pick<ModuleSummary, 'consoleRoutePrefix'>, action: ScreenAction, row: Row, body?: unknown): Promise<unknown> {
    const url = resolvePath(action.path, row, module.consoleRoutePrefix);
    if (url === null) throw new Error(`${action.label} cannot be called for this row`);
    const { data } = await api.request<unknown>({
        method: action.method,
        url,
        ...(action.method === 'DELETE' ? {} : { data: body ?? {} }),
    });
    return data;
}

/** A function that marks every screen of the module stale, for after an action has changed things. */
export function useRefreshScreens(moduleName: string) {
    const client = useQueryClient();
    return () => client.invalidateQueries({ queryKey: [SCREEN_KEY, moduleName] });
}

const MONO_NAME = /^(key|id|slug|code)$/i;
const MONO_TYPE = ['uuid', 'slug', 'token'];
const NUMBER_TYPE = ['int', 'integer', 'number', 'decimal', 'money'];
const DATE_TYPE = ['date', 'datetime'];
const LONG_TYPE = ['text', 'richtext', 'markdown', 'array', 'object', 'json', 'geopoint', 'inlineimage'];
const BOOL_TYPE = ['bool', 'boolean'];

export const isBool = (f: ScreenField) => BOOL_TYPE.includes(f.type);
export const isNumber = (f: ScreenField) => NUMBER_TYPE.includes(f.type);
export const isDate = (f: ScreenField) => DATE_TYPE.includes(f.type);
export const isMono = (f: ScreenField) => MONO_NAME.test(f.name) || MONO_TYPE.includes(f.type);
/** A field too long or too structured for a table column, which the row drawer shows instead. */
export const isLong = (f: ScreenField) => LONG_TYPE.includes(f.type);

const NONE = 'None';
const MAX_SHOWN = 300;

function day(value: unknown): string | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** A field's value as plain text. Never markup, and cut so one cell cannot run a page long. */
export function displayValue(field: ScreenField, value: unknown): string {
    if (isBool(field)) return value === true ? 'On' : 'Off';
    if (value === null || value === undefined || value === '') return NONE;
    if (isDate(field)) return day(value) ?? NONE;
    if (Array.isArray(value)) {
        const parts = value.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v)));
        return parts.length === 0 ? NONE : parts.join(', ').slice(0, MAX_SHOWN);
    }
    if (typeof value === 'object') return JSON.stringify(value).slice(0, MAX_SHOWN);
    return String(value).slice(0, MAX_SHOWN);
}
