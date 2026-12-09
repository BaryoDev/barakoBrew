'use client';

import { useSyncExternalStore } from 'react';
import {
    getContractServerState,
    getContractState,
    subscribeToContract,
    type ContractState,
} from '@/lib/api-contract';

/**
 * The first contract version of a core that has `GET` and `PUT /api/tenants/{handle}/email` and
 * `/site-mode` (core 6.0). Below it, or when no answer has come back yet, the rail keeps calling the
 * session routes and edits the two only for the tenant the session is in.
 */
export const TENANT_BY_HANDLE_CONTRACT = 17;

/** Whether this contract state belongs to a core that serves the by-handle email and site mode routes. */
export function usesByHandleRoutes(state: ContractState): boolean {
    return (state.kind === 'ok' || state.kind === 'api-newer') && state.version >= TENANT_BY_HANDLE_CONTRACT;
}

/** Re-renders when a response changes what the API said its contract is. */
export function useByHandleRoutes(): boolean {
    return usesByHandleRoutes(useSyncExternalStore(subscribeToContract, getContractState, getContractServerState));
}
