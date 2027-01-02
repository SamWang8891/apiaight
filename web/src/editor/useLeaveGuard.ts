import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavigationType, useBlocker, useLocation, type BlockerFunction, type Location } from 'react-router';
import type { ConnectState } from '../connection/ConnectPage';
import { placeOf, returnFocus } from './focusBack';

export interface LeaveGuard {
  /**
   * A navigation is waiting for the user's answer: 'leave' for another page (DiscardDialog), 'tab'
   * for another tab of this one, through the URL (Back, a link to `?tab=`), while the active tab
   * holds input (PendingDialog).
   */
  blocked: 'leave' | 'tab' | undefined;
  /** Let the waiting navigation go. */
  leave: () => void;
  /** Cancel the waiting navigation (the URL stays, or goes back to, where it was). */
  stay: () => void;
  /** Lift the guard for good, for the navigation that follows a create or a delete. */
  leaveFreely: () => void;
}

export interface LeaveGuardOptions {
  /** The page takes input: a field may hold text that `settle` has yet to put in the draft. */
  editing?: boolean;
  /** Runs before a navigation is judged: lets the focused field commit what it holds (blur), at once. */
  settle?: () => void;
  /** For a change of `?tab=` only: whether that tab change must ask first (the active tab holds input). */
  holdsTab?: (tab: string | null) => boolean;
  /**
   * A read found the key rejected, for which the app leaves for Connect by itself (App.tsx). With unsaved work
   * the page stays, and nobody is asked, as nobody asked to leave: it is told APISIX's reason instead.
   */
  onKeyRejected?: (reason: string) => void;
}

const param = (location: Location, name: string): string | null => new URLSearchParams(location.search).get(name);

/** What of an address's search belongs to the page: all but `tab` (the object a create page copies, its prefills). Another one is another page. */
export function pageSearch(search: string | URLSearchParams): string {
  const params = new URLSearchParams(search);
  params.delete('tab');
  return params.toString();
}

/** Another page: another path, or another search (pageSearch). */
const isLeaving = (from: Location, to: Location): boolean => from.pathname !== to.pathname || pageSearch(from.search) !== pageSearch(to.search);

/**
 * While `dirty`, holds navigation to another page of the app for the user to confirm, and has the
 * browser ask before the tab is closed or reloaded. A change of `?tab=` alone is not leaving: it is
 * held only when `holdsTab` says so. Before any of these is judged, `settle` lets the field being typed
 * in commit what it holds.
 */
export function useLeaveGuard(dirty: boolean, { editing = false, settle, holdsTab, onKeyRejected }: LeaveGuardOptions = {}): LeaveGuard {
  const free = useRef(false);
  // Read when a navigation is judged, after `settle` re-rendered: the values of that render.
  const latest = useRef({ dirty, settle, holdsTab, onKeyRejected });
  useLayoutEffect(() => {
    latest.current = { dirty, settle, holdsTab, onKeyRejected };
  });
  /** Why the key was rejected, when the navigation last judged was the app's own for that. */
  const [rejected, setRejected] = useState<string>();
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => {
    if (free.current) return false;
    const leaving = isLeaving(currentLocation, nextLocation);
    const tab = param(nextLocation, 'tab');
    if (!leaving && tab === param(currentLocation, 'tab')) return false;
    // App.tsx replaces the page. Back to an earlier visit to Connect, whose state has a reason too, is the user's.
    const reason = historyAction === NavigationType.Replace ? (nextLocation.state as ConnectState | null)?.reason : undefined;
    setRejected(reason);
    // The user may be typing when a read fails: the field is left for that only if nothing else is unsaved.
    if (reason === undefined || !latest.current.dirty) latest.current.settle?.();
    return leaving ? latest.current.dirty : (latest.current.holdsTab?.(tab) ?? false);
  }, []);
  const blocker = useBlocker(shouldBlock);
  const location = useLocation();

  // A held navigation that nobody is asked about. One effect, as a blocker can be answered only once.
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    // The save that was out is stored meanwhile: nothing is left to lose, whoever wanted to go.
    if (!dirty && isLeaving(location, blocker.location)) blocker.proceed();
    else if (rejected !== undefined) {
      blocker.reset();
      latest.current.onKeyRejected?.(rejected);
    }
  }, [blocker, dirty, location, rejected]);

  useEffect(() => {
    if (!editing) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (free.current) return;
      const field = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      const place = field && placeOf(field);
      latest.current.settle?.();
      if (latest.current.dirty) e.preventDefault();
      // The page may stay, by the user's answer or as the address only started a download: they type on where they were.
      if (field !== document.activeElement) returnFocus(field, place, undefined);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editing]);

  const leaveFreely = useCallback(() => {
    free.current = true;
  }, []);

  return {
    blocked: blocker.state === 'blocked' && rejected === undefined ? (isLeaving(location, blocker.location) ? 'leave' : 'tab') : undefined,
    leave: () => blocker.proceed?.(),
    stay: () => blocker.reset?.(),
    leaveFreely,
  };
}
