import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { featureFlagScreens, moduleWith, widgetScreens } from '@/test/screens-fixture';

const report = vi.hoisted(() => ({
    value: undefined as unknown,
    loading: false,
    failed: false,
    refetch: vi.fn(),
    crumb: vi.fn(),
}));
vi.mock('@/hooks/use-modules', () => ({
    useModules: () => ({ isLoading: report.loading, isError: report.failed, data: report.value, refetch: report.refetch }),
}));
vi.mock('@/components/crumb-title', () => ({ useSetCrumbTitle: report.crumb }));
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
};

const NOT_HERE = 'This screen is not on this deployment.';

beforeEach(() => {
    report.loading = false;
    report.failed = false;
    report.refetch.mockReset();
    report.crumb.mockReset();
});

describe('the module screen route', () => {
    it('draws the screen the slug names, titled as the descriptor titles it', () => {
        modules(moduleWith('FeatureFlags', featureFlagScreens));
        render(<ScreenPage params={params('FeatureFlags', 'flag')} />);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Create or edit a flag');
        expect(screen.getByTestId('screen-view')).toHaveTextContent('form:flag');
    });

    it('names the last breadcrumb after the screen', () => {
        modules(moduleWith('FeatureFlags', featureFlagScreens));
        render(<ScreenPage params={params('FeatureFlags', 'flags')} />);
        expect(report.crumb).toHaveBeenLastCalledWith('Feature flags');
    });

    it('decodes the module name and the slug', () => {
        modules(moduleWith('Email.Resend', widgetScreens));
        render(<ScreenPage params={params('Email.Resend', 'new-widget')} />);
        expect(screen.getByTestId('screen-view')).toHaveTextContent('form:new-widget');
    });

    it('says the screen is not here for a slug the module does not declare', () => {
        modules(moduleWith('FeatureFlags', featureFlagScreens));
        render(<ScreenPage params={params('FeatureFlags', 'nope')} />);
        expect(screen.getByText(NOT_HERE)).toBeInTheDocument();
        expect(screen.queryByTestId('screen-view')).toBeNull();
    });

    it('says the same for a screen the caller was not sent, a module with no screens or no prefix', () => {
        modules(moduleWith('FeatureFlags', [featureFlagScreens[0]]), moduleWith('Widgets'), moduleWith('NoPrefix', widgetScreens, null));
        for (const [name, slug] of [['FeatureFlags', 'flag'], ['Widgets', 'widgets'], ['NoPrefix', 'widgets']]) {
            const view = render(<ScreenPage params={params(name, slug)} />);
            expect(screen.getByText(NOT_HERE), name).toBeInTheDocument();
            view.unmount();
        }
    });

    it('says the same for a module the list does not hold', () => {
        modules(moduleWith('Widgets', widgetScreens));
        render(<ScreenPage params={params('Ghost', 'widgets')} />);
        expect(screen.getByText(NOT_HERE)).toBeInTheDocument();
    });

    it('does not throw on a malformed address part', () => {
        modules(moduleWith('Widgets', widgetScreens));
        render(<ScreenPage params={params('Widgets', '%E0%A4%A')} />);
        expect(screen.getByText(NOT_HERE)).toBeInTheDocument();
    });

    it('says the caller cannot see the module list when it answered 403, not that the screen is missing', () => {
        report.value = { kind: 'unreadable' };
        render(<ScreenPage params={params('Widgets', 'widgets')} />);
        expect(screen.getByText(/You cannot see the module list/)).toBeInTheDocument();
        expect(screen.queryByText(NOT_HERE)).toBeNull();
    });

    it('offers a retry when the module list failed to load', async () => {
        report.value = undefined;
        report.failed = true;
        render(<ScreenPage params={params('Widgets', 'widgets')} />);
        expect(screen.getByText(/Could not load the module list/)).toBeInTheDocument();
        expect(screen.queryByText(NOT_HERE)).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(report.refetch).toHaveBeenCalledTimes(1);
    });
});
