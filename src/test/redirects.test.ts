// @vitest-environment node
import { describe, it, expect } from 'vitest';
import nextConfig from '../../next.config';

describe('the old Feature Flags address', () => {
    it('redirects to the flags screen the module declares, and not for good', async () => {
        const redirects = await nextConfig.redirects?.();
        expect(redirects).toBeDefined();
        const rule = redirects?.find((r) => r.source === '/feature-flags');
        expect(rule?.destination).toBe('/modules/FeatureFlags/flags');
        expect(rule?.permanent).toBe(false);
    });
});
