import type { MouseEvent } from 'react';
import { focusInView } from './focusInView';

/**
 * On a phone a row of fields is a block, and each of its cells says what it is: a label CSS draws from the
 * cell's `data-label` (upstream.css, routes.css, schema-form.css), so that the fields stay the same elements
 * in both layouts. A tap on one goes to the cell's field, as a tap on any label does. For the rows' parent,
 * on a phone only.
 */
export function focusLabelled({ target }: MouseEvent): void {
  if (!(target instanceof HTMLElement) || target.dataset.label === undefined) return;
  // The text field first: a field of chips has their Remove buttons before it.
  focusInView(target.querySelector<HTMLElement>('input, textarea') ?? target.querySelector('button'));
}
