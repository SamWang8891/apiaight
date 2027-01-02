import { useLayoutEffect, useRef, type FocusEvent, type MouseEvent } from 'react';
import { SOON } from '../ui/doubleTap';
import { usePhone } from '../ui/phone';
import { rowIn } from './rows';

/**
 * Where focus goes when what had it is gone: the rows' "Select all", else the first row's menu; with no
 * row left the page's heading, else its `main` (as after a row's delete, ui/dialogFocus.ts).
 */
const next = (table: HTMLElement): HTMLElement | null =>
  table.querySelector<HTMLElement>(':is(thead, [data-select-all]) [role="checkbox"]:not(:disabled)') ??
  table.querySelector<HTMLElement>('.tbl-cell-actions button') ??
  document.querySelector<HTMLElement>('main h1[tabindex]') ??
  document.querySelector<HTMLElement>('main');

/** A control as a screen reader calls it: its role and its name, without what is hidden from that (the key beside Edit). */
export function called(control: Element): string {
  const text = control.cloneNode(true) as Element;
  for (const hidden of text.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return `${control.getAttribute('role') ?? control.tagName} ${control.getAttribute('aria-label') ?? text.textContent}`;
}

/**
 * Where it goes when the other layout (ui/phone.ts) has built the rows and the bars anew: the same control, in its
 * own row if it was in one; else that row's first one, its checkbox; else the page's heading. Not "Select all":
 * the next Space, meant for one row, would take them all.
 */
function sameIn(table: HTMLElement, lost: Element): HTMLElement | null {
  const key = lost.closest<HTMLElement>('[data-row]')?.dataset.row;
  const row = rowIn(table, key);
  const controls = [...(row ?? table).querySelectorAll<HTMLElement>('a, button')].filter((el) => row || (key === undefined && !el.closest('[data-row]')));
  return controls.find((el) => called(el) === called(lost)) ?? (row && controls[0]) ?? document.querySelector<HTMLElement>('main h1[tabindex]') ?? document.querySelector<HTMLElement>('main');
}

/**
 * Keeps the focus from getting lost when what had it in a table goes: the selection's bar once nothing
 * is selected, a row the filters no longer show, "Clear filters" once there are rows again. The browser
 * leaves it on the page then, where a keyboard user starts over from the top. Spread the result on the
 * table's root.
 */
export function useFocusKept() {
  const root = useRef<HTMLDivElement>(null);
  const held = useRef<Element>(null);
  const phone = usePhone();
  const was = useRef(phone);
  /** When the focus last went to something else here (ms). */
  const moved = useRef(-SOON);
  // After every render. React reports no blur for what it removes itself, so an element that had the focus
  // and has left the document lost it that way; focus the user has taken elsewhere stays there.
  useLayoutEffect(() => {
    const turned = was.current !== phone;
    was.current = phone;
    const lost = held.current;
    if (!lost || lost.isConnected) return;
    held.current = null;
    if (root.current && document.activeElement === document.body) {
      (turned ? sameIn(root.current, lost) : next(root.current))?.focus({ preventScroll: true });
      if (!turned) moved.current = performance.now();
    }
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
    // A key pressed twice on what then goes, as Space on the switch of a row that a filter takes away: the second
    // one was not for "Select all". (A key's click has no count.)
    onClickCapture: (e: MouseEvent) => {
      if (e.detail !== 0 || performance.now() - moved.current >= SOON) return;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
