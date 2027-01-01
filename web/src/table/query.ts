// The list search's language: words, found anywhere in an object (filter.ts matchesQuery), and
// conditions on a field, `[-]<field>=<value>[,<value>…]` (exactly) or `:` (contains). Pure text and
// values, no React: which fields a kind has and what an object holds in them is
// resources/searchFields.ts.
import type { Item, Kind, PluginInfo } from '../api/types';
import type { Ctx } from '../resources/ctx';

/** What an object holds in a field. */
export interface FieldValues {
  values: string[];
  /**
   * There may be values besides these, which can't be told: 'loading' while a list they come from
   * loads, the kinds whose lists failed to load, or 'plugins' without the plugin list.
   */
  missing?: Missing;
  /** What the suggestions offer instead of `values` (a service by its name, though its id is found too). */
  offered?: string[];
}

export type Missing = 'loading' | 'plugins' | Kind[];

/** A field of a kind that a condition can name. */
export interface SearchField {
  /** What the user types before `=` or `:`. Lower case, words joined by `-`. */
  id: string;
  /** What it holds, for the suggestions. */
  hint: string;
  /** `plugins` is the plugin list of the kind's scope, once loaded. */
  values(item: Item, ctx: Ctx, plugins?: Record<string, PluginInfo>): FieldValues;
  /**
   * It reads each plugin's name and whether it runs, never a setting: it gets the object as stored.
   * Every other field gets it with its secrets masked, as the word search does.
   */
  readsPlugins?: boolean;
  /** Its answer depends on the plugin list (what a consumer's plugin does). */
  needsPluginList?: boolean;
}

export interface ConditionValue {
  text: string;
  /** Where it is in the search text, quotes included. */
  from: number;
  to: number;
  /** Its quote is still open: it takes in all the text after it. */
  open: boolean;
}

export interface Condition {
  field: SearchField;
  not: boolean;
  op: '=' | ':';
  /** Any of them matches. `""` stands for "not set". Empty while the first is still to be typed. */
  values: ConditionValue[];
  /** Where the values start, after the `=` or `:`. */
  valuesFrom: number;
  from: number;
  to: number;
}

export interface Query {
  words: string[];
  conditions: Condition[];
  /** What reads like a condition on a field this kind doesn't have (`hots=a` → `hots`): searched as a word. */
  unknownFields: string[];
}

const SPACE = /\s/;
const CONDITION = /^(-?)([a-z][a-z-]*)([=:])/i;
const LOOKALIKE = /^-?([a-z][\w-]*)=./i;

/**
 * One value from `at` on: up to a space or a comma, or, quoted, up to the closing quote (`\"` and `\\`
 * stand for `"` and `\` in it; a quote never closed runs to the end, as while it is being typed).
 */
function readValue(text: string, at: number): { value: ConditionValue; quoted: boolean } {
  let i = at;
  let out = '';
  let open = false;
  const quoted = text[i] === '"';
  if (quoted) {
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) i++;
      out += text[i];
      i++;
    }
    if (i < text.length) i++;
    else open = true;
  }
  while (i < text.length && text[i] !== ',' && !SPACE.test(text[i] ?? '')) {
    out += text[i];
    i++;
  }
  return { value: { text: out, from: at, to: i, open }, quoted };
}

/** What a value typed so far reads as, its quotes taken off. */
export const typedValue = (raw: string): string => readValue(raw, 0).value.text;

/** The search text's words and conditions on `fields`. Anything that isn't a condition is a word. */
export function parseQuery(text: string, fields: readonly SearchField[]): Query {
  const query: Query = { words: [], conditions: [], unknownFields: [] };
  let i = 0;
  while (i < text.length) {
    if (SPACE.test(text[i] ?? '')) {
      i++;
      continue;
    }
    const rest = text.slice(i);
    const head = CONDITION.exec(rest);
    const id = head?.[2]?.toLowerCase();
    const field = id === undefined ? undefined : fields.find((f) => f.id === id);
    if (head && field) {
      const condition: Condition = { field, not: head[1] === '-', op: head[3] === ':' ? ':' : '=', values: [], valuesFrom: i + head[0].length, from: i, to: i };
      i += head[0].length;
      for (;;) {
        const { value, quoted } = readValue(text, i);
        // An empty value is one still to be typed, unless it is written "".
        if (quoted || value.text !== '') condition.values.push(value);
        i = value.to;
        if (text[i] !== ',') break;
        i++;
      }
      condition.to = i;
      query.conditions.push(condition);
      continue;
    }
    const word = /^\S+/.exec(rest)?.[0] ?? '';
    const lookalike = LOOKALIKE.exec(word)?.[1];
    if (lookalike !== undefined) query.unknownFields.push(lookalike);
    query.words.push(word);
    i += word.length;
  }
  return query;
}

/** The conditions with a value: one still being typed narrows nothing. */
export const complete = (query: Query): Condition[] => query.conditions.filter((c) => c.values.length > 0);

/**
 * Whether an object with these field values meets the condition; 'unknown' when a value that can't be
 * told yet (FieldValues.missing) could decide it, for the condition and for its negation alike.
 */
export function evaluate(condition: Condition, { values, missing }: FieldValues): 'yes' | 'no' | 'unknown' {
  const has = values.map((v) => v.toLowerCase());
  const found = condition.values.some(({ text }) => {
    if (text === '') return missing === undefined && has.length === 0;
    const wanted = text.toLowerCase();
    return has.some((v) => (condition.op === '=' ? v === wanted : v.includes(wanted)));
  });
  if (found) return condition.not ? 'no' : 'yes';
  // Nothing found among the values known: only "not set" is settled by there being some already.
  if (missing !== undefined && !(has.length > 0 && condition.values.every((v) => v.text === ''))) return 'unknown';
  return condition.not ? 'yes' : 'no';
}

/** A value as it is written in a condition: quoted when it has to be. */
export function writeValue(value: string): string {
  return value === '' || /[\s,"]/.test(value) ? `"${value.replace(/[\\"]/g, '\\$&')}"` : value;
}
