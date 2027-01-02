import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { idIssues, issueAt, issuesByTab, issuesUnder, ownedKeys, pathOfError, tabOfIssue, withinPath, type Issue } from './issues';

const issues: Issue[] = [
  { path: 'uri', message: 'Enter a URI' },
  { path: 'plugins.limit-count.count', message: 'must be > 0', tab: 'plugins' },
  { path: 'plugins.limit-count', message: 'unknown plugin', tab: 'plugins' },
  { path: 'plugins.limit-countx', message: 'other', tab: 'plugins' },
  { path: '', message: 'object-level' },
  { path: 'upstream.nodes.0.host', message: 'Enter a host' },
];

const tabs = [
  { id: 'general', fields: ['name', 'desc'] },
  { id: 'matching', fields: ['uri', 'uris', 'hosts'] },
  { id: 'upstream', fields: ['upstream', 'upstream_id'] },
  { id: 'plugins', fields: ['plugins'] },
];

describe('issueAt / issuesUnder / withinPath', () => {
  it('issueAt matches the exact path only', () => {
    expect(issueAt(issues, 'uri')).toBe('Enter a URI');
    expect(issueAt(issues, 'plugins.limit-count')).toBe('unknown plugin');
    expect(issueAt(issues, 'plugins')).toBeUndefined();
    expect(issueAt(issues, '')).toBe('object-level');
  });

  it('issuesUnder takes the path itself and everything below it, not siblings sharing a prefix', () => {
    expect(issuesUnder(issues, 'plugins.limit-count').map((i) => i.message)).toEqual(['must be > 0', 'unknown plugin']);
    expect(issuesUnder(issues, '')).toHaveLength(issues.length);
  });

  it('withinPath makes the paths relative to the prefix', () => {
    expect(withinPath(issues, 'upstream')).toEqual([{ path: 'nodes.0.host', message: 'Enter a host' }]);
    expect(withinPath(issues, 'plugins.limit-count').map((i) => i.path)).toEqual(['count', '']);
  });
});

describe('attribution', () => {
  it('uses issue.tab, else the tab owning the first path segment, else the fallback', () => {
    expect(tabOfIssue({ path: 'uri', message: '' }, tabs, 'json')).toBe('matching');
    expect(tabOfIssue({ path: 'upstream.nodes.0.host', message: '' }, tabs, 'json')).toBe('upstream');
    expect(tabOfIssue({ path: 'name', message: '', tab: 'plugins' }, tabs, 'json')).toBe('plugins');
    expect(tabOfIssue({ path: 'x_future', message: '' }, tabs, 'json')).toBe('json');
    expect(tabOfIssue({ path: '', message: '' }, tabs, 'json')).toBe('json');
  });

  it('a tab named by issue.tab that does not exist falls back too', () => {
    expect(tabOfIssue({ path: 'uri', message: '', tab: 'gone' }, tabs, 'json')).toBe('matching');
  });

  it('issuesByTab groups them', () => {
    const by = issuesByTab(issues, tabs, 'json');
    expect(by.get('matching')).toHaveLength(1);
    expect(by.get('plugins')).toHaveLength(3);
    expect(by.get('upstream')).toHaveLength(1);
    expect(by.get('json')).toHaveLength(1);
    expect(by.get('general')).toBeUndefined();
  });
});

describe('a tab that owns the rest (TabDef.restFields)', () => {
  const tabs = [
    { id: 'general', fields: ['name'] },
    { id: 'config', fields: [], rest: true },
  ];
  it('takes every top-level key no tab names, but id', () => {
    expect(tabOfIssue({ path: 'log_format.host', message: '' }, tabs, 'json')).toBe('config');
    expect(tabOfIssue({ path: 'name', message: '' }, tabs, 'json')).toBe('general');
    expect(tabOfIssue({ path: 'id', message: '' }, tabs, 'json')).toBe('json');
    expect(tabOfIssue({ path: '', message: '' }, tabs, 'json')).toBe('json');
  });

  it("owns those keys for the unsaved mark: the draft's and the stored object's", () => {
    expect(ownedKeys(tabs[1] ?? { id: '', fields: [] }, tabs, { id: 'x', name: 'n', a: 1 }, { b: 2 }).sort()).toEqual(['a', 'b']);
    expect(ownedKeys(tabs[0] ?? { id: '', fields: [] }, tabs, { a: 1 }, {})).toEqual(['name']);
  });
});

describe('idIssues: the id in the JSON against the one the object has or gets', () => {
  const ROUTE = { singular: 'Route' };

  it('a stored object’s can’t change', () => {
    expect(idIssues(ROUTE, {}, { id: 'r1', isNew: false, fieldId: '', typedId: 'r1' })).toEqual([]);
    expect(idIssues(ROUTE, {}, { id: 'r1', isNew: false, fieldId: '', typedId: 'r2' })).toEqual([{ path: 'id', message: t('editor.id.changed', { id: 'r1', kind: 'Route' }) }]);
  });

  it('a new object’s must match the ID field, once that holds one', () => {
    expect(idIssues(ROUTE, {}, { isNew: true, fieldId: '', typedId: 'r2' })).toEqual([]);
    expect(idIssues(ROUTE, {}, { isNew: true, fieldId: 'r2', typedId: 'r2' })).toEqual([]);
    expect(idIssues(ROUTE, {}, { isNew: true, fieldId: 'r1', typedId: undefined })).toEqual([]);
    expect(idIssues(ROUTE, {}, { isNew: true, fieldId: 'r1', typedId: 'r2' })).toEqual([{ path: 'id', message: t('editor.id.mismatch', { json: 'r2', id: 'r1' }) }]);
  });

  it('one created under its page’s id must match that', () => {
    expect(idIssues(ROUTE, {}, { id: 'r1', isNew: true, fieldId: '', typedId: 'r1' })).toEqual([]);
    expect(idIssues(ROUTE, {}, { id: 'r1', isNew: true, fieldId: '', typedId: 'r2' })).toEqual([{ path: 'id', message: t('editor.id.notThisPage', { json: 'r2', id: 'r1' }) }]);
  });
});

// APISIX says the same of a route's `vars` (admin/routes.lua 139) and of a plugin's `_meta.filter`
// (plugin.lua 1052), and doesn't name the plugin: what was sent tells them apart, as far as it can.
describe('pathOfError: a condition APISIX could not compile', () => {
  const message = "failed to validate the 'vars' expression: invalid operator 'nope'";
  const filter = { _meta: { filter: [['uri', 'nope', 'x']] } };

  it("the route's vars, when no plugin has a filter", () => {
    expect(pathOfError(message, 'routes', { vars: [['uri', 'nope', 'x']], plugins: { cors: {} } })).toBe('vars');
  });

  it('the one filter, when there are no vars; a consumer’s message has a prefix', () => {
    expect(pathOfError(message, 'routes', { plugins: { cors: filter, gzip: {} } })).toBe('plugins.cors._meta.filter');
    expect(pathOfError(`invalid plugins configuration: ${message}`, 'consumers', { username: 'jo', plugins: { cors: filter } })).toBe('plugins.cors._meta.filter');
  });

  it('the plugins, when only they can be it; nothing, when it may be either', () => {
    expect(pathOfError(message, 'services', { plugins: { cors: filter, gzip: filter } })).toBe('plugins');
    expect(pathOfError(message, 'routes', { vars: [['uri', '==', 'x']], plugins: { cors: filter } })).toBeUndefined();
  });
});

describe('pathOfError: the draft path an APISIX save error is about', () => {
  // Every shape below is quoted from APISIX 3.20 (admin/*.lua, plugin.lua, upstream.lua, ssl.lua).
  const cases: [string, string][] = [
    ['invalid configuration: property "uri" validation failed: wrong type: expected string, got number', 'uri'],
    ['invalid configuration: property "upstream" validation failed: property "nodes" validation failed: expect array to have at least 1 items', 'upstream'],
    ['failed to check the configuration of plugin proxy-rewrite err: property "uri" validation failed: wrong type: expected string, got number', 'plugins.proxy-rewrite'],
    ['invalid plugins configuration: failed to check the configuration of plugin key-auth err: property "key" is required', 'plugins.key-auth'],
    ['failed to check the configuration of stream plugin [limit-conn]: property "conn" is required', 'plugins.limit-conn'],
    ['unknown plugin [no-such]', 'plugins.no-such'],
    ['unknown plugin no-such', 'plugins.no-such'],
    // A sign-in key another consumer or credential has (consumer.lua check_duplicate_key).
    ['duplicate key of plugin key-auth found with consumer: jo', 'plugins.key-auth.key'],
    ['duplicate username of plugin basic-auth found with credential: c1 of consumer: jo', 'plugins.basic-auth.username'],
    ['failed to fetch upstream info by upstream id [u9], response code: 404', 'upstream_id'],
    ['failed to fetch service info by service id [s9], response code: 404', 'service_id'],
    ['failed to fetch plugin config info by plugin config id [p9], response code: 404', 'plugin_config_id'],
    ['failed to fetch consumer group info by consumer group id [g9], response code: 404', 'group_id'],
    ["failed to validate the 'vars' expression: invalid operator 'nope'", 'vars'],
    ["failed to load 'filter_func' string: [string \"x\"]:1: unexpected symbol", 'filter_func'],
    ["'filter_func' should be a function", 'filter_func'],
    ["failed to load 'script' string: [string \"x\"]:1: unexpected symbol", 'script'],
    ["'script' should be a Lua object", 'script'],
    ['failed to parse cert: PEM_read_bio_X509_AUX() failed', 'cert'],
    ['failed to parse key: PEM_read_bio_PrivateKey() failed', 'key'],
    // An SSL's extra pairs and client CA (ssl.lua 123, 208, 217, 230): the SSL editor shows each field.
    ['failed to decrypt previous encrypted key', 'key'],
    ['mismatched number of certs and keys', 'keys'],
    ['failed to handle cert-key pair[1]: failed to parse cert: bad', 'certs.0'],
    ['failed to handle cert-key pair[2]: failed to parse key: PEM_read_bio_PrivateKey() failed', 'keys.1'],
    ['failed to handle cert-key pair[3]: failed to decrypt previous encrypted key', 'keys.2'],
    ['failed to validate client_cert: failed to parse cert: bad', 'client.ca'],
    // A stream route's (stream/router/ip_port.lua, stream/xrpc.lua, admin/stream_routes.lua).
    ['invalid remote_addr: fe80::/200', 'remote_addr'],
    ['invalid server_addr: :/8', 'server_addr'],
    ['unknown protocol [redis]', 'protocol.name'],
    ['stream route can not set itself as superior_id', 'protocol.superior_id'],
    ['failed to fetch stream routes[sr9], response code: 404', 'protocol.superior_id'],
    ['protocol mismatch: subordinate protocol [dubbo] does not match superior protocol [redis]', 'protocol.name'],
  ];
  for (const [message, path] of cases) {
    it(`${path} ← ${message.slice(0, 60)}`, () => expect(pathOfError(message)).toBe(path));
  }

  it('a proto APISIX cannot compile goes to its content (admin/proto.lua 33–36)', () => {
    expect(pathOfError('invalid content: [string "filename for loaded"]:1: syntax error')).toBe('content');
  });

  it("a plugin another global rule holds goes to the plugin (admin/global_rules.lua 72–76)", () => {
    expect(pathOfError("plugin 'request-id' already exists in global rule with id 'default'")).toBe('plugins.request-id');
  });

  // apisix/upstream.lua 651–663, 701–716 (apisix_ssl.validate): an SSL's words, about an upstream's client certificate, its key or a CA.
  it("what is said of an upstream's certificates goes to its tls, never to the fields of an SSL", () => {
    for (const [message, field] of [
      ['failed to parse key: PEM_read_bio_PrivateKey() failed', 'tls.client_key'],
      ['failed to decrypt previous encrypted key', 'tls.client_key'],
      ['failed to parse cert: PEM_read_bio_X509_AUX() failed', 'tls'],
      ['failed to fetch ssl info by ssl id [gone], response code: 404', 'tls.client_cert_id'],
      ['failed to fetch ssl info by ssl id [server-one], wrong ssl type', 'tls.client_cert_id'],
    ] as const) {
      expect(pathOfError(message, 'upstreams'), message).toBe(field);
      for (const kind of ['routes', 'services', 'stream_routes'] as const) expect(pathOfError(message, kind), `${kind}: ${message}`).toBe(`upstream.${field}`);
    }
    expect(pathOfError('failed to parse cert: PEM_read_bio_X509_AUX() failed', 'ssls')).toBe('cert');
    expect(pathOfError('failed to parse key: PEM_read_bio_PrivateKey() failed', 'ssls')).toBe('key');
  });

  it('names no field when it is not sure: a property mentioned anywhere but at the start, two candidate fields, no field at all', () => {
    for (const message of [
      'only one of host or hosts is allowed',
      'only one of remote_addr or remote_addrs is allowed',
      'failed to check token: invalid method for role viewer',
      'wrong route id',
      'invalid configuration: value should match only one schema, but matches none',
      'something else: property "uri" validation failed',
      'invalid plugins configuration: plugin limit-count is not allowed here',
      '`upstream_host` can\'t be empty when `pass_host` is `rewrite`',
    ]) {
      expect(pathOfError(message), message).toBeUndefined();
    }
    expect(pathOfError(undefined)).toBeUndefined();
  });
});
