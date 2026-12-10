import { describe, it, expect } from 'vitest';
import {
    drawableScreens,
    fillPath,
    formAction,
    isDrawable,
    moduleScreens,
    parseModuleScreens,
    placeholdersOf,
    readableName,
    screenHref,
} from './module-screens';
import { featureFlagScreens, moduleWith, widgetScreens } from '@/test/screens-fixture';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('parseModuleScreens', () => {
    it('reads a list, a form and a detail', () => {
        const screens = parseModuleScreens(widgetScreens);
        expect(screens.map((s) => [s.kind, s.slug])).toEqual([
            ['list', 'widgets'],
            ['form', 'new-widget'],
            ['detail', 'summary'],
        ]);
        const [list, form] = screens;
        expect(list.route).toBe('/api/widgets');
        expect(list.fields.map((f) => f.label)).toEqual(['Code', 'Widget name', 'Stock', 'Active']);
        expect(list.actions).toEqual([{ name: 'retire', label: 'Retire', method: 'POST', path: '/api/widgets/{code}/retire' }]);
        expect(form.route).toBeNull();
        expect(form.actions[0].path).toBe('/api/widgets');
    });

    it('reads the Feature Flags declaration as core sends it', () => {
        const [flags, flag] = parseModuleScreens(featureFlagScreens);
        expect(flags.fields).toHaveLength(6);
        expect(flags.fields.find((f) => f.name === 'rolloutPercent')?.label).toBe('Rollout percent');
        expect(flags.actions.map((a) => a.method)).toEqual(['POST', 'DELETE']);
        expect(flag.fields.find((f) => f.name === 'tenantSlugs')?.type).toBe('array');
        expect(formAction(flag)?.label).toBe('Save flag');
    });

    it('drops a screen of a kind it does not know and keeps the rest', () => {
        const input = clone(widgetScreens);
        input.splice(1, 0, { ...clone(widgetScreens[0]), kind: 'timeline', slug: 'later' });
        const screens = parseModuleScreens(input);
        expect(screens).toHaveLength(3);
        expect(screens.map((s) => s.slug)).toEqual(['widgets', 'new-widget', 'summary']);
    });

    it('drops the kinds core knows and this console does not draw yet', () => {
        const chart = { ...clone(widgetScreens[0]), kind: 'chart', slug: 'trend', chartType: 'line' };
        expect(parseModuleScreens([chart])).toEqual([]);
    });

    it('ignores properties it does not know', () => {
        const input = clone(widgetScreens);
        (input[0] as Record<string, unknown>).tone = 'loud';
        (input[0].fields[0] as Record<string, unknown>).hint = 'x';
        expect(parseModuleScreens(input)).toHaveLength(3);
    });

    it('returns nothing, and does not throw, when screens is absent or not a list', () => {
        for (const value of [undefined, null, 'screens', 4, {}, true]) {
            expect(parseModuleScreens(value)).toEqual([]);
        }
    });

    it('drops entries that are not objects', () => {
        expect(parseModuleScreens([null, 1, 'x', [], widgetScreens[0]])).toHaveLength(1);
    });

    it.each([
        ['a slug with capitals', { slug: 'Widgets' }],
        ['a slug with a slash', { slug: 'a/b' }],
        ['a missing title', { title: '' }],
        ['a route off /api', { route: '/widgets' }],
        ['a route into the sign-in endpoints', { route: '/api/auth/login' }],
        ['a route with a placeholder', { route: '/api/widgets/{code}' }],
        ['a route with a query string', { route: '/api/widgets?all=1' }],
        ['a route and a content type', { contentType: 'Widget' }],
        ['no fields', { fields: [] }],
        ['fields that are not a list', { fields: 'code' }],
        ['a field with no name', { fields: [{ type: 'string' }] }],
        ['a field name with a dot', { fields: [{ name: 'a.b', type: 'string', label: null }] }],
        ['a field with a numeric type', { fields: [{ name: 'a', type: 4, label: null }] }],
        ['the same field twice in another case', { fields: [{ name: 'a', type: 'int' }, { name: 'A', type: 'int' }] }],
        ['the same field twice', { fields: [{ name: 'a', type: 'int' }, { name: 'a', type: 'int' }] }],
        ['an action with a bad method', { actions: [{ name: 'x', label: 'X', method: 'GET', path: '/api/widgets' }] }],
        ['an action off /api', { actions: [{ name: 'x', label: 'X', method: 'POST', path: 'https://evil.test/x' }] }],
        ['an action into the sign-in endpoints', { actions: [{ name: 'x', label: 'X', method: 'POST', path: '/api/auth/logout' }] }],
        ['an action path with dot segments', { actions: [{ name: 'x', label: 'X', method: 'POST', path: '/api/widgets/../x' }] }],
        ['an action with no label', { actions: [{ name: 'x', method: 'POST', path: '/api/widgets' }] }],
        ['a placeholder that is not a field of the screen', { actions: [{ name: 'x', label: 'X', method: 'POST', path: '/api/widgets/{nope}' }] }],
        ['an action name used twice', { actions: [{ name: 'x', label: 'X', method: 'POST', path: '/api/widgets' }, { name: 'x', label: 'Y', method: 'PUT', path: '/api/widgets' }] }],
        ['an action name with capitals', { actions: [{ name: 'Retire', label: 'X', method: 'POST', path: '/api/widgets' }] }],
        ['an actions value that is not a list', { actions: 'retire' }],
    ])('drops a screen with %s', (_, change) => {
        const bad = { ...clone(widgetScreens[0]), ...change };
        expect(parseModuleScreens([bad, widgetScreens[2]]).map((s) => s.slug)).toEqual(['summary']);
    });

    it('keeps screens that name no path at all', () => {
        const form = { ...clone(widgetScreens[1]), actions: [], contentType: 'Widget' };
        expect(parseModuleScreens([form])).toHaveLength(1);
    });

    it('drops a list with no source and a form with nothing to save through', () => {
        const list = { ...clone(widgetScreens[0]), route: null };
        const form = { ...clone(widgetScreens[1]), actions: [] };
        expect(parseModuleScreens([list, form])).toEqual([]);
    });

    it('drops a screen with more fields or actions than core allows', () => {
        const fields = Array.from({ length: 51 }, (_, i) => ({ name: `f${i}`, type: 'string', label: null }));
        const actions = Array.from({ length: 11 }, (_, i) => ({ name: `a${i}`, label: 'A', method: 'POST', path: '/api/widgets' }));
        expect(parseModuleScreens([{ ...clone(widgetScreens[0]), fields }])).toEqual([]);
        expect(parseModuleScreens([{ ...clone(widgetScreens[0]), actions }])).toEqual([]);
    });

    it('keeps the first of two screens with one slug', () => {
        const second = { ...clone(widgetScreens[2]), slug: 'widgets', title: 'Second' };
        const screens = parseModuleScreens([widgetScreens[0], second]);
        expect(screens).toHaveLength(1);
        expect(screens[0].title).toBe('Widgets');
    });

    it('orders by the descriptor order', () => {
        const input = clone(widgetScreens);
        input[0].order = 5;
        input[2].order = 0;
        expect(parseModuleScreens(input).map((s) => s.slug)).toEqual(['summary', 'new-widget', 'widgets']);
    });

    it('cleans control characters out of a title', () => {
        const input = [{ ...clone(widgetScreens[0]), title: 'Wid\u0000gets\n' }];
        expect(parseModuleScreens(input)[0].title).toBe('Widgets');
    });
});

describe('what the console can draw', () => {
    it('draws a list and detail by route and a form by its action', () => {
        expect(parseModuleScreens(widgetScreens).every(isDrawable)).toBe(true);
    });

    it('does not offer a screen backed by a content type', () => {
        const list = { ...clone(widgetScreens[0]), route: null, contentType: 'Widget' };
        const form = { ...clone(widgetScreens[1]), actions: [], contentType: 'Widget' };
        const screens = parseModuleScreens([list, form]);
        expect(screens).toHaveLength(2);
        expect(screens.some(isDrawable)).toBe(false);
    });

    it('saves a form through its first writing action, never a delete', () => {
        const form = {
            ...clone(widgetScreens[1]),
            actions: [
                { name: 'drop', label: 'Drop', method: 'DELETE', path: '/api/widgets' },
                { name: 'put', label: 'Put', method: 'PUT', path: '/api/widgets' },
            ],
        };
        expect(formAction(parseModuleScreens([form])[0])?.name).toBe('put');
    });

    it('reads the screens of a summary once and not at all when it has none', () => {
        const withScreens = moduleWith('Widgets', widgetScreens);
        expect(moduleScreens(withScreens)).toBe(moduleScreens(withScreens));
        expect(drawableScreens(withScreens)).toHaveLength(3);
        expect(drawableScreens(moduleWith('Widgets'))).toEqual([]);
    });
});

describe('paths and names', () => {
    it('fills a placeholder from the row and encodes it', () => {
        expect(fillPath('/api/f/{key}/toggle', { key: 'a/b c' })).toBe('/api/f/a%2Fb%20c/toggle');
        expect(fillPath('/api/f/{id}', { id: 7 })).toBe('/api/f/7');
    });

    it('refuses a path whose value is missing, empty or not text', () => {
        expect(fillPath('/api/f/{key}', {})).toBeNull();
        expect(fillPath('/api/f/{key}', { key: '' })).toBeNull();
        expect(fillPath('/api/f/{key}', { key: { a: 1 } })).toBeNull();
        expect(fillPath('/api/f', {})).toBe('/api/f');
    });

    it('lists the placeholders in a path', () => {
        expect(placeholdersOf('/api/f/{a}/x/{b}')).toEqual(['a', 'b']);
    });

    it('makes a field name readable', () => {
        expect(readableName('rolloutPercent')).toBe('Rollout percent');
        expect(readableName('tenant_slugs')).toBe('Tenant slugs');
        expect(readableName('key')).toBe('Key');
    });

    it('builds the screen address with both parts encoded', () => {
        expect(screenHref('Email.Resend', 'a b')).toBe('/modules/Email.Resend/a%20b');
    });
});

describe('the module route prefix', () => {
    const action = (path: string) => ({ name: 'go', label: 'Go', method: 'POST', path });

    it('keeps an action inside the prefix of the module', () => {
        const input = clone(widgetScreens);
        input[0].actions.push(action('/api/widgets/{code}/archive') as never);
        const list = parseModuleScreens(input)[0];
        expect(list.actions.map((a) => a.path)).toContain('/api/widgets/{code}/archive');
    });

    it('drops a screen whose action is on another module\'s prefix', () => {
        const bad = { ...clone(widgetScreens[0]), slug: 'other', actions: [action('/api/gadgets/{code}')] };
        expect(parseModuleScreens([widgetScreens[0], bad]).map((s) => s.slug)).toEqual(['widgets']);
    });

    it('drops a screen whose action is a core admin route', () => {
        for (const path of ['/api/users/{code}', '/api/roles', '/api/tenants/{code}/erase', '/api/api-keys', '/api/contents']) {
            const bad = { ...clone(widgetScreens[0]), slug: 'other', actions: [action(path)] };
            expect(parseModuleScreens([widgetScreens[0], bad]).map((s) => s.slug), path).toEqual(['widgets']);
        }
    });

    it('drops a screen whose route is on another prefix', () => {
        const bad = { ...clone(widgetScreens[2]), route: '/api/gadgets/summary' };
        expect(parseModuleScreens([widgetScreens[0], bad])).toHaveLength(1);
    });

    it('drops every screen of a module rooted on a route core owns', () => {
        const users = widgetScreens.map((s) => ({
            ...clone(s),
            route: s.route ? s.route.replace('/api/widgets', '/api/users') : null,
            actions: s.actions.map((a) => ({ ...a, path: a.path.replace('/api/widgets', '/api/users') })),
        }));
        expect(parseModuleScreens(users)).toEqual([]);
    });

    it('holds screens to the exact prefix when the caller knows it, as core does', () => {
        const input = clone(widgetScreens);
        expect(parseModuleScreens(input, '/api/widgets')).toHaveLength(3);
        expect(parseModuleScreens(input, '/api/widgets/admin')).toEqual([]);
        expect(parseModuleScreens(input, '/api/wid')).toEqual([]);
        expect(parseModuleScreens(input, '/api/auth')).toEqual([]);
    });

    it('treats a prefix as a whole segment, so a longer name does not match', () => {
        const bad = { ...clone(widgetScreens[0]), slug: 'other', route: '/api/widgets-old' };
        expect(parseModuleScreens([widgetScreens[0], bad], '/api/widgets').map((s) => s.slug)).toEqual(['widgets']);
    });

    it('keeps the Feature Flags declaration, which is all under /api/feature-flags', () => {
        expect(parseModuleScreens(featureFlagScreens)).toHaveLength(2);
    });
});
