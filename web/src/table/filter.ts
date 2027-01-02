import type { Item, Kind, PluginInfo } from '../api/types';
import { withoutPrivateKeys } from '../schema/secrets';
import type { Ctx } from '../resources/ctx';
import type { Option } from '../ui';
import { complete, evaluate, parseQuery, type FieldValues, type Missing, type Query, type SearchField } from './query';

/** A quick filter shown as a chip: a multi-select over values found in the data. */
export interface FilterDef {
  id: string;
  label: string;
  /** The choices, computed from the items (e.g. every plugin in use). */
  options(items: Item[], ctx: Ctx): Option[];
  /**
   * Whether the item passes with these values selected, or what is missing to tell: it is then left out,
   * and counted as undecided. Only called when `selected` is not empty.
   */
  matches(item: Item, selected: string[], ctx: Ctx): boolean | Missing;
}

/** Selected values per filter id. */
export type FilterSelection = Record<string, string[]>;

/** What of an item the search reads: its value as stored, or as a kind shows it (secrets masked: ResourceDef.masksSearch). */
export type SearchValue = (item: Item) => unknown;

const stored: SearchValue = (item) => item.value;

/** Text as a list shows it: a line break, and the white space around it, is a space. */
const unbroken = (text: string): string => text.replace(/\s*[\r\n]\s*/g, ' ');

/** An item as JSON text, in lower case. */
interface SearchText {
  /** Every text in it as a list shows it. */
  shown: string;
  /** As APISIX stores it, for what is copied from there: a line break is `\n`. */
  json: string;
}

// The search text of an item, built once per stored object (lists keep item identity between fetches)
// and per way of reading it. A private key's text is never in it, wherever it is stored (an SSL whose
// cert also holds its key): a search must not tell whether a key starts with what was typed.
const haystacks = new WeakMap<SearchValue, WeakMap<Item, SearchText>>();

function haystack(item: Item, read: SearchValue): SearchText {
  let texts = haystacks.get(read);
  if (!texts) {
    texts = new WeakMap();
    haystacks.set(read, texts);
  }
  let text = texts.get(item);
  if (!text) {
    const value = read(item);
    const searched = (body: string) => withoutPrivateKeys(`${item.id} ${body}`, ' ').toLowerCase();
    const json = searched(JSON.stringify(value));
    const broken = /\\[nr]/.test(json);
    text = { json, shown: broken ? searched(JSON.stringify(value, (_, v: unknown) => (typeof v === 'string' ? unbroken(v) : v))) : json };
    texts.set(item, text);
  }
  return text;
}

/**
 * Whether the item holds the word as a list shows it. One that JSON writes otherwise, with a backslash before a `"`
 * or `\` (a regular expression in `vars`), may be written so, or be a piece of JSON itself.
 */
function holds({ shown, json }: SearchText, word: string): boolean {
  if (shown.includes(word)) return true;
  const written = JSON.stringify(word).slice(1, -1);
  return written !== word && [shown, json].some((text) => text.includes(word) || text.includes(written));
}

/**
 * True when every word (or phrase: parseQuery) appears, ignoring case, somewhere in the item: its id
 * or any key or value of the stored object, or its JSON text. No words match all.
 */
export function matchesQuery(item: Item, words: readonly string[], read: SearchValue = stored): boolean {
  if (words.length === 0) return true;
  const text = haystack(item, read);
  return words.every((word) => holds(text, word.toLowerCase()));
}

// The object as `read` shows it, built once per stored object: masking one is the slow part of a field's value.
const shownItems = new WeakMap<SearchValue, WeakMap<Item, Item>>();

function shownItem(item: Item, read: SearchValue): Item {
  let shown = shownItems.get(read);
  if (!shown) {
    shown = new WeakMap();
    shownItems.set(read, shown);
  }
  let copy = shown.get(item);
  if (!copy) {
    copy = { ...item, value: read(item) as Item['value'] };
    shown.set(item, copy);
  }
  return copy;
}

/** What the search conditions read besides the objects. */
export interface SearchEnv {
  ctx: Ctx;
  /** The object as the kind's locked views show it (secrets masked). */
  read?: SearchValue;
  /** The plugin list of the kind's scope, once loaded. */
  plugins?: Record<string, PluginInfo>;
}

/** A value as an input can hold it: a browser drops the line breaks from what is put in one. */
const oneLine = (value: string): string => unbroken(value).trim();

/** What the item holds in the field, never with a private key's text in it. */
export function fieldValues(field: SearchField, item: Item, { ctx, read = stored, plugins }: SearchEnv): FieldValues {
  const found = field.values(field.readsPlugins ? item : shownItem(item, read), ctx, plugins);
  const clean = (values: string[]) => values.map((v) => oneLine(withoutPrivateKeys(v, ' ')));
  return { ...found, values: clean(found.values), offered: found.offered && clean(found.offered) };
}

/** The items a condition or filter could neither find nor rule out, all else about them matching. */
export interface Undecided {
  count: number;
  /** A list the answer needs is still loading. */
  loading: boolean;
  /** It needs the plugin list, which is not loaded. */
  plugins: boolean;
  /** The kinds whose lists it needs failed to load. */
  failed: Kind[];
}

export interface Narrowed {
  items: Item[];
  undecided: Undecided;
}

/** The items that match every word and condition of the query and, for each filter with something selected, one of its values. */
export function narrow(items: Item[], query: Query, filters: FilterDef[], selection: FilterSelection, env: SearchEnv): Narrowed {
  const undecided: Undecided = { count: 0, loading: false, plugins: false, failed: [] };
  const active = filters.filter((f) => (selection[f.id]?.length ?? 0) > 0);
  const conditions = complete(query);
  if (query.words.length === 0 && conditions.length === 0 && active.length === 0) return { items, undecided };
  const failed = new Set<Kind>();
  const found = items.filter((item) => {
    const unknown: FieldValues['missing'][] = [];
    for (const filter of active) {
      const answer = filter.matches(item, selection[filter.id] ?? [], env.ctx);
      if (answer === false) return false;
      if (answer !== true) unknown.push(answer);
    }
    if (!matchesQuery(item, query.words, env.read)) return false;
    for (const condition of conditions) {
      const values = fieldValues(condition.field, item, env);
      const answer = evaluate(condition, values);
      if (answer === 'no') return false;
      if (answer === 'unknown') unknown.push(values.missing);
    }
    if (unknown.length === 0) return true;
    undecided.count++;
    for (const missing of unknown) {
      if (missing === 'loading') undecided.loading = true;
      else if (missing === 'plugins') undecided.plugins = true;
      else for (const kind of missing ?? []) failed.add(kind);
    }
    return false;
  });
  return { items: found, undecided: { ...undecided, failed: [...failed] } };
}

/** `narrow` for a search of words only. */
export function applyFilters(items: Item[], query: string, filters: FilterDef[], selection: FilterSelection, ctx: Ctx, read?: SearchValue): Item[] {
  return narrow(items, parseQuery(query, []), filters, selection, { ctx, read }).items;
}

// Filter selections live in the URL as f.<id>=a,b; a comma or percent sign inside a value is escaped.
const PREFIX = 'f.';
const escape = (v: string): string => v.replace(/%/g, '%25').replace(/,/g, '%2C');
const unescape = (v: string): string => v.replace(/%2C/gi, ',').replace(/%25/g, '%');

/** Reads every `f.<id>=a,b` search param. */
export function readSelection(params: URLSearchParams): FilterSelection {
  const selection: FilterSelection = {};
  for (const [key, value] of params) {
    if (!key.startsWith(PREFIX) || value === '') continue;
    selection[key.slice(PREFIX.length)] = value.split(',').map(unescape);
  }
  return selection;
}

/** A copy of `params` with its `f.*` params replaced by `selection` (empty selections left out). */
export function writeSelection(params: URLSearchParams, selection: FilterSelection): URLSearchParams {
  const next = new URLSearchParams();
  for (const [key, value] of params) if (!key.startsWith(PREFIX)) next.append(key, value);
  for (const [id, values] of Object.entries(selection)) {
    if (values.length > 0) next.set(PREFIX + id, values.map(escape).join(','));
  }
  return next;
}
