// What the lists' cells say while a list they look something up in is not there (still loading, or its
// read failed): never that it is missing, or that there is none. Over every column of every kind, so a
// new column that looks something up is held to it too.
import { within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Item, Kind, Obj } from '../api/types';
import { t } from '../i18n';
import { ctxOf, itemOf } from '../test/ctx';
import { renderWithProviders } from '../test/providers';
import type { Ctx, CtxList } from './ctx';
import { registry } from './registry';

/** One object or more per kind, using each other wherever they can. */
const ITEMS: Partial<Record<Kind, Item[]>> = {
  routes: [
    itemOf('by-id', { uri: '/a', host: 'a.test', upstream_id: 'u1', service_id: 's1', plugin_config_id: 'p1' }),
    itemOf('by-service', { uri: '/b', service_id: 's1' }),
    itemOf('by-inline-service', { uri: '/c', host: 'a.test', service_id: 's2' }),
  ],
  stream_routes: [itemOf('by-id', { server_port: 1, upstream_id: 'u1' }), itemOf('by-service', { server_port: 2, service_id: 's1' })],
  services: [
    itemOf('s1', { name: 'web', hosts: ['a.test'], upstream_id: 'u1', plugins: { gzip: {} }, enable_websocket: true }),
    itemOf('s2', { name: 'inline', upstream: { nodes: { '10.0.0.9:80': 1 } } }),
  ],
  upstreams: [itemOf('u1', { name: 'pool', nodes: { '10.0.0.1:80': 1 }, tls: { client_cert_id: 'client' } })],
  ssls: [itemOf('server', { snis: ['a.test'], validity_end: 2_000_000_000 }), itemOf('client', { type: 'client', validity_end: 2_000_000_000 })],
  plugin_configs: [itemOf('p1', { name: 'shared', plugins: { cors: {} } })],
  consumer_groups: [itemOf('g1', { name: 'partners', plugins: { 'grpc-transcode': { proto_id: 'pb' } } })],
  consumers: [itemOf('jo', { username: 'jo', group_id: 'g1' })],
  protos: [itemOf('pb', { content: 'syntax = "proto3";' })],
};
const of = (kind: Kind): Item[] => ITEMS[kind] ?? [];
const LISTS: Partial<Record<CtxList, Kind>> = {
  routes: 'routes',
  streamRoutes: 'stream_routes',
  services: 'services',
  upstreams: 'upstreams',
  ssls: 'ssls',
  pluginConfigs: 'plugin_configs',
  consumerGroups: 'consumer_groups',
  consumers: 'consumers',
};
const FULL = Object.fromEntries(Object.entries(LISTS).map(([list, kind]) => [list, of(kind)])) as Partial<Ctx>;

/**
 * Columns left out: a consumer's credentials are a request of the cell's own (CredentialCount), and the
 * plugins a route takes from its service and plugin config.
 */
const SKIPPED = new Set(['consumers.credentials', 'routes.plugins', 'stream_routes.plugins']);

/** Answers that say for certain that there is none of something, or that it is gone. */
const NONE = [t('ui.empty'), t('cell.unused'), t('cell.anyHost'), t('ssl.usedBy.noHost'), t('ui.no'), '0'];

/** Every cell of the item's row, by column, and what the column sorts it by. */
function row(kind: Kind, item: Item, ctx: Ctx): Record<string, { text: string; red: boolean; sort: unknown }> {
  const columns = registry[kind].columns.filter((c) => c.cell && !SKIPPED.has(`${kind}.${c.id}`));
  const view = renderWithProviders(
    <>
      {columns.map((c) => (
        <div key={c.id} data-testid={c.id}>
          {c.cell?.(item, ctx)}
        </div>
      ))}
    </>,
    { counts: {} },
  );
  const out = Object.fromEntries(
    columns.map((c) => {
      const el = within(view.container).getByTestId(c.id);
      return [c.id, { text: el.textContent ?? '', red: el.querySelector('.ui-badge--danger') !== null, sort: c.accessor(item, ctx) }];
    }),
  );
  view.unmount();
  return out;
}

const cases = (Object.keys(ITEMS) as Kind[]).flatMap((kind) => of(kind).map((item): [string, Kind, Item] => [`${kind} ${item.id}`, kind, item]));

describe('a cell whose list is not there', () => {
  it.each(cases)('%s: says so, or only what it knows', (_name, kind, item) => {
    const full = row(kind, item, ctxOf(FULL));
    const wrong: Obj = {};
    for (const list of Object.keys(LISTS) as CtxList[]) {
      // A kind's own list is there as soon as its rows are: the page shows the same one.
      if (LISTS[list] === kind) continue;
      for (const state of ['loading', 'failed'] as const) {
        const ctx = ctxOf({ ...FULL, [list]: [], loaded: { [list]: false }, failed: { [list]: state === 'failed' } });
        for (const [column, { text, red, sort }] of Object.entries(row(kind, item, ctx))) {
          const before = full[column];
          if (text === before?.text) continue;
          const definite = red || NONE.includes(text) || (state === 'failed' && text.includes(t('picker.loading'))) || /^missing /.test(String(sort));
          if (definite) wrong[`${column}, ${list} ${state}`] = text;
        }
      }
    }
    expect(wrong).toEqual({});
  });
});
