import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { featureFlagScreens, moduleWith, widgetScreens } from '@/test/screens-fixture';

const report = vi.hoisted(() => ({ value: undefined as unknown, loading: false }));
vi.mock('@/hooks/use-modules', () => ({ useModules: () => ({ isLoading: report.loading, data: report.value }) }));
vi.mock('@/components/modules/screens/screen-view', () => ({
    ScreenView: ({ screen: s }: { screen: { kind: string; slug: string } }) => (
        <div data-testid="screen-view">{`${s.kind}:${s.slug}`}</div>
    ),
}));

const { default: ScreenPage } = await import('./page');

const params = (name: string, slug: string) =>
    Object.assign(Promise.resolve({ name, screen: slug }), { status: 'fulfilled', value: { name, screen: slug } });

const modules = (...list: ReturnType<typeof moduleWith>[]) => {
    report.value = { kind: 'modules', modules: list };
    report.loading = false;
};

describe('the module screen route', () => {
    it('draws the screen the slug names, titled as the descriptor titles it', () => {
        modules(moduleWith('FeatureFlags', featureFlagScreens));
        render(<ScreenPage params={params('FeatureFlags', 'flag')} />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Create or edit a flag');
        expect(screen.getByTestId('screen-view')).toHaveTextContent('form:flag');
    });

    it('decodes the module name and the slug', () => {
        modules(moduleWith('Email.Resend', widgetScreens));
        render(<ScreenPage params={params('Email.Resend', 'new-widget')} />);
        expect(screen.getByTestId('screen-view')).toHaveTextContent('form:new-widget');
    });

    it('says the screen is not here for a slug the module does not declare', () => {
        modules(moduleWith('FeatureFlags', featureFlagScreens));
        render(<ScreenPage params={params('FeatureFlags', 'nope')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
        expect(screen.queryByTestId('screen-view')).toBeNull();
    });

    it('says the same for a screen the caller was not sent, and for a module with no screens', () => {
        modules(moduleWith('FeatureFlags', [featureFlagScreens[0]]), moduleWith('Widgets'));
        const first = render(<ScreenPage params={params('FeatureFlags', 'flag')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
        first.unmount();
        render(<ScreenPage params={params('Widgets', 'widgets')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
    });

    it('does not crash on a module that is not on the deployment, or an unreadable list', () => {
        modules(moduleWith('Widgets', widgetScreens));
        const first = render(<ScreenPage params={params('Ghost', 'widgets')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
        first.unmount();
        report.value = { kind: 'unreadable' };
        render(<ScreenPage params={params('Widgets', 'widgets')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
    });

    it('does not throw on a malformed address part', () => {
        modules(moduleWith('Widgets', widgetScreens));
        render(<ScreenPage params={params('Widgets', '%E0%A4%A')} />);
        expect(screen.getByText('This screen is not on this deployment.')).toBeInTheDocument();
    });
});
