import type { ModuleSummary } from '@/types/modules';

/**
 * Descriptors as `GET /api/modules` sends them: camelCase, every property present, `order` renumbered
 * from 0 for the caller. `featureFlagScreens` is the declaration in core's FeatureFlagScreens.cs
 * run through ModuleScreenSummary.From. The Widgets module is a neutral stand-in that declares one
 * screen of each kind this console draws.
 */
const none = { chartType: null, xField: null, series: [], totalsFields: [] };

export const featureFlagScreens = [
    {
        kind: 'list',
        slug: 'flags',
        title: 'Feature flags',
        contentType: null,
        route: '/api/feature-flags/admin',
        fields: [
            { name: 'key', type: 'string', label: null },
            { name: 'description', type: 'text', label: null },
            { name: 'enabled', type: 'bool', label: null },
            { name: 'rolloutPercent', type: 'int', label: 'Rollout percent' },
            { name: 'visibility', type: 'string', label: null },
            { name: 'updatedAt', type: 'datetime', label: 'Updated' },
        ],
        actions: [
            { name: 'toggle', label: 'Toggle', method: 'POST', path: '/api/feature-flags/admin/{key}/toggle' },
            { name: 'delete', label: 'Delete', method: 'DELETE', path: '/api/feature-flags/admin/{key}' },
        ],
        order: 0,
        ...none,
    },
    {
        kind: 'form',
        slug: 'flag',
        title: 'Create or edit a flag',
        contentType: null,
        route: null,
        fields: [
            { name: 'key', type: 'string', label: null },
            { name: 'description', type: 'text', label: null },
            { name: 'enabled', type: 'bool', label: null },
            { name: 'rolloutPercent', type: 'int', label: 'Rollout percent' },
            { name: 'tenantSlugs', type: 'array', label: 'Tenant slugs' },
            { name: 'userEmails', type: 'array', label: 'User emails' },
            { name: 'visibility', type: 'string', label: null },
        ],
        actions: [{ name: 'save', label: 'Save flag', method: 'POST', path: '/api/feature-flags/admin' }],
        order: 1,
        ...none,
    },
];

export const widgetScreens = [
    {
        kind: 'list',
        slug: 'widgets',
        title: 'Widgets',
        contentType: null,
        route: '/api/widgets',
        fields: [
            { name: 'code', type: 'string', label: null },
            { name: 'name', type: 'string', label: 'Widget name' },
            { name: 'stock', type: 'int', label: null },
            { name: 'active', type: 'bool', label: null },
        ],
        actions: [{ name: 'retire', label: 'Retire', method: 'POST', path: '/api/widgets/{code}/retire' }],
        order: 0,
        ...none,
    },
    {
        kind: 'form',
        slug: 'new-widget',
        title: 'New widget',
        contentType: null,
        route: null,
        fields: [
            { name: 'code', type: 'string', label: null },
            { name: 'stock', type: 'int', label: null },
            { name: 'colours', type: 'array', label: null },
        ],
        actions: [{ name: 'create', label: 'Create widget', method: 'POST', path: '/api/widgets' }],
        order: 1,
        ...none,
    },
    {
        kind: 'detail',
        slug: 'summary',
        title: 'Widget summary',
        contentType: null,
        route: '/api/widgets/summary',
        fields: [
            { name: 'total', type: 'int', label: null },
            { name: 'lastRestock', type: 'datetime', label: 'Last restock' },
            { name: 'open', type: 'bool', label: null },
        ],
        actions: [],
        order: 2,
        ...none,
    },
];

/** What each fixture module's `consoleRoutePrefix` is on the wire. */
export const prefixes: Record<string, string> = { FeatureFlags: '/api/feature-flags' };

export function moduleWith(name: string, screens?: unknown, consoleRoutePrefix: string | null = prefixes[name] ?? '/api/widgets'): ModuleSummary {
    return {
        name,
        contractVersion: 1,
        enabled: true,
        schemaState: 'ready',
        schemaChanges: [],
        consoleRoutePrefix,
        ...(screens === undefined ? {} : { screens }),
    };
}
