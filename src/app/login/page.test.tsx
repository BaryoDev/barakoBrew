import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

let listed: string[] | undefined;
const loginMutate = vi.fn();
const verifyMutate = vi.fn();
const requestMutate = vi.fn();
const mutation = (mutate: typeof loginMutate) => () => ({ mutate, isPending: false });

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: pushMock, replace: vi.fn() }) }));
vi.mock('@/hooks/use-auth', () => ({
    useAuth: () => ({ isAuthenticated: false, isLoading: false }),
    useLogin: mutation(loginMutate),
    useVerifyMfa: mutation(vi.fn()),
    useVerifyDeviceCode: mutation(verifyMutate),
    useRequestSignInCode: mutation(requestMutate),
}));
vi.mock('@/hooks/use-auth-providers', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/hooks/use-auth-providers')>()),
    useAuthProviders: () => ({ data: undefined }),
}));
vi.mock('@/hooks/use-sign-in-methods', () => ({ useSignInMethods: () => ({ data: listed, isError: false }) }));
vi.mock('@/hooks/use-instance-reachability', () => ({
    useInstanceReachability: () => ({ data: { reachable: true, ms: 42 } }),
}));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn() } }));

const { default: LoginPage } = await import('./page');
const { getApiUrl, tokenStore } = await import('@/lib/api');
const { REMEMBERED_KEY } = await import('@/lib/remembered-instance');
const { registerSignInMethod, SIGN_IN_METHODS } = await import('@/components/sign-in/registry');

describe('sign-in method tabs', () => {
    beforeEach(() => {
        listed = ['password', 'email-code'];
        delete SIGN_IN_METHODS['scan-qr'];
        loginMutate.mockReset();
        verifyMutate.mockReset();
        requestMutate.mockReset();
    });

    it('draws two tabs when password and email-code are listed', () => {
        render(<LoginPage />);
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((t) => t.textContent)).toEqual(['Password', 'Email code']);
    });

    it('adds no tab for a listed id that has no registered component', () => {
        listed = ['password', 'email-code', 'scan-qr'];
        render(<LoginPage />);
        expect(screen.getAllByRole('tab')).toHaveLength(2);
        expect(screen.queryByRole('tab', { name: /scan/i })).toBeNull();
    });

    it('adds a tab for a listed id once a component is registered under it, without touching the page', () => {
        listed = ['password', 'email-code', 'scan-qr'];
        registerSignInMethod({
            id: 'scan-qr',
            label: 'Scan QR',
            icon: () => <svg />,
            Panel: () => <p>scan panel</p>,
        });
        render(<LoginPage />);
        const tabs = screen.getAllByRole('tab');
        expect(tabs).toHaveLength(3);
        expect(tabs[2]).toHaveTextContent('Scan QR');
    });

    it('draws no tab for email-code when the server does not list it', () => {
        listed = ['password'];
        render(<LoginPage />);
        expect(screen.queryByRole('tab')).toBeNull();
        expect(screen.getByLabelText('Username')).toBeInTheDocument();
    });
});

describe('a registered sign-in method', () => {
    const entry = (id: string) => ({
        id,
        label: 'Phone',
        icon: () => <svg />,
        Panel: () => <p>phone panel</p>,
    });

    beforeEach(() => {
        delete SIGN_IN_METHODS['phone'];
    });

    it('a_registered_method_gets_a_tab_only_when_the_server_lists_its_id', () => {
        registerSignInMethod(entry('phone'));

        listed = ['password', 'email-code'];
        const first = render(<LoginPage />);
        expect(screen.queryByRole('tab', { name: 'Phone' })).toBeNull();
        first.unmount();

        listed = ['password', 'email-code', 'phone'];
        render(<LoginPage />);
        expect(screen.getByRole('tab', { name: 'Phone' })).toBeInTheDocument();
    });

    it('a_registered_method_with_no_listing_draws_nothing', () => {
        registerSignInMethod(entry('phone'));
        listed = undefined;
        render(<LoginPage />);
        expect(screen.queryByRole('tab')).toBeNull();
        expect(screen.queryByText('phone panel')).toBeNull();
        expect(screen.getByLabelText('Username')).toBeInTheDocument();
    });

    it('completeSession_starts_the_session_and_redirects', () => {
        listed = ['password', 'phone'];
        registerSignInMethod({
            ...entry('phone'),
            Panel: ({ flow }) => (
                <>
                    <button onClick={() => flow.completeSession({ token: 'phone-token' })}>finish</button>
                    <button onClick={() => flow.completeSession({ token: '' })}>finish empty</button>
                </>
            ),
        });
        pushMock.mockReset();
        tokenStore.clear();
        render(<LoginPage />);
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Phone' }));

        fireEvent.click(screen.getByRole('button', { name: 'finish empty' }));
        expect(tokenStore.token).toBeNull();
        expect(pushMock).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'finish' }));
        expect(tokenStore.token).toBe('phone-token');
        expect(pushMock).toHaveBeenCalledWith('/');
        tokenStore.clear();
    });
});

describe('Forgot it', () => {
    beforeEach(() => {
        listed = ['password', 'email-code'];
    });

    it('opens the emailed code tab and puts focus in its field', () => {
        render(<LoginPage />);
        fireEvent.click(screen.getByRole('button', { name: 'Forgot it?' }));
        const field = screen.getByLabelText('Email address');
        expect(field).toBeInTheDocument();
        expect(field).toHaveFocus();
    });

    it('is not drawn when the server lists only password, since it would go nowhere', () => {
        listed = ['password'];
        render(<LoginPage />);
        expect(screen.queryByRole('button', { name: 'Forgot it?' })).toBeNull();
    });
});

describe('what was typed', () => {
    it('survives the methods list arriving, which used to remount the form', () => {
        listed = undefined;
        const { rerender } = render(<LoginPage />);
        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
        fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'hunter2hunter2' } });

        listed = ['password', 'email-code'];
        rerender(<LoginPage />);

        expect(screen.getAllByRole('tab')).toHaveLength(2);
        expect(screen.getByLabelText('Username')).toHaveValue('ana');
        expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('hunter2hunter2');
    });

    it('survives a trip to another tab and back', () => {
        listed = ['password', 'email-code'];
        render(<LoginPage />);
        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });

        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Email code' }));
        fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ana@cafe.example' } });
        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Password' }));
        expect(screen.getByLabelText('Username')).toHaveValue('ana');

        fireEvent.mouseDown(screen.getByRole('tab', { name: 'Email code' }));
        expect(screen.getByLabelText('Email address')).toHaveValue('ana@cafe.example');
    });
});

describe('the trust note', () => {
    it('is a note, not a control, because the server trusts every verified code', () => {
        listed = ['password', 'email-code'];
        render(<LoginPage />);
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(screen.getByText('Entering the emailed code trusts this browser for 30 days.')).toBeInTheDocument();
    });
});

describe('Email me a code from the authenticator step', () => {
    it('stays on the authenticator step until the code has been sent', () => {
        listed = ['password', 'email-code'];
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example' })
        );
        verifyMutate.mockImplementation((_input, opts) =>
            opts.onSuccess({ requiresMfa: true, mfaChallengeToken: 'challenge' })
        );
        render(<LoginPage />);

        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
        fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'correct-password' } });
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
        fireEvent.change(screen.getByLabelText('Device approval code'), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(screen.getByLabelText('Authentication code')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
        expect(requestMutate).toHaveBeenCalledTimes(1);
        expect(screen.getByLabelText('Authentication code')).toBeInTheDocument();

        act(() => requestMutate.mock.calls[0][1].onSuccess({ message: 'sent' }));
        expect(screen.getByLabelText('Sign-in code')).toBeInTheDocument();
    });
});

describe('the device approval challenge', () => {
    beforeEach(() => {
        listed = ['password', 'email-code'];
        loginMutate.mockReset();
        verifyMutate.mockReset();
        requestMutate.mockReset();
    });

    const signInWithPassword = () => {
        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
        fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'correct-password' } });
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    };
    const submitCode = (label: string) => {
        fireEvent.change(screen.getByLabelText(label), { target: { value: '123456' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    };

    it('is sent with the device approval code when the login answer carried one', () => {
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example', approvalChallenge: 'challenge-1' })
        );
        render(<LoginPage />);

        signInWithPassword();
        submitCode('Device approval code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({
            email: 'ana@cafe.example',
            code: '123456',
            approvalChallenge: 'challenge-1',
        });
    });

    it('is not sent when the login answer had none, so a core before 6.0 still works', () => {
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example' })
        );
        render(<LoginPage />);

        signInWithPassword();
        submitCode('Device approval code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({ email: 'ana@cafe.example', code: '123456' });
        expect(Object.keys(verifyMutate.mock.calls[0][0])).not.toContain('approvalChallenge');
    });

    it('is not sent with a sign-in code the user asked for by email', () => {
        render(<LoginPage />);
        fireEvent.click(screen.getByRole('button', { name: 'Forgot it?' }));
        fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ana@cafe.example' } });
        requestMutate.mockImplementation((_input, opts) => opts.onSuccess({ message: 'sent' }));
        fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));

        submitCode('Sign-in code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({ email: 'ana@cafe.example', code: '123456' });
    });

    it('is dropped on going back, so it never reaches a later email code sign-in', () => {
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example', approvalChallenge: 'challenge-1' })
        );
        render(<LoginPage />);
        signInWithPassword();
        fireEvent.click(screen.getByRole('button', { name: 'Not you? Go back' }));

        fireEvent.click(screen.getByRole('button', { name: 'Forgot it?' }));
        fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'ana@cafe.example' } });
        requestMutate.mockImplementation((_input, opts) => opts.onSuccess({ message: 'sent' }));
        fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
        submitCode('Sign-in code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({ email: 'ana@cafe.example', code: '123456' });
    });

    it('is dropped by a resend whose answer carries none, so the resent code is not refused', () => {
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example', approvalChallenge: 'challenge-1' })
        );
        requestMutate.mockImplementation((_input, opts) => opts.onSuccess({ message: 'sent' }));
        render(<LoginPage />);
        signInWithPassword();

        fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
        submitCode('Device approval code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({ email: 'ana@cafe.example', code: '123456' });
        expect(Object.keys(verifyMutate.mock.calls[0][0])).not.toContain('approvalChallenge');
    });

    it('is replaced by the one a resend returns', () => {
        loginMutate.mockImplementation((_creds, opts) =>
            opts.onSuccess({ requiresDeviceApproval: true, email: 'ana@cafe.example', approvalChallenge: 'challenge-1' })
        );
        requestMutate.mockImplementation((_input, opts) =>
            opts.onSuccess({ message: 'sent', approvalChallenge: 'challenge-2' })
        );
        render(<LoginPage />);
        signInWithPassword();

        fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
        submitCode('Device approval code');

        expect(verifyMutate).toHaveBeenCalledTimes(1);
        expect(verifyMutate.mock.calls[0][0]).toEqual({
            email: 'ana@cafe.example',
            code: '123456',
            approvalChallenge: 'challenge-2',
        });
    });
});

describe('the pre-auth instance card on the login page', () => {
    it('shows reachability only, nothing from inside the tenant', () => {
        listed = ['password', 'email-code'];
        render(<LoginPage />);
        const card = screen.getByTestId('instance-card');
        expect(card).toHaveTextContent('Reachable · 42 ms');
        expect(card.textContent).not.toMatch(/module|barakoCMS\s*\d|\d+\.\d+\.\d+/i);
    });
});

describe('the instance card remembers a sign-in, like a remembered login', () => {
    const origin = new URL(getApiUrl()).origin;
    const seen = (over: object = {}) =>
        JSON.stringify({ origin, name: 'Kapé Ana', version: '5.1.0', modules: 16, seenAt: new Date().toISOString(), ...over });

    beforeEach(() => {
        listed = ['password', 'email-code'];
        localStorage.clear();
        loginMutate.mockReset();
    });

    it('shows no name, version or module count on a first visit', () => {
        render(<LoginPage />);
        expect(screen.getByTestId('instance-card').textContent).not.toMatch(/Kapé|last seen|forget/i);
    });

    it('shows them with a Last seen time after a stored sign-in to this host', () => {
        localStorage.setItem(REMEMBERED_KEY, seen());
        render(<LoginPage />);
        const card = screen.getByTestId('instance-card');
        expect(card).toHaveTextContent('Kapé Ana');
        expect(card).toHaveTextContent('barakoCMS 5.1.0 · 16 modules');
        expect(card).toHaveTextContent('Last seen just now');
    });

    it('clears them on Forget this browser', () => {
        localStorage.setItem(REMEMBERED_KEY, seen());
        render(<LoginPage />);
        fireEvent.click(screen.getByRole('button', { name: 'Forget this browser' }));
        expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
        expect(screen.getByTestId('instance-card').textContent).not.toMatch(/Kapé|last seen/i);
    });

    it('clears them, and shows none, when they were kept for another origin', () => {
        localStorage.setItem(REMEMBERED_KEY, seen({ origin: 'https://api.elsewhere.example' }));
        render(<LoginPage />);
        expect(screen.getByTestId('instance-card').textContent).not.toMatch(/Kapé|last seen/i);
        expect(localStorage.getItem(REMEMBERED_KEY)).toBeNull();
    });

    it('marks the password field and shows a banner on a failed attempt', () => {
        loginMutate.mockImplementation((_creds, opts) => opts.onError(new Error('nope')));
        render(<LoginPage />);
        fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'ana' } });
        fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'wrong-password' } });
        fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    });
});
