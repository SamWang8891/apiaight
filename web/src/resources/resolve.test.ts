import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { EC_IPV6, FAR } from '../test/certs';
import { ctxOf, itemOf } from '../test/ctx';
import * as resolve from './resolve';
import type { Item, Kind, Obj } from '../api/types';
import type { Ctx } from './ctx';
import { effectivePlugins, labelPairs, nameOfValue, referenceLists, referenceUse, referencesTo, resolveRef, routeHosts, routeScript, sniList, sslEnd, sslExpiries, sslForHost, sslNotAfter, upstreamSortText, upstreamSummary } from './resolve';

describe('nameOfValue', () => {
  it('takes name, then username, then desc, skipping empty strings', () => {
    expect(nameOfValue({ name: 'n', username: 'u', desc: 'd' })).toBe('n');
    expect(nameOfValue({ name: '', username: 'u', desc: 'd' })).toBe('u');
    expect(nameOfValue({ desc: 'd' })).toBe('d');
    expect(nameOfValue({ name: 3 })).toBeUndefined();
    expect(nameOfValue({})).toBeUndefined();
  });

  // EXPLORE-28: APISIX stores a name of spaces, and a link of one can't be seen or clicked.
  it('skips a name of nothing but spaces, and shows any other as it is', () => {
    expect(nameOfValue({ name: '   ', desc: 'd' })).toBe('d');
    expect(nameOfValue({ name: ' ', username: '\t', desc: '\u3000\n' })).toBeUndefined();
    expect(nameOfValue({ name: ' n ' })).toBe(' n ');
  });
});

describe('routeHosts', () => {
  const ctx = ctxOf({ services: [itemOf('web', { hosts: ['apiaight.test', 'www.apiaight.test'] }), itemOf('bare')] });

  it("uses the route's own hosts, not the service's", () => {
    expect(routeHosts({ hosts: ['a.test', 'b.test'], service_id: 'web' }, ctx)).toEqual({
      hosts: ['a.test', 'b.test'],
      viaService: false,
    });
  });

  it("uses the route's own single host", () => {
    expect(routeHosts({ host: 'a.test', service_id: 'web' }, ctx)).toEqual({ hosts: ['a.test'], viaService: false });
  });

  it("falls back to the bound service's hosts", () => {
    expect(routeHosts({ uri: '/*', service_id: 'web' }, ctx)).toEqual({
      hosts: ['apiaight.test', 'www.apiaight.test'],
      viaService: true,
    });
  });

  it('compares the service id as a string', () => {
    const numeric = ctxOf({ services: [itemOf('1', { hosts: ['one.test'] })] });
    expect(routeHosts({ service_id: 1 }, numeric)).toEqual({ hosts: ['one.test'], viaService: true });
  });

  it('has no hosts when neither the route nor its service has any', () => {
    expect(routeHosts({ uri: '/*' }, ctx)).toEqual({ hosts: [], viaService: false });
    expect(routeHosts({ service_id: 'bare' }, ctx)).toEqual({ hosts: [], viaService: false });
    expect(routeHosts({ service_id: 'gone' }, ctx)).toEqual({ hosts: [], viaService: false });
  });
});

describe('upstreamSummary: a service with both upstream_id and an inline upstream (Ruling 4)', () => {
  const ctx = ctxOf({
    upstreams: [itemOf('u1', { name: 'pool', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] })],
    services: [itemOf('s1', { name: 'both', upstream_id: 'u1', upstream: { nodes: [{ host: '10.0.9.9', port: 3000, weight: 1 }] } })],
  });

  it('a route (http) takes its upstream_id: handle_upstream reads it first (apisix/init.lua 724–733)', () => {
    expect(upstreamSummary({ service_id: 's1' }, ctx)).toEqual({ label: 'both', nodes: ['10.0.0.1:80'], source: 'service', refId: 's1' });
  });

  it('a stream route takes its inline upstream (merge_service_stream_route, plugin.lua 793–799; init.lua 1922–1934)', () => {
    expect(upstreamSummary({ service_id: 's1' }, ctx, 'stream')).toEqual({ label: 'both', nodes: ['10.0.9.9:3000'], source: 'service', refId: 's1' });
  });

  it('either way, the object\'s own upstream_id wins over the service (init.lua 724 and 1894)', () => {
    expect(upstreamSummary({ service_id: 's1', upstream_id: 'u1' }, ctx, 'stream').source).toBe('upstream');
  });
});

describe('upstreamSummary', () => {
  const pool = itemOf('web-pool', {
    name: 'web-pool',
    nodes: [
      { host: '10.0.0.11', port: 8080, weight: 1 },
      { host: '10.0.0.12', port: 8080, weight: 1 },
    ],
  });
  const unnamed = itemOf('unnamed', { nodes: { '10.0.9.1:80': 1, '10.0.9.2:80': 1, '10.0.9.3:80': 1 } });
  const consul = itemOf('consul-up', { discovery_type: 'consul', service_name: 'billing', type: 'roundrobin' });
  const ctx = ctxOf({
    upstreams: [pool, unnamed, consul, itemOf('1', { name: 'numeric', nodes: { 'n.test:80': 1 } })],
    services: [
      itemOf('web', { name: 'web', upstream_id: 'web-pool' }),
      itemOf('billing', { name: 'billing', upstream: { nodes: [{ host: '10.0.1.20', port: 3000, weight: 1 }] } }),
      itemOf('anon', { upstream_id: 'unnamed' }),
      itemOf('empty', { name: 'empty' }),
      itemOf('broken', { name: 'broken', upstream_id: 'gone' }),
    ],
  });

  it('an upstream or a service with a name of spaces is called what one without a name is', () => {
    const blank = ctxOf({
      upstreams: [itemOf('u', { name: '  ', nodes: { '10.0.9.1:80': 1 } })],
      services: [itemOf('s', { name: '  ', upstream_id: 'u' })],
    });
    expect(upstreamSummary({ upstream_id: 'u' }, blank).label).toBe('10.0.9.1:80');
    expect(upstreamSummary({ service_id: 's' }, blank).label).toBe('10.0.9.1:80');
  });

  it('gives the same nodes for the map and the array shape', () => {
    const map = upstreamSummary({ upstream: { nodes: { '10.0.0.1:80': 1, 'b.test:8080': 2 } } }, ctx);
    const array = upstreamSummary(
      {
        upstream: {
          nodes: [
            { host: '10.0.0.1', port: 80, weight: 1 },
            { host: 'b.test', port: 8080, weight: 2 },
          ],
        },
      },
      ctx,
    );
    expect(map.nodes).toEqual(['10.0.0.1:80', 'b.test:8080']);
    expect(array.nodes).toEqual(map.nodes);
    expect(array).toEqual({ label: '10.0.0.1:80 +1', nodes: ['10.0.0.1:80', 'b.test:8080'], source: 'inline' });
  });

  it('omits an absent port, and brackets an IPv6 host when it adds one', () => {
    const summary = upstreamSummary(
      {
        upstream: {
          nodes: [
            { host: 'httpbin.org', weight: 1 },
            { host: '::1', port: 80, weight: 1 },
          ],
        },
      },
      ctx,
    );
    expect(summary.nodes).toEqual(['httpbin.org', '[::1]:80']);
  });

  it('summarises a discovery upstream as <discovery_type>:<service_name>', () => {
    expect(upstreamSummary({ upstream: { discovery_type: 'consul', service_name: 'name' } }, ctx)).toEqual({
      label: 'consul:name',
      nodes: [],
      source: 'inline',
    });
    expect(upstreamSummary({ upstream_id: 'consul-up' }, ctx)).toEqual({
      label: 'consul:billing',
      nodes: [],
      source: 'upstream',
      refId: 'consul-up',
    });
  });

  it('labels a referenced upstream by its name', () => {
    expect(upstreamSummary({ upstream_id: 'web-pool' }, ctx)).toEqual({
      label: 'web-pool',
      nodes: ['10.0.0.11:8080', '10.0.0.12:8080'],
      source: 'upstream',
      refId: 'web-pool',
    });
  });

  it('labels an unnamed upstream by its first node and the count of the rest', () => {
    expect(upstreamSummary({ upstream_id: 'unnamed' }, ctx).label).toBe('10.0.9.1:80 +2');
    expect(upstreamSummary({ upstream: { nodes: [{ host: 'one.test', port: 80, weight: 1 }] } }, ctx).label).toBe(
      'one.test:80',
    );
  });

  it('reports an upstream_id that points nowhere as missing', () => {
    expect(upstreamSummary({ upstream_id: 'gone' }, ctx)).toEqual({
      label: t('ui.empty'),
      nodes: [],
      source: 'missing',
      refId: 'gone',
    });
  });

  it('compares upstream ids as strings', () => {
    expect(upstreamSummary({ upstream_id: 1 }, ctx)).toMatchObject({ source: 'upstream', refId: '1', label: 'numeric' });
  });

  it('prefers upstream_id over an inline upstream, as APISIX does', () => {
    const both = { upstream_id: 'web-pool', upstream: { nodes: { 'inline.test:80': 1 } } };
    expect(upstreamSummary(both, ctx)).toMatchObject({ source: 'upstream', refId: 'web-pool' });
  });

  it("works for a service object's own upstream", () => {
    const service = (id: string) => ctx.services.find((s) => s.id === id)?.value ?? {};
    expect(upstreamSummary(service('web'), ctx)).toMatchObject({ source: 'upstream', refId: 'web-pool' });
    expect(upstreamSummary(service('billing'), ctx)).toEqual({
      label: '10.0.1.20:3000',
      nodes: ['10.0.1.20:3000'],
      source: 'inline',
    });
  });

  it("resolves a route through its service's upstream_id", () => {
    expect(upstreamSummary({ uri: '/*', service_id: 'web' }, ctx)).toEqual({
      label: 'web',
      nodes: ['10.0.0.11:8080', '10.0.0.12:8080'],
      source: 'service',
      refId: 'web',
    });
  });

  it("resolves a route or stream route through its service's inline upstream", () => {
    const expected = { label: 'billing', nodes: ['10.0.1.20:3000'], source: 'service', refId: 'billing' };
    expect(upstreamSummary({ uri: '/billing/*', service_id: 'billing' }, ctx)).toEqual(expected);
    expect(upstreamSummary({ server_port: 9100, service_id: 'billing' }, ctx)).toEqual(expected);
  });

  it('labels a service-sourced upstream by the upstream when the service has no name', () => {
    expect(upstreamSummary({ service_id: 'anon' }, ctx)).toMatchObject({ label: '10.0.9.1:80 +2', source: 'service' });
  });

  it("prefers the route's own upstream over its service's", () => {
    expect(upstreamSummary({ service_id: 'web', upstream_id: 'unnamed' }, ctx)).toMatchObject({
      source: 'upstream',
      refId: 'unnamed',
    });
    expect(upstreamSummary({ service_id: 'web', upstream: { nodes: { 'own.test:80': 1 } } }, ctx)).toMatchObject({
      source: 'inline',
      nodes: ['own.test:80'],
    });
  });

  it("reports the service's dangling upstream_id as missing", () => {
    expect(upstreamSummary({ service_id: 'broken' }, ctx)).toEqual({
      label: t('ui.empty'),
      nodes: [],
      source: 'missing',
      refId: 'gone',
    });
  });

  // APISIX answers 404 for such a route (apisix/init.lua 1031–1036) and ends such a stream route's connection
  // (1907–1912) before it looks at an upstream of their own.
  it('reports a service that is missing, not the upstream of its own that is never reached', () => {
    const missing = { label: t('ui.empty'), nodes: [], source: 'missing_service', refId: 'gone' };
    const inline = { service_id: 'gone', upstream: { nodes: { 'own.test:80': 1 } } };
    expect(upstreamSummary({ service_id: 'gone' }, ctx)).toEqual(missing);
    expect(upstreamSummary(inline, ctx)).toEqual(missing);
    expect(upstreamSummary({ service_id: 'gone', upstream_id: 'web-pool' }, ctx)).toEqual(missing);
    expect(upstreamSummary(inline, ctx, 'stream')).toEqual(missing);
    // A stream route with an upstream_id never asks for its service (asStreamRoute).
    expect(upstreamSummary({ service_id: 'gone', upstream_id: 'web-pool' }, ctx, 'stream')).toMatchObject({ source: 'upstream', refId: 'web-pool' });
    // Not while the services load: then it may well be there.
    expect(upstreamSummary(inline, ctxOf({ loaded: { services: false } }))).toMatchObject({ source: 'inline' });
  });

  // By reading: APISIX never matches such a route itself (stream/router/ip_port.lua 102–106), and a protocol
  // that routes a request to it looks in the route alone, the inline one first (stream/xrpc/sdk.lua 165–177).
  it("a subordinate stream route (xRPC) has its inline upstream, else its upstream_id, never its service's", () => {
    const protocol = { name: 'redis', superior_id: 'sup' };
    const upstream = { nodes: { 'own.test:80': 1 } };
    expect(upstreamSummary({ protocol, upstream, upstream_id: 'web-pool' }, ctx, 'stream')).toMatchObject({ source: 'inline', nodes: ['own.test:80'] });
    expect(upstreamSummary({ protocol, upstream_id: 'web-pool', service_id: 'billing' }, ctx, 'stream')).toMatchObject({ source: 'upstream', refId: 'web-pool' });
    expect(upstreamSummary({ protocol, service_id: 'billing' }, ctx, 'stream')).toEqual({ label: t('ui.empty'), nodes: [], source: 'none' });
    expect(upstreamSummary({ protocol, upstream, service_id: 'gone' }, ctx, 'stream')).toMatchObject({ source: 'inline' });
    // Its superior is a stream route like any other.
    expect(upstreamSummary({ protocol: { name: 'redis' }, service_id: 'billing' }, ctx, 'stream')).toMatchObject({ source: 'service', refId: 'billing' });
  });

  it('has none when nothing gives an upstream', () => {
    const none = { label: t('ui.empty'), nodes: [], source: 'none' };
    expect(upstreamSummary({ uri: '/healthz', plugins: { mocking: {} } }, ctx)).toEqual(none);
    expect(upstreamSummary({ service_id: 'empty' }, ctx)).toEqual(none);
    expect(upstreamSummary({ upstream: { nodes: [] } }, ctx)).toEqual({ ...none, source: 'inline' });
  });
});

// Until a list has loaded, an id it does not hold is not a dangling reference (ctx.ts Ctx.loaded).
describe('a reference whose list is not there', () => {
  const loading = (list: 'services' | 'upstreams') => ctxOf({ services: ctxServices, loaded: { [list]: false }, ...(list === 'services' ? { services: [] } : {}) });
  const failed = (list: 'services' | 'upstreams') => ctxOf({ services: list === 'services' ? [] : ctxServices, loaded: { [list]: false }, failed: { [list]: true } });
  const ctxServices = [itemOf('web', { name: 'web', upstream_id: 'u1' }), itemOf('7', { upstream_id: 'u1' }), itemOf('own', { upstream: { nodes: { 'own.test:80': 1 } } })];

  it('resolveRef says why there is no object: loading, failed, or (neither) no object has the id', () => {
    expect(resolveRef('services', 'web', loading('services'))).toEqual({ id: 'web', waiting: 'loading' });
    expect(resolveRef('services', 'web', failed('services'))).toEqual({ id: 'web', waiting: 'failed' });
    expect(resolveRef('services', 'gone', ctxOf({ services: ctxServices }))).toEqual({ id: 'gone' });
    expect(resolveRef('services', 'web', ctxOf({ services: ctxServices }))).toEqual({ id: 'web', item: ctxServices[0] });
    expect(resolveRef('services', undefined, loading('services'))).toBeUndefined();
  });

  it("upstreamSummary: an object's own upstream_id is not missing, but loading or failed, naming the id", () => {
    expect(upstreamSummary({ upstream_id: 'u1' }, loading('upstreams'))).toEqual({ label: 'u1', nodes: [], source: 'loading', refId: 'u1' });
    expect(upstreamSummary({ upstream_id: 'u1' }, failed('upstreams'))).toEqual({ label: 'u1', nodes: [], source: 'failed', refId: 'u1' });
  });

  it('upstreamSummary: with only a service, what it proxies to is not known until the services are (never none)', () => {
    expect(upstreamSummary({ service_id: 'web' }, loading('services'))).toEqual({ label: t('ui.empty'), nodes: [], source: 'loading' });
    expect(upstreamSummary({ service_id: 'web' }, failed('services'), 'stream')).toEqual({ label: t('ui.empty'), nodes: [], source: 'failed' });
  });

  it('upstreamSummary: a loaded service is named though its upstream can not be told yet; its inline one needs no list', () => {
    expect(upstreamSummary({ service_id: 'web' }, loading('upstreams'))).toEqual({ label: 'web', nodes: [], source: 'service', refId: 'web' });
    expect(upstreamSummary({ service_id: 7 }, failed('upstreams'))).toEqual({ label: 'u1', nodes: [], source: 'service', refId: '7' });
    expect(upstreamSummary({ service_id: 'own' }, loading('upstreams'))).toMatchObject({ nodes: ['own.test:80'], source: 'service' });
  });

  it('upstreamSortText: the id of one not known, in place of "missing …"', () => {
    const sorted = (object: Obj, ctx: Ctx) => upstreamSortText(upstreamSummary(object, ctx));
    expect(sorted({ upstream_id: 'u1' }, loading('upstreams'))).toBe('u1');
    expect(sorted({ upstream_id: 'u1' }, failed('upstreams'))).toBe('u1');
    expect(sorted({ service_id: 'web' }, loading('services'))).toBeUndefined();
    expect(sorted({ upstream_id: 'u1' }, ctxOf())).toBe(t('cell.missing.upstreams', { id: 'u1' }));
    expect(sorted({ service_id: 'web', upstream_id: 'u1' }, ctxOf())).toBe(t('cell.missing.services', { id: 'web' }));
    expect(sorted({}, ctxOf())).toBeUndefined();
    expect(sorted({ service_id: 'web' }, ctxOf({ services: ctxServices, upstreams: [itemOf('u1', { name: 'pool' })] }))).toBe('web');
  });

  // EXPLORE-30: table/sort.ts puts empty cells last either way, but the dash is a text that comes before every name.
  it('upstreamSortText: nothing where the cell shows —, as for an upstream without nodes', () => {
    const sorted = (object: Obj, upstreams: Item[] = []) => upstreamSortText(upstreamSummary(object, ctxOf({ upstreams })));
    for (const nodes of [{}, []]) {
      expect(sorted({ upstream: { type: 'roundrobin', nodes } })).toBeUndefined();
      expect(sorted({ upstream_id: 'u1' }, [itemOf('u1', { type: 'roundrobin', nodes })])).toBeUndefined();
      expect(sorted({ upstream_id: 'u1' }, [itemOf('u1', { type: 'roundrobin', nodes, name: 'pool' })])).toBe('pool');
    }
    expect(sorted({ upstream: { type: 'roundrobin', nodes: { '10.0.0.1:80': 1 } } })).toBe('10.0.0.1:80');
  });
});

// Final wave E1: merge_service_route keeps the route's script, else takes the service's (apisix/plugin.lua
// 705–735), and a merged route with a script runs it instead of every plugin (apisix/init.lua 1064–1070).
describe('routeScript', () => {
  const ctx = ctxOf({ services: [itemOf('scripted', { script: 'return {} -- service' }), itemOf('plain', { plugins: { gzip: {} } })] });

  it("is the route's own script first, else its service's", () => {
    expect(routeScript({ script: 'return {} -- own', service_id: 'plain' }, ctx)).toBe('route');
    expect(routeScript({ script: 'return {} -- own', service_id: 'scripted' }, ctx)).toBe('route');
    expect(routeScript({ plugins: { 'key-auth': {} }, service_id: 'scripted' }, ctx)).toBe('service');
    expect(routeScript({ plugins: { 'key-auth': {} }, service_id: 'plain' }, ctx)).toBeUndefined();
    expect(routeScript({ plugins: { 'key-auth': {} } }, ctx)).toBeUndefined();
  });

  it('compares a numeric service id as a string, and a service that is gone has no script', () => {
    expect(routeScript({ service_id: 7 }, ctxOf({ services: [itemOf('7', { script: 'return {} -- seven' })] }))).toBe('service');
    expect(routeScript({ service_id: 'gone' }, ctx)).toBeUndefined();
  });

  it('is loading while the services have not loaded, unknown when they failed', () => {
    expect(routeScript({ service_id: 'scripted' }, ctxOf({ loaded: { services: false } }))).toBe('loading');
    expect(routeScript({ service_id: 'scripted' }, ctxOf({ loaded: { services: false }, failed: { services: true } }))).toBe('unknown');
    // Its own script needs no service.
    expect(routeScript({ script: 'return {} -- own', service_id: 'scripted' }, ctxOf({ loaded: { services: false } }))).toBe('route');
  });
});

describe('effectivePlugins', () => {
  const ctx = ctxOf({
    pluginConfigs: [itemOf('pc', { plugins: { cors: { from: 'pc' }, gzip: {}, 'response-rewrite': {} } })],
    services: [itemOf('svc', { plugins: { cors: { from: 'svc' }, gzip: {}, 'limit-req': { _meta: { disable: true } } } })],
  });

  it('gives one entry per plugin, route over plugin config over service, sorted by name', () => {
    const route = { plugins: { cors: {}, 'key-auth': {} }, plugin_config_id: 'pc', service_id: 'svc' };
    expect(effectivePlugins(route, ctx)).toEqual([
      { name: 'cors', from: 'route', disabled: false },
      { name: 'gzip', from: 'plugin_config', disabled: false },
      { name: 'key-auth', from: 'route', disabled: false },
      { name: 'limit-req', from: 'service', disabled: true },
      { name: 'response-rewrite', from: 'plugin_config', disabled: false },
    ]);
  });

  it('marks a plugin disabled only when _meta.disable is true', () => {
    const route = {
      plugins: { a: { _meta: { disable: true } }, b: { _meta: { disable: false } }, c: { _meta: {} }, d: 'odd' },
    };
    expect(effectivePlugins(route, ctx).map((p) => [p.name, p.disabled])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
      ['d', false],
    ]);
  });

  it('an entry of a plugin run for the whole instance has no effect: never disabled, stored off or not (J1)', () => {
    expect(effectivePlugins({ plugins: { inspect: { _meta: { disable: true } }, ai: {} } }, ctx)).toEqual([
      { name: 'ai', from: 'route', disabled: false, noEffect: true },
      { name: 'inspect', from: 'route', disabled: false, noEffect: true },
    ]);
  });

  it('compares ids as strings and skips references that point nowhere', () => {
    const numeric = ctxOf({ services: [itemOf('7', { plugins: { gzip: {} } })] });
    expect(effectivePlugins({ service_id: 7 }, numeric)).toEqual([{ name: 'gzip', from: 'service', disabled: false }]);
    expect(effectivePlugins({ plugin_config_id: 'gone', service_id: 'gone' }, ctx)).toEqual([]);
    expect(effectivePlugins({}, ctx)).toEqual([]);
  });
});

describe('sslForHost', () => {
  const ssl = (id: string, value: Record<string, unknown>) => itemOf(id, { type: 'server', ...value });

  it('matches a one-level wildcard SNI, not deeper hosts or the bare domain', () => {
    const ctx = ctxOf({ ssls: [ssl('wild', { snis: ['*.example.org'] })] });
    expect(sslForHost('a.example.org', ctx)?.item.id).toBe('wild');
    expect(sslForHost('a.b.example.org', ctx)).toBeUndefined();
    expect(sslForHost('example.org', ctx)).toBeUndefined();
    expect(sslForHost('a.example.com', ctx)).toBeUndefined();
  });

  it('reads the single sni field too', () => {
    const ctx = ctxOf({ ssls: [ssl('one', { sni: 'api.test' })] });
    expect(sslForHost('api.test', ctx)?.item.id).toBe('one');
  });

  it('ignores client certificates', () => {
    const ctx = ctxOf({ ssls: [ssl('client', { type: 'client', snis: ['api.test'] })] });
    expect(sslForHost('api.test', ctx)).toBeUndefined();
  });

  it('ignores a disabled certificate, which APISIX does not serve', () => {
    const ctx = ctxOf({ ssls: [ssl('off', { snis: ['api.test'], status: 0 }), ssl('on', { snis: ['*.test'] })] });
    expect(sslForHost('api.test', ctx)?.item.id).toBe('on');
  });

  it('prefers an exact SNI over a wildcard', () => {
    const ctx = ctxOf({
      ssls: [
        ssl('wild', { snis: ['*.example.org'], validity_end: 2_000_000_000 }),
        ssl('exact', { snis: ['a.example.org'], validity_end: 1_900_000_000 }),
      ],
    });
    expect(sslForHost('a.example.org', ctx)?.item.id).toBe('exact');
  });

  it('several certificates with the same SNI: APISIX serves the one it loaded first, so the others are named as shared', () => {
    // radixtree keeps routes of one path in insertion order (insert_tab_in_order with sort_route:
    // equal priority and path length never reorder), and the SNI router inserts them in load order:
    // etcd key order after a restart, a later object after the others (config_etcd.lua 578, 848).
    // Checked on the dev APISIX: of two SSLs with the same SNI, the one created first is served,
    // whatever its expiry. The list (key order) is only a guess at that order.
    const ctx = ctxOf({
      ssls: [
        ssl('unknown', { snis: ['a.test'] }),
        ssl('later', { snis: ['a.test'], validity_end: 1_900_000_000 }),
        ssl('earlier', { snis: ['a.test'], validity_end: 1_800_000_000 }),
      ],
    });
    const match = sslForHost('a.test', ctx);
    expect(match?.item.id).toBe('unknown');
    expect(match?.shared.map((item) => item.id)).toEqual(['later', 'earlier']);
    expect(sslForHost('b.test', ctxOf({ ssls: [ssl('one', { snis: ['b.test'] })] }))?.shared).toEqual([]);
  });

  it('a certificate stored without a type is a server certificate (the schema default, applied when APISIX loads it)', () => {
    const ctx = ctxOf({ ssls: [itemOf('plain', { snis: ['api.test'] })] });
    expect(sslForHost('api.test', ctx)?.item.id).toBe('plain');
  });

  it('routes by snis when it is a non-empty list, else by sni (radixtree_sni.lua 56–64)', () => {
    const ctx = ctxOf({ ssls: [ssl('both', { sni: 'one.test', snis: ['two.test'] }), ssl('empty', { sni: 'three.test', snis: [] })] });
    expect(sslForHost('two.test', ctx)?.item.id).toBe('both');
    expect(sslForHost('one.test', ctx)).toBeUndefined();
    expect(sslForHost('three.test', ctx)?.item.id).toBe('empty');
  });

  it('the longest wildcard decides, with no second try: a deeper name than it covers gets no certificate', () => {
    // radixtree tries the longest prefix first and the SNI check that follows (188–215) never goes back
    // to a shorter one. Checked live: *foo.probe.test and a catch-all sni "*" give x.foo.probe.test no certificate.
    const ctx = ctxOf({ ssls: [ssl('all', { sni: '*' }), ssl('foo', { snis: ['*foo.example.org'] })] });
    expect(sslForHost('foo.example.org', ctx)?.item.id).toBe('foo');
    expect(sslForHost('xfoo.example.org', ctx)?.item.id).toBe('foo');
    expect(sslForHost('x.foo.example.org', ctx)).toBeUndefined();
    expect(sslForHost('other.test', ctx)?.item.id).toBe('all');
  });

  it('"*" as the single sni serves every name; in an snis list only names without a dot', () => {
    expect(sslForHost('a.b.test', ctxOf({ ssls: [ssl('single', { sni: '*' })] }))?.item.id).toBe('single');
    const listed = ctxOf({ ssls: [ssl('listed', { snis: ['*'] })] });
    expect(sslForHost('localhost', listed)?.item.id).toBe('listed');
    expect(sslForHost('a.test', listed)).toBeUndefined();
  });

  it('a longer SNI in the same list lets a wildcard serve deeper names too, as APISIX does', () => {
    // The check passes when no dot follows at the length of any SNI in the list (radixtree_sni.lua
    // 192–198), so a long name in the list waves a deeper host through. Checked live on 3.20.
    const ctx = ctxOf({ ssls: [ssl('wild', { snis: ['*.wild.test', 'averyveryveryverylongname.example.org'] })] });
    expect(sslForHost('a.b.wild.test', ctx)?.item.id).toBe('wild');
    expect(sslForHost('a.wild.test', ctx)?.item.id).toBe('wild');
  });

  it('ignores a trailing dot on either side (ssl.lua 68, radixtree_sni.lua 294–299)', () => {
    const ctx = ctxOf({ ssls: [ssl('dot', { snis: ['Api.Test.'] })] });
    expect(sslForHost('api.test', ctx)?.item.id).toBe('dot');
    expect(sslForHost('API.test.', ctx)?.item.id).toBe('dot');
  });

  it('gives no certificate for an address: a client sends no SNI for one (RFC 6066 3), and there is no fallback_sni', () => {
    const ctx = ctxOf({ ssls: [ssl('ip', { snis: ['10.0.0.1'] }), ssl('all', { sni: '*' })] });
    expect(sslForHost('10.0.0.1', ctx)).toBeUndefined();
    expect(sslForHost('[::1]', ctx)).toBeUndefined();
  });

  it('compares hostnames case-insensitively', () => {
    const ctx = ctxOf({ ssls: [ssl('plain', { snis: ['example.org'] }), ssl('wild', { snis: ['*.Example.ORG'] })] });
    expect(sslForHost('EXAMPLE.org', ctx)?.item.id).toBe('plain');
    expect(sslForHost('WWW.example.org', ctx)?.item.id).toBe('wild');
  });

  it('matches a wildcard host only to the same wildcard SNI', () => {
    const ctx = ctxOf({ ssls: [ssl('one', { snis: ['a.apiaight.test'] }), ssl('wild', { snis: ['*.apiaight.test'] })] });
    expect(sslForHost('*.apiaight.test', ctx)?.item.id).toBe('wild');
    expect(sslForHost('*.other.test', ctx)).toBeUndefined();
  });

  it('reads a list of SSLs once, however many hosts it is asked about: the SSL list and a sort of the routes by expiry ask for every route host', () => {
    let reads = 0;
    const ssls = Array.from({ length: 200 }, (_, i): Item => {
      const { value } = ssl(`s${i}`, { snis: [`a${i}.test`, `*.b${i}.test`] });
      return {
        id: `s${i}`,
        get value() {
          reads += 1;
          return value;
        },
      };
    });
    const ctx = ctxOf({ ssls });
    expect(sslForHost('a0.test', ctx)?.item.id).toBe('s0');
    reads = 0;
    for (let i = 0; i < 200; i++) {
      expect(sslForHost(`a${i}.test`, ctx)?.item.id).toBe(`s${i}`);
      expect(sslForHost(`www.b${i}.test`, ctx)?.item.id).toBe(`s${i}`);
    }
    // Only the certificate each answer names, for its expiry.
    expect(reads).toBe(400);
    // A new list is looked up afresh.
    expect(sslForHost('a0.test', { ...ctx, ssls: [ssl('new', { snis: ['a0.test'] })] })?.item.id).toBe('new');
  });

  it('gives notAfter in milliseconds from validity_end in seconds, else undefined', () => {
    const ctx = ctxOf({
      ssls: [ssl('dated', { snis: ['a.test'], validity_end: 1_800_000_000 }), ssl('plain', { snis: ['b.test'] })],
    });
    expect(sslForHost('a.test', ctx)).toEqual({ item: ctx.ssls[0], notAfter: 1_800_000_000_000, shared: [] });
    expect(sslForHost('b.test', ctx)?.notAfter).toBeUndefined();
  });

  it('reads notAfter from the certificate when there is no validity_end (APISIX 3.7+)', () => {
    const ctx = ctxOf({
      ssls: [ssl('far', { snis: ['a.test'], cert: FAR }), ssl('junk', { snis: ['b.test'], cert: 'not a PEM' })],
    });
    expect(sslForHost('a.test', ctx)?.notAfter).toBe(Date.UTC(2051, 5, 30, 23, 59, 59));
    expect(sslForHost('b.test', ctx)?.notAfter).toBeUndefined();
  });

  it('prefers validity_end over the certificate', () => {
    const ctx = ctxOf({ ssls: [ssl('both', { snis: ['a.test'], cert: FAR, validity_end: 1_800_000_000 })] });
    expect(sslForHost('a.test', ctx)?.notAfter).toBe(1_800_000_000_000);
  });

  it('reads each shared certificate\'s expiry from its own certificate', () => {
    const ctx = ctxOf({
      ssls: [ssl('soon', { snis: ['a.test'], cert: EC_IPV6 }), ssl('far', { snis: ['a.test'], cert: FAR })],
    });
    expect(sslForHost('a.test', ctx)?.item.id).toBe('soon');
    expect(sslExpiries(sslForHost('a.test', ctx))).toEqual([Date.UTC(2027, 10, 14, 13, 47, 19), Date.UTC(2051, 5, 30, 23, 59, 59)]);
  });
});

// APISIX presents a server certificate's additional pairs too, whichever a client can use (an ECDSA one
// beside an RSA one): one that has ended breaks TLS for those clients, whatever the main one says.
describe('sslEnd: the first of an SSL\'s certificates to end', () => {
  const SOON = Date.UTC(2027, 10, 14, 13, 47, 19);
  const LATE = Date.UTC(2051, 5, 30, 23, 59, 59);

  it.each<[string, Obj, { notAfter: number; extra?: number } | undefined]>([
    ['the main one alone', { cert: EC_IPV6 }, { notAfter: SOON }],
    ['the main one, ending first', { cert: EC_IPV6, certs: [FAR] }, { notAfter: SOON }],
    ['an additional one, by its place', { cert: FAR, certs: [FAR, EC_IPV6] }, { notAfter: SOON, extra: 2 }],
    ['both the same: the main one', { cert: EC_IPV6, certs: [EC_IPV6] }, { notAfter: SOON }],
    ['an additional one before validity_end', { cert: FAR, validity_end: 1_900_000_000, certs: [EC_IPV6] }, { notAfter: SOON, extra: 1 }],
    ['one that cannot be read is left out', { cert: FAR, certs: ['$secret://vault/1/cert', 7] }, { notAfter: LATE }],
    ['only an additional one can be read', { cert: '$secret://vault/1/cert', certs: [EC_IPV6] }, { notAfter: SOON, extra: 1 }],
    ['none can be read', { cert: 'not a PEM', certs: ['neither'] }, undefined],
    ['a client certificate: APISIX presents no additional one of it', { type: 'client', cert: FAR, certs: [EC_IPV6] }, { notAfter: LATE }],
  ])('%s', (_what, value, end) => {
    expect(sslEnd({ type: 'server', ...value })).toEqual(end);
    expect(sslNotAfter({ type: 'server', ...value })).toBe(end?.notAfter);
  });

  it('counts where the routes show it: for each certificate a host may get', () => {
    const ctx = ctxOf({ ssls: [itemOf('pair', { snis: ['a.test'], cert: FAR, certs: [EC_IPV6] }), itemOf('far', { snis: ['a.test'], cert: FAR })] });
    expect(sslExpiries(sslForHost('a.test', ctx))).toEqual([SOON, LATE]);
  });

  it('is worked out once per stored object: every sort and filter by expiry asks for each', () => {
    let reads = 0;
    const ssl: Obj = {
      get cert() {
        reads += 1;
        return EC_IPV6;
      },
    };
    expect([sslNotAfter(ssl), sslNotAfter(ssl), sslEnd(ssl)?.notAfter]).toEqual([SOON, SOON, SOON]);
    expect(reads).toBe(1);
  });
});

describe('sniList', () => {
  it('is what the router reads: snis when non-empty, else sni; lower-cased, a trailing dot dropped', () => {
    expect(sniList({ snis: ['A.test.', '*.B.test'] })).toEqual(['a.test', '*.b.test']);
    expect(sniList({ sni: 'One.Test', snis: [] })).toEqual(['one.test']);
    expect(sniList({ type: 'client' })).toEqual([]);
  });
});

describe('referencesTo', () => {
  const ctx = ctxOf({
    routes: [
      itemOf('r-up', { name: 'zeta', upstream_id: 'u1' }),
      itemOf('r-num', { name: 'alpha', upstream_id: 1 }),
      itemOf('r-svc', { name: 'via-svc', service_id: 's1', plugin_config_id: 'pc1' }),
      itemOf('r-other', { upstream_id: 'u2' }),
      itemOf('r-proto', { name: 'grpc', plugins: { 'grpc-transcode': { proto_id: 'p1' } } }),
      itemOf('r-split', {
        name: 'split',
        plugins: {
          'traffic-split': { rules: [{ weighted_upstreams: [{ weight: 1 }, { upstream_id: 'u1', weight: 1 }] }] },
        },
      }),
      itemOf('r-tls', { name: 'mtls', upstream: { nodes: {}, tls: { client_cert_id: 'c1' } } }),
    ],
    services: [
      itemOf('s1', { name: 'svc-one', upstream_id: 'u1' }),
      itemOf('s-proto', { desc: 'proto user', plugins: { 'grpc-transcode': { proto_id: 'p1' } } }),
    ],
    streamRoutes: [itemOf('sr1', { upstream_id: 'u1' }), itemOf('sr2', { service_id: 's1' })],
    upstreams: [itemOf('u1', { name: 'u-one' }), itemOf('u-tls', { name: 'mtls-up', tls: { client_cert_id: 'c1' } })],
    pluginConfigs: [
      itemOf('pc-proto', { name: 'pc-grpc', plugins: { 'grpc-transcode': { proto_id: 'p1' } } }),
      itemOf('pc-split', { plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: 'u1' }] }] } } }),
    ],
    consumers: [itemOf('alice', { username: 'alice', group_id: 'g1' }), itemOf('bob', { username: 'bob' })],
    consumerGroups: [itemOf('g1', { name: 'partners' })],
  });

  it('finds what uses an upstream (traffic-split included), sorted by kind then name', () => {
    expect(referencesTo('upstreams', 'u1', ctx)).toEqual([
      { kind: 'plugin_configs', id: 'pc-split', name: 'pc-split' },
      { kind: 'routes', id: 'r-split', name: 'split' },
      { kind: 'routes', id: 'r-up', name: 'zeta' },
      { kind: 'services', id: 's1', name: 'svc-one' },
      { kind: 'stream_routes', id: 'sr1', name: 'sr1' },
    ]);
  });

  it('matches a numeric upstream_id to a string id', () => {
    expect(referencesTo('upstreams', '1', ctx)).toEqual([{ kind: 'routes', id: 'r-num', name: 'alpha' }]);
  });

  it('finds the routes and stream routes bound to a service', () => {
    expect(referencesTo('services', 's1', ctx)).toEqual([
      { kind: 'routes', id: 'r-svc', name: 'via-svc' },
      { kind: 'stream_routes', id: 'sr2', name: 'sr2' },
    ]);
  });

  it('finds the routes using a plugin config', () => {
    expect(referencesTo('plugin_configs', 'pc1', ctx)).toEqual([{ kind: 'routes', id: 'r-svc', name: 'via-svc' }]);
  });

  it('finds the consumers in a consumer group', () => {
    expect(referencesTo('consumer_groups', 'g1', ctx)).toEqual([{ kind: 'consumers', id: 'alice', name: 'alice' }]);
  });

  it('finds the upstreams, and inline upstreams, using an SSL as their client certificate', () => {
    expect(referencesTo('ssls', 'c1', ctx)).toEqual([
      { kind: 'routes', id: 'r-tls', name: 'mtls' },
      { kind: 'upstreams', id: 'u-tls', name: 'mtls-up' },
    ]);
  });

  it('finds the routes, services and plugin configs whose grpc-transcode uses a proto', () => {
    expect(referencesTo('protos', 'p1', ctx)).toEqual([
      { kind: 'plugin_configs', id: 'pc-proto', name: 'pc-grpc' },
      { kind: 'routes', id: 'r-proto', name: 'grpc' },
      { kind: 'services', id: 's-proto', name: 'proto user' },
    ]);
  });

  // Final wave F4: APISIX refuses to delete an upstream a global rule's traffic-split names (apisix/admin/upstreams.lua 123–126).
  it("finds a global rule whose traffic-split names an upstream", () => {
    const withRule = ctxOf({ globalRules: [itemOf('g-split', { plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: 'u9' }] }] } } })] });
    expect(referencesTo('upstreams', 'u9', withRule)).toEqual([{ kind: 'global_rules', id: 'g-split', name: 'g-split' }]);
  });

  // APISIX does not look at stream routes before it deletes an upstream (apisix/admin/upstreams.lua 90–129), so nothing but
  // this answer warns; without the upstream the plugin refuses the connection (apisix/plugins/traffic-split.lua 252–263).
  it('finds a stream route whose traffic-split names an upstream, once when it also proxies to it', () => {
    const split = (id: string) => ({ 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: id, weight: 1 }] }] } });
    const streams = ctxOf({
      streamRoutes: [itemOf('sr-split', { server_port: 9100, plugins: split('u9') }), itemOf('sr-both', { upstream_id: 'u9', plugins: split('u9') }), itemOf('sr-other', { plugins: split('u8') })],
    });
    expect(referencesTo('upstreams', 'u9', streams)).toEqual([
      { kind: 'stream_routes', id: 'sr-both', name: 'sr-both' },
      { kind: 'stream_routes', id: 'sr-split', name: 'sr-split' },
    ]);
  });

  // Final wave F5: APISIX refuses to delete a stream route another names as protocol.superior_id (apisix/admin/stream_routes.lua 150–152).
  it("finds the stream routes naming one as their protocol's superior, a numeric id compared as a string", () => {
    const xrpc = ctxOf({
      streamRoutes: [
        itemOf('parent', { protocol: { name: 'redis' } }),
        itemOf('child', { name: 'child-route', protocol: { name: 'redis', superior_id: 'parent' } }),
        itemOf('7'),
        itemOf('numbered', { protocol: { name: 'redis', superior_id: 7 } }),
        itemOf('odd', { protocol: 'x' }),
      ],
    });
    expect(referencesTo('stream_routes', 'parent', xrpc)).toEqual([{ kind: 'stream_routes', id: 'child', name: 'child-route' }]);
    expect(referencesTo('stream_routes', '7', xrpc)).toEqual([{ kind: 'stream_routes', id: 'numbered', name: 'numbered' }]);
    expect(referencesTo('stream_routes', 'child', xrpc)).toEqual([]);
  });

  it('gives nothing for an unused id or a kind nothing references', () => {
    expect(referencesTo('upstreams', 'unused', ctx)).toEqual([]);
    expect(referencesTo('routes', 'r-up', ctx)).toEqual([]);
    expect(referencesTo('consumers', 'alice', ctx)).toEqual([]);
    expect(referencesTo('global_rules', 'g', ctx)).toEqual([]);
    expect(referencesTo('secrets', 'vault/1', ctx)).toEqual([]);
  });
});

// APISIX presents the client certificate that the upstream of a traffic-split rule names (init.lua
// 683–700), takes the delete of one in use all the same, and then answers 502 (checked live).
describe('a client certificate named by an upstream inside a traffic-split config', () => {
  const plugins = { 'traffic-split': { rules: [{ weighted_upstreams: [{ weight: 1 }, { weight: 1, upstream: { type: 'roundrobin', nodes: { '10.0.0.1:443': 1 }, tls: { client_cert_id: 'c1' } } }] }] } };
  it.each([
    ['routes', 'routes'],
    ['services', 'services'],
    ['streamRoutes', 'stream_routes'],
    ['pluginConfigs', 'plugin_configs'],
    ['consumers', 'consumers'],
    ['consumerGroups', 'consumer_groups'],
    ['globalRules', 'global_rules'],
  ] as const)('is used by what holds that config: %s', (list, kind) => {
    const ctx = ctxOf({ ssls: [itemOf('c1', { type: 'client' })], [list]: [itemOf('x', { plugins })] });
    expect(referenceUse('ssls', 'c1', ctx)).toEqual({ refs: [{ kind, id: 'x', name: 'x' }] });
    // Until that list has loaded, nothing says it is unused.
    expect(referenceUse('ssls', 'c1', ctxOf({ loaded: { [list]: false } }))).toEqual({ loading: true });
  });

  it('named there and by the object\'s own upstream: listed once', () => {
    const ctx = ctxOf({ routes: [itemOf('r', { upstream: { nodes: {}, tls: { client_cert_id: 'c1' } }, plugins })] });
    expect(referencesTo('ssls', 'c1', ctx)).toEqual([{ kind: 'routes', id: 'r', name: 'r' }]);
  });
});

// Last step, fix round 1, F4: one reverse index per context and kind, built on first use and reused by
// every referenceUse / referencesTo of that context (the Used-by cells and sorts, the filters, Delete).
describe('the reverse index, once per context', () => {
  const N = 500;
  const pools = Array.from({ length: N }, (_, i) => itemOf(`u${i}`));
  const users = Array.from({ length: N * 2 }, (_, i) => itemOf(`r${i}`, { name: `r${i}`, upstream_id: `u${i % N}` }));
  /** A context whose list reads are counted: one pass over the lists per build. */
  function counted() {
    let reads = 0;
    const lists = new Set(['routes', 'streamRoutes', 'services', 'upstreams', 'ssls', 'pluginConfigs', 'consumerGroups', 'consumers', 'globalRules']);
    const ctx = new Proxy(ctxOf({ routes: users }), {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && lists.has(prop)) reads += 1;
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    return { ctx, reads: () => reads };
  }

  it(`is built once for ${N} referenceUse and referencesTo calls on one context, and again for a new context`, () => {
    const one = counted();
    for (const pool of pools) referenceUse('upstreams', pool.id, one.ctx);
    for (const pool of pools) referencesTo('upstreams', pool.id, one.ctx);
    // One pass: each list upstreams are read from, once.
    expect(one.reads()).toBe(referenceLists('upstreams').length);
    expect(referenceUse('upstreams', 'u7', one.ctx)).toEqual({ refs: [{ kind: 'routes', id: 'r507', name: 'r507' }, { kind: 'routes', id: 'r7', name: 'r7' }] });
    const two = counted();
    referenceUse('upstreams', 'u7', two.ctx);
    expect(two.reads()).toBe(referenceLists('upstreams').length);
  });

  it('hands out copies: a caller sorting what it got changes nothing for the next', () => {
    const { ctx } = counted();
    const first = referencesTo('upstreams', 'u3', ctx);
    first.reverse();
    expect(referencesTo('upstreams', 'u3', ctx).map((r) => r.id)).toEqual(['r3', 'r503']);
  });
});

// Fix round 1, R1.6: the table every "what uses it" waits on is what referencesTo reads, kind by kind, so a
// case added there without the table fails here, never a definite "nothing uses it" while a list loads.
describe('referenceLists', () => {
  const KINDS: Kind[] = [
    'routes', 'services', 'upstreams', 'consumers', 'credentials', 'consumer_groups', 'ssls', 'global_rules', 'plugin_configs', 'plugin_metadata', 'protos', 'secrets', 'stream_routes',
  ];
  const LISTS = new Set(['routes', 'streamRoutes', 'services', 'upstreams', 'ssls', 'pluginConfigs', 'consumerGroups', 'consumers', 'globalRules']);
  const item = itemOf('o1', { name: 'o' });
  const full = ctxOf({ routes: [item], streamRoutes: [item], services: [item], upstreams: [item], ssls: [item], pluginConfigs: [item], consumerGroups: [item], consumers: [item], globalRules: [item] });

  it.each(KINDS)('%s: referencesTo reads exactly the lists the table names', (kind) => {
    const read = new Set<string>();
    const ctx = new Proxy(full, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && LISTS.has(prop)) read.add(prop);
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    referencesTo(kind, 'x', ctx);
    expect([...read].sort()).toEqual([...referenceLists(kind)].sort());
  });
});

describe('resolveRef', () => {
  const ctx = ctxOf({ services: [itemOf('s1', { name: 'web' }), itemOf('7')], pluginConfigs: [itemOf('pc1')] });

  it('finds the object a reference field names, numeric ids included', () => {
    expect(resolveRef('services', 's1', ctx)).toEqual({ id: 's1', item: ctx.services[0] });
    expect(resolveRef('services', 7, ctx)).toEqual({ id: '7', item: ctx.services[1] });
    expect(resolveRef('plugin_configs', 'pc1', ctx)?.item).toBe(ctx.pluginConfigs[0]);
  });

  it('keeps the id of a dangling reference, and is undefined for an unset one', () => {
    expect(resolveRef('services', 'gone', ctx)).toEqual({ id: 'gone', item: undefined });
    expect(resolveRef('services', undefined, ctx)).toBeUndefined();
    expect(resolveRef('services', '', ctx)).toBeUndefined();
  });

  // Task 16b item 35: one pass over a list builds its id index; every lookup after that is direct.
  it('reads a list once for any number of lookups, the first of a repeated id wins, and another list is indexed anew', () => {
    const items = Array.from({ length: 500 }, (_, i) => itemOf(`s${i}`));
    let reads = 0;
    const counted = new Proxy([...items, itemOf('s7', { name: 'later twin' })], {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const big = ctxOf({ services: counted });
    for (let i = 0; i < 500; i += 1) expect(resolveRef('services', `s${i}`, big)?.item).toBe(items[i]);
    expect(reads).toBeLessThanOrEqual(501);
    const next = ctxOf({ services: [itemOf('s1', { name: 'new' })] });
    expect(resolveRef('services', 's1', next)?.item?.value.name).toBe('new');
  });
});

describe('labelPairs', () => {
  it('lists string labels in stored order and skips anything else', () => {
    expect(labelPairs({ team: 'core', env: 'dev', n: 1 })).toEqual([['team', 'core'], ['env', 'dev']]);
    expect(labelPairs(undefined)).toEqual([]);
    expect(labelPairs(['a'])).toEqual([]);
  });
});

// Task 16b item 36: whatever shape a stored field has, no resolver throws (a list cell or the palette would crash).
describe('every exported resolver, on odd shapes', () => {
  const ODD: unknown[] = [null, 0, 7, -1, 'x', '', true, [], ['a', 3, null], {}, { a: null }, { nodes: 'x' }];
  const FIELDS = [
    'id', 'name', 'username', 'desc', 'status', 'labels', 'hosts', 'host', 'service_id', 'upstream_id', 'upstream', 'plugins',
    'plugin_config_id', 'group_id', 'snis', 'sni', 'cert', 'certs', 'type', 'client', 'tls', 'nodes', 'discovery_type',
    'service_name', 'validity_end',
  ];
  const shapes: Record<string, unknown>[] = [{}, ...FIELDS.flatMap((field) => ODD.map((odd) => ({ [field]: odd })))];
  const items = shapes.map((value, i) => ({ id: `o${i}`, value: { ...value, id: `o${i}` } }));
  const nested = ODD.map((odd) => ({ upstream: { nodes: odd, tls: odd }, plugins: { 'traffic-split': { rules: odd }, x: odd }, tls: { client_cert_id: odd } }));
  const ctx = ctxOf({
    routes: items, streamRoutes: items, services: items, upstreams: items, ssls: items, pluginConfigs: items,
    consumerGroups: items, consumers: items, globalRules: items,
  });
  // The same lists with the services read failed (routeHostsUnknown, Task 16b-2 item 162).
  const servicesFailed = { ...ctx, failed: { ...ctx.failed, services: true } };
  const HOSTS = ['', '*', '.', '..', '*.', '[', '::', 'a..b', 'Ä.test', '*.*.test', '10.0.0.1.', 'x'.repeat(300)];

  it('lists every exported function once, so a new one is added here', () => {
    expect(Object.keys(resolve).filter((name) => typeof (resolve as Record<string, unknown>)[name] === 'function').sort()).toEqual([
      'asStreamRoute', 'certainPlugins', 'discoveryOf', 'effectivePlugins', 'findInCtx', 'isEnabled', 'labelPairs', 'nameOfValue', 'nodesOf', 'ownUpstream', 'referenceIndex', 'referenceLists', 'referenceUse', 'referencesTo', 'resolveRef',
      'routeHosts', 'routeHostsLoading', 'routeHostsUnknown', 'routeScript', 'servedToClients', 'sniList', 'sslEnd', 'sslExpiries', 'sslForHost', 'sslNotAfter', 'sslsForHost',
      'streamEffectivePlugins', 'superiorOf', 'upstreamSortText', 'upstreamSummary',
    ]);
  });

  it('none throws', () => {
    for (const value of [...shapes, ...nested]) {
      const v = value as Record<string, unknown>;
      expect(() => {
        resolve.nameOfValue(v);
        resolve.isEnabled(v);
        resolve.labelPairs(v.labels);
        resolve.routeHosts(v, ctx);
        resolve.routeHostsLoading(v, ctx);
        resolve.routeHostsUnknown(v, ctx);
        resolve.routeHostsUnknown(v, servicesFailed);
        resolve.routeScript(v, ctx);
        resolve.routeScript(v, servicesFailed);
        resolve.ownUpstream(v, ctx);
        resolve.ownUpstream(v, ctx, true);
        resolve.upstreamSummary(v, ctx);
        resolve.upstreamSummary(v, ctx, 'stream');
        resolve.upstreamSortText(resolve.upstreamSummary(v, ctx));
        resolve.effectivePlugins(v, ctx);
        resolve.streamEffectivePlugins(v, ctx);
        resolve.asStreamRoute(v);
        resolve.certainPlugins(v, ctx);
        resolve.certainPlugins(v, servicesFailed);
        resolve.discoveryOf(v);
        resolve.nodesOf(v);
        resolve.sniList(v);
        resolve.servedToClients(v);
        resolve.sslNotAfter(v);
        resolve.sslEnd(v);
        for (const kind of ['services', 'upstreams', 'plugin_configs', 'consumer_groups', 'consumers', 'routes', 'stream_routes', 'ssls'] as const) {
          resolve.resolveRef(kind, v.id, ctx);
          resolve.findInCtx(kind, String(v.id), ctx);
        }
      }, JSON.stringify(v)).not.toThrow();
    }
    for (const kind of ['upstreams', 'services', 'plugin_configs', 'consumer_groups', 'ssls', 'protos', 'routes'] as const) {
      expect(() => resolve.referencesTo(kind, 'o1', ctx)).not.toThrow();
      expect(() => resolve.referenceIndex(kind, ctx)('o1')).not.toThrow();
    }
    for (const host of HOSTS) expect(() => resolve.sslExpiries(resolve.sslForHost(host, ctx)), host).not.toThrow();
  });
});
