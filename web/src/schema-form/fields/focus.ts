import { flushSync } from 'react-dom';

/**
 * Makes an edit that may take the focused control off the page (a removed row, a select that turns into
 * a switch) or disable it (a row moved to an end), and then focuses what `next` finds. Otherwise focus
 * falls to the body: the next Tab starts at the top of the page, and a screen reader loses its place.
 * For event handlers only.
 */
export function keepFocus(edit: () => void, next: () => HTMLElement | null | undefined): void {
  flushSync(edit);
  const now = document.activeElement;
  if (!now || now === document.body || now.matches(':disabled')) next()?.focus();
}
