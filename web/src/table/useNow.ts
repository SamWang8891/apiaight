import { useSyncExternalStore } from 'react';

/** How often what is shown of the time is looked at again. */
const TICK_MS = 30_000;

const shown = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** One timer for all that show the time, while anything does. */
function subscribe(changed: () => void): () => void {
  shown.add(changed);
  timer ??= setInterval(() => shown.forEach((check) => check()), TICK_MS);
  return () => {
    shown.delete(changed);
    if (shown.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/**
 * What `read` makes of the time now, kept current on a page left open ("1m ago", the days a certificate
 * has left). The component renders again only when that changes.
 */
export function useNow<T extends string | number | undefined>(read: (nowMs: number) => T): T {
  return useSyncExternalStore(subscribe, () => read(Date.now()));
}
