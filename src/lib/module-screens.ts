import type { ModuleSummary } from '@/types/modules';
import { ID_PATTERN, ROUTE_PATTERN, cleanText, modulePrefix } from '@/lib/module-cards';

/**
 * Screens a module declares for the console, from `screens` on `GET /api/modules`. The API sends
 * only the screens the caller may see, and the console draws each kind with one generic component.
 * No module code runs here, and neither the declaration nor the rows it points at are trusted.
 *
 * The vocabulary grows. A screen of a kind this console does not know, or one that does not match
 * the shape below, is dropped on its own and the rest are kept, so a newer API never breaks an
 * older console.
 */
export type ModuleScreenKind = 'list' | 'form' | 'detail';

export const SCREEN_KINDS: readonly ModuleScreenKind[] = ['list', 'form', 'detail'];

export type ActionMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const METHODS: readonly ActionMethod[] = ['POST', 'PUT', 'PATCH', 'DELETE'];

export interface ScreenField {
    /** The JSON property of the route's rows, or the field of the form's body. */
    name: string;
    /** The field type registry's spelling: `string`, `int`, `bool`, `array` and so on. */
    type: string;
    /** What the screen calls the field: the descriptor's label, else the name made readable. */
    label: string;
}

export interface ScreenAction {
    name: string;
    label: string;
    method: ActionMethod;
    /** Under the module's own routes. `{x}` is filled from the row's field `x`. */
    path: string;
}

export interface ModuleScreen {
    kind: ModuleScreenKind;
    slug: string;
    title: string;
    order: number;
    /** A same-origin GET path. Exactly one of this and `contentType` is set. */
    route: string | null;
    contentType: string | null;
    fields: ScreenField[];
    actions: ScreenAction[];
}

export const MAX_SCREENS = 12;
export const MAX_SCREEN_TITLE = 60;
export const MAX_SCREEN_FIELDS = 50;
export const MAX_SCREEN_ACTIONS = 10;
const MAX_LABEL = 60;

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const FIELD_TYPE = /^[a-z][a-z0-9]{0,23}$/;
const CONTENT_TYPE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const AUTH_ROUTE = /^\/api\/auth(\/|$)/;
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]{0,59})\}/g;
const ACTION_PATH = /^\/api\/[A-Za-z0-9_-]+(\/([A-Za-z0-9_-]+|\{[A-Za-z][A-Za-z0-9_]{0,59}\}))*$/;
const MAX_PATH = 200;

/**
 * The `/api/<name>` roots core itself serves. A module's screens never act on one: an action runs
 * with the signed-in caller's session, so a descriptor pointing at users or roles would be the
 * module driving the console against core.
 */
const CORE_ROOTS: ReadonlySet<string> = new Set(
    [
        'accounts', 'activity', 'api-keys', 'audit', 'auth', 'blocks', 'capabilities', 'changes',
        'collection-syncs', 'collections', 'config', 'connector-deliveries', 'connectors',
        'content-types', 'contents', 'email-templates', 'jobs', 'me', 'meta', 'modules', 'monitoring',
        'numbering', 'overview', 'preview', 'public', 'queries', 'redirects', 'renderer', 'requests',
        'roles', 'service-principals', 'settings', 'site', 'stations', 'tenant-settings', 'tenants',
        'user-groups', 'users', 'viewer-tokens', 'webhook-deliveries', 'workflow-runs', 'workflows',
    ].map((name) => `/api/${name}`),
);

/** Core's rule for a screen path: the module's route prefix itself, or something under it. */
function within(path: string, prefix: string): boolean {
    return path === prefix || path.startsWith(`${prefix}/`);
}

/**
 * The prefix a module's screens are held to when the caller does not know it. `GET /api/modules`
 * does not send `ConsoleRoutePrefix`, which core checks every route and action path against, so the
 * console takes the module root (`/api/<name>`) of the first well formed path in the descriptor,
 * the way a card's question route is held to the card's own. A root core owns is never taken.
 */
function anchorOf(value: unknown[]): string | null {
    // '' when no screen names a path at all, so there is nothing to hold to a root.
    for (const raw of value) {
        if (!isRecord(raw)) continue;
        const paths: unknown[] = [raw.route, ...(Array.isArray(raw.actions) ? raw.actions.map((a) => (isRecord(a) ? a.path : null)) : [])];
        for (const path of paths) {
            if (typeof path !== 'string' || path.length > MAX_PATH || !ACTION_PATH.test(path) || AUTH_ROUTE.test(path)) continue;
            const root = modulePrefix(path);
            return CORE_ROOTS.has(root) ? null : root;
        }
    }
    return '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `rolloutPercent` and `tenant_slugs` read as "Rollout percent" and "Tenant slugs". */
export function readableName(name: string): string {
    const spaced = name
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim()
        .toLowerCase();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function parseField(raw: unknown): ScreenField | null {
    if (!isRecord(raw)) return null;
    const { name, type } = raw;
    if (typeof name !== 'string' || !FIELD_NAME.test(name)) return null;
    if (typeof type !== 'string' || !FIELD_TYPE.test(type)) return null;
    if (raw.label === undefined || raw.label === null) return { name, type, label: readableName(name) };
    const label = cleanText(raw.label, MAX_LABEL);
    return label ? { name, type, label } : null;
}

function parseAction(raw: unknown, prefix: string): ScreenAction | null {
    if (!isRecord(raw)) return null;
    const { name, method, path } = raw;
    if (typeof name !== 'string' || !ID_PATTERN.test(name)) return null;
    const label = cleanText(raw.label, MAX_LABEL);
    if (!label) return null;
    if (typeof method !== 'string' || !METHODS.includes(method as ActionMethod)) return null;
    if (typeof path !== 'string' || path.length > MAX_PATH) return null;
    if (!ACTION_PATH.test(path) || AUTH_ROUTE.test(path) || !within(path, prefix)) return null;
    return { name, label, method: method as ActionMethod, path };
}

function parseList<T>(raw: unknown, max: number, one: (item: unknown) => T | null): T[] | null {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw) || raw.length > max) return null;
    const out: T[] = [];
    for (const item of raw) {
        const parsed = one(item);
        if (parsed === null) return null;
        out.push(parsed);
    }
    return out;
}

function parseScreen(raw: unknown, position: number, prefix: string): ModuleScreen | null {
    if (!isRecord(raw)) return null;
    const kind = SCREEN_KINDS.find((k) => k === raw.kind);
    if (!kind) return null;
    if (typeof raw.slug !== 'string' || !ID_PATTERN.test(raw.slug)) return null;
    const title = cleanText(raw.title, MAX_SCREEN_TITLE);
    if (!title) return null;

    const hasRoute = raw.route !== undefined && raw.route !== null;
    const hasType = raw.contentType !== undefined && raw.contentType !== null;
    if (hasRoute && hasType) return null;
    let route: string | null = null;
    if (hasRoute) {
        if (typeof raw.route !== 'string' || raw.route.length > MAX_PATH) return null;
        if (!ROUTE_PATTERN.test(raw.route) || AUTH_ROUTE.test(raw.route) || !within(raw.route, prefix)) return null;
        route = raw.route;
    }
    let contentType: string | null = null;
    if (hasType) {
        if (typeof raw.contentType !== 'string' || !CONTENT_TYPE.test(raw.contentType)) return null;
        contentType = raw.contentType;
    }

    const fields = parseList(raw.fields, MAX_SCREEN_FIELDS, parseField);
    const actions = parseList(raw.actions, MAX_SCREEN_ACTIONS, (a) => parseAction(a, prefix));
    if (fields === null || actions === null || fields.length === 0) return null;
    if (new Set(fields.map((f) => f.name.toLowerCase())).size !== fields.length) return null;
    if (new Set(actions.map((a) => a.name)).size !== actions.length) return null;
    // Core refuses a placeholder that is not a field of the screen, since a row could not fill it.
    const names = new Set(fields.map((f) => f.name));
    if (actions.some((a) => placeholdersOf(a.path).some((p) => !names.has(p)))) return null;

    if (kind === 'form') {
        if (contentType === null && actions.length === 0) return null;
    } else if (route === null && contentType === null) {
        return null;
    }

    const order = typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : position;
    return { kind, slug: raw.slug, title, order, route, contentType, fields, actions };
}

/**
 * The screens in a module's `screens`, in the order the descriptor gives, or none when the value is
 * absent or is not a list. A core older than screens sends none, which is not an error.
 *
 * Every route and action path must be the module's `prefix` or under it, as core checks. Without
 * one the module root of the descriptor's first path is used, and a screen that reaches elsewhere,
 * or any screen of a module rooted on a path core owns, is dropped.
 */
export function parseModuleScreens(value: unknown, prefix?: string): ModuleScreen[] {
    if (!Array.isArray(value)) return [];
    const root = prefix ?? anchorOf(value);
    if (root === null || (root !== '' && (!ROUTE_PATTERN.test(root) || AUTH_ROUTE.test(root)))) return [];
    const seen = new Set<string>();
    const out: ModuleScreen[] = [];
    value.slice(0, MAX_SCREENS).forEach((raw, position) => {
        const screen = parseScreen(raw, position, root);
        if (!screen || seen.has(screen.slug)) return;
        seen.add(screen.slug);
        out.push(screen);
    });
    return out.sort((a, b) => a.order - b.order);
}

const parsed = new WeakMap<object, ModuleScreen[]>();

/** The screens of a module summary, parsed once for as long as the summary is held. */
export function moduleScreens(module: Pick<ModuleSummary, 'screens'>): ModuleScreen[] {
    const key = module as object;
    let screens = parsed.get(key);
    if (!screens) {
        screens = parseModuleScreens(module.screens);
        parsed.set(key, screens);
    }
    return screens;
}

/**
 * Whether this console can draw the screen. A list or detail reads its route, and a form posts
 * through an action. A screen backed by a content type is understood but not drawn yet, and gets
 * no rail item.
 */
export function isDrawable(screen: ModuleScreen): boolean {
    if (screen.kind === 'form') return formAction(screen) !== undefined;
    return screen.route !== null;
}

/** The call a form saves with: its first action that writes. */
export function formAction(screen: ModuleScreen): ScreenAction | undefined {
    return screen.actions.find((a) => a.method !== 'DELETE');
}

/** The names `{x}` in a path asks for. */
export function placeholdersOf(path: string): string[] {
    return Array.from(path.matchAll(PLACEHOLDER), (m) => m[1]);
}

/**
 * The path with each `{x}` filled from `values.x`, URL-encoded, or null when one has no usable
 * value. A value is never allowed to carry a slash into the path.
 */
export function fillPath(path: string, values: Record<string, unknown>): string | null {
    let missing = false;
    const filled = path.replace(PLACEHOLDER, (_, name: string) => {
        const v = values[name];
        if ((typeof v !== 'string' && typeof v !== 'number') || String(v) === '') {
            missing = true;
            return '';
        }
        return encodeURIComponent(String(v));
    });
    return missing ? null : filled;
}

/** The module's screens that the rail and the screen route offer. */
export function drawableScreens(module: Pick<ModuleSummary, 'screens'>): ModuleScreen[] {
    return moduleScreens(module).filter(isDrawable);
}

export function screenHref(moduleName: string, slug: string): string {
    return `/modules/${encodeURIComponent(moduleName)}/${encodeURIComponent(slug)}`;
}
