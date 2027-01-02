// What a name says about the value below it: a credential is masked wherever it is stored, also where
// APISIX's schema doesn't list the field (an Authorization header in proxy-rewrite), while a field that
// only names a header, a cookie or a key stays readable.
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { encryptOf } from '../plugins/secrets';
import { SCHEMAS, SECRET_FIELDS } from '../resources/secrets/schemas';
import { everySchema, schemaOf } from '../test/pluginFixture';
import { deref, isObj } from './refs';
import { hideNeverShown, isSecretEntry, isSecretTextName, keyMaterialIn, MASK, redactSecrets } from './secrets';

const shown = (value: unknown, schema?: Obj) => redactSecrets(value, '', [], schema).value;

describe('a secret by its name', () => {
  it.each<[key: string, value: unknown, field: boolean, entry: boolean]>([
    // Whatever they hold, as a field of the schema or as an entry of a map.
    ['client_secret', 'x', true, true],
    ['X-Api-Token', 'x', true, true],
    ['db_passwd', 'x', true, true],
    ['passphrase', 'x', true, true],
    // A text (or a number, or a list) only: a group or a flag of that name is none.
    ['authorization', 'Basic eA==', true, true],
    ['http_proxy_authorization', 'Basic eA==', true, true],
    ['authorization', { aws_region: 'us-east-1' }, false, false],
    ['api_key', 'x', true, true],
    ['X-API-Key', 12345, true, true],
    ['x-goog-api-key', ['a', 'b'], true, true],
    ['openaiApiKey', 'x', true, true],
    ['credential', 'x', true, true],
    ['hide_credentials', true, false, false],
    // The name of a header or a parameter: as a field of its own it says which cookie, or whose key.
    ['cookie', 'session=1', false, true],
    ['Cookie', 'session=1', false, true],
    ['Ocp-Apim-Subscription-Key', 'x', false, true],
    ['access_key', 'AKIA', false, true],
    // No secret: a cookie every client is sent, another kind of key, a name, an id, a number of LLM tokens.
    ['Set-Cookie', 'theme=dark', false, false],
    ['Idempotency-Key', 'x', false, false],
    ['key', 'remote_addr', false, false],
    ['api_key_id', 'x', false, false],
    ['token_endpoint', 'https://idp/token', false, false],
    ['max_tokens', 1024, false, false],
    ['llm_prompt_tokens', ['route_id'], false, false],
    ['max_completion_tokens', 1024, false, false],
    ['max_new_tokens', 1024, false, false],
    // Not every plural is a count, and a count beside a secret word saves nothing.
    ['tokens', ['x'], true, true],
    ['api_tokens', ['x'], true, true],
    ['admin_tokens', ['x'], true, true],
    ['new_tokens', ['x'], true, true],
    ['max_tokens_secret', 'x', true, true],
  ])('%s: %j', (key, value, field, entry) => {
    expect({ field: isSecretEntry(key, value, true), entry: isSecretEntry(key, value, false) }).toEqual({ field, entry });
  });

  it('a value that is only a variable says where the secret comes from, and stays readable under a header’s name', () => {
    const log_format = { cookie: '$http_cookie', authorization: '${http_authorization}', api_key: 'sk-1', host: '$host' };
    expect(shown({ log_format }, schemaOf('http-logger'))).toEqual({ log_format: { ...log_format, api_key: MASK } });
  });
});

describe('key material in a PEM box (the SSL editor and the upstream form)', () => {
  it.each<[text: string, material: ReturnType<typeof keyMaterialIn>]>([
    ['-----BEGIN PRIVATE KEY-----\nMII', 'key'],
    ['-----BEGIN ENCRYPTED PRIVATE KEY-----\nMII', 'key'],
    // The end of a key alone: enough of an RSA one to work out the rest.
    ['abc=\n-----END RSA PRIVATE KEY-----', 'key'],
    ['-----BEGIN CERTIFICATE-----\nMII\n-----END CERTIFICATE-----', undefined],
    ['-----BEGIN PUBLIC KEY-----\nMII\n-----END PUBLIC KEY-----', undefined],
    [`${MASK}\n-----BEGIN PRIVATE KEY-----`, 'marker'],
  ])('%j: %s', (text, material) => expect(keyMaterialIn(text)).toBe(material));
});

describe('numbers of LLM tokens are no secrets', () => {
  it('prometheus: the labels left out of a token metric', () => {
    const metadata = { disabled_labels: { llm_prompt_tokens: ['route_id'], llm_completion_tokens: ['node'], http_status: ['code'] } };
    expect(redactSecrets(metadata, '', [], schemaOf('prometheus', 'metadata_schema'))).toEqual({ value: metadata, redacted: false });
  });

  it('ai-proxy: a limit its options take without declaring it', () => {
    const conf = { provider: 'openai', auth: { header: { Authorization: 'Bearer x' } }, options: { model: 'gpt-5', max_completion_tokens: 1024 } };
    expect(shown(conf, schemaOf('ai-proxy'))).toEqual({ ...conf, auth: { header: { Authorization: MASK } } });
  });
});

describe('a number in a map whose name says secret is judged by its type under any key', () => {
  const schema: Obj = { type: 'object', properties: { token_limits: { type: 'object', properties: {}, additionalProperties: { type: 'integer' } } } };
  it.each(['x', 'constructor', '__proto__'])('%s', (key) => {
    const value = { token_limits: Object.fromEntries([[key, 5]]) };
    expect(JSON.stringify(redactSecrets(value, '', [], schema))).toBe(JSON.stringify({ value, redacted: false }));
  });
});

describe('an empty secret', () => {
  it('reads as empty, not as one that is set: by its name, by its path, in a list and a map', () => {
    const conf = { password: '', tokens: ['', 'x'], auth: { header: { 'X-A': '' } } };
    expect(redactSecrets(conf, '', ['auth.header'])).toEqual({ value: { ...conf, tokens: ['', MASK] }, redacted: true });
    expect(redactSecrets({ password: '' }, '', [])).toEqual({ value: { password: '' }, redacted: false });
    expect(redactSecrets('', 'redis_password', ['redis_password'])).toEqual({ value: '', redacted: false });
  });

  it('also where no view ever shows the value (client_key)', () => {
    expect(hideNeverShown({ tls: { client_key: '' } })).toEqual({ value: { tls: { client_key: '' } }, hidden: false });
  });
});

/** The maps of 3.20 that hold headers and are not in their plugin's encrypt_fields, as a config with `headers` in that place. */
const HEADER_MAPS: [plugin: string, at: string, config: (headers: Obj) => Obj][] = [
  ['proxy-rewrite', 'headers', (headers) => ({ headers })],
  ['proxy-rewrite', 'headers.set', (set) => ({ headers: { set, remove: ['Authorization', 'Cookie'] } })],
  ['proxy-rewrite', 'headers.add', (add) => ({ headers: { add } })],
  ['response-rewrite', 'headers', (headers) => ({ headers })],
  ['response-rewrite', 'headers.set', (set) => ({ headers: { set } })],
  ['forward-auth', 'extra_headers', (extra_headers) => ({ uri: 'http://auth', request_headers: ['Authorization', 'Cookie'], extra_headers })],
  ['oas-validator', 'spec_url_request_headers', (spec_url_request_headers) => ({ spec_url: 'https://x', spec_url_request_headers })],
  ['openapi-to-mcp', 'headers', (headers) => ({ headers })],
  ['fault-injection', 'abort.headers', (headers) => ({ abort: { http_status: 403, headers } })],
  ['mocking', 'response_headers', (response_headers) => ({ response_headers })],
  ['echo', 'headers', (headers) => ({ headers })],
  ['traffic-label', 'rules.actions.set_headers', (set_headers) => ({ rules: [{ actions: [{ set_headers }] }] })],
];

describe('a credential in a map of headers', () => {
  const headers = { Authorization: 'Basic dTpw', 'Proxy-Authorization': 'Basic dTpx', Cookie: 'sid=1', 'X-Api-Key': 'k1', apikey: 'k2', 'X-Trace': 'on' };
  const masked = { Authorization: MASK, 'Proxy-Authorization': MASK, Cookie: MASK, 'X-Api-Key': MASK, apikey: MASK, 'X-Trace': 'on' };

  it.each(HEADER_MAPS)('%s %s: masked, every other header readable', (plugin, _at, config) => {
    expect(shown(config(headers), schemaOf(plugin))).toEqual(config(masked));
  });

  it('a header given several values: each', () => {
    expect(shown({ headers: { add: { Cookie: ['a=1', 'b=2'], 'X-Trace': ['on', 'off'] } } }, schemaOf('proxy-rewrite'))).toEqual({
      headers: { add: { Cookie: [MASK, MASK], 'X-Trace': ['on', 'off'] } },
    });
  });
});

describe('over every 3.20 schema', () => {
  /** Every field a schema declares as text, with its dotted path. */
  function textFields(schema: Obj): { key: string; path: string }[] {
    const out = new Map<string, string>();
    const walk = (raw: unknown, path: string[], depth: number) => {
      const s = deref(schema, raw);
      if (!s || depth > 14) return;
      for (const [key, sub] of Object.entries(isObj(s.properties) ? s.properties : {})) {
        const here = [...path, key];
        const own = deref(schema, sub);
        if (own && [own.type].flat().includes('string') && !own.enum) out.set(here.join('.'), key);
        walk(sub, here, depth + 1);
      }
      for (const [name, sub] of Object.entries(isObj(s.patternProperties) ? s.patternProperties : {})) walk(sub, [...path, name], depth + 1);
      for (const part of [s.items, s.then, s.else, s.additionalProperties, ...[s.allOf, s.anyOf, s.oneOf].flat(), ...Object.values(isObj(s.dependencies) ? s.dependencies : {})]) if (isObj(part)) walk(part, path, depth + 1);
    };
    walk(schema, [], 0);
    return [...out].map(([path, key]) => ({ key, path }));
  }

  // So no field that only names a header, a cookie or a key is masked by mistake. A name that turns up here
  // on an upgrade of APISIX is a credential its schema leaves out, or one the name rule must not match.
  it('no text field is masked for its name alone: each one named like a credential is listed by its schema', () => {
    const named: string[] = [];
    const fields: string[] = [];
    const collect = (label: string, schema: Obj, listed: readonly string[]) => {
      for (const { key, path } of textFields(schema)) {
        fields.push(path);
        if (isSecretTextName(key) && !listed.includes(path)) named.push(`${label} ${path}`);
      }
    };
    for (const { plugin, label, schema } of everySchema()) collect(label, schema, encryptOf(schema, plugin));
    for (const manager of Object.keys(SCHEMAS) as (keyof typeof SCHEMAS)[]) collect(manager, SCHEMAS[manager], SECRET_FIELDS[manager]);
    expect(named).toEqual([]);
    // The walk reaches the nested ones.
    expect(fields).toEqual(expect.arrayContaining(['session.cookie_name', 'proxy_opts.http_proxy_authorization', 'instances.auth.aws.session_token', 'auth_config.private_key']));
  });

  it.each<[string, 'schema' | 'consumer_schema', Obj]>([
    ['jwt-auth', 'schema', { header: 'authorization', cookie: 'jwt', query: 'jwt', key_claim_name: 'key', hide_credentials: true }],
    ['key-auth', 'schema', { header: 'apikey', query: 'apikey', hide_credentials: true }],
    ['openid-connect', 'schema', { client_id: 'c', session: { cookie_name: 'session', cookie: { lifetime: 3600 } }, token_endpoint_auth_method: 'private_key_jwt' }],
    ['aws-lambda', 'schema', { function_uri: 'https://f', authorization: { iam: { aws_region: 'us-east-1', service: 'execute-api' } } }],
    ['azure-functions', 'schema', { function_uri: 'https://f', authorization: { clientid: 'c' } }],
    ['rocketmq-logger', 'schema', { nameserver_list: ['a:1'], topic: 't', access_key: 'acl-user' }],
    ['dingtalk-auth', 'schema', { app_key: 'public-id' }],
    ['limit-count', 'schema', { key: 'http_authorization', key_type: 'var', group: 'g' }],
  ])('%s: a field that only names a header, a cookie, a key or an account stays readable', (plugin, kind, config) => {
    expect(shown(config, schemaOf(plugin, kind))).toEqual(config);
  });
});
