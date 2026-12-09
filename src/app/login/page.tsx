'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useAuth, useRequestSignInCode, useVerifyDeviceCode, useVerifyMfa } from '@/hooks/use-auth';
import { useAuthProviders } from '@/hooks/use-auth-providers';
import { useInstanceReachability } from '@/hooks/use-instance-reachability';
import { useRememberedInstance } from '@/hooks/use-remembered-instance';
import { useSignInMethods } from '@/hooks/use-sign-in-methods';
import { apiErrorMessage, getApiUrl, startSession } from '@/lib/api';
import { wrongCode } from '@/lib/sign-in-errors';
import { signInErrorFromQuery } from '@/lib/social-callback';
import { DEFAULT_METHOD_IDS, tabsFor } from '@/lib/sign-in-methods';
import { BrandBean, BrandWordmark } from '@/components/brand';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BrandPanel } from '@/components/sign-in/brand-panel';
import { CodeStep } from '@/components/sign-in/code-step';
import { ProviderButtons, hasProviders } from '@/components/sign-in/provider-buttons';
import { SIGN_IN_METHODS } from '@/components/sign-in/registry';
import { ThemeSwitch } from '@/components/sign-in/theme-switch';
import type { SignInFlow } from '@/components/sign-in/types';

const emptySubscribe = () => () => {};

const WRONG_EMAIL_CODE = 'That code did not match. Check the newest email; older codes stop working when a new one is sent.';

function apiOriginSnapshot(): string | null {
  try {
    return new URL(getApiUrl()).origin;
  } catch {
    return null;
  }
}

function apiHostSnapshot(): string | null {
  try {
    return new URL(getApiUrl()).host;
  } catch {
    return null;
  }
}

/** What an external sign-in that failed left in `?fberror=`. Null on the server, like the host. */
function signInErrorSnapshot(): string | null {
  return signInErrorFromQuery(window.location.search);
}

/**
 * Which step the sign-in is on.
 *
 * `form` is the method tabs. `device` and `code` both finish at POST /api/auth/otp/verify and differ
 * only in how they were reached: `device` is the server refusing an unrecognised browser after a
 * correct password, `code` is the user choosing email instead of a password. `mfa` is the
 * authenticator. All three are drawn by one CodeStep, with copy that follows the step.
 */
type Step = 'form' | 'device' | 'code' | 'mfa';

export default function LoginPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const verifyMfa = useVerifyMfa();
  const verifyDevice = useVerifyDeviceCode();
  const requestCode = useRequestSignInCode();
  const { data: providers } = useAuthProviders();
  const { data: listed, isError: methodsFailed } = useSignInMethods();
  const { data: reachability, dataUpdatedAt: reachabilityCheckedAt } = useInstanceReachability();

  const [step, setStep] = useState<Step>('form');
  const [method, setMethod] = useState('password');
  // True after "Forgot it?" opened the email tab, so focus lands in its field. A tab click leaves
  // focus on the tab, where the arrow keys expect it.
  const [focusEmail, setFocusEmail] = useState(false);
  // The fields live here so they survive the methods list arriving and a switch between tabs.
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // Set when the password was accepted but a second factor is required. Holds the short-lived
  // challenge, so the password never has to be kept around or re-sent.
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  // The address /api/auth/otp/verify identifies the account by. On the device path the server says
  // where it mailed; on the email path the user typed it.
  const [email, setEmail] = useState('');
  // The value the server returned with the device approval code. Held in state only, and sent back
  // with that code and no other. Empty when the server sent none (a core before 6.0).
  const [approvalChallenge, setApprovalChallenge] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);

  // The API host, so an operator can see which instance this page is signing into. Read on the
  // client only: getApiUrl() reads window._env_, which the server does not have, and a value that
  // differs between the two renders is a hydration mismatch. The server snapshot is null, matching
  // what layout.tsx already does for the session token.
  const apiHost = useSyncExternalStore(emptySubscribe, apiHostSnapshot, () => null);
  const apiOrigin = useSyncExternalStore(emptySubscribe, apiOriginSnapshot, () => null);
  const { remembered, forget } = useRememberedInstance(apiOrigin);
  const externalError = useSyncExternalStore(emptySubscribe, signInErrorSnapshot, () => null);

  useEffect(() => {
    if (!isLoading && isAuthenticated) router.replace('/');
  }, [isLoading, isAuthenticated, router]);

  // Until the list arrives only the password form is drawn, so the tabs do not flicker in and out.
  // If it could not be read at all, the two methods the console always drew, not cached.
  const tabs = tabsFor(listed ?? (methodsFailed ? DEFAULT_METHOD_IDS : ['password']), SIGN_IN_METHODS);
  const activeTab = tabs.find((t) => t.id === method) ?? tabs[0];

  const goTo = (next: Step) => {
    setCodeError(null);
    setStep(next);
  };

  const startOver = () => {
    goTo('form');
    setChallengeToken(null);
    setEmail('');
    setApprovalChallenge(null);
  };

  const selectMethod = (id: string) => {
    setFocusEmail(false);
    setMethod(id);
  };

  const flow: SignInFlow = {
    needsDeviceCode(address, message, challenge) {
      // The password has done its job. It is not kept while the page waits for a code.
      setPassword('');
      setEmail(address);
      setApprovalChallenge(challenge || null);
      goTo('device');
      toast.info(message ?? 'Check your email for a device approval code.');
    },
    codeRequested(address, message) {
      setEmail(address);
      setApprovalChallenge(null);
      goTo('code');
      // The endpoint answers identically whether or not the address is registered, so this
      // repeats what it said rather than claiming an email was sent.
      toast.info(message ?? 'If that email is registered, a sign-in code has been sent.');
    },
    needsMfa(token) {
      setPassword('');
      setApprovalChallenge(null);
      setChallengeToken(token);
      goTo('mfa');
    },
    signedIn: () => router.push('/'),
    completeSession(tokens) {
      // A reply with no token is not a session.
      if (!tokens.token) return;
      startSession(tokens.token);
      router.push('/');
    },
    openMethod: (id) => {
      setFocusEmail(true);
      setMethod(id);
    },
    availableMethods: tabs.map((t) => t.id),
  };

  const handleMfa = (code: string) => {
    if (!challengeToken) return;
    setCodeError(null);
    verifyMfa.mutate(
      { challengeToken, code },
      {
        onSuccess: () => router.push('/'),
        onError: (error) =>
          setCodeError(
            wrongCode(error, 'That code did not match. Codes change every 30 seconds, so try the one showing now.')
          ),
      }
    );
  };

  const handleEmailCode = (code: string) => {
    if (!email) return;
    setCodeError(null);
    // Only the device path carries the challenge. A code the user asked for by email does not.
    const challenge = step === 'device' && approvalChallenge ? { approvalChallenge } : {};
    verifyDevice.mutate(
      { email, code, ...challenge },
      {
        onSuccess: (data) => {
          // A correct email code on an MFA account owes a second factor and issues no tokens, so
          // this hands off to the existing challenge step rather than treating it as signed in.
          if (data.requiresMfa && data.mfaChallengeToken) {
            flow.needsMfa(data.mfaChallengeToken);
            return;
          }
          router.push('/');
        },
        onError: (error) =>
          setCodeError(wrongCode(error, WRONG_EMAIL_CODE)),
      }
    );
  };

  const handleResend = (onSent?: () => void, quiet = false) => {
    if (!email) return;
    requestCode.mutate(
      { email },
      {
        onSuccess: (data) => {
          // A resend issues a sign-in code, not another approval code. The old challenge belongs to
          // the first approval code, and sending it would make the server look only at that one, so
          // it is dropped unless the answer brings a new one.
          if (step === 'device') setApprovalChallenge(data.approvalChallenge || null);
          toast.info(quiet ? 'If that email is registered, a new code is on its way.' : (data.message ?? 'If that email is registered, a new code has been sent.'));
          onSent?.();
        },
        onError: (error) => toast.error(apiErrorMessage(error, 'Could not send a new code.')),
      }
    );
  };

  // The swap row. "Use authenticator" is only offered when a challenge is already held, and "Email
  // me a code" only when the address is known: the server gives neither a way to hop factors from
  // nothing, so a link without its prerequisite would be a dead end.
  const swapToEmail =
    step === 'mfa' && email
      ? () => handleResend(() => goTo('code'))
      : undefined;
  const swapToAuthenticator = step === 'code' && challengeToken ? () => goTo('mfa') : undefined;

  const showProviders = hasProviders(providers);

  return (
    <div className="bg-background flex min-h-svh">
      <BrandPanel
        host={apiHost}
        reachability={reachability}
        remembered={remembered}
        onForget={forget}
        checkedAt={reachabilityCheckedAt}
      />

      <main className="relative flex min-h-svh flex-1 flex-col items-center justify-center overflow-hidden px-6 py-10">
        <div className="w-full max-w-[400px]">
          {/* Below 900px the panel is gone, so the wordmark and the host it would have carried sit here. */}
          <div className="mb-8 flex items-center gap-3 min-[900px]:hidden">
            <BrandBean className="size-7" />
            <BrandWordmark />
            <p className="text-muted-foreground ml-auto min-w-0 truncate font-mono text-xs tabular-nums">
              {apiHost ?? ' '}
            </p>
          </div>

          {step === 'form' ? (
            <>
              <h1 className="font-display text-[30px] font-semibold tracking-[-0.03em]">Welcome back</h1>
              <p className="text-muted-foreground mt-1.5 text-[14.5px] leading-snug">
                Use the account you have on this instance. Your role here is set by its Owner.
              </p>

              {externalError && (
                <p
                  role="alert"
                  className="border-destructive/40 text-destructive mt-5 rounded-xl border px-4 py-3 text-[13px]"
                >
                  {externalError}
                </p>
              )}

              <div className="mt-6 flex flex-col gap-4">
                {tabs.length === 0 ? (
                  <p className="text-muted-foreground rounded-xl border p-4 text-[13px]">
                    This instance does not list a sign-in method this console can draw.
                  </p>
                ) : (
                  // One wrapper whether there is one tab or several, so the panel is never
                  // remounted when the list arrives. With one tab there is nothing to choose, so
                  // the list is left out.
                  <Tabs value={activeTab.id} onValueChange={selectMethod}>
                    {tabs.length > 1 && (
                      <TabsList className="bg-secondary h-11 w-full">
                        {tabs.map((tab) => (
                          <TabsTrigger key={tab.id} value={tab.id} className="text-[13px] font-bold whitespace-nowrap">
                            <tab.icon className="size-3.5" />
                            {tab.label}
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    )}
                    {/* Radix names the panel after its tab, which gave a screen reader two things called
                        "Password" (the panel and the field). The panel is named for what it is. */}
                    <TabsContent
                      value={activeTab.id}
                      aria-labelledby={undefined}
                      aria-label={`${activeTab.label} sign in`}
                      className={tabs.length > 1 ? 'mt-3' : undefined}
                    >
                      <activeTab.Panel
                        flow={flow}
                        form={{ username, password, email, setUsername, setPassword, setEmail }}
                        autoFocusField={focusEmail}
                      />
                    </TabsContent>
                  </Tabs>
                )}

                <ProviderButtons providers={providers} />
              </div>

              <p className="mt-5 text-xs leading-relaxed text-[var(--faint)]">
                {showProviders
                  ? 'Signing in with a provider matches the verified email on your account. '
                  : ''}
                Need an account? Ask an Owner of this instance to invite you. Five failed attempts
                lock the account for 15 minutes.
              </p>
            </>
          ) : (
            <CodeStep
              key={step}
              kind={step === 'mfa' ? 'totp' : step}
              email={email}
              pending={step === 'mfa' ? verifyMfa.isPending : verifyDevice.isPending}
              error={codeError}
              onSubmit={step === 'mfa' ? handleMfa : handleEmailCode}
              onBack={startOver}
              onResend={(sent) => handleResend(sent, true)}
              resending={requestCode.isPending}
              onSwap={step === 'mfa' ? swapToEmail : swapToAuthenticator}
            />
          )}
        </div>

        <div className="absolute right-6 bottom-6">
          <ThemeSwitch />
        </div>
      </main>
    </div>
  );
}
