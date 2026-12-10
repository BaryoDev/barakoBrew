/**
 * What `GET /api/modules` says about one module: the name it registered under, the module contract
 * version it declared, whether the enabled list let it run, and what the schema preflight found.
 *
 * A module that is not installed at all is not in the list, so absence and `enabled: false` mean
 * different things to the API and the same thing to the console: the deployment does not serve it.
 */
export interface ModuleSummary {
    name: string;
    contractVersion: number;
    enabled: boolean;
    /** `ready`, `needs-migration`, or `unknown` when the preflight did not run for it. */
    schemaState: string;
    schemaChanges: string[];
    /** NuGet package id (`packageId` on the wire). Null or absent when the module states none. */
    packageId?: string | null;
    /** Installed package version (`packageVersion` on the wire). */
    packageVersion?: string | null;
    category?: string;
    description?: string;
    /** An icon name from the console's icon set. Used only when it names a known glyph. */
    glyph?: string | null;
    /**
     * False for a module the API knows of and the deployment does not carry. An API that omits it
     * is saying nothing, which is read as installed, because `/api/modules` lists only what it saw.
     */
    installed?: boolean;
    /**
     * Cards the module declares for the Overview. Optional, and read with `parseModuleCards`, never
     * trusted as typed: an older API sends none.
     */
    cards?: unknown;
    /**
     * Screens the module declares for the console, only those the caller may see. Optional, and
     * read with `parseModuleScreens`, never trusted as typed: a core older than screens sends none.
     */
    screens?: unknown;
    /**
     * The path every route and action of the module's screens sits under (`consoleRoutePrefix` on the
     * wire). Null when the module declares none. A module without one has no screens here.
     */
    consoleRoutePrefix?: string | null;
}

/** What the module screen's Configuration card reads, from `GET /api/modules/{name}/configuration`. */
export interface ModuleConfigurationEntry {
    key: string;
    /** Null when `redacted`, and null when the key is unset. */
    value: string | null;
    redacted: boolean;
    scope: 'deployment' | 'tenant' | string;
    source: 'appsettings' | 'environment' | 'default' | 'unknown' | string;
}

export interface ModuleConfiguration {
    module: string;
    section: string;
    entries: ModuleConfigurationEntry[];
}

/**
 * The module names the console asks about, as the modules themselves register them. Copied from the
 * API the same way `NavItem.roles` is: it can drift, and a mismatch shows up as a rail item that
 * never appears, so each one is the name in the module's own `Name` property and nothing else.
 */
export const MODULE = {
    accounting: 'Accounting',
    analytics: 'Analytics.Umami',
    deviceTrust: 'DeviceTrust',
    emailEvents: 'Email.Resend',
    featureFlags: 'FeatureFlags',
    files: 'Files',
    forms: 'Forms',
    import: 'Import',
    pages: 'Pages',
    portability: 'Portability',
    pwa: 'Pwa',
} as const;
