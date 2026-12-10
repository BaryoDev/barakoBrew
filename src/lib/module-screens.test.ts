import { describe, it, expect } from 'vitest';
import {
    drawableScreens,
    resolvePath,
    validPrefix,
    MAX_SCREENS,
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

const parse = (value: unknown, prefix: unknown = '/api/widgets') => parseModuleScreens(value, prefix);
describe('parseModuleScreens', () => {
    it('reads a list, a form and a detail', () => {
        const screens = parse(widgetScreens);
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
        const [flags, flag] = parse(featureFlagScreens, '/api/feature-flags');
        expect(flags.fields).toHaveLength(6);
        expect(flags.fields.find((f) => f.name === 'rolloutPercent')?.label).toBe('Rollout percent');
        expect(flags.actions.map((a) => a.method)).toEqual(['POST', 'DELETE']);
        expect(flag.fields.find((f) => f.name === 'tenantSlugs')?.type).toBe('array');
        expect(formAction(flag)?.label).toBe('Save flag');
    });

    it('drops a screen of a kind it does not know and keeps the rest', () => {
        const input = clone(widgetScreens);
        input.splice(1, 0, { ...clone(widgetScreens[0]), kind: 'timeline', slug: 'later' });
        const screens = parse(input);
        expect(screens).toHaveLength(3);
        expect(screens.map((s) => s.slug)).toEqual(['widgets', 'new-widget', 'summary']);
    });

    it('drops the kinds core knows and this console does not draw yet', () => {
        const chart = { ...clone(widgetScreens[0]), kind: 'chart', slug: 'trend', chartType: 'line' };
        expect(parse([chart])).toEqual([]);
    });

    it('ignores properties it does not know', () => {
        const input = clone(widgetScreens);
        (input[0] as Record<string, unknown>).tone = 'loud';
        (input[0].fields[0] as Record<string, unknown>).hint = 'x';
        expect(parse(input)).toHaveLength(3);
    });

    it('returns nothing, and does not throw, when screens is absent or not a list', () => {
        for (const value of [undefined, null, 'screens', 4, {}, true]) {
            expect(parse(value)).toEqual([]);
        }
    });

    it('drops entries that are not objects', () => {
        expect(parse([null, 1, 'x', [], widgetScreens[0]])).toHaveLength(1);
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
        expect(parse([bad, widgetScreens[2]]).map((s) => s.slug)).toEqual(['summary']);
    });

    it('keeps screens that name no path at all', () => {
        const form = { ...clone(widgetScreens[1]), actions: [], contentType: 'Widget' };
        expect(parse([form])).toHaveLength(1);
    });

    it('drops a list with no source and a form with nothing to save through', () => {
        const list = { ...clone(widgetScreens[0]), route: null };
        const form = { ...clone(widgetScreens[1]), actions: [] };
        expect(parse([list, form])).toEqual([]);
    });

    it('drops a screen with more fields or actions than core allows', () => {
        const fields = Array.from({ length: 51 }, (_, i) => ({ name: `f${i}`, type: 'string', label: null }));
        const actions = Array.from({ length: 11 }, (_, i) => ({ name: `a${i}`, label: 'A', method: 'POST', path: '/api/widgets' }));
        expect(parse([{ ...clone(widgetScreens[0]), fields }])).toEqual([]);
        expect(parse([{ ...clone(widgetScreens[0]), actions }])).toEqual([]);
    });

    it('keeps the first of two screens with one slug', () => {
        const second = { ...clone(widgetScreens[2]), slug: 'widgets', title: 'Second' };
        const screens = parse([widgetScreens[0], second]);
        expect(screens).toHaveLength(1);
        expect(screens[0].title).toBe('Widgets');
    });

    it('orders by the descriptor order', () => {
        const input = clone(widgetScreens);
        input[0].order = 5;
        input[2].order = 0;
        expect(parse(input).map((s) => s.slug)).toEqual(['summary', 'new-widget', 'widgets']);
    });

    it('cleans control characters out of a title', () => {
        const input = [{ ...clone(widgetScreens[0]), title: 'Wid\u0000gets\n' }];
        expect(parse(input)[0].title).toBe('Widgets');
    });
});

describe('what the console can draw', () => {
    it('draws a list and detail by route and a form by its action', () => {
        expect(parse(widgetScreens).every(isDrawable)).toBe(true);
    });

    it('does not offer a screen backed by a content type', () => {
        const list = { ...clone(widgetScreens[0]), route: null, contentType: 'Widget' };
        const form = { ...clone(widgetScreens[1]), actions: [], contentType: 'Widget' };
        const screens = parse([list, form]);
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
        expect(formAction(parse([form])[0])?.name).toBe('put');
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
    const other = (change: Record<string, unknown>) => ({ ...clone(widgetScreens[0]), slug: 'other', ...change });
    const slugs = (value: unknown, prefix: unknown = '/api/widgets') => parseModuleScreens(value, prefix).map((s) => s.slug);

    it('shows no screens for a module that sends no usable prefix', () => {
        for (const prefix of [undefined, null, '', 4, '/widgets', '/api', '/api/auth', '/api/auth/x', '/api/AUTH', '/api/w?x=1', `/api/${'a'.repeat(200)}`]) {
            expect(parseModuleScreens(widgetScreens, prefix), String(prefix)).toEqual([]);
        }
        expect(moduleScreens(moduleWith('Widgets', widgetScreens, null))).toEqual([]);
        expect(moduleScreens({ screens: widgetScreens })).toEqual([]);
        expect(moduleScreens(moduleWith('Widgets', widgetScreens, '/api/widgets'))).toHaveLength(3);
    });

    it('keeps an action inside the prefix', () => {
        const input = clone(widgetScreens);
        input[0].actions.push(action('/api/widgets/{code}/archive') as never);
        expect(parseModuleScreens(input, '/api/widgets')[0].actions.map((a) => a.path)).toContain('/api/widgets/{code}/archive');
    });

    it('drops a screen whose action is outside the prefix, whether another module or a core route', () => {
        for (const path of ['/api/gadgets/{code}', '/api/users/{code}', '/api/roles', '/api/contents']) {
            expect(slugs([widgetScreens[0], other({ actions: [action(path)] })]), path).toEqual(['widgets']);
        }
    });

    it('drops a screen whose route is outside the prefix', () => {
        const bad = { ...clone(widgetScreens[2]), route: '/api/gadgets/summary' };
        expect(slugs([widgetScreens[0], bad])).toEqual(['widgets']);
    });

    it('matches whole segments, so a longer name does not pass', () => {
        expect(slugs([widgetScreens[0], other({ route: '/api/widgets-old' })])).toEqual(['widgets']);
        expect(slugs([widgetScreens[0], other({ route: '/api/widgetsx/list' })])).toEqual(['widgets']);
        expect(slugs([other({ route: '/api/widgets' })])).toEqual(['other']);
        expect(slugs([other({ route: '/api/widgets/deep/er', actions: [] })])).toEqual(['other']);
    });

    it('holds a deeper prefix exactly, as core does', () => {
        expect(parseModuleScreens(widgetScreens, '/api/widgets/admin')).toEqual([]);
        const deep = clone(widgetScreens);
        deep[0].route = '/api/widgets/admin/list';
        deep[0].actions = [action('/api/widgets/admin/{code}') as never];
        expect(slugs([deep[0]], '/api/widgets/admin')).toEqual(['widgets']);
        expect(slugs([deep[0]], '/api/widgets')).toEqual(['widgets']);
        expect(slugs([deep[0]], '/api/widgets/adm')).toEqual([]);
    });

    it('reads the Feature Flags declaration under its prefix and not under another', () => {
        expect(parseModuleScreens(featureFlagScreens, '/api/feature-flags')).toHaveLength(2);
        expect(parseModuleScreens(featureFlagScreens, '/api/feature')).toEqual([]);
        expect(parseModuleScreens(featureFlagScreens, '/api/widgets')).toEqual([]);
    });

    it('accepts a usable prefix and nothing else', () => {
        expect(validPrefix('/api/widgets')).toBe('/api/widgets');
        expect(validPrefix('/api/a/b')).toBe('/api/a/b');
        expect(validPrefix('/api/auth')).toBeNull();
    });
});

describe('the limits core sets', () => {
    it(`keeps at most ${MAX_SCREENS} screens`, () => {
        const many = Array.from({ length: MAX_SCREENS + 1 }, (_, i) => ({ ...clone(widgetScreens[2]), slug: `s${i}`, order: i }));
        const kept = parseModuleScreens(many, '/api/widgets');
        expect(kept).toHaveLength(MAX_SCREENS);
        expect(kept.map((s) => s.slug)).not.toContain(`s${MAX_SCREENS}`);
    });

    it('drops a route or an action path past 200 characters and keeps one of exactly 200', () => {
        const path = (n: number) => `/api/widgets/${'a'.repeat(n - '/api/widgets/'.length)}`;
        const route = (n: number) => [{ ...clone(widgetScreens[2]), route: path(n) }];
        const act = (n: number) => [{ ...clone(widgetScreens[0]), actions: [{ name: 'go', label: 'Go', method: 'POST', path: path(n) }] }];
        expect(parseModuleScreens(route(200), '/api/widgets')).toHaveLength(1);
        expect(parseModuleScreens(route(201), '/api/widgets')).toEqual([]);
        expect(parseModuleScreens(act(200), '/api/widgets')).toHaveLength(1);
        expect(parseModuleScreens(act(201), '/api/widgets')).toEqual([]);
    });
});

describe('filling a path from a row', () => {
    it('refuses . and .. as a value, which encoding leaves alone', () => {
        for (const value of ['.', '..']) {
            expect(fillPath('/api/w/{a}/{b}', { a: value, b: 'x' }), value).toBeNull();
            expect(fillPath('/api/w/{a}', { a: value }), value).toBeNull();
        }
        expect(fillPath('/api/w/{a}', { a: '...' })).toBe('/api/w/...');
        expect(fillPath('/api/w/{a}', { a: 'a.b' })).toBe('/api/w/a.b');
    });

    it('encodes a value that holds a dot segment in another form', () => {
        expect(fillPath('/api/w/{a}', { a: '%2e%2e' })).toBe('/api/w/%252e%252e');
        expect(fillPath('/api/w/{a}', { a: '../users' })).toBe('/api/w/..%2Fusers');
    });
});

describe('resolving a path to call', () => {
    const prefix = '/api/w';

    it('returns the filled path when it stays inside the prefix', () => {
        expect(resolvePath('/api/w/{a}/go', { a: 'x y' }, prefix)).toBe('/api/w/x%20y/go');
        expect(resolvePath('/api/w/{a}', { a: "it's (1)" }, prefix)).toBe("/api/w/it's%20(1)");
        expect(resolvePath('/api/w/{a}', { a: 7 }, prefix)).toBe('/api/w/7');
    });

    it('refuses a dot segment, so the call cannot leave the module', () => {
        expect(resolvePath('/api/w/{a}/{b}', { a: '..', b: 'users' }, prefix)).toBeNull();
        expect(resolvePath('/api/w/{a}', { a: '.' }, prefix)).toBeNull();
    });

    it('refuses a path that does not survive URL normalisation unchanged', () => {
        expect(resolvePath('/api/w/{a}', { a: 'x' }, prefix)).toBe('/api/w/x');
        // A template that was not checked, such as a hand-built action, cannot smuggle a dot segment in.
        expect(resolvePath('/api/w/../users', {}, prefix)).toBeNull();
        expect(resolvePath('/api/w/%2e%2e/users', {}, prefix)).toBeNull();
        expect(resolvePath('/api/w/./x', {}, prefix)).toBeNull();
    });

    it('refuses a path outside the prefix, under /api/auth, or without a prefix', () => {
        expect(resolvePath('/api/users/{a}', { a: 'x' }, prefix)).toBeNull();
        expect(resolvePath('/api/w/{a}', { a: 'x' }, null)).toBeNull();
        expect(resolvePath('/api/auth/{a}', { a: 'x' }, '/api/auth')).toBeNull();
        expect(resolvePath('/api/AUTH/{a}', { a: 'x' }, '/api/AUTH')).toBeNull();
        expect(resolvePath('/api/w/{a}', { a: 'x' }, '/api/w/deeper')).toBeNull();
    });

    it('refuses a value that is missing', () => {
        expect(resolvePath('/api/w/{a}', {}, prefix)).toBeNull();
    });
});
