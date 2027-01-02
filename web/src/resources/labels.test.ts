// The label rule against what APISIX 3.20 answered to a PUT of an object with each value.
import { describe, expect, it } from 'vitest';
import { upstreamIssues } from '../upstream/validate';
import { labelsRefused } from './labels';

const TAKEN = [
  ['a short text', 'web'],
  ['256 characters', 'a'.repeat(256)],
  ['256 characters outside the basic plane (512 UTF-16 units)', '\u{1F600}'.repeat(256)],
  ['a no-break space', 'a\u00a0b'],
  ['an ideographic space', 'a\u3000b'],
  ['a line break at the very end', 'ab\n'],
] as const;
const REFUSED = [
  ['nothing', ''],
  ['257 characters', 'a'.repeat(257)],
  ['a space', 'a b'],
  ['a tab', 'a\tb'],
  ['a line break inside', 'a\nb'],
  ['a line break alone', '\n'],
  ['a number', 1],
] as const;

describe('labelsRefused', () => {
  it.each(TAKEN)('takes %s', (_, value) => {
    expect(labelsRefused({ team: value })).toBe(false);
  });

  it.each(REFUSED)('refuses %s', (_, value) => {
    expect(labelsRefused({ team: value })).toBe(true);
  });

  it('takes none at all and an empty table, which is an object to APISIX; refuses a list with entries', () => {
    expect(labelsRefused(undefined)).toBe(false);
    expect(labelsRefused([])).toBe(false);
    expect(labelsRefused(['a'])).toBe(true);
  });

  it('is the rule for an upstream’s labels too', () => {
    const paths = (value: unknown) => upstreamIssues({ nodes: [{ host: 'a', port: 1, weight: 1 }], labels: { team: value } }).map((i) => i.path);
    for (const [name, value] of TAKEN) expect(paths(value), name).toEqual([]);
    for (const [name, value] of REFUSED) expect(paths(value), name).toEqual(['labels']);
  });
});
