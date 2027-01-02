import { useSyncExternalStore } from 'react';
import { followKeyboard } from './keyboard';

/**
 * The phone layout: a window up to 768px wide, and a phone on its side (little height, and pointed at
 * with a finger). This is its one definition. Styles go by the `data-layout` it keeps on <html>, as
 * data-theme is kept (`:root[data-layout='phone'] …`), and components by usePhone(), so the two agree.
 */
const PHONE = '(max-width: 768px), (max-height: 500px) and (pointer: coarse)';

const listeners = new Set<() => void>();

function setLayout(phone: boolean): void {
  document.documentElement.dataset.layout = phone ? 'phone' : 'desktop';
  for (const listener of listeners) listener();
}

/** Called once, before the first paint (main.tsx): sets the layout, and follows the window and its keyboard from then on. */
export function followLayout(): void {
  const query = window.matchMedia(PHONE);
  setLayout(query.matches);
  query.addEventListener('change', () => setLayout(query.matches));
  followKeyboard();
}

/** What an on-screen keyboard is told of a field for names, hosts, ids and values: no capital first letter, no correcting. */
export const AS_TYPED = { autoCapitalize: 'none', autoCorrect: 'off' } as const;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Whether the phone layout is on. Only for what styles can't do: a part with another shape there. Such a
 * part must hold nothing the user typed, since turning the phone swaps it.
 */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.layout === 'phone');
}
