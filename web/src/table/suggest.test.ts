import { describe, expect, it } from 'vitest';
import type { Item } from '../api/types';
import { ctxOf, itemOf } from '../test/ctx';
import type { SearchField } from './query';
import { countValues, suggest } from './suggest';

const texts = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : typeof v === 'string' ? [v] : []);
const field = (id: string): SearchField => ({ id, hint: `the ${id}`, values: (item) => ({ values: texts(item.value[id]) }) });
const FIELDS = [field('host'), field('plugin'), field('plugin-off'), field('name')];
const ITEMS: Item[] = [
  itemOf('1', { host: ['api.test', 'shop.test'], plugin: 'key-auth', name: 'my route' }),
  itemOf('2', { host: ['api.test'], plugin: ['basic-auth', 'cors'] }),
  itemOf('3', { plugin: 'key-auth' }),
];
const env = { ctx: ctxOf() };

/** The suggestions with the caret at `|`: each option's text, and what the text becomes with the first. */
function at(marked: string, asked = false) {
  const caret = marked.indexOf('|');
  const text = marked.replace('|', '');
  const s = suggest(text, caret, FIELDS, (f) => countValues(f, ITEMS, env), asked);
  return s && { of: s.field?.id, options: s.options.map((o) => o.text), first: text.slice(0, s.from) + (s.options[0]?.insert ?? '') + text.slice(s.to) };
}

describe('fields', () => {
  it('offers those the typed word starts, keeping a leading - and the text around it', () => {
    expect(at('pl|')).toEqual({ of: undefined, options: ['plugin', 'plugin-off'], first: 'plugin=' });
    expect(at('/v1 -PLUG| x')).toEqual({ of: undefined, options: ['plugin', 'plugin-off'], first: '/v1 -plugin= x' });
    expect(at('plugin-|')?.options).toEqual(['plugin-off']);
    expect(at('ho|st x')?.first).toBe('host= x');
  });

  it('offers nothing for a word no field starts with, nor in an empty box, until asked', () => {
    for (const text of ['|', 'shop|', 'a |', '10.0|', 'host=a |', 'ho.|']) expect(at(text), text).toBeUndefined();
    const all = ['host', 'plugin', 'plugin-off', 'name'];
    expect(at('|', true)).toEqual({ of: undefined, options: all, first: 'host=' });
    expect(at('shop|', true)).toEqual({ of: undefined, options: all, first: 'shop host=' });
    expect(at('shop |', true)).toEqual({ of: undefined, options: all, first: 'shop host=' });
    expect(at('plugin=cors|', true)).toEqual({ of: undefined, options: all, first: 'plugin=cors host=' });
  });
});

describe('a word the caret is not at the end of', () => {
  it('is kept: at its start the fields go after it, inside it only a field’s own name is replaced', () => {
    expect(at('|orders', true)?.first).toBe('orders host=');
    expect(at('a |orders b', true)?.first).toBe('a orders host= b');
    expect(at('|orders')).toBeUndefined();
    expect(at('ho|orders')?.first).toBe('host=orders');
    expect(at('-|orders')?.first).toBe('-host=orders');
    expect(at('plu|gin')?.first).toBe('plugin=');
  });
});

describe('values', () => {
  it('offers the values in the data with how many hold each, those that start with what is typed first', () => {
    const s = suggest('plugin=', 7, FIELDS, (f) => countValues(f, ITEMS, env));
    expect(s?.options.map((o) => [o.text, o.count])).toEqual([['basic-auth', 1], ['cors', 1], ['key-auth', 2]]);
    expect(at('plugin:a|')).toEqual({ of: 'plugin', options: ['basic-auth', 'key-auth'], first: 'plugin:basic-auth ' });
    expect(at('host=s|')?.options).toEqual(['shop.test', 'api.test']);
  });

  it('offers "not set" when some have none', () => {
    const s = suggest('host=', 5, FIELDS, (f) => countValues(f, ITEMS, env));
    expect(s?.options.at(-1)).toEqual({ type: 'unset', text: '', count: 1, insert: '"" ' });
  });

  it('completes the value the caret is in, leaving out those listed already', () => {
    expect(at('plugin=key-auth,|')?.options).toEqual(['basic-auth', 'cors']);
    expect(at('plugin=c|,key-auth x')).toEqual({ of: 'plugin', options: ['cors', 'basic-auth'], first: 'plugin=cors,key-auth x' });
  });

  it('quotes a value that needs it, also over an open quote', () => {
    expect(at('name=my|')?.first).toBe('name="my route" ');
    expect(at('name="my r|')?.first).toBe('name="my route" ');
  });

  it('is quiet once the value is there in full, and for one not in the data', () => {
    for (const text of ['plugin=cors|', 'plugin=nothing|', 'name="my route"|']) expect(at(text), text).toBeUndefined();
  });

  it('lists 50 at most', () => {
    const many = Array.from({ length: 80 }, (_, i) => itemOf(String(i), { host: `h${i}` }));
    expect(suggest('host=', 5, FIELDS, (f) => countValues(f, many, env))?.options).toHaveLength(50);
  });
});
