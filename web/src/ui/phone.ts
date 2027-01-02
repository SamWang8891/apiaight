import { useSyncExternalStore } from 'react';
import { followKeyboard } from './keyboard';

/**
 * The phone layout: a window up to 768px wide, and a phone on its side (little height, pointed at with a
 * finger, on a small screen). This is its one definition. Styles go by the `data-layout` it keeps on <html>,
 * as data-theme is kept (`:root[data-layout='phone'] …`), and components by usePhone(), so the two agree.
 */
const NARROW = '(max-width: 768px)';
const LOW = '(max-height: 500px) and (pointer: coarse)';
/**
 * A tablet is as low while its on-screen keyboard is up, and would change its layout with each field. 600 is
 * Android's own line between the two. iOS does not turn `screen` with the phone.
 */
const smallScreen = (): boolean => Math.min(screen.width, screen.height) < 600;

const listeners = new Set<() => void>();

function setLayout(phone: boolean): void {
  document.documentElement.dataset.layout = phone ? 'phone' : 'desktop';
  for (const listener of listeners) listener();
}

/** Called once, before the first paint (main.tsx): sets the layout, and follows the window and its keyboard from then on. */
export function followLayout(): void {
  const [narrow, low] = [window.matchMedia(NARROW), window.matchMedia(LOW)];
  const follow = () => setLayout(narrow.matches || (low.matches && smallScreen()));
  follow();
  for (const query of [narrow, low]) query.addEventListener('change', follow);
  followKeyboard();
}

/** What an on-screen keyboard is told of a field for names, hosts, ids and values: no capital first letter, no correcting. */
export const AS_TYPED = { autoCapitalize: 'none', autoCorrect: 'off' } as const;

/** Calls `listener` as the layout changes, before React draws the page anew; returns what ends that. */
export function onLayoutChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Whether the phone layout is on. Only for what styles can't do: a part with another shape there. Such a
 * part must hold nothing the user typed, since turning the phone swaps it.
 */
export function usePhone(): boolean {
  return useSyncExternalStore(onLayoutChange, () => document.documentElement.dataset.layout === 'phone');
}
