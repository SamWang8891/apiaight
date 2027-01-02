import { describe, expect, it } from 'vitest';
import type { Item, Kind, Obj, PluginInfo } from '../api/types';
import { redactObject } from '../plugins/secrets';
import { MASK } from '../schema/secrets';
import { complete, parseQuery } from '../table/query';
import { fieldValues, narrow, type SearchEnv } from '../table/filter';
import { countValues } from '../table/suggest';
import { ctxOf, itemOf } from '../test/ctx';
import { registry } from './registry';
import { searchFields } from './searchFields';

/** The items a search finds in a kind's list (the ids), and how many it can't decide on. */
function find(kind: Kind, items: Item[], text: string, env: Partial<SearchEnv> = {}) {
  const query = parseQuery(text, registry[kind].searchFields);
  if (complete(query).length === 0) throw new Error(`no condition in ${text}`);
  const { items: found, undecided } = narrow(items, query, [], {}, { ctx: ctxOf(), read: (item) => redactObject(item.value, kind, env.plugins, item.id).value, ...env });
  return { ids: found.map((i) => i.id), undecided };
}
const ids = (...args: Parameters<typeof find>) => find(...args).ids;

const off = { _meta: { disable: true } };

const ROUTES = [
  itemOf('r1', { name: 'one', host: 'api.example.com', uri: '/v1/*', methods: ['GET', 'POST'], plugins: { 'key-auth': {}, cors: off }, upstream_id: 'u1', labels: { env: 'prod' }, remote_addr: '10.0.0.0/8' }),
  itemOf('r2', { name: 'two', hosts: ['shop.example.com', '*.example.org'], uris: ['/a', '/b'], service_id: 's1', status: 0 }),
  itemOf('r3', { name: 'three routes', desc: 'Old shop', uri: '/*', plugins: { gzip: off }, service_id: 's1', plugin_config_id: 'pc1', upstream: { nodes: [{ host: '10.0.2.10', port: 8080, weight: 1 }] } }),
  itemOf('r4', { uri: '/s', script: 'return', plugins: { 'ip-restriction': {} }, upstream: { discovery_type: 'consul', service_name: 'billing', type: 'roundrobin' } }),
];
const CTX = ctxOf({
  routes: ROUTES,
  services: [itemOf('s1', { name: 'web', hosts: ['www.example.com'], plugins: { gzip: {}, 'limit-count': {} }, upstream_id: 'u1' })],
  upstreams: [itemOf('u1', { name: 'pool', nodes: { '10.0.1.1:80': 1, '10.0.1.2:80': 1 } })],
  pluginConfigs: [itemOf('pc1', { name: 'headers', plugins: { 'limit-count': off, 'response-rewrite': {} } })],
});
const routes = (text: string, ctx = CTX) => find('routes', ROUTES, text, { ctx });

describe('routes', () => {
  it.each([
    ['host=api.example.com', ['r1']],
    ['host:example', ['r1', 'r2', 'r3']],
    ['host=www.example.com', ['r3']],
    ['host=*.example.org', ['r2']],
    ['host=foo.example.org', []],
    ['host=""', ['r4']],
    ['uri:/v1', ['r1']],
    ['uri=/a,/s', ['r2', 'r4']],
    ['method=get', ['r1']],
    ['method=ANY', ['r2', 'r3', 'r4']],
    ['status=disabled', ['r2']],
    ['name="three routes"', ['r3']],
    ['name=""', ['r4']],
    ['desc:shop', ['r3']],
    ['id=r2,r3', ['r2', 'r3']],
    ['label=env:prod', ['r1']],
    ['label:env', ['r1']],
    ['addr:10.0', ['r1']],
    ['service=web', ['r2', 'r3']],
    ['service=s1', ['r2', 'r3']],
    ['service=""', ['r1', 'r4']],
    ['plugin-config=headers', ['r3']],
    ['upstream=pool', ['r1', 'r2']],
    ['upstream=u1', ['r1', 'r2']],
    ['upstream=inline', ['r3', 'r4']],
    ['node=10.0.1.2:80', ['r1', 'r2']],
    ['node:10.0.2', ['r3']],
    ['node=consul:billing', ['r4']],
    ['host:example -service=web', ['r1']],
  ])('%s', (text, expected) => {
    expect(routes(text)).toEqual({ ids: expected, undecided: { count: 0, loading: false, plugins: false, failed: [] } });
  });

  it('upstream: an inline one taken from the service is not the route’s own; the service finds it, as the column names it', () => {
    const ctx = ctxOf({ services: [itemOf('s1', { name: 'web', upstream: { nodes: { 'a.test:80': 1 } } })] });
    const own = { nodes: { 'b.test:80': 1 } };
    for (const kind of ['routes', 'stream_routes'] as const) {
      const items = [itemOf('own', { upstream: own }), itemOf('inherits', { service_id: 's1' }), itemOf('both', { service_id: 's1', upstream: own }), itemOf('none')];
      const found = (text: string) => ids(kind, items, text, { ctx });
      expect(found('upstream=inline'), kind).toEqual(['own', 'both']);
      expect(found('upstream=web'), kind).toEqual(['inherits']);
      expect(found('upstream=s1'), kind).toEqual(['inherits']);
      expect(found('upstream=""'), kind).toEqual(['none']);
      expect(found('node=a.test:80'), kind).toEqual(['inherits']);
    }
  });

  it.each(['routes', 'stream_routes', 'services'] as const)('%s: health, of the upstream of its own that is used; not of an upstream object or the service’s', (kind) => {
    const WHOLE = { healthy: {}, unhealthy: {} };
    const dead = { nodes: {}, checks: { active: {} } };
    const ctx = ctxOf({ services: [itemOf('s1', { upstream: dead })], upstreams: [itemOf('u1', dead)] });
    const items = [
      itemOf('dead', { upstream: dead }),
      itemOf('whole', { upstream: { nodes: {}, checks: { active: WHOLE } } }),
      itemOf('both', { upstream: { nodes: {}, checks: { active: WHOLE, passive: WHOLE } } }),
      itemOf('unchecked', { upstream: { nodes: {} } }),
      itemOf('points', { upstream_id: 'u1' }),
      itemOf('ignored', { upstream_id: 'u1', upstream: dead }),
      ...(kind === 'services' ? [] : [itemOf('inherits', { service_id: 's1' })]),
    ];
    const found = (text: string, env = ctx) => find(kind, items, text, { ctx: env });
    for (const [text, expected] of [
      ['health=incomplete', ['dead']],
      ['health=active', ['whole']],
      ['health=both', ['both']],
      ['health=off', ['unchecked']],
    ] as const) expect(found(text).ids, text).toEqual(expected);
    // What decides is the object's own: no list has to be there, but for a service with both, whose stream routes may use the inline one.
    const none = ctxOf({ loaded: { services: false, upstreams: false } });
    expect(found('health=incomplete', none)).toMatchObject({ ids: ['dead'], undecided: { count: kind === 'services' ? 1 : 0 } });
  });

  describe('health of a service whose stream routes use its inline upstream', () => {
    const WHOLE = { healthy: {}, unhealthy: {} };
    const service = (checks: Obj, more: Obj = {}) => [itemOf('s1', { upstream: { nodes: {}, checks }, ...more })];
    const streamRoutes = [itemOf('sr', { service_id: 's1' })];
    const routes = [itemOf('r', { service_id: 's1' })];
    const states = (items: Item[], lists: Parameters<typeof ctxOf>[0]) => {
      const ctx = ctxOf({ upstreams: [itemOf('u1', { nodes: {} })], services: items, ...lists });
      return ['active', 'both', 'incomplete', 'off'].filter((state) => ids('services', items, `health=${state}`, { ctx }).length > 0);
    };

    // Counted live: with both, 200 of 200 connections reached the inline one's node, and its bare checks sent no probe.
    it('beside an upstream_id, which its routes take: as its stream routes use it, and not at all without one', () => {
      const both = service({ active: {} }, { upstream_id: 'u1' });
      expect(states(both, { streamRoutes, routes })).toEqual(['incomplete']);
      expect(states(both, { routes })).toEqual([]);
      expect(states(service({ active: WHOLE, passive: {} }, { upstream_id: 'u1' }), { streamRoutes, routes })).toEqual(['both']);
    });

    it('bare passive checks count where only stream routes use it', () => {
      const bare = service({ active: WHOLE, passive: {} });
      expect(states(bare, { streamRoutes })).toEqual(['both']);
      expect(states(bare, { streamRoutes, routes })).toEqual(['incomplete']);
      expect(states(bare, {})).toEqual(['incomplete']);
    });

    it('undecided only where who uses it matters, while that is not known', () => {
      const undecided = (items: Item[], failed: boolean) => find('services', items, 'health=incomplete', { ctx: ctxOf({ loaded: { streamRoutes: false }, failed: { streamRoutes: failed } }) });
      expect(undecided(service({ active: {} }), false)).toMatchObject({ ids: ['s1'], undecided: { count: 0 } });
      expect(undecided(service({ active: WHOLE, passive: {} }), false)).toMatchObject({ ids: [], undecided: { count: 1, loading: true } });
      expect(undecided(service({ active: {} }, { upstream_id: 'u1' }), true)).toMatchObject({ ids: [], undecided: { count: 1, failed: ['stream_routes'] } });
    });
  });

  it('health of a stream route: its passive checks count failed connections whatever is stored in them', () => {
    const upstream = { nodes: {}, checks: { active: { healthy: {}, unhealthy: {} }, passive: {} } };
    expect(ids('stream_routes', [itemOf('a', { upstream })], 'health=both')).toEqual(['a']);
    expect(ids('routes', [itemOf('a', { upstream })], 'health=incomplete')).toEqual(['a']);
  });

  it('plugin: what runs, inherited ones included, in the order APISIX lays them; plugin-off: what is set and does not run', () => {
    expect(routes('plugin=key-auth').ids).toEqual(['r1']);
    expect(routes('-plugin=key-auth').ids).toEqual(['r2', 'r3', 'r4']);
    // cors is off on r1; gzip runs on r2 from its service and is off on r3, whose own entry wins.
    expect(routes('plugin=cors').ids).toEqual([]);
    expect(routes('plugin-off=cors').ids).toEqual(['r1']);
    expect(routes('plugin=gzip').ids).toEqual(['r2']);
    expect(routes('plugin-off=gzip').ids).toEqual(['r3']);
    // The plugin config's entry (off) wins over the service's.
    expect(routes('plugin=limit-count').ids).toEqual(['r2']);
    expect(routes('plugin-off=limit-count').ids).toEqual(['r3']);
    // A script runs instead of every plugin.
    expect(routes('plugin=ip-restriction').ids).toEqual([]);
    expect(routes('plugin-off=ip-restriction').ids).toEqual(['r4']);
    expect(routes('plugin=""').ids).toEqual(['r4']);
    expect(routes('plugin=gzip plugin=limit-count').ids).toEqual(['r2']);
  });

  it('a service that stores a script runs none of its plugins for its HTTP routes, as its chips say', () => {
    const items = [itemOf('plain', { plugins: { 'limit-count': {} } }), itemOf('scripted', { script: 'local _M = {} return _M', plugins: { 'limit-count': {} } })];
    expect(ids('services', items, 'plugin=limit-count')).toEqual(['plain']);
    expect(ids('services', items, 'plugin-off=limit-count')).toEqual(['scripted']);
  });

  it('a plugin that runs for the whole instance runs whatever the route’s entry says ("no effect" on its chip)', () => {
    const items = [itemOf('x', { plugins: { 'node-status': off } })];
    expect(ids('routes', items, 'plugin=node-status')).toEqual(['x']);
    expect(ids('routes', items, 'plugin-off=node-status')).toEqual([]);
  });

  it('while the services load, or once they failed, what comes from one is in neither a condition nor its negation', () => {
    for (const [state, undecided] of [
      [{ loaded: { services: false } }, { count: 2, loading: true, plugins: false, failed: [] }],
      [{ loaded: { services: false }, failed: { services: true } }, { count: 2, loading: false, plugins: false, failed: ['services'] }],
    ] as const) {
      const ctx = ctxOf({ routes: ROUTES, upstreams: CTX.upstreams, pluginConfigs: CTX.pluginConfigs, ...state });
      expect(routes('plugin=key-auth', ctx)).toEqual({ ids: ['r1'], undecided });
      expect(routes('-plugin=key-auth', ctx)).toEqual({ ids: ['r4'], undecided });
      // r2 has hosts and r3 an upstream of its own: each decided without the service.
      expect(routes('host=nowhere', ctx)).toEqual({ ids: [], undecided: { ...undecided, count: 1 } });
      expect(routes('node:10.0.2', ctx)).toEqual({ ids: ['r3'], undecided: { ...undecided, count: 1 } });
      expect(routes('service=s1', ctx).ids).toEqual(['r2', 'r3']);
      expect(routes('service=web', ctx)).toEqual({ ids: [], undecided });
    }
  });

  it('a row something else rules out is not counted as undecided', () => {
    const ctx = ctxOf({ routes: ROUTES, loaded: { services: false } });
    expect(routes('plugin=key-auth name=two', ctx).undecided.count).toBe(1);
    expect(routes('plugin=key-auth name=one', ctx)).toMatchObject({ ids: ['r1'], undecided: { count: 0 } });
  });

  it('while the plugin configs load, the route’s own plugins are known and no other', () => {
    const ctx = ctxOf({ routes: ROUTES, services: CTX.services, upstreams: CTX.upstreams, loaded: { pluginConfigs: false } });
    expect(routes('plugin-off=gzip', ctx).ids).toEqual(['r3']);
    expect(routes('plugin=limit-count', ctx)).toMatchObject({ ids: ['r2'], undecided: { count: 1, loading: true } });
  });

  it('a reference to nothing is known to give nothing', () => {
    const dangling = [itemOf('x', { upstream_id: 'gone', plugin_config_id: 'gone' })];
    expect(find('routes', dangling, '-plugin=a')).toMatchObject({ ids: ['x'], undecided: { count: 0 } });
    expect(ids('routes', dangling, 'plugin-config=gone upstream=gone node=""')).toEqual(['x']);
  });

  // LISTS-7. APISIX never gets to an upstream then, and the Upstream column names the missing service in its place.
  it('a service that is missing: not found by an upstream of the route’s own', () => {
    const items = [itemOf('inline', { service_id: 'gone', upstream: { nodes: { 'a.test:80': 1 } } }), itemOf('ref', { service_id: 'gone', upstream_id: 'u1' })];
    for (const text of ['upstream=inline', 'node=a.test:80', 'upstream=pool', 'node=10.0.1.1:80']) expect(ids('routes', items, text, { ctx: CTX }), text).toEqual([]);
    expect(find('routes', items, 'service=gone upstream="" node=""', { ctx: CTX })).toMatchObject({ ids: ['inline', 'ref'], undecided: { count: 0 } });
    // A stream route with an upstream_id of its own never asks for its service.
    expect(ids('stream_routes', items, 'upstream=pool', { ctx: CTX })).toEqual(['ref']);
    expect(ids('stream_routes', items, 'upstream=""', { ctx: CTX })).toEqual(['inline']);
    // While the services load it may well be there: then its own upstream is what it goes to.
    expect(ids('routes', items, 'node=a.test:80', { ctx: ctxOf({ loaded: { services: false } }) })).toEqual(['inline']);
  });
});

describe('stream routes', () => {
  const items = [
    itemOf('a', { server_port: 9100, server_addr: '127.0.0.1', sni: 'db.test', plugins: { 'limit-conn': {} }, service_id: 's' }),
    // With an upstream_id of its own, nothing of its service applies.
    itemOf('b', { remote_addr: '10.1.0.0/16', service_id: 's', upstream_id: 'u' }),
  ];
  const ctx = ctxOf({ services: [itemOf('s', { plugins: { 'ip-restriction': {} }, upstream: { nodes: { 'etcd:2379': 1 } } })], upstreams: [itemOf('u', { nodes: { 'x:1': 1 } })] });
  it.each([
    ['port=9100', ['a']],
    ['addr:127', ['a']],
    ['addr=10.1.0.0/16', ['b']],
    ['sni=db.test', ['a']],
    ['plugin=limit-conn', ['a']],
    ['plugin=ip-restriction', ['a']],
    ['node=etcd:2379', ['a']],
    ['node=x:1', ['b']],
    ['service=s', ['a', 'b']],
  ])('%s', (text, expected) => expect(ids('stream_routes', items, text, { ctx })).toEqual(expected));

  // LISTS-8. By reading (stream/xrpc/sdk.lua, stream/router/ip_port.lua): xRPC takes the inline upstream first, never merges
  // a service into such a route, and runs only the plugins of the route above it.
  describe('one below another (xRPC)', () => {
    const below = { protocol: { name: 'custom', superior_id: 'a' }, service_id: 's', plugins: { 'limit-conn': {} } };
    const subordinates = [itemOf('both', { ...below, upstream: { nodes: { 'own:1': 1 } }, upstream_id: 'u' }), itemOf('neither', below)];
    it.each([
      ['upstream=inline', ['both']],
      ['node=own:1', ['both']],
      ['upstream=u', []],
      ['node=x:1', []],
      ['upstream="" node=""', ['neither']],
      ['upstream=s', []],
      ['node=etcd:2379', []],
      ['service=s', ['both', 'neither']],
      ['plugin=limit-conn', []],
      ['plugin-off=limit-conn', ['both', 'neither']],
      ['plugin=ip-restriction', []],
      ['plugin-off=ip-restriction', []],
    ])('%s', (text, expected) => expect(ids('stream_routes', subordinates, text, { ctx })).toEqual(expected));

    it('nothing is undecided while the services load, as it takes nothing from one', () => {
      const loading = ctxOf({ upstreams: ctx.upstreams, loaded: { services: false } });
      for (const text of ['node=x:1', 'plugin=ip-restriction']) expect(find('stream_routes', subordinates, text, { ctx: loading }), text).toMatchObject({ ids: [], undecided: { count: 0 } });
    });
  });
});

describe('the other kinds', () => {
  it('services and what uses them', () => {
    const items = [itemOf('s1', { name: 'web', hosts: ['a.test'], plugins: { gzip: {}, cors: off }, upstream_id: 'u1' }), itemOf('s2', { upstream: { nodes: { 'n:1': 1 } } })];
    const ctx = ctxOf({ routes: [itemOf('r', { service_id: 's1' })], upstreams: CTX.upstreams, services: items });
    for (const [text, expected] of [
      ['host=a.test', ['s1']],
      ['plugin=gzip', ['s1']],
      ['plugin-off=cors', ['s1']],
      ['-plugin=cors', ['s1', 's2']],
      ['upstream=pool', ['s1']],
      ['upstream=inline', ['s2']],
      ['node=n:1', ['s2']],
      ['used=yes', ['s1']],
      ['used=no', ['s2']],
    ] as const) expect(ids('services', items, text, { ctx }), text).toEqual(expected);
    const failed = ctxOf({ loaded: { streamRoutes: false }, failed: { streamRoutes: true } });
    expect(find('services', items, 'used=no', { ctx: failed })).toEqual({ ids: [], undecided: { count: 2, loading: false, plugins: false, failed: ['stream_routes'] } });
  });

  it('upstreams', () => {
    const items = [itemOf('u1', { nodes: { 'a:80': 1 }, checks: { active: { healthy: {}, unhealthy: {} } } }), itemOf('u2', { type: 'chash', scheme: 'grpc', discovery_type: 'dns', service_name: 'x' })];
    for (const [text, expected] of [
      ['node=a:80', ['u1']],
      ['node=dns:x', ['u2']],
      ['type=roundrobin', ['u1']],
      ['type=chash', ['u2']],
      ['scheme=http', ['u1']],
      ['health=active', ['u1']],
      ['health=off', ['u2']],
      ['used=no', ['u1', 'u2']],
    ] as const) expect(ids('upstreams', items, text), text).toEqual(expected);
    // Stored without the parts APISIX probes by (upstream/checkParts.ts).
    expect(ids('upstreams', [...items, itemOf('u3', { checks: { active: {} } })], 'health=incomplete')).toEqual(['u3']);
  });

  it('consumers: an auth plugin stored as off still signs in, as its chip says; a custom one waits for the plugin list', () => {
    const items = [
      itemOf('jo', { username: 'jo', group_id: 'g', plugins: { 'key-auth': { key: 'k', ...off } } }),
      itemOf('al', { username: 'al', plugins: { 'limit-count': off, mine: {} } }),
    ];
    const ctx = ctxOf({ consumerGroups: [itemOf('g', { name: 'partners' })] });
    const plugins = { 'key-auth': { type: 'auth' }, 'limit-count': {}, mine: {} } as unknown as Record<string, PluginInfo>;
    expect(ids('consumers', items, 'name=jo', { ctx })).toEqual(['jo']);
    expect(ids('consumers', items, 'group=partners', { ctx })).toEqual(['jo']);
    expect(ids('consumers', items, 'group=""', { ctx })).toEqual(['al']);
    expect(ids('consumers', items, 'plugin=key-auth', { ctx, plugins })).toEqual(['jo']);
    expect(ids('consumers', items, 'plugin-off=limit-count', { ctx, plugins })).toEqual(['al']);
    expect(ids('consumers', items, 'plugin=mine', { ctx, plugins })).toEqual(['al']);
    expect(find('consumers', items, '-plugin=mine', { ctx })).toEqual({ ids: ['jo'], undecided: { count: 1, loading: false, plugins: true, failed: [] } });
  });

  it('a consumer’s multi-auth is set and does nothing ("no effect" on its chip)', () => {
    const items = [itemOf('jo', { username: 'jo', plugins: { 'multi-auth': {}, 'key-auth': { key: 'k' } } })];
    expect(ids('consumers', items, 'plugin-off=multi-auth')).toEqual(['jo']);
    expect(ids('consumers', items, 'plugin=multi-auth')).toEqual([]);
  });

  it('a consumer group’s auth plugin never runs', () => {
    const items = [itemOf('g', { plugins: { 'key-auth': {}, 'limit-count': {} } })];
    expect(ids('consumer_groups', items, 'plugin=limit-count')).toEqual(['g']);
    expect(ids('consumer_groups', items, 'plugin=key-auth')).toEqual([]);
    expect(ids('consumer_groups', items, 'plugin-off=key-auth')).toEqual(['g']);
  });

  it('SSLs: a client certificate has no status', () => {
    const items = [itemOf('a', { snis: ['a.test', '*.b.test'], status: 0 }), itemOf('b', { type: 'client', status: 0 }), itemOf('c', { sni: 'c.test' })];
    for (const [text, expected] of [
      ['sni:b.test', ['a']],
      ['status=disabled', ['a']],
      ['status=enabled', ['c']],
      ['type=client', ['b']],
      ['expiry=unknown', ['a', 'b', 'c']],
      ['used=no', ['a', 'b', 'c']],
    ] as const) expect(ids('ssls', items, text), text).toEqual(expected);
  });

  it('secrets by manager, global rules and plugin configs by plugin', () => {
    expect(ids('secrets', [itemOf('vault/a'), itemOf('aws/b')], 'manager=vault')).toEqual(['vault/a']);
    expect(ids('global_rules', [itemOf('1', { plugins: { cors: {} } }), itemOf('2', { plugins: { cors: off } })], 'plugin=cors')).toEqual(['1']);
    expect(ids('plugin_configs', [itemOf('1', { plugins: { cors: {} } })], 'plugin=cors used=no')).toEqual(['1']);
  });
});

describe('every kind', () => {
  const kinds = Object.keys(searchFields) as Kind[];

  it('names each field once, in lower case, and says what it holds', () => {
    for (const kind of kinds) {
      const names = searchFields[kind].map((f) => f.id);
      expect(new Set(names).size, kind).toBe(names.length);
      for (const f of searchFields[kind]) {
        expect(f.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
        expect(f.hint).not.toMatch(/^field\./);
        expect(parseQuery(`${f.id}=x`, searchFields[kind]).conditions[0]?.field, `${kind} ${f.id}`).toBe(f);
      }
    }
  });

  it('no field throws on a value of the wrong shape', () => {
    const odd: Item[] = [null, 1, 'x', [], [null], [{}], {}, { a: null }].map((v, i) =>
      itemOf(`o${i}`, Object.fromEntries(['name', 'desc', 'labels', 'host', 'hosts', 'uri', 'uris', 'methods', 'plugins', 'upstream', 'service_id', 'upstream_id', 'plugin_config_id', 'group_id', 'nodes', 'sni', 'snis', 'cert', 'username', 'checks', 'type', 'status', 'server_port', 'remote_addrs'].map((k) => [k, v]))),
    );
    for (const kind of kinds)
      for (const f of searchFields[kind])
        for (const item of odd) {
          const { values } = fieldValues(f, item, { ctx: ctxOf() });
          expect(values.every((v) => typeof v === 'string'), `${kind} ${f.id}`).toBe(true);
        }
  });

  // Never: a search or a suggestion that tells a secret.
  it('no field finds or suggests a secret: a plugin’s, a secret-named label, a private key pasted in a name', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nTOPSECRETBODY\n-----END PRIVATE KEY-----';
    const value = {
      name: `n ${pem}`,
      username: `u ${pem}`,
      desc: pem,
      labels: { password: 'TOPSECRETLABEL' },
      plugins: { 'key-auth': { key: 'TOPSECRETKEY' }, mine: { note: 'TOPSECRETNOTE' } },
      upstream: { nodes: { 'a:1': 1 }, tls: { client_key: 'TOPSECRETTLS' } },
      key: 'TOPSECRETSSL',
      token: 'TOPSECRETVAULT',
    };
    for (const kind of kinds) {
      const items = [itemOf('x', value)];
      const env: SearchEnv = { ctx: ctxOf(), read: (item) => redactObject(item.value, kind, undefined, item.id).value };
      for (const f of searchFields[kind]) {
        expect(ids(kind, items, `${f.id}:TOPSECRET`, env), `${kind} ${f.id}`).toEqual([]);
        const offered = [...countValues(f, items, env).counts.keys()].join('\n');
        expect(offered, `${kind} ${f.id}`).not.toContain('TOPSECRET');
        expect(offered, `${kind} ${f.id}`).not.toContain(MASK);
      }
    }
  });
});
