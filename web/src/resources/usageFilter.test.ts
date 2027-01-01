import { describe, expect, it } from 'vitest';
import type { Kind } from '../api/types';
import { narrow } from '../table/filter';
import { parseQuery } from '../table/query';
import { ctxOf, itemOf } from '../test/ctx';
import type { Ctx, CtxList } from './ctx';
import { registry } from './registry';

// Each list with a Usage chip, and one of the lists that would tell.
const LISTS: [Kind, CtxList, Kind][] = [
  ['services', 'streamRoutes', 'stream_routes'],
  ['upstreams', 'consumerGroups', 'consumer_groups'],
  ['plugin_configs', 'routes', 'routes'],
  ['ssls', 'services', 'services'],
];

describe.each(LISTS)('the Usage filter of %s', (kind, list, listKind) => {
  const items = [itemOf('a'), itemOf('b')];
  const filter = registry[kind].filters?.find((f) => f.id === 'unused');
  if (!filter) throw new Error(`no Usage filter on ${kind}`);
  const narrowed = (selected: string, ctx: Ctx) => narrow(items, parseQuery('', []), [filter], { unused: [selected] }, { ctx });
  const offered = (ctx: Ctx) => filter.options(items, ctx).map((o) => o.value);

  it('can decide on no row while a list that would tell loads, and says so', () => {
    const ctx = ctxOf({ loaded: { [list]: false } });
    for (const value of offered(ctx)) expect(narrowed(value, ctx), value).toEqual({ items: [], undecided: { count: 2, loading: true, plugins: false, failed: [] } });
    expect(offered(ctx)).toEqual(['unused', 'used']);
  });

  it('names one that could not be read, and then offers "Unknown"', () => {
    const ctx = ctxOf({ loaded: { [list]: false }, failed: { [list]: true } });
    for (const value of ['unused', 'used']) expect(narrowed(value, ctx), value).toEqual({ items: [], undecided: { count: 2, loading: false, plugins: false, failed: [listKind] } });
    expect(offered(ctx)).toEqual(['unused', 'used', 'unknown']);
    expect(narrowed('unknown', ctx)).toEqual({ items, undecided: { count: 0, loading: false, plugins: false, failed: [] } });
  });

  it('with the lists in, finds what nothing uses', () => {
    expect(narrowed('unused', ctxOf())).toEqual({ items, undecided: { count: 0, loading: false, plugins: false, failed: [] } });
    expect(narrowed('used', ctxOf()).items).toEqual([]);
    expect(offered(ctxOf())).toEqual(['unused', 'used']);
  });
});
