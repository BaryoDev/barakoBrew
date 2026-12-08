'use client';

import { QueryClient, QueryClientProvider, type QueryClientConfig } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { onSessionPersonChange } from '@/lib/api';
import { dropCachedPersonData, useRefetchAfterTenantSwitch } from '@/hooks/use-tenants';

/**
 * The console's own client. Tests build theirs here, so what they run against is the staleTime and
 * retry the app runs with, and say which one setting they override and why.
 */
export function createAppQueryClient(overrides: NonNullable<QueryClientConfig['defaultOptions']>['queries'] = {}) {
    return new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: 60 * 1000, // 1 minute
                retry: 1,
                ...overrides,
            },
        },
    });
}

export default function QueryProvider({ children, client }: { children: React.ReactNode; client?: QueryClient }) {
    const [queryClient] = useState(() => client ?? createAppQueryClient());

    // Here, above every screen: a parent's effect runs after its children's, so by the time this one
    // runs each hook that carries the tenant in its key has moved to the new key.
    useRefetchAfterTenantSwitch(queryClient);

    // A refresh that lands another person's session (another tab signed in) leaves this tab's cache
    // holding what the first person read.
    useEffect(() => onSessionPersonChange(() => dropCachedPersonData(queryClient)), [queryClient]);

    return (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    );
}
