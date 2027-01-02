import { describe, expect, it } from 'vitest';
import type { Item } from '../api/types';
import { ctxOf, itemOf } from '../test/ctx';
import { applyFilters, matchesQuery, narrow, readSelection, writeSelection, type FilterDef } from './filter';
import { parseQuery } from './query';

/** The words of a search, as the list reads them. */
const wordsOf = (query: string): string[] => parseQuery(query, []).words;

describe('matchesQuery', () => {
  const both = itemOf('r1', { host: 'api.example.org', plugins: { 'proxy-rewrite': { host: 'nginx.internal' } } });
  const exampleOnly = itemOf('r2', { host: 'www.example.org' });
  const nginxOnly = itemOf('r3', { name: 'NGINX status' });

  it('needs every space-separated term to match somewhere, ignoring case', () => {
    const items = [both, exampleOnly, nginxOnly];
    expect(items.filter((item) => matchesQuery(item, wordsOf('example nginx'))).map((i) => i.id)).toEqual(['r1']);
    expect(items.filter((item) => matchesQuery(item, wordsOf('  EXAMPLE   '))).map((i) => i.id)).toEqual(['r1', 'r2']);
    expect(items.filter((item) => matchesQuery(item, wordsOf('nginx'))).map((i) => i.id)).toEqual(['r1', 'r3']);
  });

  it('matches everything for an empty query', () => {
    expect(matchesQuery(exampleOnly, wordsOf(''))).toBe(true);
    expect(matchesQuery(exampleOnly, wordsOf('   '))).toBe(true);
  });

  it('never searches the text of a private key, wherever it is stored (an SSL cert that also holds its key)', () => {
    const body = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg59GD85BzOUzXl7Hu';
    const ssl = itemOf('s1', { cert: `-----BEGIN CERTIFICATE-----\nCERTBODY\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n` });
    expect(matchesQuery(ssl, wordsOf(body.slice(0, 20)))).toBe(false);
    expect(matchesQuery(ssl, wordsOf('certbody'))).toBe(true);
  });

  it('searches the id too, even when the value does not repeat it', () => {
    const consumer: Item = { id: 'jo-ellen', value: { plugins: {} } };
    expect(matchesQuery(consumer, wordsOf('ellen'))).toBe(true);
  });

  it('searches keys and nested values (JSON text)', () => {
    expect(matchesQuery(both, wordsOf('proxy-rewrite'))).toBe(true);
    expect(matchesQuery(both, wordsOf('nginx.internal'))).toBe(true);
  });

  it('finds what JSON text writes with a backslash as it is stored: a regular expression, a quote, a path', () => {
    const route = itemOf('r1', { vars: [['uri', '~~', '^/user/(\\d+)/[\\w-]+$']], desc: 'the "old" shop\\backend' });
    for (const word of ['^/user/(\\d+)/[\\w-]+$', '\\D+', '"old"', 'shop\\backend']) expect(matchesQuery(route, wordsOf(word)), word).toBe(true);
    expect(matchesQuery(route, wordsOf('shop\\front'))).toBe(false);
    // As JSON writes it, too: copied from View JSON.
    for (const word of ['(\\\\d+)', '\\"old\\"', '"desc":"the']) expect(matchesQuery(route, wordsOf(word)), word).toBe(true);
  });

  it('finds a quoted phrase as it is, not its words wherever they are (EXPLORE-29)', () => {
    const named = ['bulk route 12', 'a BULK ROUTE 1', 'route 1 bulk', 'bulk  route 1'].map((name, i) => itemOf(`r${i}`, { name }));
    expect(named.filter((item) => matchesQuery(item, wordsOf('"bulk route 1"'))).map((i) => i.id)).toEqual(['r0', 'r1']);
    expect(named.filter((item) => matchesQuery(item, wordsOf('bulk route 1')))).toHaveLength(4);
    expect(matchesQuery(itemOf('r', { desc: 'the "old shop" one' }), wordsOf('"the \\"old shop\\""'))).toBe(true);
  });

  it('finds one word in quotes as it is, wherever it stands (LISTS-3)', () => {
    const items = [itemOf('r1', { name: 'billing-api', uri: '/v2/orders/*' }), itemOf('r2', { name: 'billing' }), itemOf('r3', { name: 'other' })];
    const found = (query: string) => items.filter((item) => matchesQuery(item, wordsOf(query))).map((i) => i.id);
    expect(found('"billing"')).toEqual(['r1', 'r2']);
    expect(found('"v2/orders"')).toEqual(['r1']);
    // Text joined to a quote is JSON: the whole value.
    expect(found('"name":"billing"')).toEqual(['r2']);
  });

  it('reads a line break as the list shows it, a space: a phrase goes on across it, and it is no letter (LISTS-9)', () => {
    const route = itemOf('r1', { desc: 'Handles billing \r\n\n\tfor EU\nand\tUK', vars: [['uri', '~~', 'a\\nb']] });
    for (const query of ['"billing for"', '"handles billing for eu and"', 'billing for', '"and\tUK"', '"a\\nb"']) expect(matchesQuery(route, wordsOf(query)), query).toBe(true);
    for (const query of ['nfor', 'tfor', 'nand', '"billing  for"']) expect(matchesQuery(route, wordsOf(query)), query).toBe(false);
    // Copied from View JSON, with its quotes or without.
    for (const query of [JSON.stringify(route.value.desc), 'billing \\r\\n\\n\\tfor', 'EU\\nand\\tUK']) expect(matchesQuery(route, wordsOf(query)), query).toBe(true);
    const code = itemOf('r3', { functions: ['return "a\\n"\nend'] });
    expect(matchesQuery(code, wordsOf('\\"a\\\\n\\"\\nend'))).toBe(true);
    // A space at either end of a name is there to be found.
    expect(matchesQuery(itemOf('r2', { name: ' lead' }), wordsOf('" lead"'))).toBe(true);
  });
});

describe('applyFilters', () => {
  const status: FilterDef = {
    id: 'status',
    label: 'Status',
    options: () => [],
    matches: (item, selected) => selected.includes(item.value.status === 0 ? '0' : '1'),
  };
  const team: FilterDef = {
    id: 'team',
    label: 'Team',
    options: () => [],
    matches: (item, selected) => selected.includes(String((item.value.labels as Record<string, string> | undefined)?.team)),
  };
  const items = [
    itemOf('a', { status: 1, labels: { team: 'web' } }),
    itemOf('b', { status: 0, labels: { team: 'web' } }),
    itemOf('c', { status: 1, labels: { team: 'ops' } }),
    itemOf('d', { status: 1, labels: { team: 'data' } }),
  ];
  const ids = (list: Item[]) => list.map((i) => i.id);

  it('keeps items matching any selected option of a filter, and every filter', () => {
    expect(ids(applyFilters(items, '', [team], { team: ['web', 'ops'] }, ctxOf()))).toEqual(['a', 'b', 'c']);
    expect(ids(applyFilters(items, '', [status, team], { status: ['1'], team: ['web', 'ops'] }, ctxOf()))).toEqual(['a', 'c']);
  });

  it('ignores filters with nothing selected and selections for unknown filters', () => {
    expect(ids(applyFilters(items, '', [status], { status: [], gone: ['x'] }, ctxOf()))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('applies the query as well', () => {
    expect(ids(applyFilters(items, 'web', [status], { status: ['1'] }, ctxOf()))).toEqual(['a']);
  });

  it('leaves out an item a filter can’t decide, and counts it with what is missing, unless something else rules it out', () => {
    const answers: Record<string, ReturnType<FilterDef['matches']>> = { a: true, b: 'loading', c: ['services'], d: false };
    const node: FilterDef = { id: 'node', label: 'Node', options: () => [], matches: (item) => answers[item.id] ?? false };
    const narrowed = (words: string, selection: Record<string, string[]>) => narrow(items, parseQuery(words, []), [status, node], selection, { ctx: ctxOf() });
    expect(narrowed('', { node: ['x'] })).toEqual({ items: [items[0]], undecided: { count: 2, loading: true, plugins: false, failed: ['services'] } });
    expect(narrowed('', { node: ['x'], status: ['1'] }).undecided).toEqual({ count: 1, loading: false, plugins: false, failed: ['services'] });
    expect(narrowed('web', { node: ['x'] }).undecided).toEqual({ count: 1, loading: true, plugins: false, failed: [] });
  });
});

describe('selection in URL search params', () => {
  it('writes f.<id>=a,b and reads it back, values with commas included', () => {
    const params = new URLSearchParams('q=foo&tab=x');
    const next = writeSelection(params, { status: ['1', '0'], label: ['env:a,b', '100%'], empty: [] });
    expect(next.get('f.status')).toBe('1,0');
    expect(next.has('f.empty')).toBe(false);
    expect(next.get('q')).toBe('foo');
    expect(next.get('tab')).toBe('x');
    expect(readSelection(next)).toEqual({ status: ['1', '0'], label: ['env:a,b', '100%'] });
  });

  it('drops f.* params that are no longer selected', () => {
    const next = writeSelection(new URLSearchParams('f.status=1&f.team=web'), { status: ['0'] });
    expect(next.toString()).toBe('f.status=0');
  });
});
