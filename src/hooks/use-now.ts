'use client';

import { useSyncExternalStore } from 'react';

/** How coarse the clock is. A wait is read in minutes, so a quarter of a minute is plenty. */
const TICK_MS = 15_000;

const bucket = () => Math.floor(Date.now() / TICK_MS) * TICK_MS;

function subscribe(onChange: () => void) {
  const id = setInterval(onChange, TICK_MS);
  return () => clearInterval(id);
}

const never = () => () => {};

/**
 * The time, as a number that moves every quarter of a minute while `active`, for text that depends
 * on the clock (a deadline that passes on a page left open). A component that reads `new Date()` in
 * render is cached on its props by the React Compiler and never notices time passing. While not
 * active it does not tick, and each render still reads the current time.
 */
export function useNow(active: boolean): number {
  return useSyncExternalStore(active ? subscribe : never, bucket, bucket);
}
