/**
 * What the API says when asked for the default tenant's mail override: it has none, and its settings
 * are the host's. The one 400 `GET /api/tenant-settings/email` sends, so any other 400 is a failure.
 */
export const DEFAULT_TENANT_NO_OVERRIDE = /default tenant has no override/i;

/** True when any of the texts an error carried is the default tenant's answer. */
export function saysDefaultTenant(texts: readonly string[]): boolean {
    return texts.some((text) => DEFAULT_TENANT_NO_OVERRIDE.test(text));
}
