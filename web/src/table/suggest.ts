// What the search box suggests where the caret is: the kind's fields while a word that starts one is
// typed, the values in the data after a field's `=` or `:`. Pure; SearchBox.tsx shows them.
import type { Item } from '../api/types';
import { MASK } from '../schema/secrets';
import { fieldValues, type SearchEnv } from './filter';
import { inQuotes, parseQuery, typedValue, writeValue, type SearchField } from './query';

export interface Suggestion {
  type: 'field' | 'value' | 'unset';
  /** A field's name, or a value; '' for "not set". */
  text: string;
  /** What the field holds. */
  hint?: string;
  /** How many objects have the value. */
  count?: number;
  /** What replaces the text between `from` and `to`. */
  insert: string;
}

export interface Suggestions {
  /** The field the values are of; undefined for a list of fields. */
  field?: SearchField;
  from: number;
  to: number;
  options: Suggestion[];
}

/** The values objects hold in a field and how many hold each, and how many hold none. */
export interface ValueCounts {
  counts: Map<string, number>;
  unset: number;
}

// Counted once per field while the data stays the same (the lists and `env` are replaced, never changed), not on every key.
const counted = new WeakMap<Item[], WeakMap<SearchEnv, Map<SearchField, ValueCounts>>>();

export function countValues(field: SearchField, items: Item[], env: SearchEnv): ValueCounts {
  let byEnv = counted.get(items);
  if (!byEnv) counted.set(items, (byEnv = new WeakMap()));
  let byField = byEnv.get(env);
  if (!byField) byEnv.set(env, (byField = new Map<SearchField, ValueCounts>()));
  let counts = byField.get(field);
  if (!counts) byField.set(field, (counts = count(field, items, env)));
  return counts;
}

function count(field: SearchField, items: Item[], env: SearchEnv): ValueCounts {
  const counts = new Map<string, number>();
  let unset = 0;
  for (const item of items) {
    const { values, offered, missing } = fieldValues(field, item, env);
    if (values.length === 0 && missing === undefined) unset++;
    // A masked secret is not a value to search for.
    for (const value of new Set(offered ?? values)) if (value !== '' && !value.includes(MASK)) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return { counts, unset };
}

/** Options listed at most: past these, typing more narrows them. */
const MAX_OPTIONS = 50;

const collator = new Intl.Collator(undefined, { numeric: true });

/** The values holding what is typed, those starting with it first. */
function valueOptions({ counts, unset }: ValueCounts, typed: string, listed: ReadonlySet<string>, end: string): Suggestion[] {
  const wanted = typed.toLowerCase();
  const starts = (value: string) => value.toLowerCase().startsWith(wanted);
  const options = [...counts]
    .filter(([value]) => value.toLowerCase().includes(wanted) && !listed.has(value.toLowerCase()))
    .sort(([a], [b]) => Number(starts(b)) - Number(starts(a)) || collator.compare(a, b))
    .slice(0, MAX_OPTIONS)
    .map(([value, count]): Suggestion => ({ type: 'value', text: value, count, insert: writeValue(value) + end }));
  if (wanted === '' && unset > 0 && !listed.has('')) options.push({ type: 'unset', text: '', count: unset, insert: writeValue('') + end });
  // The one value there is, already typed in full: nothing to suggest.
  return options.length === 1 && options[0]?.type === 'value' && options[0].text.toLowerCase() === wanted ? [] : options;
}

const fieldOptions = (fields: readonly SearchField[], before: string): Suggestion[] =>
  fields.map((field) => ({ type: 'field', text: field.id, hint: field.hint, insert: `${before}${field.id}=` }));

/**
 * The suggestions for `text` with the caret at `caret`; undefined when there are none. `asked`: the
 * user asked for them, so with nothing to complete there, every field is offered after what is typed.
 */
export function suggest(text: string, caret: number, fields: readonly SearchField[], valuesOf: (field: SearchField) => ValueCounts, asked = false): Suggestions | undefined {
  const query = parseQuery(text, fields);
  const atCaret = (part: { from: number; to: number }) => part.from <= caret && caret <= part.to;
  const condition = query.conditions.find(atCaret);
  const phrase = query.phrases.find(atCaret);
  const part = condition ?? phrase;
  const open = (condition?.values ?? (phrase ? [phrase] : [])).find((v) => v.open);
  let end: number;
  // No field starts inside a phrase.
  if (part) {
    // A quote still open takes in all the text after it, other conditions too: only the word (or value) at the caret is meant.
    end = open && open.from <= caret ? caret + ((phrase ? /^\S*/ : /^[^\s,]*/).exec(text.slice(caret))?.[0].length ?? 0) : part.to;
    if (condition && caret >= condition.valuesFrom) {
      const at = condition.values.find(atCaret);
      const from = at ? at.from : caret;
      // After a space in an open quote, the caret is before the next word, not in it.
      const to = !at || (at.open && /\s$/.test(text.slice(0, caret))) ? caret : Math.min(at.to, end);
      const listed = new Set(condition.values.filter((v) => v !== at).map((v) => v.text.toLowerCase()));
      const options = valueOptions(valuesOf(condition.field), typedValue(text.slice(from, caret)), listed, /^[\s,]/.test(text.slice(to)) ? '' : ' ');
      if (options.length > 0) return { field: condition.field, from, to, options };
    }
  } else {
    const from = caret - (/\S*$/.exec(text.slice(0, caret))?.[0].length ?? 0);
    end = caret + (/^\S*/.exec(text.slice(caret))?.[0].length ?? 0);
    const typed = /^(-?)([a-z-]*)$/i.exec(text.slice(from, caret));
    // At the start of a word there is nothing to complete: the word is not the start of a field.
    if (typed && (typed[0] !== '' || (asked && caret === end))) {
      const started = (word: string) => fields.filter((f) => f.id.startsWith(word.toLowerCase()));
      const options = fieldOptions(started(typed[2] ?? ''), typed[1] ?? '');
      // The rest of the word goes too when it is the field's; any other text after the caret stays.
      const whole = text.slice(from + (typed[1]?.length ?? 0), end);
      if (options.length > 0) return { from, to: started(whole).length > 0 ? end : caret, options };
    }
  }
  if (!asked || fields.length === 0) return undefined;
  // After a quote still open a field would be part of its text: it is closed first, or goes when nothing follows it.
  if (open) {
    const typed = typedValue(text.slice(open.from, end));
    // A phrase keeps its quotes: without them it could read as a condition.
    const closed = phrase ? typed && inQuotes(typed) : writeValue(typed);
    return { from: open.from, to: end, options: fieldOptions(fields, closed && `${closed} `) };
  }
  return { from: end, to: end, options: fieldOptions(fields, end > 0 ? ' ' : '') };
}
