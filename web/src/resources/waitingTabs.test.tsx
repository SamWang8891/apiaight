// What an editor's tabs say while the lists they look something up in are not there: nothing definite
// (that an object is not found, or that there is none); and once those reads failed, nothing that reads
// as if they were still on their way. On the lists as the page reads them (useCtx), over every tab of
// every kind that looks something up, so a new tab is held to it too.
import { waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Kind, Obj } from '../api/types';
import { t } from '../i18n';
import { json, type FakeAdminOptions } from '../test/fakeAdmin';
import { live, renderTab } from '../test/tab';
import { registry, type TabProps } from './registry';

beforeAll(async () => {
  await Promise.all([
    import('./routes/bodies'),
    import('./stream_routes/bodies'),
    import('./services/bodies'),
    import('./consumers/bodies'),
    import('./consumer_groups/bodies'),
    import('./ssls/bodies'),
    import('./protos/bodies'),
    import('../upstream/SectionTab'),
    import('../upstream/UpstreamForm'),
  ]);
});

const LISTS = ['routes', 'stream_routes', 'services', 'upstreams', 'ssls', 'plugin_configs', 'consumer_groups', 'consumers', 'global_rules'];
const every = (reply: NonNullable<FakeAdminOptions['replies']>[string]) => Object.fromEntries(LISTS.map((path) => [path, reply]));

/** An object that takes everything it can from others, and what its tabs would be wrong to say meanwhile. */
const OBJECTS: [what: string, kind: Kind, draft: Obj, claims: string[]][] = [
  ['a route in a service', 'routes', { id: 'r1', uri: '/', service_id: 's1', plugin_config_id: 'p1' }, [t('rt.match.anyHost'), t('rt.up.resolvesNone')]],
  ['a route with an upstream', 'routes', { id: 'r1', uri: '/', host: 'a.test', upstream_id: 'u1' }, [t('rt.up.resolvesNone')]],
  ['a stream route in a service', 'stream_routes', { id: 'sr1', server_port: 9100, service_id: 's1' }, [t('rt.up.resolvesNone')]],
  ['a stream route under another', 'stream_routes', { id: 'sr1', upstream_id: 'u1', protocol: { name: 'redis', superior_id: 'sr2' } }, [t('rt.up.resolvesNone')]],
  ['a service', 'services', { id: 's1', name: 'web', upstream_id: 'u1' }, [t('svc.up.resolvesNone'), t('svc.overview.noRoutes'), t('svc.routes.noRoutes'), t('svc.routes.noStreamRoutes')]],
  ['an upstream', 'upstreams', { id: 'u1', type: 'roundrobin', nodes: { '10.0.0.1:80': 1 }, tls: { client_cert_id: 'c1' } }, []],
  ['a plugin config', 'plugin_configs', { id: 'p1', plugins: {} }, [t('pc.usedBy.none')]],
  ['a consumer group', 'consumer_groups', { id: 'g1', plugins: {} }, [t('cg.members.none')]],
  ['a consumer in a group', 'consumers', { username: 'jo', group_id: 'g1' }, []],
];

/** What of `texts` each tab says, by tab; its table's loading rows count as saying "loading". */
function said(container: HTMLElement, texts: (string | RegExp)[]): Record<string, string[]> {
  return Object.fromEntries(
    [...container.querySelectorAll<HTMLElement>('[data-tab]')].flatMap((tab) => {
      const own = [...tab.querySelectorAll('*')].flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? ''));
      const found = own.filter((text) => texts.some((s) => (typeof s === 'string' ? text === s : s.test(text))));
      if (texts.includes(LOADING) && tab.querySelector('.tbl-skeleton')) found.push('(loading rows)');
      return found.length > 0 ? [[tab.dataset.tab ?? '', found]] : [];
    }),
  );
}
const LOADING = /loading/i;
const GONE = /not found|missing|no upstream has/i;

function renderAll(kind: Kind, draft: Obj, locked: boolean, reply: NonNullable<FakeAdminOptions['replies']>[string]) {
  const All = live((p: TabProps) => (
    <>
      {registry[kind].tabs.map((tab) => (
        <div key={tab.id} data-tab={tab.id}>
          {tab.render(p)}
        </div>
      ))}
    </>
  ));
  return renderTab(kind, All, draft, () => [], { locked, original: { id: String(draft.id ?? draft.username), value: draft }, admin: { counts: {}, replies: every(reply) } });
}

describe.each([['locked', true], ['editing', false]] as const)('%s', (_mode, locked) => {
  it.each(OBJECTS)('%s: once the lists could not be read, no tab is loading for ever, or calls an object gone or unused', async (_what, kind, draft, claims) => {
    const { container } = renderAll(kind, draft, locked, () => json(500, { error_msg: 'etcd down' }));
    await waitFor(() => expect(said(container, [LOADING])).toEqual({}));
    expect(said(container, [GONE, ...claims])).toEqual({});
  });

  it.each(OBJECTS)('%s: while the lists load, no tab calls an object gone or unused', async (_what, kind, draft, claims) => {
    const { container } = renderAll(kind, draft, locked, () => new Promise(() => {}));
    await waitFor(() => expect(container.textContent).not.toContain(t('pl.loading')));
    expect(said(container, [GONE, ...claims])).toEqual({});
  });
});
