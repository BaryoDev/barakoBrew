import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The queue lives above the routes, so nothing unmounts it when the session changes. It has to be
 * emptied by the provider, or a file queued under one tenant is sent with whichever token is current
 * when its turn comes.
 */
vi.mock('@/hooks/use-files', () => ({ uploadFile: vi.fn() }));

const { tokenStore } = await import('@/lib/api');
const { uploadFile } = await import('@/hooks/use-files');
const { UploadsProvider, useUploads } = await import('./uploads-provider');

function tokenFor(tenant: string, user = 'u1', nonce = 'a'): string {
    return `eyJhbGciOiJub25lIn0.${btoa(JSON.stringify({ UserId: user, tenant, nonce }))}.sig`;
}

function file(name: string): File {
    return new File(['x'], name, { type: 'image/png' });
}

function Tray() {
    const uploads = useUploads();
    return (
        <>
            <button type="button" onClick={() => uploads.add(['one.png', 'two.png', 'three.png'].map((name) => ({ file: file(name), isPublic: false })))}>
                Queue three
            </button>
            <p>{`Rows: ${uploads.jobs.map((job) => `${job.fileName}:${job.status}`).join(', ') || 'none'}`}</p>
        </>
    );
}

let finish: (() => void)[];

function mount() {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <UploadsProvider>
                <Tray />
            </UploadsProvider>
        </QueryClientProvider>,
    );
}

function queueThree() {
    act(() => screen.getByRole('button', { name: 'Queue three' }).click());
}

beforeEach(() => {
    finish = [];
    vi.mocked(uploadFile).mockReset();
    vi.mocked(uploadFile).mockImplementation(
        () =>
            new Promise((resolve) => {
                finish.push(() => resolve({} as never));
            }),
    );
    tokenStore.set(tokenFor('acme'));
});

afterEach(() => tokenStore.clear());

describe('the upload tray when the session changes', () => {
    it('keeps its rows through a token refresh for the same tenant and person', async () => {
        mount();
        queueThree();

        act(() => tokenStore.set(tokenFor('acme', 'u1', 'refreshed')));

        expect(screen.getByText('Rows: one.png:uploading, two.png:uploading, three.png:queued')).toBeTruthy();
    });

    it('empties after a tenant switch and never sends the file that was waiting', async () => {
        mount();
        queueThree();
        expect(uploadFile).toHaveBeenCalledTimes(2);

        act(() => tokenStore.set(tokenFor('globex')));
        await act(async () => finish.forEach((resolve) => resolve()));

        expect(screen.getByText('Rows: none')).toBeTruthy();
        expect(uploadFile).toHaveBeenCalledTimes(2);
    });

    it('gives each send an abort signal and aborts the ones in flight when the tenant changes', async () => {
        mount();
        queueThree();
        const signals = vi.mocked(uploadFile).mock.calls.map((call) => call[2]?.signal);
        expect(signals).toHaveLength(2);
        expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
        expect(signals.map((signal) => signal?.aborted)).toEqual([false, false]);

        act(() => tokenStore.set(tokenFor('globex')));

        expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
    });

    it('empties after a sign-out and never sends the file that was waiting', async () => {
        mount();
        queueThree();

        act(() => tokenStore.clear());
        await act(async () => finish.forEach((resolve) => resolve()));

        expect(screen.getByText('Rows: none')).toBeTruthy();
        expect(uploadFile).toHaveBeenCalledTimes(2);
    });

    it('empties when another person signs in to the same tenant', async () => {
        mount();
        queueThree();

        act(() => tokenStore.set(tokenFor('acme', 'u2')));
        await act(async () => finish.forEach((resolve) => resolve()));

        expect(screen.getByText('Rows: none')).toBeTruthy();
        expect(uploadFile).toHaveBeenCalledTimes(2);
    });
});
