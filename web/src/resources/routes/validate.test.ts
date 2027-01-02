import { describe, expect, it } from 'vitest';
import type { Obj } from '../../api/types';
import { issuesByTab } from '../../editor/issues';
import { t } from '../../i18n';
import { ctxOf, itemOf } from '../../test/ctx';
import { pluginFixture } from '../../test/pluginFixture';
import type { ValidateEnv } from '../registry';
import { addrProblem, hostNotes, hostProblem, routeIssues, uriNotes, uriProblem } from './validate';

const env = (over: Partial<ValidateEnv> = {}): ValidateEnv => ({ isNew: false, ctx: ctxOf(), ...over });
/** A route with something to do, so only the issue under test shows. */
const ok: Obj = { uri: '/a', upstream_id: 'u1' };
const withCtx = env({ ctx: ctxOf({ upstreams: [itemOf('u1')], services: [itemOf('s1')], pluginConfigs: [itemOf('pc1')] }) });
const issues = (draft: Obj, e: ValidateEnv = withCtx) => routeIssues(draft, e).map(({ path, message }) => ({ path, message }));

/** The tabs as the registry defines them, for attribution. */
const TABS = [
  { id: 'general', fields: ['name', 'desc', 'labels', 'priority'] },
  { id: 'matching', fields: ['host', 'hosts', 'uri', 'uris', 'methods', 'remote_addr', 'remote_addrs', 'vars', 'filter_func'] },
  { id: 'upstream', fields: ['service_id', 'upstream_id', 'upstream'] },
  { id: 'plugins', fields: ['plugins', 'plugin_config_id'] },
  { id: 'advanced', fields: ['timeout', 'enable_websocket', 'script', 'script_id'] },
];

describe('routeIssues', () => {
  it('a complete route has none', () => {
    expect(issues(ok)).toEqual([]);
    expect(issues({ uris: ['/a', '/b/*'], hosts: ['a.example', '*.b.example'], remote_addrs: ['10.0.0.1', '10.0.0.0/8', '::1', 'fe80::/10'], service_id: 's1', methods: ['GET', 'PURGE'], priority: 3 })).toEqual([]);
  });

  describe('URIs', () => {
    it('at least one', () => {
      expect(issues({ upstream_id: 'u1' })).toEqual([{ path: 'uri', message: t('rt.issue.noUri') }]);
      expect(issues({ upstream_id: 'u1', uris: [] })).toEqual([{ path: 'uri', message: t('rt.issue.noUri') }]);
    });

    it('a URI not starting with / is APISIX\'s to take: no issue (the URIs box refuses it as it is typed)', () => {
      expect(issues({ ...ok, uri: 'a/*' })).toEqual([]);
      expect(issues({ upstream_id: 'u1', uris: ['/a', 'b'] })).toEqual([]);
    });

    it('uri is at most 4096 characters; the schema sets no length for uris items', () => {
      const long = `/${'a'.repeat(4096)}`;
      expect(issues({ upstream_id: 'u1', uri: long })).toEqual([{ path: 'uri', message: t('rt.issue.uriLong') }]);
      expect(issues({ upstream_id: 'u1', uris: ['/a', long] })).toEqual([]);
    });

    it('uris has no repeats', () => {
      expect(issues({ upstream_id: 'u1', uris: ['/a', '/a'] })).toEqual([{ path: 'uris.1', message: t('rt.issue.twice', { value: '/a' }) }]);
    });

    it('uri and uris together, as APISIX refuses them', () => {
      expect(issues({ ...ok, uris: ['/b', '/c'] })).toEqual([{ path: 'uris', message: t('rt.issue.both', { single: 'uri', plural: 'uris' }) }]);
    });
  });

  describe('hosts and addresses', () => {
    it('host syntax: the schema pattern', () => {
      expect(issues({ ...ok, host: 'a b' })).toEqual([{ path: 'host', message: t('rt.issue.host', { host: 'a b' }) }]);
      expect(issues({ ...ok, hosts: ['ok.example', 'a/b'] })).toEqual([{ path: 'hosts.1', message: t('rt.issue.host', { host: 'a/b' }) }]);
      expect(issues({ ...ok, host: 'a', hosts: ['b'] })).toEqual([{ path: 'hosts', message: t('rt.issue.both', { single: 'host', plural: 'hosts' }) }]);
    });

    it('address syntax: exactly the schema (ip_def: inet_pton for the addresses, its patterns for CIDR)', () => {
      expect(issues({ ...ok, remote_addr: '10.0.0.256' })).toEqual([{ path: 'remote_addr', message: t('rt.issue.addr', { addr: '10.0.0.256' }) }]);
      expect(issues({ ...ok, remote_addrs: ['10.0.0.0/33', 'fe80::1'] })).toEqual([{ path: 'remote_addrs.0', message: t('rt.issue.addr', { addr: '10.0.0.0/33' }) }]);
      // The schema's IPv6/CIDR pattern takes any 1–3 digit prefix; only the box refuses /200 as it is typed.
      for (const accepted of ['fe80::/200', '::/0', '2001:db8::/32', '10.0.0.0/8', '0.0.0.0/0', '::ffff:10.0.0.1']) {
        expect(issues({ ...ok, remote_addr: accepted }), accepted).toEqual([]);
      }
      // The IPv4/CIDR pattern has no leading zeros in the prefix; inet_pton takes no zone id.
      for (const refused of ['10.0.0.0/05', '01.2.3.4', 'fe80::1%eth0', '10.0.0.1/']) {
        expect(issues({ ...ok, remote_addr: refused }), refused).toEqual([{ path: 'remote_addr', message: t('rt.issue.addr', { addr: refused }) }]);
      }
    });

    it('a value listed twice', () => {
      expect(issues({ ...ok, hosts: ['a', 'a'] })).toEqual([{ path: 'hosts.1', message: t('rt.issue.twice', { value: 'a' }) }]);
    });

    // Each answered with 400 on 3.20.
    it.each([
      [{ host: '' }, 'host', () => t('rt.issue.host', { host: '' })],
      [{ host: 5 }, 'host', () => t('rt.issue.text')],
      [{ host: ['a.test'] }, 'host', () => t('rt.issue.text')],
      [{ hosts: 'a.test' }, 'hosts', () => t('rt.issue.list')],
      [{ hosts: [] }, 'hosts', () => t('rt.issue.listEmpty')],
      [{ hosts: {} }, 'hosts', () => t('rt.issue.listEmpty')],
      [{ hosts: ['a.test', 5] }, 'hosts.1', () => t('rt.issue.text')],
      [{ remote_addrs: '10.0.0.1' }, 'remote_addrs', () => t('rt.issue.list')],
      [{ remote_addrs: [] }, 'remote_addrs', () => t('rt.issue.listEmpty')],
      [{ remote_addr: '' }, 'remote_addr', () => t('rt.issue.addr', { addr: '' })],
    ])('one key is text, the other a list of at least one: %j', (part, path, message) => {
      expect(issues({ ...ok, ...part })).toEqual([{ path, message: message() }]);
    });

    it('the same for URIs, of which one is needed', () => {
      expect(issues({ upstream_id: 'u1', uris: ['/a', 5] })).toEqual([{ path: 'uris.1', message: t('rt.issue.text') }]);
      expect(issues({ upstream_id: 'u1', uris: '/a' })).toEqual([{ path: 'uri', message: t('rt.issue.noUri') }]);
      expect(issues({ upstream_id: 'u1', uri: 5 })).toEqual([{ path: 'uri', message: t('rt.issue.noUri') }]);
    });
  });

  it('methods APISIX does not know, or listed twice', () => {
    expect(issues({ ...ok, methods: ['GET', 'get'] })).toEqual([{ path: 'methods', message: t('rt.issue.method', { method: 'get' }) }]);
    expect(issues({ ...ok, methods: ['GET', 'GET'] })).toEqual([{ path: 'methods', message: t('rt.issue.twice', { value: 'GET' }) }]);
  });

  it('methods is a list; an empty one is any method', () => {
    for (const methods of ['GET', { a: 1 }]) expect(issues({ ...ok, methods })).toEqual([{ path: 'methods', message: t('rt.issue.list') }]);
    for (const methods of [[], {}]) expect(issues({ ...ok, methods })).toEqual([]);
  });

  it('priority is a whole number', () => {
    expect(issues({ ...ok, priority: 1.5 })).toEqual([{ path: 'priority', message: t('rt.issue.priority') }]);
  });

  it('timeout needs all three, each above 0', () => {
    expect(issues({ ...ok, timeout: { connect: 3 } })).toEqual([
      { path: 'timeout.send', message: t('rt.issue.timeoutAll') },
      { path: 'timeout.read', message: t('rt.issue.timeoutAll') },
    ]);
    expect(issues({ ...ok, timeout: { connect: 0, send: 1, read: 1 } })).toEqual([{ path: 'timeout.connect', message: t('rt.issue.positive') }]);
  });

  describe('something to do (the schema anyOf: plugins, upstream, upstream_id, service_id or script)', () => {
    const nothing = [{ path: '', message: t('rt.issue.nothing') }];
    it('flags a route with none of them, on the Upstream tab', () => {
      expect(issues({ uri: '/a' })).toEqual(nothing);
      expect(issuesByTab(routeIssues({ uri: '/a' }, withCtx), TABS, 'json').get('upstream')).toHaveLength(1);
    });

    it('a plugin config alone is not enough, as APISIX says', () => {
      expect(issues({ uri: '/a', plugin_config_id: 'pc1' })).toEqual(nothing);
    });

    it.each([
      ['plugins', { plugins: {} }],
      ['an inline upstream', { upstream: { nodes: [{ host: 'h', port: 80, weight: 1 }] } }],
      ['upstream_id', { upstream_id: 'u1' }],
      ['service_id', { service_id: 's1' }],
      ['a script', { script: 'return { access = function() end }' }],
    ])('is satisfied by %s', (_, part) => {
      expect(issues({ uri: '/a', ...part })).toEqual([]);
    });
  });

  it('a script excludes plugins and a plugin config', () => {
    const script = 'return { access = function() end }';
    expect(issues({ uri: '/a', script, plugins: {} })).toEqual([{ path: 'script', message: t('rt.issue.scriptWithPlugins') }]);
    expect(issues({ uri: '/a', script, plugin_config_id: 'pc1' })).toEqual([{ path: 'script', message: t('rt.issue.scriptWithPlugins') }]);
    expect(issues({ uri: '/a', script: 'short' })).toEqual([{ path: 'script', message: t('rt.issue.scriptLength') }]);
  });

  it('filter_func is a Lua function', () => {
    expect(issues({ ...ok, filter_func: 'return true' })).toEqual([{ path: 'filter_func', message: t('rt.issue.filterFunc') }]);
    expect(issues({ ...ok, filter_func: 'function(vars) return true end' })).toEqual([]);
  });

  it('vars is a list', () => {
    expect(issues({ ...ok, vars: { a: 1 } })).toEqual([{ path: 'vars', message: t('rt.issue.vars') }]);
  });

  it('label values: no spaces, not empty', () => {
    expect(issues({ ...ok, labels: { team: 'a b' } })).toEqual([{ path: 'labels', message: t('rt.issue.labels') }]);
  });

  describe('references to objects that do not exist', () => {
    it('flags each once its list has loaded', () => {
      expect(issues({ uri: '/a', upstream_id: 'gone', service_id: 'nope', plugin_config_id: 'none' })).toEqual([
        { path: 'service_id', message: t('rt.issue.missing.service', { id: 'nope' }) },
        { path: 'upstream_id', message: t('rt.issue.missing.upstream', { id: 'gone' }) },
        { path: 'plugin_config_id', message: t('rt.issue.missing.pluginConfig', { id: 'none' }) },
      ]);
    });

    it('not while the list is loading', () => {
      const loading = env({ ctx: ctxOf({ loaded: { upstreams: false, services: false, pluginConfigs: false } }) });
      expect(issues({ uri: '/a', upstream_id: 'gone', service_id: 'nope', plugin_config_id: 'none' }, loading)).toEqual([]);
      // An empty list that has loaded is a list without it.
      expect(issues({ uri: '/a', upstream_id: 'gone' }, env())).toEqual([{ path: 'upstream_id', message: t('rt.issue.missing.upstream', { id: 'gone' }) }]);
    });

    it('a number id matches its object', () => {
      const e = env({ ctx: ctxOf({ upstreams: [itemOf('7')] }) });
      expect(issues({ uri: '/a', upstream_id: 7 }, e)).toEqual([]);
    });
  });

  it('checks an inline upstream, its paths prefixed upstream. and its issues on the Upstream tab', () => {
    const draft = { uri: '/a', upstream: { type: 'chash', nodes: [{ port: 80, weight: 1 }] } };
    const found = routeIssues(draft, withCtx);
    expect(found.map((i) => i.path)).toEqual(['upstream.nodes.0.host', 'upstream.key']);
    expect([...issuesByTab(found, TABS, 'json').keys()]).toEqual(['upstream']);
  });

  it('an empty table is both an array and an object to APISIX: labels [], vars {}, methods {} (fix round 1)', () => {
    expect(routeIssues({ uri: '/a', upstream_id: 'u1', labels: [], vars: {}, methods: {} }, withCtx)).toEqual([]);
    expect(routeIssues({ uri: '/a', upstream_id: 'u1', labels: ['a'] }, withCtx).map((i) => i.path)).toEqual(['labels']);
    expect(routeIssues({ uri: '/a', upstream_id: 'u1', vars: { a: 1 } }, withCtx).map((i) => i.path)).toEqual(['vars']);
    expect(routeIssues({ uri: '/a', upstream_id: 'u1', methods: { a: 1 } }, withCtx).map((i) => i.path)).toEqual(['methods']);
  });

  it('an inline upstream with an empty node list is what APISIX stores, and counts as something to do (Ruling 1)', () => {
    expect(routeIssues({ uri: '/a', upstream: { nodes: [] } }, withCtx)).toEqual([]);
    expect(routeIssues({ uri: '/a', upstream: { nodes: {} } }, withCtx)).toEqual([]);
  });

  it('attributes plugin issues to the Plugins tab', () => {
    const plugins = pluginFixture().http;
    const draft = { uri: '/a', plugins: { 'limit-count': { count: 'x' } } };
    const found = routeIssues(draft, env({ plugins }));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((i) => i.path.startsWith('plugins.limit-count'))).toBe(true);
    expect([...issuesByTab(found, TABS, 'json').keys()]).toEqual(['plugins']);
  });
});

// EXPLORE-33 and 35, LISTS-1, 2 and 12. Asked at 3.20 gateways, with each HTTP router and with match_uri_encoded_slash.
describe('notes on values APISIX takes that do not do what they look like', () => {
  const star = (uri: string, same: string) => t('rt.match.note.star', { uri, same });
  const query = (uri: string, path: string) => t('rt.match.note.query', { uri, path });
  const encoded = (uri: string, path: string) => t('rt.match.note.encoded', { uri, path });

  it('a host is compared without its port', () => {
    const port = (host: string, bare: string) => t('rt.match.note.port', { host, bare });
    expect(hostNotes(['a.test:9080', '*.b.test:80', '[::1]:9080'])).toEqual([port('a.test:9080', 'a.test'), port('*.b.test:80', '*.b.test'), port('[::1]:9080', '[::1]')]);
    expect(hostNotes(['a.test', '*', '*.a.test', '[::1]', '::1', 'fe80::1', 'API.test'])).toEqual([]);
  });

  it('a path is compared decoded, and without its query', () => {
    expect(uriNotes(['/a%20b'])).toEqual([encoded('/a%20b', '/a b')]);
    expect(uriNotes(['/x?x=1'])).toEqual([query('/x?x=1', '/x')]);
    expect(uriNotes(['/a%20b/*?x=1'])).toEqual([query('/a%20b/*?x=1', '/a b/*')]);
    // Plain text, and a % that encodes nothing.
    expect(uriNotes(['/a b', '/é', '/100%', '/50%off', '/%zz', '/%ff'])).toEqual([]);
  });

  it('text right after a * is not compared', () => {
    for (const [uri, same] of [
      ['/static/*.js', '/static/*'],
      ['/foo*bar', '/foo*'],
      // Where no part of the path starts with a *, all that follows the first one.
      ['/foo*bar/c', '/foo*'],
      ['/foo*/c', '/foo*'],
      // Where one does, only what stands between it and the next /.
      ['/x/*b/c', '/x/*/c'],
      ['/x/*.js/*', '/x/*/*'],
      // Not taken as typed, but it may be stored.
      ['*.php', '*'],
    ] as const) {
      expect(uriNotes([uri]), uri).toEqual([star(uri, same)]);
    }
    // After a part that starts with : the text is compared, as a regular expression.
    for (const uri of ['/*', '*', '/a/*', '/a*', '/a/*/b', '*/edit', '/a/:id/*', '/a/:id/b*c']) expect(uriNotes([uri]), uri).toEqual([]);
  });

  it('after a *, an encoded character is not compared either, and a query makes no difference', () => {
    expect(uriNotes(['/a/*%20b'])).toEqual([star('/a/*%20b', '/a/*')]);
    expect(uriNotes(['/a%20b/*.js'])).toEqual([star('/a%20b/*.js', '/a%20b/*'), encoded('/a%20b/*.js', '/a b/*')]);
    expect(uriNotes(['/a/*?x=1'])).toEqual([query('/a/*?x=1', '/a/*')]);
    expect(uriNotes(['/a/*.js?x=1'])).toEqual([star('/a/*.js?x=1', '/a/*'), query('/a/*.js?x=1', '/a/*')]);
  });

  it('a URI that matches every path, beside others', () => {
    const all = (uri: string) => t('rt.match.note.all', { uri });
    expect(uriNotes(['/*', '/a'])).toEqual([all('/*')]);
    expect(uriNotes(['/a', '*'])).toEqual([all('*')]);
    expect(uriNotes(['/a', '/*.js'])).toEqual([all('/*.js'), star('/*.js', '/*')]);
    for (const uris of [['/*'], ['*'], ['/a/*', '/b'], ['*/edit', '/b'], []]) expect(uriNotes(uris), uris.join()).toEqual([]);
  });

  // The router radixtree_uri can match a host with its port; match_uri_encoded_slash: true keeps %2F.
  it('what depends on the configuration of APISIX is said of its defaults', () => {
    for (const [note] of [hostNotes(['a.test:9080']), uriNotes(['/a%2Fb'])]) expect(note).toMatch(/^By default, /);
  });

  // /a/*?x=1 matches a request for it, as every other one under /a/; /x?x=1 a request for /x%3Fx=1.
  it('the note on a query does not say that the URI never matches', () => {
    for (const [note] of [uriNotes(['/a/*?x=1']), uriNotes(['/x?x=1'])]) expect(note).not.toMatch(/never|does not match/);
  });
});

describe('field checks the Matching tab uses', () => {
  it('hostProblem follows the schema pattern', () => {
    for (const ok of ['example.org', '*.example.org', '*', 'a-b_c.d', '[::1]', 'api:8080', '*example.org']) expect(hostProblem(ok), ok).toBeUndefined();
    for (const bad of ['a b', 'a/b', '**.a', 'a.*', 'ä.example', '']) expect(hostProblem(bad), bad).toBeDefined();
  });

  it('uriProblem (as typed): starts with /, at most 4096 characters', () => {
    expect(uriProblem('/a/*')).toBeUndefined();
    expect(uriProblem('a')).toBe(t('rt.issue.uriSlash', { uri: 'a' }));
    expect(uriProblem(`/${'a'.repeat(4096)}`)).toBe(t('rt.issue.uriLong'));
  });

  // Live on 3.20: what follows a * up to the next / is a name APISIX gives that part, not text it compares.
  it('uriProblem: * is every path and */edit every path that ends so; *.php is every path too, so it is not taken as typed', () => {
    for (const ok of ['*', '*/edit', '/*', '/api/*/edit']) expect(uriProblem(ok), ok).toBeUndefined();
    for (const uri of ['*.php', '*foo']) expect(uriProblem(uri), uri).toBe(t('rt.issue.uriStar', { uri }));
  });

  it('addrProblem (as typed): IPv4, IPv6 and CIDR, an IPv6 prefix of at most 128', () => {
    for (const ok of ['1.2.3.4', '10.0.0.0/8', '0.0.0.0/0', '::', '::1', 'fe80::1', '2001:db8::/32', '::ffff:10.0.0.1', '1:2:3:4:5:6:7:8']) expect(addrProblem(ok), ok).toBeUndefined();
    for (const bad of ['1.2.3', '256.1.1.1', '01.2.3.4x', '10.0.0.0/33', '10.0.0.0/05', 'fe80::/200', 'a.b.c.d', '1:2:3:4:5:6:7:8:9', ':::1', 'fe80::1::2', 'host']) expect(addrProblem(bad), bad).toBeDefined();
  });
});
