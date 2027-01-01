// Which box a text gets: an <input> drops line breaks, so one that showed a text holding them would write
// it back on one line at the first key typed.
import { useEditingState } from './LockContext';

/** Text that holds a line break, which an <input> drops. */
export const hasLineBreak = (v: unknown): boolean => typeof v === 'string' && /[\r\n]/.test(v);

/**
 * Whether one of `texts` (a field's value, its stored one) needs a box of several lines. It does from the
 * moment one holds a line break until editing ends: deleting the last one does not swap the box under the
 * cursor.
 */
export function useManyLines(...texts: unknown[]): boolean {
  const breaks = texts.some(hasLineBreak);
  const [kept, setKept] = useEditingState(breaks);
  if (breaks && !kept) setKept(true);
  return breaks || kept;
}
