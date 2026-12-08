import { sessionScope } from '@/lib/api';

/**
 * Mutation options that run `onSuccess` only if the tab is still signed in as the tenant and person
 * it was when the mutation started.
 *
 * A save can finish after a tenant switch, a sign-out or another person's session arriving. Its
 * answer belongs to the session that sent it, and the cache has already been emptied for that
 * session. The saved query, its preview rows and the content type list are keyed without the tenant,
 * so a late write would show one tenant's record in the next. The tenant mail sender and site mode
 * are keyed by the tenant handle but not the person, so a late write would bring back what the
 * previous person read. The write is skipped, and the current session reads its own data.
 *
 * Spread it into `useMutation`. It supplies `onMutate`, so a hook using it cannot also set that.
 */
export function sessionBound<TData, TVariables>(onSuccess: (data: TData, variables: TVariables) => void) {
    return {
        onMutate: () => ({ startedAs: sessionScope() }),
        onSuccess: (data: TData, variables: TVariables, started: { startedAs: string | null } | undefined) => {
            if (started?.startedAs !== sessionScope()) return;
            onSuccess(data, variables);
        },
    };
}
