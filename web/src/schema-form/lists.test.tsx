// Lists shown as tags in a plugin's form: where a comma separates two items and where it is part of one.
// A pattern split at its comma is two other patterns: a uri-blocker rule "(union|select).{0,20}from" was
// saved as two that never match, and the blocker was off (SSL-2).
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { everySchema, schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';
import { analyze, type Node, type ObjectPart } from './analyze';

/** Every list shown as tags in `node`, with its path ("checks.active.req_headers"; a list's rows and a map's entries add nothing). */
function tagLists(node: Node, path: string): [string, Extract<Node, { kind: 'array-scalar' }>][] {
  const part = (p: ObjectPart): ReturnType<typeof tagLists> => [
    ...p.props.flatMap((prop) => tagLists(prop.node, path === '' ? prop.key : `${path}.${prop.key}`)),
    ...p.conditionals.flatMap((c) => [c.then, c.else].flatMap((x) => (x ? part(x) : []))),
  ];
  switch (node.kind) {
    case 'array-scalar':
      return [[path, node]];
    case 'array-object':
      return tagLists(node.item, path);
    case 'map':
      return tagLists(node.value, path);
    case 'variant':
      return node.options.flatMap((o) => tagLists(o.node, path));
    case 'object':
      return part(node);
    default:
      return [];
  }
}

/** The lists of APISIX 3.20's plugins whose items are text or numbers of any form (not fixed values, IP addresses or numbers only). */
const openLists = (freeText: boolean) => [
  ...new Set(
    everySchema().flatMap(({ plugin, schema }) =>
      tagLists(analyze(schema), '')
        .filter(([, list]) => (list.item.kind === 'string' ? !list.item.enum && !list.item.accepts : list.item.kind === 'number' && list.item.orText))
        .filter(([, list]) => (list.freeText === true) === freeText)
        .map(([path]) => `${plugin} ${path}`),
    ),
  ),
].sort();

describe('which lists hold free text, by the 3.20 schemas', () => {
  // A list of a later APISIX turns up in one of the two: put it where its values belong.
  it('patterns, user agents, header lines and values, sentences, Keycloak permissions ("resource#scope a, scope b")', () => {
    expect(openLists(true)).toEqual([
      'ai-prompt-guard allow_patterns',
      'ai-prompt-guard deny_patterns',
      'ai-proxy-multi instances.checks.active.req_headers',
      'ai-proxy-multi instances.examples',
      'authz-keycloak permissions',
      'cors allow_origins_by_regex',
      'cors timing_allow_origins_by_regex',
      'proxy-rewrite headers.add',
      'proxy-rewrite headers.set',
      'proxy-rewrite regex_uri',
      'redirect regex_uri',
      'response-rewrite headers.add',
      'traffic-split rules.weighted_upstreams.upstream.checks.active.req_headers',
      'ua-restriction allowlist',
      'ua-restriction denylist',
      'uri-blocker block_rules',
    ]);
  });

  it('not names, addresses and the like: there a comma separates', () => {
    expect(openLists(false)).toEqual([
      'acl allow_labels',
      'acl deny_labels',
      'ai-cache cache_key.include_vars',
      'ai-rate-limiting redis_cluster_nodes',
      'clickhouse-logger endpoint_addrs',
      'consumer-restriction blacklist',
      'consumer-restriction whitelist',
      'cors allow_origins_by_metadata',
      'datadog constant_tags',
      'degraphql variables',
      'elasticsearch-logger endpoint_addrs',
      'forward-auth client_headers',
      'forward-auth request_headers',
      'forward-auth upstream_headers',
      'google-cloud-logging auth_config.scope',
      'google-cloud-logging auth_config.scopes',
      'graphql-limit-count redis_cluster_nodes',
      'gzip types',
      'hmac-auth signed_headers',
      'lago endpoint_addrs',
      'limit-conn redis_cluster_nodes',
      'limit-count redis_cluster_nodes',
      'limit-req redis_cluster_nodes',
      'loggly tags',
      'loki-logger endpoint_addrs',
      'opa send_headers_upstream',
      'openapi-to-mcp allowed_origins',
      'openapi-to-mcp allowed_ref_hosts',
      'openid-connect claim_validator.issuer.valid_issuers',
      'openid-connect introspection_addon_headers',
      'openid-connect required_scopes',
      'openid-connect upstream_headers.path',
      'proxy-cache cache_bypass',
      'proxy-cache cache_key',
      'proxy-cache no_cache',
      'proxy-rewrite headers.remove',
      'referer-restriction blacklist',
      'referer-restriction whitelist',
      'response-rewrite headers.remove',
      'rocketmq-logger nameserver_list',
      'saml-auth idp_issuers',
      'saml-auth sp_audiences',
      'traffic-split rules.weighted_upstreams.upstream.discovery_args.cluster_ids',
    ]);
  });

  it('in a plugin of your own: by the name, unless the description speaks of patterns; in doubt it is text', () => {
    const list = (key: string, items: Obj, description?: string) => {
      const [found] = tagLists(analyze({ type: 'object', properties: { [key]: { type: 'array', items, description } } }), '');
      return found?.[1].freeText === true;
    };
    const text: Obj = { type: 'string' };
    expect(list('allowed_hosts', text)).toBe(false);
    expect(list('allowed_hosts', text, 'Regular expressions of the hosts let in')).toBe(true);
    expect(list('blocked_words', text)).toBe(true);
    expect(list('blocked_words', { type: 'string', enum: ['a', 'b'] })).toBe(false);
    expect(list('codes', { type: 'integer' })).toBe(false);
  });
});

describe('typing in them', () => {
  /** The list's box; its name goes on when the field is required. */
  const box = (name: string) => screen.getByRole('textbox', { name: new RegExp(`^${name}`) });
  it('uri-blocker: a rule with a comma is one rule', async () => {
    const form = renderSchemaForm(schemaOf('uri-blocker'), {});
    await form.user.type(box('block_rules'), '(union|select).{{0,20}from{Enter}');
    expect(form.value()).toEqual({ block_rules: ['(union|select).{0,20}from'] });
  });

  it('ua-restriction: a pasted user agent is one entry', async () => {
    const form = renderSchemaForm(schemaOf('ua-restriction'), {});
    await form.user.click(box('denylist'));
    await form.user.paste('AppleWebKit/537.36 \\(KHTML, like Gecko\\)');
    await form.user.keyboard('{Enter}');
    expect(form.value()).toEqual({ denylist: ['AppleWebKit/537.36 \\(KHTML, like Gecko\\)'] });
  });

  it('proxy-rewrite: two rules of regex_uri can share a template (the list is pairs; a dropped repeat shifted every pair after it)', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), { regex_uri: ['^/v1/(.*)', '/$1'] });
    await form.user.type(box('regex_uri'), '^/v2/(.*){Enter}/$1{Enter}');
    expect(form.value()).toEqual({ regex_uri: ['^/v1/(.*)', '/$1', '^/v2/(.*)', '/$1'] });
  });

  it('a list whose items must differ by its schema skips a repeat', async () => {
    const form = renderSchemaForm(schemaOf('uri-blocker'), { block_rules: ['a', 'b'] });
    await form.user.type(box('block_rules'), 'a{Enter}');
    expect(form.changes).not.toHaveBeenCalled();
  });

  it('a $secret:// or $env:// reference is taken for any text, whatever the schema says of it, as APISIX takes it', async () => {
    const form = renderSchemaForm(schemaOf('referer-restriction'), {});
    await form.user.type(box('whitelist'), '$env://ALLOWED{Enter}$secret://vault/1/hosts/b{Enter}');
    expect(form.value()).toEqual({ whitelist: ['$env://ALLOWED', '$secret://vault/1/hosts/b'] });
    await form.user.type(box('whitelist'), 'x$env://B{Enter}');
    expect(form.held()).toHaveLength(1);
  });

  it('but not for a number: there APISIX refuses it', async () => {
    const form = renderSchemaForm({ type: 'object', properties: { codes: { type: 'array', items: { type: 'integer' } } } }, {});
    await form.user.type(box('codes'), '$env://CODE{Enter}');
    expect(form.value()).toEqual({});
    expect(form.held()).toHaveLength(1);
  });

  it('consumer-restriction: a comma still separates two names, typed or pasted', async () => {
    const form = renderSchemaForm(schemaOf('consumer-restriction'), {});
    await form.user.type(box('whitelist'), 'alice,bob{Enter}');
    await form.user.paste('carol, dave erin');
    expect(form.value()).toEqual({ whitelist: ['alice', 'bob', 'carol', 'dave', 'erin'] });
  });
});
