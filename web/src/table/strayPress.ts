import type { MouseEvent } from 'react';
import { firstPressed, wasPressed } from '../ui/doubleTap';

/**
 * Drops a click on a row that is a later one of a quick row of them, as of a double click, whose first was not
 * on this row. A list moves as soon as a switch in it is pressed (a filter on the status takes the row away, the
 * order by the last update puts it first), or the selection's bar goes: what is then under the pointer is
 * another object, and its switch would change it at once. So does what is under a dialog that closes: a card,
 * which is one big link.
 *
 * For the element around the rows, as capturing handler: a switch is only told that it changed, not by what.
 */
export function dropStrayPress(e: MouseEvent): void {
  if (!wasPressed(e)) return;
  const row = (e.target as Element).closest<HTMLElement>('[data-row]');
  const first = firstPressed(e);
  // By its key: the row may have been built anew.
  if (!row || !first || (first as HTMLElement).dataset.row === row.dataset.row) return;
  e.preventDefault();
  e.stopPropagation();
}
