import type { ChangeSpec, Text } from '@codemirror/state';

/**
 * What turns `doc` into `next`, leaving alone the lines both have, so that the cursor, the selection and
 * the scroll position stay with the text they were at. With as many lines in both, each line that differs
 * on its own (secrets shown, or masked again); else all that lies between the lines they share at the
 * start and at the end.
 */
export function changesTo(doc: Text, next: Text): ChangeSpec[] {
  const was = doc.toJSON();
  const now = next.toJSON();
  const line = (i: number): ChangeSpec[] => (was[i] === now[i] ? [] : [{ from: doc.line(i + 1).from, to: doc.line(i + 1).to, insert: now[i] ?? '' }]);
  if (was.length === now.length) return was.flatMap((_, i) => line(i));
  // The first line is replaced on its own; the others go with the line break before them.
  const shorter = Math.min(was.length, now.length);
  let head = 1;
  while (head < shorter && was[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && was.at(-1 - tail) === now.at(-1 - tail)) tail += 1;
  const insert = now.slice(head, now.length - tail).map((text) => `\n${text}`);
  return [...line(0), { from: doc.line(head).to, to: doc.line(was.length - tail).to, insert: insert.join('') }];
}
