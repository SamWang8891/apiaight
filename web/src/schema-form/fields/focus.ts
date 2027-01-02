import { flushSync } from 'react-dom';
import { focusInView } from '../../ui/focusInView';

/**
 * Makes an edit that may take the focused control off the page (a removed row, a select that turns into
 * a switch) or disable it (a row moved to an end), and then focuses what `next` finds. Otherwise focus
 * falls to the body: the next Tab starts at the top of the page, and a screen reader loses its place.
 * For event handlers only.
 */
export function keepFocus(edit: () => void, next: () => HTMLElement | null | undefined, options?: FocusOptions): void {
  flushSync(edit);
  const now = document.activeElement;
  if (!now || now === document.body || now.matches(':disabled')) focusInView(next(), options);
}

/**
 * Takes the entry at `at` out of a list by its Remove (`edit`): focus goes on to the Remove that came in its
 * place, else the last one, else what `adds` an entry. Only for a key does the page follow: after a mouse or a
 * finger the last one may be far up, at the top of a tall entry.
 */
export function removeEntry(
  click: { detail: number },
  at: number,
  { edit, removes, adds }: { edit: () => void; removes: () => Iterable<HTMLElement>; adds: () => HTMLElement | null | undefined },
): void {
  const next = () => {
    const left = [...removes()];
    return left[at] ?? left.at(-1) ?? adds();
  };
  keepFocus(edit, next, { preventScroll: click.detail > 0 });
}
