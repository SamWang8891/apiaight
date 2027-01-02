import { useEffect, useLayoutEffect, useRef } from 'react';
import { called } from '../table/useFocusKept';
import { openedFrom } from '../ui/dialogFocus';
import { onLayoutChange, usePhone } from '../ui/phone';
import { overlayOpen } from './usePaletteHotkey';

/**
 * Keeps the focus from getting lost when the layout changes (ui/phone.ts) and what had it is built anew: the
 * bar or the header, an editor's head. It goes to the same control there, by role and name; where there is
 * none, to the page's heading, else to its `main`. A list sees to its own rows before this (table/useFocusKept.ts).
 */
export function useTurnedFocus(): void {
  const phone = usePhone();
  const had = useRef<Element>(null);
  // Asked while it is still there. An open menu goes with its button, and only that is built anew.
  useEffect(
    () =>
      onLayoutChange(() => {
        had.current = openedFrom(document.activeElement).trigger ?? document.activeElement;
      }),
    [],
  );
  useLayoutEffect(() => {
    const lost = had.current;
    had.current = null;
    if (!lost || lost.isConnected || document.activeElement !== document.body || overlayOpen()) return;
    const same = [...document.querySelectorAll<HTMLElement>('.shell :is(a, button, [tabindex="0"])')].find((el) => called(el) === called(lost));
    for (const el of [same, document.querySelector<HTMLElement>('main h1[tabindex]'), document.querySelector<HTMLElement>('main')]) {
      el?.focus({ preventScroll: true });
      if (document.activeElement !== document.body) return;
    }
  }, [phone]);
}
