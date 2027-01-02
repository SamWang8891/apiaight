import { useLayoutEffect, useRef, type FocusEvent } from 'react';

/**
 * Where focus goes when what had it is gone: the rows' "Select all", else the first row's menu; with no
 * row left the page's heading, else its `main` (as after a row's delete, ui/dialogFocus.ts).
 */
const next = (table: HTMLElement): HTMLElement | null =>
  table.querySelector<HTMLElement>(':is(thead, [data-select-all]) [role="checkbox"]:not(:disabled)') ??
  table.querySelector<HTMLElement>('.tbl-cell-actions button') ??
  document.querySelector<HTMLElement>('main h1[tabindex]') ??
  document.querySelector<HTMLElement>('main');

/**
 * Keeps the focus from getting lost when what had it in a table goes: the selection's bar once nothing
 * is selected, a row the filters no longer show, "Clear filters" once there are rows again. The browser
 * leaves it on the page then, where a keyboard user starts over from the top. Spread the result on the
 * table's root.
 */
export function useFocusKept() {
  const root = useRef<HTMLDivElement>(null);
  const held = useRef<Element>(null);
  // After every render. React reports no blur for what it removes itself, so an element that had the focus
  // and has left the document lost it that way; focus the user has taken elsewhere stays there.
  useLayoutEffect(() => {
    if (!held.current || held.current.isConnected) return;
    held.current = null;
    if (root.current && document.activeElement === document.body) next(root.current)?.focus({ preventScroll: true });
  });
  return {
    ref: root,
    // A menu or dialog opened from the table is elsewhere in the page, and gives the focus back itself.
    onFocus: (e: FocusEvent<HTMLDivElement>) => {
      held.current = e.currentTarget.contains(e.target) ? e.target : null;
    },
    onBlur: () => {
      held.current = null;
    },
  };
}
