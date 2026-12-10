import { describe, it, expect } from 'vitest';
import {
    NAV_GROUPS,
    activeNavHref,
    breadcrumbsFor,
    entriesHref,
    singletonHref,
    visibleGroups,
    withModuleScreens,
    withModules,
    withSingletons,
} from './navigation';
import { featureFlagScreens, moduleWith, widgetScreens } from '@/test/screens-fixture';
import { MODULE } from '@/types/modules';
import { SUPER_ADMIN_ROLE_ID } from 'barako-content-form';
import { accessFrom } from './access';
import {
    IconArchive,
    IconContent,
    IconCube,
    IconFieldEdit,
    IconHistory,
    IconShield,
} from '@/components/icons';

const count = (roles: string[] | undefined) =>
    visibleGroups(NAV_GROUPS, roles).reduce((n, g) => n + g.items.length, 0);

const titles = (roles: string[] | undefined) =>
    visibleGroups(NAV_GROUPS, roles).flatMap((g) => g.items.map((i) => i.title));

describe('nav visibility', () => {
    // The control. Without it, a filter that hides everything passes every test below.
    it('shows SuperAdmin everything', () => {
        expect(count(['SuperAdmin'])).toBe(
            NAV_GROUPS.reduce((n, g) => n + g.items.length, 0),
        );
    });

    // The regression. A plain user used to see all nineteen destinations.
    it('does not show a plain user the admin destinations', () => {
        const seen = titles(['User']);
        expect(seen).not.toContain('Users');
        expect(seen).not.toContain('Roles');
        expect(seen).not.toContain('Tenants');
        expect(seen).not.toContain('API keys');
        expect(seen).not.toContain('Audit log');
    });

    // A tenant Admin gives roles in their tenant from the members list on the Tenants screen, and
    // the Users screen's refusal points there, so the link has to be in their rail.
    it('offers Tenants to Admin', () => {
        expect(titles(['Admin'])).toContain('Tenants');
        expect(titles(['Admin'])).not.toContain('Users');
    });

    it('shows fewer to Admin than to SuperAdmin, and fewer again to User', () => {
        expect(count(['Admin'])).toBeLessThan(count(['SuperAdmin']));
        expect(count(['User'])).toBeLessThan(count(['Admin']));
    });

    // The nav offered Editor the content types screen long after #373 removed that grant from
    // GET /api/content-types, so the link was rendered and the API answered 403. Asserted as a
    // role the server has never heard of, because that is what Editor now is: nothing creates it.
    //
    // Two assertions, because they fail on different things and neither covers the other.
    //
    // The derived one reads the gated set out of NAV_GROUPS, so a destination gated later is covered
    // without anybody remembering to add it here. Naming three by hand passed just as happily if
    // Editor was granted Workflows or API keys.
    //
    // The fixed one names Content types, because the derived check cannot see that item losing its
    // roles field: it would drop out of `gated`, become visible to Editor, and the filter below
    // would still be empty because the other gated items are still gated. That is this exact
    // regression, so it gets its own line rather than sharing one.
    //
    // Overview and Health carry no roles and are shown to everyone on purpose, so neither assertion
    // is about them.
    it('routes an unknown role to no gated destination', () => {
        const gated = NAV_GROUPS.flatMap((g) =>
            g.items.filter((i) => i.roles && i.roles.length > 0).map((i) => i.title),
        );

        expect(gated.length).toBeGreaterThan(0);
        expect(gated).toContain('Content types');

        const seen = titles(['Editor']);

        expect(seen.filter((title) => gated.includes(title))).toEqual([]);
        expect(seen).not.toContain('Content types');

        // An empty nav would satisfy both lines above without proving anything about gating.
        expect(seen.length).toBeGreaterThan(0);
    });

    it('gives Accountant the accounting screen and nothing extra', () => {
        const seen = titles(['Accountant']);
        expect(seen).toContain('Accounting');
        expect(seen).not.toContain('Users');
    });

    // Gated like the screen: GET /api/files needs upload_files, which is seeded to Admin.
    it('offers Files to Admin and SuperAdmin, and not to a plain user', () => {
        const files = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.href === '/files');
        expect(files).toBeDefined();
        expect(files!.title).toBe('Files');

        expect(titles(['Admin'])).toContain('Files');
        expect(titles(['SuperAdmin'])).toContain('Files');
        expect(titles(['User'])).not.toContain('Files');
        // Paired with the line above so it cannot pass on an empty nav.
        expect(titles(['User']).length).toBeGreaterThan(0);
    });

    it('titles the files crumb rather than showing the raw segment', () => {
        expect(breadcrumbsFor('/files')).toEqual([{ title: 'Files', href: '/files' }]);
    });

    it('lets a screen name its own crumb, for a path that ends in an id', () => {
        // The entry editor is the screen somebody with no interest in the API spends the day on,
        // and its crumb read the uuid out of the path.
        const id = '4f6c2a90-1b2c-4d3e-8f90-a1b2c3d4e5f6';
        const raw = breadcrumbsFor(`/content/${id}`);
        expect(raw).toHaveLength(2);
        expect(raw[1].title).toBe(id);

        const named = breadcrumbsFor(`/content/${id}`, 'Hello world');
        expect(named).toHaveLength(2);
        expect(named[1]).toEqual({ title: 'Hello world', href: `/content/${id}` });
        // The crumbs above the last one are the route, so a title does not touch them.
        expect(named[0]).toEqual({ title: 'Entries', href: '/content' });
    });

    it('points the entries of a type at the one query string the screen reads', () => {
        expect(entriesHref('blogpost')).toBe('/content?type=blogpost');
        expect(entriesHref()).toBe('/content');
        expect(entriesHref('a type')).toBe('/content?type=a%20type');
    });

    it('drops a group whose every item was filtered out', () => {
        // Otherwise the sidebar renders an "Access" heading with nothing under it.
        for (const g of visibleGroups(NAV_GROUPS, ['User'])) {
            expect(g.items.length).toBeGreaterThan(0);
        }
    });

    it('treats a signed-out or role-less user as having no roles', () => {
        // Asserted exactly rather than as "fewer than SuperAdmin". The loose form passes on any
        // filter that removes something, including one that removes the wrong things, and it does
        // not say what a role-less caller should still be offered. Overview and Health are the two
        // destinations with no roles declared, so they are the whole expected set.
        expect(titles(undefined)).toEqual(['Overview', 'Health']);
        expect(titles([])).toEqual(['Overview', 'Health']);
    });
});

describe('the site type in the rail', () => {
    it('is reached through Site and Theme, not listed again as a single-entry type', () => {
        const types = [
            { name: 'site', displayName: 'Site', isSingleton: true },
            { name: 'footer', displayName: 'Footer', isSingleton: true },
        ];
        const items = withSingletons(visibleGroups(NAV_GROUPS, ['Admin']), types).flatMap((g) => g.items);

        expect(items.filter((i) => i.href === '/content/singleton/footer')).toHaveLength(1);
        expect(items.filter((i) => i.href === '/content/singleton/site')).toHaveLength(0);
        expect(items.map((i) => i.href)).toEqual(expect.arrayContaining(['/site', '/site/theme']));
    });

    it('offers Site and Theme to Admin and SuperAdmin only', () => {
        const hrefs = (roles: string[]) => visibleGroups(NAV_GROUPS, roles).flatMap((g) => g.items.map((i) => i.href));

        expect(hrefs(['Admin'])).toContain('/site/theme');
        expect(hrefs(['SuperAdmin'])).toContain('/site');
        expect(hrefs(['User'])).not.toContain('/site');
    });

    it('marks Theme active on its own screen, not Site as well', () => {
        const hrefs = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href));
        expect(activeNavHref(hrefs, '/site/theme')).toBe('/site/theme');
        expect(breadcrumbsFor('/site/theme').map((c) => c.title)).toEqual(['Site settings', 'Theme']);
    });

    it('lists Style recipes beside Theme, for the same roles', () => {
        const hrefs = (roles: string[]) => visibleGroups(NAV_GROUPS, roles).flatMap((g) => g.items.map((i) => i.href));
        expect(hrefs(['Admin'])).toContain('/site/recipes');
        expect(hrefs(['User'])).not.toContain('/site/recipes');
        expect(breadcrumbsFor('/site/recipes').map((c) => c.title)).toEqual(['Site settings', 'Style recipes']);
    });
});

describe('single-entry types in the rail', () => {
    const TYPES = [
        { name: 'article', displayName: 'Article', isSingleton: false },
        { name: 'sitesettings', displayName: 'Site settings', isSingleton: true },
        { name: 'legacy', displayName: 'Legacy' },
        { name: 'footer', displayName: 'Footer', isSingleton: true },
    ];

    const primaryTitles = (groups: typeof NAV_GROUPS) => groups[0].items.map((i) => i.title);

    it('lists each one directly under Entries, and no other type', () => {
        const titles = primaryTitles(withSingletons(visibleGroups(NAV_GROUPS, ['Admin']), TYPES));
        const at = titles.indexOf('Entries');

        expect(at).toBeGreaterThanOrEqual(0);
        expect(titles.slice(at, at + 4)).toEqual(['Entries', 'Site settings (single entry)', 'Footer', 'Content types']);
        expect(titles).not.toContain('Article');
        expect(titles).not.toContain('Legacy');
    });

    it('never gives two rail items the same title, even for a type named like a static item', () => {
        const titles = withSingletons(NAV_GROUPS, TYPES).flatMap((g) => g.items.map((i) => i.title));
        expect(titles).toContain('Site settings');
        expect(titles).toContain('Site settings (single entry)');
        expect(titles.filter((t, i) => titles.indexOf(t) !== i)).toEqual([]);
    });

    it('links each one to its edit screen, gated like Entries', () => {
        const items = withSingletons(NAV_GROUPS, TYPES).flatMap((g) => g.items);
        const entries = items.find((i) => i.href === '/content')!;
        const site = items.find((i) => i.href === '/content/singleton/sitesettings');

        expect(site).toBeDefined();
        expect(site!.title).toBe('Site settings (single entry)');
        expect(site!.href).toBe('/content/singleton/sitesettings');
        expect(site!.roles).toEqual(entries.roles);
    });

    it('adds nothing when the caller cannot see Entries', () => {
        const groups = visibleGroups(NAV_GROUPS, ['User']);
        expect(groups.flatMap((g) => g.items).length).toBeGreaterThan(0);
        expect(withSingletons(groups, TYPES)).toEqual(groups);
    });

    it('marks only the type as active on its screen, not Entries as well', () => {
        const hrefs = withSingletons(NAV_GROUPS, TYPES).flatMap((g) => g.items.map((i) => i.href));

        expect(activeNavHref(hrefs, singletonHref('sitesettings'))).toBe('/content/singleton/sitesettings');
        expect(activeNavHref(hrefs, '/content/6fb1d0c6-5217-4381-8bc8-4bb45302db0b')).toBe('/content');
        expect(activeNavHref(hrefs, '/')).toBe('/');
    });

    it('gives the edit screen no crumb for a list that does not exist', () => {
        expect(breadcrumbsFor('/content/singleton/sitesettings')).toEqual([
            { title: 'Entries', href: '/content' },
            { title: 'sitesettings', href: '/content/singleton/sitesettings' },
        ]);
        // Every other path keeps one crumb per segment.
        expect(breadcrumbsFor('/content/new')).toHaveLength(2);
    });
});


describe('modules in the rail', () => {
    const ALL = Object.values(MODULE);
    const moduleTitles = (enabled: readonly string[] | undefined) =>
        withModules(visibleGroups(NAV_GROUPS, ['SuperAdmin']), enabled).flatMap((g) =>
            g.items.map((i) => i.title),
        );

    // The control. Every assertion below is about something disappearing, and all of them pass on a
    // rail that shows nothing at all.
    it('keeps every item when the API runs every module', () => {
        const seen = moduleTitles(ALL);
        expect(seen).toEqual(
            visibleGroups(NAV_GROUPS, ['SuperAdmin']).flatMap((g) => g.items.map((i) => i.title)),
        );
        expect(seen).toContain('Accounting');
    });

    it('drops the item for a module the deployment does not run', () => {
        const seen = moduleTitles(ALL.filter((m) => m !== MODULE.accounting));

        expect(seen).not.toContain('Accounting');
        // The rest of the group is still there, so this is one item going rather than the group.
        expect(seen).toContain('Analytics');
        expect(seen).toContain('Files');
    });

    it('keeps an item that no module serves', () => {
        // Connectors, share links and the audit log are core. A deployment with no modules at all
        // still has them, so an empty list must not empty the rail.
        const seen = moduleTitles([]);

        expect(seen).toContain('Overview');
        expect(seen).toContain('Connectors');
        expect(seen).toContain('Audit log');
        expect(seen).not.toContain('Files');
        expect(seen).not.toContain('Accounting');
    });

    it('shows every item while the API has not answered', () => {
        // Undefined is loading, a 403 for a caller who may not read the list, and a failed request.
        // All three keep the rail exactly as it was before this filter existed.
        const railed = withModules(visibleGroups(NAV_GROUPS, ['SuperAdmin']), undefined);
        expect(railed).toEqual(visibleGroups(NAV_GROUPS, ['SuperAdmin']));
        expect(moduleTitles(undefined)).toContain('Accounting');
    });

    it('leaves only All modules in the Modules group when no module is running', () => {
        // All modules is core: it is how a deployment with none of them sees that. Every other item
        // in the group belongs to a module, so those go and the heading stays over the one left.
        const groups = withModules(visibleGroups(NAV_GROUPS, ['SuperAdmin']), []);
        expect(groups.length).toBeGreaterThan(0);
        for (const g of groups) expect(g.items.length).toBeGreaterThan(0);
        const modules = groups.find((g) => g.label === 'Modules');
        expect(modules).toBeDefined();
        expect(modules!.items.map((i) => i.title)).toEqual(['All modules']);
    });

    it('lists All modules last in the Modules group', () => {
        const group = NAV_GROUPS.find((g) => g.label === 'Modules');
        expect(group!.items[group!.items.length - 1].title).toBe('All modules');
    });

    it('names a module for every item in the Modules group except All modules', () => {
        const group = NAV_GROUPS.find((g) => g.label === 'Modules');
        expect(group).toBeDefined();
        expect(group!.items.length).toBeGreaterThan(1);
        expect(group!.items.filter((i) => !i.module).map((i) => i.title)).toEqual(['All modules']);
    });

    it('gates on names the API could actually report', () => {
        // A module name is a copy of the module's own Name property. A rail item naming something no
        // module registers would simply never appear, which looks like a deployment problem rather
        // than a typo, so the set of names in use is pinned to the set the console knows.
        const named = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.module);
        expect(named.length).toBeGreaterThan(0);
        for (const item of named) expect(ALL).toContain(item.module);
    });
});

describe('forms and deliveries in the rail', () => {
    it('offers Forms to Admin and SuperAdmin beside the other settings, and not to a plain user', () => {
        const titles = (roles: string[]) => visibleGroups(NAV_GROUPS, roles).flatMap((g) => g.items.map((i) => i.title));
        expect(titles(['Admin'])).toContain('Forms');
        expect(titles(['SuperAdmin'])).toContain('Forms');
        expect(titles(['User'])).not.toContain('Forms');

        const modules = NAV_GROUPS.find((g) => g.label === 'Modules')!;
        expect(modules.items.find((i) => i.title === 'Forms')?.href).toBe('/settings/forms');
    });

    it('drops Forms where the Forms module is not running', () => {
        const seen = withModules(visibleGroups(NAV_GROUPS, ['SuperAdmin']), [MODULE.files]).flatMap((g) =>
            g.items.map((i) => i.title),
        );
        expect(seen).toContain('Files');
        expect(seen).not.toContain('Forms');
    });

    it('offers Deliveries to Admin and SuperAdmin and titles its crumb', () => {
        const titles = visibleGroups(NAV_GROUPS, ['Admin']).flatMap((g) => g.items.map((i) => i.title));
        expect(titles).toContain('Deliveries');
        expect(breadcrumbsFor('/settings/deliveries').map((c) => c.title)).toEqual(['Settings', 'Deliveries']);
        expect(breadcrumbsFor('/settings/forms').map((c) => c.title)).toEqual(['Settings', 'Forms']);
    });
});

describe('the rail against an API that reports capabilities', () => {
    const me = (capabilities: string[], roles = [{ id: 'r-9', name: 'Registrar' }]) => ({
        userId: 'u',
        username: 'u',
        tenant: 'default',
        roles,
        capabilities,
    });
    const seen = (capabilities: string[], roles?: { id: string; name: string }[]) => {
        const access = accessFrom(me(capabilities, roles), ['Registrar']);
        return visibleGroups(NAV_GROUPS, ['Registrar'], access.can).flatMap((g) => g.items.map((i) => i.title));
    };

    it('offers Files to a custom role granted upload_files', () => {
        const titles = seen(['upload_files']);
        expect(titles).toContain('Files');
        expect(titles).not.toContain('Users');
    });

    it('offers a custom role only what its capabilities open, plus what every caller may use', () => {
        expect(seen([])).toEqual(['Overview', 'Devices', 'Health', 'Security', 'Sessions']);
    });

    it('decides by capability rather than by the Admin name', () => {
        const admin = accessFrom(me(['upload_files'], [{ id: 'r-2', name: 'Admin' }]), ['Admin']);
        const titles = visibleGroups(NAV_GROUPS, ['Admin'], admin.can).flatMap((g) => g.items.map((i) => i.title));
        expect(titles).toContain('Files');
        expect(titles).not.toContain('Audit log');
    });

    it('shows the seeded SuperAdmin role, by its id, everything', () => {
        const all = NAV_GROUPS.reduce((n, g) => n + g.items.length, 0);
        const titles = seen([], [{ id: SUPER_ADMIN_ROLE_ID, name: 'Renamed' }]);
        expect(titles).toHaveLength(all);
    });

    it('shows a role holding * everything', () => {
        expect(seen(['*'])).toHaveLength(NAV_GROUPS.reduce((n, g) => n + g.items.length, 0));
    });

    // Devices, Security and Sessions are the caller's own account, so any signed-in role may use them.
    it('gates every role-gated item on a capability, except the three every caller may use', () => {
        const ungated = NAV_GROUPS.flatMap((g) => g.items)
            .filter((i) => i.roles && i.capability === undefined)
            .map((i) => i.title);
        expect(ungated).toEqual(['Devices', 'Security', 'Sessions']);
    });

    it('keeps a single-entry type gated like Entries', () => {
        const types = [{ name: 'about', displayName: 'About', isSingleton: true }];
        const access = accessFrom(me(['manage_content_types']), ['Registrar']);
        const titles = withSingletons(visibleGroups(NAV_GROUPS, ['Registrar'], access.can), types)
            .flatMap((g) => g.items.map((i) => i.title));
        expect(titles).toContain('About');
        const without = withSingletons(visibleGroups(NAV_GROUPS, ['Registrar'], accessFrom(me([]), ['Registrar']).can), types)
            .flatMap((g) => g.items.map((i) => i.title));
        expect(without.length).toBeGreaterThan(0);
        expect(without).not.toContain('About');
    });

    it('offers Email to a role that may read the settings, which is manage_settings', () => {
        expect(seen(['manage_settings'])).toContain('Email');
        expect(seen(['manage_email_settings'])).not.toContain('Email');
    });

    it('offers Storage to a role holding manage_storage and to no other capability', () => {
        expect(seen(['manage_storage'])).toContain('Storage');
        expect(seen(['manage_settings'])).not.toContain('Storage');
    });
});

describe('nav glyphs', () => {
    // Pairs that share a glyph on purpose. Connectors and Outbound requests have shared IconWebhook
    // since before round 2.
    const ALLOWED_REPEATS = [['Connectors', 'Outbound requests']];

    it('gives every item in a group its own icon, bar the pairs named above', () => {
        const allowed = new Set(ALLOWED_REPEATS.map((p) => [...p].sort().join('|')));
        let checked = 0;
        for (const group of NAV_GROUPS) {
            const byIcon = new Map<unknown, string[]>();
            for (const item of group.items) {
                byIcon.set(item.icon, [...(byIcon.get(item.icon) ?? []), item.title]);
                checked++;
            }
            for (const titles of byIcon.values()) {
                if (titles.length > 1) {
                    expect(allowed.has([...titles].sort().join('|')), titles.join(' and ')).toBe(true);
                }
            }
        }
        expect(checked).toBeGreaterThan(20);
    });

    it('does not let an allowed repeat go stale', () => {
        expect(ALLOWED_REPEATS).toHaveLength(1);
        for (const [a, b] of ALLOWED_REPEATS) {
            const group = NAV_GROUPS.find((g) => g.items.some((i) => i.title === a));
            const first = group?.items.find((i) => i.title === a);
            const second = group?.items.find((i) => i.title === b);
            expect(first, a).toBeDefined();
            expect(second, `${b} in the same group as ${a}`).toBeDefined();
            expect(first!.icon, `${a} and ${b} still share an icon`).toBe(second!.icon);
        }
    });
});

describe('the rail after the prototype match', () => {
    const A = ['SuperAdmin', 'Admin'];
    // Every href the rail linked to before the sidebar was regrouped, with the roles that saw it.
    // undefined is every caller.
    const BEFORE: [string, readonly string[] | undefined][] = [
        ['/', undefined], ['/content', A], ['/schemas', A], ['/pages', A], ['/workflows', A],
        ['/workflow-runs', A], ['/email-templates', A], ['/queries', A],
        ['/site', A], ['/site/theme', A], ['/site/recipes', A],
        ['/tenants', A], ['/users', ['SuperAdmin']], ['/roles', ['SuperAdmin']], ['/user-groups', A],
        ['/api-keys', A], ['/modules', A], ['/accounting', [...A, 'Accountant']], ['/analytics', A],
        ['/email-events', A], ['/files', A], ['/pwa', A],
        ['/audit', A], ['/errors', A], ['/ops/health', undefined], ['/settings/email', ['SuperAdmin']],
        ['/settings/storage', A], ['/settings/security', A], ['/settings/devices', [...A, 'User']],
        ['/settings/portability', A], ['/settings/import', A], ['/settings/connectors', A],
        ['/settings/requests', A], ['/settings/deliveries', A], ['/settings/forms', A], ['/settings', A],
    ];

    const reach = (roles: string[]) =>
        new Set(visibleGroups(NAV_GROUPS, roles).flatMap((g) => g.items.map((i) => i.href)));

    it('still lists every old route for each role that could see it', () => {
        expect(BEFORE.length).toBeGreaterThan(30);
        for (const roles of [['SuperAdmin'], ['Admin'], ['Accountant'], ['User']]) {
            const seen = reach(roles);
            for (const [href, allowed] of BEFORE) {
                const could = !allowed || allowed.some((r) => roles.includes(r)) || roles.includes('SuperAdmin');
                if (could) expect(seen, `${roles[0]} reaches ${href}`).toContain(href);
            }
        }
    });

    it('offers no old route to a role that could not see it before', () => {
        for (const roles of [['Admin'], ['Accountant'], ['User']]) {
            const seen = reach(roles);
            for (const [href, allowed] of BEFORE) {
                const could = !allowed || allowed.some((r) => roles.includes(r));
                if (!could) expect(seen, `${roles[0]} must not reach ${href}`).not.toContain(href);
            }
        }
    });

    it('keeps the primary list to the canvas\'s: the seven, Activity, then Tenants, Roles and API keys', () => {
        const titles = NAV_GROUPS[0].items.filter((i) => !i.parent).map((i) => i.title);
        expect(titles).toEqual([
            'Overview', 'Entries', 'Content types', 'Workflows', 'Workflow runs', 'Analytics', 'Site settings', 'Activity',
            'Tenants', 'Roles', 'API keys',
        ]);
    });

    it('puts Theme and Style recipes under Site settings', () => {
        const children = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.parent === '/site');
        expect(children.map((i) => i.title)).toEqual(['Theme', 'Style recipes']);
    });
});

describe('the Activity item', () => {
    it('sits after Site settings and its children, for the audit log capability', () => {
        const items = NAV_GROUPS.flatMap((g) => g.items);
        const titles = items.map((i) => i.title);
        expect(titles.indexOf('Activity')).toBeGreaterThan(titles.indexOf('Style recipes'));
        const activity = items.find((i) => i.title === 'Activity');
        expect(activity?.href).toBe('/activity');
        expect(activity?.capability).toBe('view_audit_log');
        expect(breadcrumbsFor('/activity').map((c) => c.title)).toEqual(['Activity']);
    });
});

describe('the rail from the screens a module declares', () => {
    const running = ['FeatureFlags', 'Widgets'];
    const base = () => withModules(visibleGroups(NAV_GROUPS, ['SuperAdmin']), running);
    const itemsOf = (groups: ReturnType<typeof base>) => groups.flatMap((g) => g.items);
    const hrefs = (groups: ReturnType<typeof base>) => itemsOf(groups).map((i) => i.href);
    const withScreens = (declared: ReturnType<typeof moduleWith>[], enabled: readonly string[] | undefined = running) =>
        withModuleScreens(base(), enabled, [], undefined, declared);

    it('adds an item for each screen the console can draw, in the Modules group', () => {
        const groups = withScreens([moduleWith('FeatureFlags', featureFlagScreens)]);
        const modules = groups.find((g) => g.label === 'Modules');
        const added = modules?.items.filter((i) => i.href.startsWith('/modules/FeatureFlags/'));
        expect(added?.map((i) => [i.title, i.href])).toEqual([
            ['Feature flags', '/modules/FeatureFlags/flags'],
            ['Create or edit a flag', '/modules/FeatureFlags/flag'],
        ]);
        expect(groups.filter((g) => g !== modules).flatMap((g) => g.items.map((i) => i.href))).not.toContain(
            '/modules/FeatureFlags/flags',
        );
    });

    it('puts them just before All modules', () => {
        const order = hrefs(withScreens([moduleWith('FeatureFlags', featureFlagScreens)]));
        expect(order.indexOf('/modules/FeatureFlags/flag')).toBe(order.indexOf('/modules') - 1);
    });

    it('orders a module\'s items by the descriptor order, and modules by the list', () => {
        const flipped = JSON.parse(JSON.stringify(widgetScreens));
        flipped[0].order = 2;
        flipped[2].order = 0;
        const order = hrefs(
            withScreens([moduleWith('FeatureFlags', featureFlagScreens), moduleWith('Widgets', flipped)]),
        ).filter((h) => h.startsWith('/modules/') && h !== '/modules');
        expect(order).toEqual([
            '/modules/FeatureFlags/flags',
            '/modules/FeatureFlags/flag',
            '/modules/Widgets/summary',
            '/modules/Widgets/new-widget',
            '/modules/Widgets/widgets',
        ]);
    });

    it('uses the module glyph for the icon', () => {
        const item = itemsOf(withScreens([moduleWith('FeatureFlags', featureFlagScreens)])).find(
            (i) => i.href === '/modules/FeatureFlags/flags',
        );
        expect(item?.icon).toBeDefined();
    });

    it('adds nothing for a module with no screens, or an API that sends none', () => {
        expect(withScreens([moduleWith('FeatureFlags'), moduleWith('Widgets', [])])).toEqual(base());
        expect(withScreens([moduleWith('FeatureFlags', 'oops')])).toEqual(base());
    });

    it('adds nothing for a module that sends no consoleRoutePrefix', () => {
        expect(withScreens([moduleWith('FeatureFlags', featureFlagScreens, null)])).toEqual(base());
        expect(withScreens([moduleWith('FeatureFlags', featureFlagScreens, '/api/other')])).toEqual(base());
    });

    it('adds no entry for a screen the caller was not sent', () => {
        // The API sends a caller only the screens they may see, so the form is missing here.
        const hidden = withScreens([moduleWith('FeatureFlags', [featureFlagScreens[0]])]);
        const out = hrefs(hidden);
        expect(out).toContain('/modules/FeatureFlags/flags');
        expect(out).not.toContain('/modules/FeatureFlags/flag');
    });

    it('adds nothing for a module that is not running, or before the module list answers', () => {
        const declared = [moduleWith('FeatureFlags', featureFlagScreens)];
        expect(hrefs(withScreens(declared, ['Widgets']))).not.toContain('/modules/FeatureFlags/flags');
        expect(withModuleScreens(base(), undefined, [], undefined, declared)).toEqual(base());
    });

    it('skips a screen of a kind the console does not know', () => {
        const later = [{ ...JSON.parse(JSON.stringify(widgetScreens[0])), kind: 'timeline', slug: 'later' }, widgetScreens[0]];
        const out = hrefs(withScreens([moduleWith('Widgets', later)]));
        expect(out).toContain('/modules/Widgets/widgets');
        expect(out).not.toContain('/modules/Widgets/later');
    });

    it('offers nothing to a caller who cannot see All modules', () => {
        const groups = withModules(visibleGroups(NAV_GROUPS, ['User']), running);
        const out = withModuleScreens(groups, running, [], undefined, [moduleWith('FeatureFlags', featureFlagScreens)]);
        expect(hrefs(out)).not.toContain('/modules/FeatureFlags/flags');
    });

    it('no longer has a fixed Feature flags item', () => {
        expect(NAV_GROUPS.flatMap((g) => g.items).some((i) => i.href === '/feature-flags')).toBe(false);
    });
});
