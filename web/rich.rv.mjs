// One full object of every kind, for the phone pictures. Never committed.
import { EC_PAIR, RSA_PAIR } from './src/test/pairs.ts';
import { RSA_LEAF, RSA_CA } from './src/test/certs.ts';
const plugins = {
  'limit-count': { count: 1000, time_window: 60, rejected_code: 429, rejected_msg: 'Too many requests, please try again in a minute', key_type: 'var_combination', key: '$consumer_name $remote_addr', policy: 'redis', redis_host: 'redis-primary.internal.example.org', redis_password: 'hunter2', _meta: { priority: 1200, filter: [['arg_debug', '==', '1']] } },
  'proxy-rewrite': { regex_uri: ['^/v2/(.*)', '/$1', '^/a-very-long-prefix-for-the-partner-api/(.*)', '/partners/$1'], headers: { set: { 'X-Forwarded-Prefix': '/v2', 'X-Request-Origin-Region': 'eu-central-1' }, add: { 'X-Via': 'apisix' }, remove: ['X-Debug', 'X-Internal-Token'] } },
  'cors': { allow_origins: 'https://www.apiaight.test,https://partners.apiaight.test', allow_methods: 'GET,POST', max_age: 600, _meta: { disable: true } },
  'traffic-split': { rules: [{ match: [{ vars: [['arg_name', '==', 'jack']] }], weighted_upstreams: [{ upstream: { name: 'canary', type: 'roundrobin', nodes: { '10.0.9.1:80': 1 } }, weight: 2 }, { weight: 8 }] }, { weighted_upstreams: [{ upstream_id: 'web-pool', weight: 1 }] }] },
  'key-auth': { hide_credentials: true },
  'ip-restriction': { whitelist: ['10.0.0.0/8', '192.168.0.0/16', '2001:db8::/32'], message: 'Your address is not allowed here' },
  'openid-connect': { client_id: 'storefront', client_secret: 'abc', discovery: 'https://login.example.org/realms/storefront/.well-known/openid-configuration', scope: 'openid profile', bearer_only: true },
  'request-validation': { body_schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  'serverless-pre-function': { phase: 'rewrite', functions: ['return function(conf, ctx) ngx.log(ngx.WARN, "a long line of Lua that will not fit on a phone at all") end'] },
};
const node = (host, port, weight, extra = {}) => ({ host, port, weight, ...extra });
const checks = {
  active: { type: 'https', http_path: '/healthz', host: 'health.internal.example.org', timeout: 2, concurrency: 5, https_verify_certificate: false, req_headers: ['User-Agent: probe', 'X-Checked-By: apisix'], healthy: { interval: 2, successes: 1, http_statuses: [200, 204] }, unhealthy: { interval: 1, http_failures: 3, tcp_failures: 2, timeouts: 3, http_statuses: [429, 500, 503] } },
  passive: { type: 'http', healthy: { http_statuses: [200, 201, 202, 302], successes: 3 }, unhealthy: { http_statuses: [500, 502, 503], http_failures: 3, tcp_failures: 3, timeouts: 7 } },
};
const nodes = [node('backend-primary.eu-central-1.internal.example.org', 8443, 10), node('10.0.0.12', 8080, 5, { priority: 1 }), node('10.0.0.13', 8080, 0), node('10.0.0.14', 8080, 1, { priority: -1 })];
const PROTO = 'syntax = "proto3";\n\npackage helloworld;\n\n// A comment long enough to run past the right edge of a phone held upright in one hand.\nservice Greeter {\n  rpc SayHello (HelloRequest) returns (HelloReply) {}\n}\n\nmessage HelloRequest {\n  string name = 1;\n}\n\nmessage HelloReply {\n  string message = 1;\n}\n';
export const OBJECTS = [
  ['upstreams/m-upstream', { name: 'payments-backend-eu-central-1', desc: 'The payment service in Frankfurt, behind the second firewall', labels: { team: 'payments', env: 'production', region: 'eu-central-1' }, type: 'chash', hash_on: 'header', key: 'x-user-id', scheme: 'https', pass_host: 'rewrite', upstream_host: 'payments.internal.example.org', nodes, retries: 2, retry_timeout: 5, timeout: { connect: 3, send: 10, read: 30 }, keepalive_pool: { size: 64, idle_timeout: 60, requests: 1000 }, checks, tls: { client_cert: EC_PAIR.cert, client_key: EC_PAIR.key, verify: false } }],
  ['upstreams/m-map', { name: 'map-nodes', type: 'roundrobin', nodes: { '10.0.0.1:8080': 1, '10.0.0.2:8080': 3 } }],
  ['upstreams/m-discovery', { name: 'discovered', type: 'least_conn', discovery_type: 'nacos', service_name: 'APISIX-NACOS-PAYMENTS', discovery_args: { namespace_id: 'public-production', group_name: 'PAYMENTS_GROUP' } }],
  ['services/m-service', { name: 'storefront-and-partner-api', desc: 'Everything the shop and its partners call', labels: { team: 'shop', env: 'production' }, hosts: ['shop.example.org', 'partners.shop.example.org', '*.eu-central-1.shop.example.org'], upstream_id: 'm-upstream', enable_websocket: true, plugins: { gzip: { comp_level: 5 }, 'limit-count': { count: 50, time_window: 60, rejected_code: 429, key: 'remote_addr' }, 'prometheus': {} } }],
  ['plugin_configs/m-config', { name: 'headers-and-limits', desc: 'Shared by the partner routes', labels: { team: 'shop' }, plugins: { 'response-rewrite': { headers: { set: { 'X-Served-By': 'apisix' } } }, 'limit-req': { rate: 10, burst: 5, key: 'remote_addr' } } }],
  ['consumer_groups/m-group', { name: 'partners-with-high-volume', desc: 'They may call a lot', labels: { tier: 'gold' }, plugins: { 'limit-count': { count: 100000, time_window: 3600, rejected_code: 429, group: 'gold' } } }],
  ['consumers', { username: 'm_consumer', desc: 'The mobile app', labels: { team: 'mobile' }, group_id: 'm-group', plugins: { 'limit-conn': { conn: 10, burst: 5, default_conn_delay: 0.1, key: 'remote_addr' } } }],
  ['consumers/m_consumer/credentials/m-cred', { name: 'The app’s key', desc: 'Rotated every quarter', labels: { rotated: '2026-Q4' }, plugins: { 'key-auth': { key: 'a-very-secret-key-for-the-app' } } }],
  ['consumers/m_consumer/credentials/m-cred-2', { plugins: { 'basic-auth': { username: 'mobile', password: 'hunter2' } } }],
  ['ssls/m-ssl', { type: 'server', snis: ['rotated.apiaight.test', '*.rotated.apiaight.test', 'missing.example.org'], cert: EC_PAIR.cert, key: EC_PAIR.key, certs: [RSA_PAIR.cert], keys: [RSA_PAIR.key], labels: { env: 'production', managed_by: 'certbot' }, client: { ca: RSA_CA, depth: 2, skip_mtls_uri_regex: ['/healthz', '/public/.*'] }, ssl_protocols: ['TLSv1.2', 'TLSv1.3'] }],
  ['ssls/m-client', { type: 'client', cert: EC_PAIR.cert, key: EC_PAIR.key }],
  ['protos/m-proto', { name: 'greeter', desc: 'The greeter’s messages', content: PROTO }],
  ['routes/m-route', { name: 'partner-api-with-a-name-that-goes-on-for-a-while', desc: 'Everything partners call, rewritten to the old paths', labels: { team: 'shop', env: 'production', 'managed-by': 'terraform' }, hosts: ['api.shop.example.org', 'partners.eu-central-1.shop.example.org'], uris: ['/v2/*', '/a-very-long-prefix-for-the-partner-api/*'], methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], priority: 10, remote_addrs: ['10.0.0.0/8', '192.168.0.0/16', '2001:db8::/32'], vars: [['http_x_tenant', '~~', '^[a-z0-9-]+$'], ['arg_version', '!', 'in', ['1', '2', 'preview-2026']], ['cookie_age', '>=', 18]], service_id: 'm-service', plugin_config_id: 'm-config', timeout: { connect: 2, send: 5, read: 30 }, enable_websocket: true, filter_func: 'function(vars) return vars["arg_debug"] ~= "1" end', plugins, upstream: { name: 'inline', type: 'roundrobin', nodes: nodes.slice(0, 3), checks: { active: checks.active }, timeout: { connect: 1, send: 1, read: 1 } } }],
  ['routes/m-script', { name: 'scripted', uri: '/scripted', script: 'local _M = {}\n\nfunction _M.access(api_ctx)\n    ngx.log(ngx.INFO, "a long line of Lua that will not fit on a phone at all")\nend\n\nreturn _M\n', upstream_id: 'web-pool' }],
  ['routes/m-vars', { name: 'grouped-conditions', uri: '/grouped', vars: [['OR', ['arg_name', '==', 'jack'], ['AND', ['arg_age', '>', 18], ['http_x_tenant', 'in', ['a', 'b']]]]], upstream_id: 'm-upstream', status: 0 }],
  ['global_rules/m-rule', { plugins: { prometheus: { prefer_name: true }, 'http-logger': { uri: 'https://logs.internal.example.org:8443/v1/ingest/apisix', batch_max_size: 500, auth_header: 'Bearer abc' } } }],
  ['plugin_metadata/http-logger', { log_format: { '@timestamp': '$time_iso8601', host: '$host', client_ip: '$remote_addr', route_id: '$route_id' } }],
  ['stream_routes/m-stream', { name: 'mqtt-over-tls', desc: 'Devices in the field', labels: { team: 'iot' }, remote_addr: '192.0.2.0/24', server_addr: '127.0.0.1', server_port: 9100, sni: 'mqtt.eu-central-1.example.org', upstream: { type: 'roundrobin', nodes: nodes.slice(0, 2), scheme: 'tls' }, plugins: { 'limit-conn': { conn: 100, burst: 50, default_conn_delay: 0.1, key: 'remote_addr' }, 'mqtt-proxy': { protocol_name: 'MQTT', protocol_level: 4 } } }],
  ['secrets/vault/m-secret', { uri: 'https://vault.eu-central-1.internal.example.org:8200', prefix: 'kv/apisix', token: 'hvs.secret', namespace: 'payments' }],
  ['secrets/aws/m-secret', { access_key_id: 'AKIAEXAMPLE', secret_access_key: 'abc', region: 'eu-central-1', endpoint_url: 'http://127.0.0.1:4566' }],
  ['secrets/gcp/m-secret', { auth_config: { client_email: 'apisix@payments-production.iam.gserviceaccount.com', private_key: RSA_PAIR.key, project_id: 'payments-production', scope: ['https://www.googleapis.com/auth/cloud-platform'] }, ssl_verify: true }],
];
export async function rich(admin, key, force) {
  const call = async (method, path, body) => { const r = await fetch(`${admin}/apisix/admin/${path}`, { method, headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { ok: r.ok, status: r.status, text: await r.text() }; };
  if (!force && (await call('GET', 'secrets/gcp/m-secret')).ok && (await call('GET', 'routes/m-route')).ok) return;
  for (const [path, body] of OBJECTS) { const r = await call('PUT', path, body); if (!r.ok) console.log(`NOT STORED ${path}: ${r.status} ${r.text.slice(0, 300)}`); }
}
