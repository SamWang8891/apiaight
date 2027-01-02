// What JSON.parse takes without a word although the text then shows what would not be sent: a number a
// double cannot hold exactly (it is rounded) and a key written twice in one object (the first value is
// dropped). Every view that takes JSON as typed text asks here, and holds such text instead.
import { t } from '../i18n';
import { inexactNumberIn } from './decimal';
import { withoutPrivateKeys } from './privateKeys';

const COLON = /\s*:/y;

/**
 * The first key written a second time in one object of JSON text, and where that second one is (its
 * quotes included); undefined when there is none. Keys are compared as JSON.parse reads them, so
 * "a" and "\u0061" are one key. It reads the text's own tokens, so it copes with text that is not JSON yet.
 */
export function repeatedKeyIn(json: string): { key: string; from: number; to: number } | undefined {
  /** The keys met so far of each object the walk is in, the innermost last. */
  const open: Set<string>[] = [];
  let i = 0;
  while (i < json.length) {
    const c = json[i];
    if (c === '"') {
      // A string: to its closing quote, past escaped characters.
      const from = i;
      i += 1;
      while (i < json.length && json[i] !== '"') i += json[i] === '\\' ? 2 : 1;
      i += 1;
      // One before a colon is a key, of the innermost object.
      COLON.lastIndex = i;
      const keys = open.at(-1);
      if (!keys || !COLON.test(json)) continue;
      const key = decoded(json.slice(from, i));
      if (keys.has(key)) return { key, from, to: i };
      keys.add(key);
    } else {
      if (c === '{') open.push(new Set());
      else if (c === '}') open.pop();
      i += 1;
    }
  }
  return undefined;
}

/** A key's token as JSON.parse reads it; as it is written when it can't be read. */
function decoded(token: string): string {
  if (!token.includes('\\')) return token.slice(1, -1);
  try {
    return String(JSON.parse(token));
  } catch {
    return token;
  }
}

/** What is wrong with a repeated key, for the line under the text and for its mark in it. */
export function repeatedKeyMessage(json: string, { key, from }: { key: string; from: number }): string {
  return t('json.repeatedKey', { key: withoutPrivateKeys(key, t('ssl.pem.marker')), line: json.slice(0, from).split('\n').length });
}

/**
 * Why JSON text that parses is still not taken: JSON.parse would change what it says. `error` is for the
 * line under the text, `held` for Save (usePending), which names `field`; undefined when the value says
 * all the text does.
 */
export function parseLoss(json: string, field: string): { error: string; held: string } | undefined {
  const number = inexactNumberIn(json);
  if (number !== undefined) return { error: t('json.inexact', { number }), held: t('ui.pending.inexact', { field, text: number }) };
  const again = repeatedKeyIn(json);
  if (again) return { error: repeatedKeyMessage(json, again), held: t('ui.pending.duplicateKey', { field, key: withoutPrivateKeys(again.key, t('ssl.pem.marker')) }) };
  return undefined;
}
