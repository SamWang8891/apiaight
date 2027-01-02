// APISIX answers an object's keys in Lua table order: another worker answers them in another order, so two
// reads of one unchanged object differ. That shows where the app lists what APISIX keeps as a map: an
// upstream's nodes by address (rows, "+2 more", the order of a list sorted by them) and labels. Their keys
// are put in order here, once, as the client reads an object, so nothing moves by itself. No object reads
// as changed by it: comparisons ignore the order of keys. Pure.
import { isObj } from './sanitize';
import type { Obj } from './types';

/** The keys that hold such a map, wherever they are: in an inline upstream and in a plugin's too. */
const LISTED = new Set(['nodes', 'labels']);

const collator = new Intl.Collator(undefined, { numeric: true });
/** Natural number order, as the lists sort; keys that read alike by it (`v1`, `v01`) by their text. */
const byKey = ([a]: [string, unknown], [b]: [string, unknown]): number => collator.compare(a, b) || (a < b ? -1 : 1);

function walk(value: unknown, listed: boolean): unknown {
  if (Array.isArray(value)) return value.map((entry) => walk(entry, false));
  if (!isObj(value)) return value;
  const entries = Object.entries(value).map(([key, entry]): [string, unknown] => [key, walk(entry, LISTED.has(key))]);
  return Object.fromEntries(listed ? entries.sort(byKey) : entries);
}

/** A copy of an object APISIX answered, its maps of nodes and labels in order; every other key stays where it was. */
export const inOrder = (value: Obj): Obj => walk(value, false) as Obj;
