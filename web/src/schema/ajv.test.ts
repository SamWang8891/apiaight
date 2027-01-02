import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { everySchema, schemaOf } from '../test/pluginFixture';
import { fieldErrors, keptByValidators, schemaErrors, schemaGaps, skippedFormats, specificErrors, validatorFor, withDefaults } from './ajv';

describe('validatorFor', () => {
  it('compiles once per schema object', () => {
    const schema: Obj = { type: 'integer' };
    const first = validatorFor(schema);
    expect(first).not.toBeNull();
    expect(validatorFor(schema)).toBe(first);
    expect(first?.(3)).toBe(true);
    expect(first?.('3')).toBe(false);
  });

  it('gives null for a schema Ajv cannot compile, without throwing', () => {
    expect(validatorFor({ type: 5 })).toBeNull();
    expect(validatorFor({ properties: { a: { $ref: '#/nope' } } })).toBeNull();
  });

  it('accepts draft-04 idioms: a $schema URI and boolean exclusiveMinimum / exclusiveMaximum', () => {
    const v = validatorFor({
      $schema: 'http://json-schema.org/draft-04/schema#',
      type: 'object',
      properties: { n: { type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 10, exclusiveMaximum: false } },
    });
    expect(v?.({ n: 0 })).toBe(false);
    expect(v?.({ n: 0.5 })).toBe(true);
    expect(v?.({ n: 10 })).toBe(true);
  });

  it('compiles schemas that share an $id side by side', () => {
    expect(validatorFor({ $id: 'x', type: 'string' })?.('a')).toBe(true);
    expect(validatorFor({ $id: 'x', type: 'integer' })?.(1)).toBe(true);
  });
});

describe('failing open (Task 16 B18): what JavaScript cannot read is left to APISIX, never refused', () => {
  // PCRE's \A and \z (openwhisk in 3.20): an invalid escape for JavaScript's unicode RegExp.
  const PCRE = '\\A([\\w]|[\\w][\\w@ .-]*[\\w@.-]+)\\z';

  it('a pattern JavaScript cannot compile is skipped alone: the schema still checks everything else', () => {
    const schema: Obj = { type: 'object', required: ['name'], properties: { name: { type: 'string', pattern: PCRE, maxLength: 5 } } };
    expect(validatorFor(schema)).not.toBeNull();
    expect(fieldErrors(schema, { name: 'hello' })).toEqual([]);
    expect(fieldErrors(schema, { name: 'not matched by a JS reading of \\A' })).toEqual([{ path: 'name', message: 'must NOT have more than 5 characters' }]);
    expect(fieldErrors(schema, {})).toEqual([{ path: 'name', message: t('schema.required') }]);
    expect(schemaGaps(schema)).toEqual(['patterns']);
  });

  it('a patternProperties key JavaScript cannot compile is skipped, and keys it may have meant are not refused as additional', () => {
    const schema: Obj = { type: 'object', patternProperties: { [PCRE]: { type: 'integer' } }, additionalProperties: false };
    expect(fieldErrors(schema, { anything: 'text' })).toEqual([]);
    // What was left out is the keys the pattern covers, and the check of keys no pattern names.
    expect(schemaGaps(schema)).toEqual(['keys']);
  });

  it('a format produces no issue, and is a gap the note names: the browser checks none (Task 16b, item 153)', () => {
    const schema: Obj = { type: 'object', properties: { at: { type: 'string', format: 'lua-time' }, ip: { type: 'string', format: 'ipv4' } } };
    expect(fieldErrors(schema, { at: 'whenever', ip: 'nowhere' })).toEqual([]);
    expect(schemaGaps(schema)).toEqual(['formats']);
    expect(skippedFormats(schema)).toEqual(['ipv4', 'lua-time']);
    // ip-restriction (3.20): its ipv4 / ipv6 formats, in an anyOf beside patterns.
    expect(schemaGaps(schemaOf('ip-restriction'))).toEqual(['formats']);
    expect(skippedFormats(schemaOf('ip-restriction'))).toEqual(['ipv4', 'ipv6']);
  });

  it('a format under not or in a oneOf branch is left to APISIX as an unreadable pattern is: the check never refuses more for it', () => {
    const schema: Obj = { type: 'object', properties: { a: { type: 'string', not: { format: 'ipv4' } }, b: { oneOf: [{ type: 'string', format: 'ipv4' }, { type: 'string', format: 'ipv6' }] } } };
    expect(fieldErrors(schema, { a: 'text', b: '10.0.0.1' })).toEqual([]);
    expect(schemaGaps(schema)).toEqual(['conditions', 'formats']);
  });

  it('a schema Ajv cannot compile produces no issue, and says so', () => {
    expect(fieldErrors({ properties: { a: { $ref: '#/nope' } } }, { a: 1 })).toBeNull();
    expect(schemaGaps({ properties: { a: { $ref: '#/nope' } } })).toBe('all');
  });

  it('a schema it reads whole has no gaps', () => {
    expect(schemaGaps(schemaOf('limit-count'))).toBeUndefined();
  });

  it("openwhisk (3.20): its PCRE patterns are skipped, its other checks run", () => {
    const openwhisk = schemaOf('openwhisk');
    expect(schemaGaps(openwhisk)).toEqual(['patterns']);
    expect(fieldErrors(openwhisk, { api_host: 'http://ow.test', service_token: 'u:p', namespace: 'guest', action: 'hello' })).toEqual([]);
    expect(fieldErrors(openwhisk, { api_host: 'http://ow.test', namespace: 'guest', action: 'hello' })).toEqual([{ path: 'service_token', message: t('schema.required') }]);
  });
});

describe('failing open never makes the check stricter: an unreadable pattern under not, if or oneOf leaves that whole check to APISIX (fix round 1, F1)', () => {
  // PCRE reads "bar" as not matching \Afoo\z, so APISIX accepts { a: 'bar' } under each schema below.
  const PCRE = '\\Afoo\\z';

  it('under not: the not goes, the rest of the node stays', () => {
    const schema: Obj = { type: 'object', properties: { a: { type: 'string', not: { type: 'string', pattern: PCRE } } } };
    expect(fieldErrors(schema, { a: 'bar' })).toEqual([]);
    expect(fieldErrors(schema, { a: 5 })).toEqual([{ path: 'a', message: 'must be string' }]);
    expect(schemaGaps(schema)).toEqual(['conditions']);
  });

  it('in a oneOf branch: the oneOf goes', () => {
    const schema: Obj = { type: 'object', properties: { a: { oneOf: [{ type: 'string', pattern: PCRE }, { type: 'string', maxLength: 3 }] } } };
    expect(fieldErrors(schema, { a: 'bar' })).toEqual([]);
    expect(schemaGaps(schema)).toEqual(['conditions']);
  });

  it('in an if: neither then nor else is applied', () => {
    const schema: Obj = { type: 'object', properties: { a: { type: 'string' } }, if: { properties: { a: { pattern: PCRE } } }, then: { required: ['b'] }, else: { required: ['c'] } };
    expect(fieldErrors(schema, { a: 'bar' })).toEqual([]);
    expect(fieldErrors(schema, { a: 1 })).toEqual([{ path: 'a', message: 'must be string' }]);
    expect(schemaGaps(schema)).toEqual(['conditions']);
  });

  it('nested: a not inside properties inside a oneOf branch takes the outermost oneOf', () => {
    const schema: Obj = { type: 'object', oneOf: [{ required: ['a'], properties: { a: { not: { pattern: PCRE } } } }, { required: ['z'] }] };
    expect(fieldErrors(schema, { a: 'bar' })).toEqual([]);
    expect(schemaGaps(schema)).toEqual(['conditions']);
  });

  it('a not inside a not: still the outermost, so no double negation turns stricter', () => {
    const schema: Obj = { type: 'object', properties: { a: { not: { not: { type: 'string', pattern: PCRE } } } } };
    expect(fieldErrors(schema, { a: 'bar' })).toEqual([]);
  });

  it('where removing only loosens (anyOf, allOf, then, else, items) only the pattern goes', () => {
    const schema: Obj = { type: 'object', properties: { a: { anyOf: [{ type: 'string', pattern: PCRE }, { type: 'integer' }] }, l: { type: 'array', items: { type: 'string', pattern: PCRE, maxLength: 2 } } } };
    expect(fieldErrors(schema, { a: 'bar', l: ['xy'] })).toEqual([]);
    expect(fieldErrors(schema, { l: ['xyz'] })).toEqual([{ path: 'l.0', message: 'must NOT have more than 2 characters' }]);
    expect(schemaGaps(schema)).toEqual(['patterns']);
    // allOf, and the then / else of a readable if: the pattern alone goes, the rest of each still checks.
    const branches: Obj = {
      type: 'object',
      properties: { p: { type: 'string' }, b: { allOf: [{ type: 'string', pattern: PCRE }, { maxLength: 3 }] } },
      if: { properties: { p: { const: 'x' } }, required: ['p'] },
      then: { properties: { c: { type: 'string', pattern: PCRE, minLength: 2 } } },
      else: { properties: { d: { type: 'string', pattern: PCRE, maxLength: 1 } } },
    };
    expect(fieldErrors(branches, { b: 'bar', p: 'x', c: 'ok' })).toEqual([]);
    expect(fieldErrors(branches, { b: 'barz' })).toEqual([{ path: 'b', message: 'must NOT have more than 3 characters' }]);
    expect(fieldErrors(branches, { p: 'x', c: 'z' })).toEqual([{ path: 'c', message: 'must NOT have fewer than 2 characters' }]);
    expect(fieldErrors(branches, { p: 'y', d: 'zz' })).toEqual([{ path: 'd', message: 'must NOT have more than 1 characters' }]);
    expect(schemaGaps(branches)).toEqual(['patterns']);
  });

  it('an unreadable part where a $ref outside definitions may reach it: the whole schema is left to APISIX (fix round 2, R12.3)', () => {
    const viaProperty: Obj = { type: 'object', properties: { a: { type: 'string', pattern: PCRE }, b: { not: { $ref: '#/properties/a' } } } };
    const viaRoot: Obj = { type: 'object', properties: { a: { type: 'string', pattern: PCRE }, n: { not: { $ref: '#' } } } };
    expect(fieldErrors(viaProperty, { b: 'bar' })).toBeNull();
    expect(fieldErrors(viaRoot, { n: { a: 'bar' } })).toBeNull();
    expect(schemaGaps(viaProperty)).toBe('all');
    expect(schemaGaps(viaRoot)).toBe('all');
    // Without an unreadable part such refs are compiled as before.
    expect(fieldErrors({ type: 'object', properties: { a: { type: 'string', pattern: '^a' }, b: { not: { $ref: '#/properties/a' } } } }, { b: 'abc' })).toEqual([{ path: 'b', message: 'must NOT be valid' }]);
  });

  it('in definitions (which a $ref may reach from anywhere): the whole schema is left to APISIX', () => {
    const schema: Obj = { type: 'object', definitions: { x: { type: 'string', pattern: PCRE } }, properties: { a: { not: { $ref: '#/definitions/x' } } } };
    expect(fieldErrors(schema, { a: 'bar' })).toBeNull();
    expect(schemaGaps(schema)).toBe('all');
  });

  it('a property named like a keyword is a property, not a keyword', () => {
    const schema: Obj = { type: 'object', properties: { not: { type: 'string', pattern: PCRE }, if: { type: 'integer' } } };
    expect(fieldErrors(schema, { not: 'bar', if: 'x' })).toEqual([{ path: 'if', message: 'must be integer' }]);
    expect(schemaGaps(schema)).toEqual(['patterns']);
  });
});

describe('withDefaults', () => {
  it('fills missing properties from their defaults, nested ones and array items too, in a copy', () => {
    const schema: Obj = {
      type: 'object',
      properties: {
        policy: { type: 'string', default: 'local' },
        redis: { type: 'object', properties: { port: { default: 6379 } } },
        rules: { type: 'array', items: { type: 'object', properties: { n: { default: 1 } } } },
        given: { default: 'x' },
      },
    };
    const value = { redis: {}, rules: [{}, { n: 5 }], given: 'mine' };
    expect(withDefaults(schema, value)).toEqual({ policy: 'local', redis: { port: 6379 }, rules: [{ n: 1 }, { n: 5 }], given: 'mine' });
    expect(value).toEqual({ redis: {}, rules: [{}, { n: 5 }], given: 'mine' });
  });

  // jsonschema.lua 685-727: an object asks for each property it requires before it puts the default in;
  // its allOf parts are checked after that, in their order.
  it('not that of a property the same object requires: APISIX refuses it missing, default or not', () => {
    const a = { properties: { a: { default: 1 } } };
    expect(withDefaults({ ...a, required: ['a'] }, {})).toEqual({});
    expect(withDefaults({ ...a, allOf: [{ required: ['a'] }] }, {})).toEqual({ a: 1 });
    expect(withDefaults({ required: ['a'], allOf: [a] }, {})).toEqual({});
    expect(withDefaults({ allOf: [a, { required: ['a'] }] }, {})).toEqual({ a: 1 });
    expect(withDefaults({ allOf: [{ required: ['a'] }, a] }, {})).toEqual({});
  });

  it('leaves non-objects alone', () => {
    expect(withDefaults({ properties: { a: { default: 1 } } }, 'text')).toBe('text');
  });
});

describe('schemaErrors', () => {
  const limitCount = schemaOf('limit-count');

  it('applies defaults before if/then, as APISIX does: limit-count without a policy is local, not redis', () => {
    expect(schemaErrors(limitCount, { count: 1, time_window: 60 })).toEqual([]);
    const redis = schemaErrors(limitCount, { count: 1, time_window: 60, policy: 'redis' });
    expect(redis?.some((e) => e.keyword === 'required' && (e.params as Obj).missingProperty === 'redis_host')).toBe(true);
  });

  it('gives null when the schema does not compile', () => {
    expect(schemaErrors({ type: 5 }, {})).toBeNull();
  });
});

describe('fieldErrors', () => {
  it.each<[string, Obj, string[]]>([
    ['jwe-decrypt', {}, ['forward_header', 'header']],
    ['google-cloud-logging', { auth_config: { client_email: 'a', private_key: 'k', project_id: 'p' } }, ['auth_config.token_uri']],
    ['ai-cache', { layers: ['semantic'], semantic: { embedding: { openai: { model: 'm', api_key: 'k' } }, vector_search: {} }, policy: 'redis', redis_host: 'r' }, ['semantic.vector_search.redis']],
  ])('%s: a required field left out is required, though the schema has a default for it', (plugin, value, paths) => {
    const missing = (fieldErrors(schemaOf(plugin), value, { luaTables: true }) ?? []).filter((e) => e.message === t('schema.required'));
    expect(missing.map((e) => e.path).sort()).toEqual(paths);
  });

  const limitCount = schemaOf('limit-count');

  it('gives [] for a valid value and null for a schema that does not compile', () => {
    expect(fieldErrors(limitCount, { count: 1, time_window: 60 })).toEqual([]);
    expect(fieldErrors({ type: 5 }, {})).toBeNull();
  });

  it('uses dotted paths, array indices as numbers', () => {
    const schema: Obj = { type: 'object', properties: { rules: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' } } } } } };
    expect(fieldErrors(schema, { rules: [{ n: 1 }, { n: 'x' }] })).toEqual([{ path: 'rules.1.n', message: 'must be integer' }]);
  });

  it('points a missing required property at its own path, where it reads "Required"', () => {
    const schema: Obj = { type: 'object', properties: { redis: { type: 'object', properties: { host: { type: 'string' } }, required: ['host'] } } };
    expect(fieldErrors(schema, { redis: {} })).toEqual([{ path: 'redis.host', message: 'Required' }]);
  });

  it('decodes JSON-pointer escapes in keys', () => {
    const schema: Obj = { type: 'object', additionalProperties: { type: 'integer' } };
    expect(fieldErrors(schema, { 'a/b': 'x' })).toEqual([{ path: 'a/b', message: 'must be integer' }]);
  });

  it('names the property that is not allowed, and the values an enum allows', () => {
    const schema: Obj = { type: 'object', properties: { policy: { enum: ['local', 'redis'] } }, additionalProperties: false };
    expect(fieldErrors(schema, { policy: 'x', extra: 1 })).toEqual(
      expect.arrayContaining([
        { path: 'policy', message: 'must be one of "local", "redis"' },
        { path: '', message: 'must NOT have additional property "extra"' },
      ]),
    );
  });

  it('limit-count without count or rules: the first set of required fields, not the oneOf summary', () => {
    expect(fieldErrors(limitCount, {})).toEqual([
      { path: 'count', message: 'Required' },
      { path: 'time_window', message: 'Required' },
    ]);
  });

  it('limit-count with count only: the set the value has started on', () => {
    expect(fieldErrors(limitCount, { count: 5 })).toEqual([{ path: 'time_window', message: 'Required' }]);
  });

  it('limit-count with rules of the wrong type: the branch the value chose, not the other one', () => {
    expect(fieldErrors(limitCount, { rules: 'x' })).toEqual([{ path: 'rules', message: 'must be array' }]);
  });

  it('keeps the summary when no branch has an error of its own (a value matching both sides of a oneOf)', () => {
    const schema: Obj = { oneOf: [{ type: 'integer' }, { type: 'number' }] };
    expect(fieldErrors(schema, 3)).toEqual([{ path: '', message: 'must match exactly one schema in oneOf' }]);
  });

  it('drops the if summary and keeps the failing branch', () => {
    const schema = schemaOf('limit-count');
    expect(fieldErrors(schema, { count: 1, time_window: 60, policy: 'redis' })).toEqual([
      { path: 'redis_host', message: 'Required' },
    ]);
  });

  it('a mistyped key in an anyOf of object forms: the form whose properties the value uses', () => {
    const headers = (schemaOf('proxy-rewrite').properties as Obj).headers as Obj;
    const errors = fieldErrors(headers, { set: true }) ?? [];
    expect(errors).toHaveLength(1);
    expect(errors[0]?.path).toBe('set');
    expect(errors[0]?.message).toBe('must be object');
  });
});

describe('fieldErrors with luaTables (as APISIX validates: an empty table is a list and an object)', () => {
  const schema = { type: 'object', properties: { list: { type: 'array', minItems: 0 }, map: { type: 'object' }, either: { type: ['object', 'array'] }, text: { type: 'string' } } };
  it('takes an empty {} as a list and an empty [] as an object; refuses a non-empty one of the other type, and an empty table for text', () => {
    expect(fieldErrors(schema, { list: {}, map: [] }, { luaTables: true })).toEqual([]);
    expect(fieldErrors(schema, { list: {}, map: [] })?.map((e) => e.path)).toEqual(['list', 'map']);
    expect(fieldErrors(schema, { list: { a: 1 }, map: ['x'] }, { luaTables: true })?.map((e) => e.path)).toEqual(['list', 'map']);
    expect(fieldErrors(schema, { text: {} }, { luaTables: true })?.map((e) => e.path)).toEqual(['text']);
    expect(fieldErrors(schema, [], { luaTables: true })).toEqual([]);
  });

  // Codex final pass, X4: the empty tables were read so for the first 16 places only.
  it('takes every empty table, however many: traffic-split (3.20) with 17 and with 200 rules of `match: {}`; a wrong value at the 17th still fails with its own message', () => {
    const schema = schemaOf('traffic-split');
    const rules = (n: number, wrong?: Obj): Obj => ({ rules: Array.from({ length: n }, (_, i) => (i === 16 && wrong ? wrong : { match: {} })) });
    expect(fieldErrors(schema, rules(16), { luaTables: true })).toEqual([]);
    expect(fieldErrors(schema, rules(17), { luaTables: true })).toEqual([]);
    expect(fieldErrors(schema, rules(200), { luaTables: true })).toEqual([]);
    for (const n of [17, 200]) {
      expect(fieldErrors(schema, rules(n, { match: { a: 1 } }), { luaTables: true }), `${n} rules`).toEqual([{ path: 'rules.16.match', message: 'must be array' }]);
      expect(fieldErrors(schema, rules(n, { match: [{ vars: 'x' }] }), { luaTables: true }), `${n} rules`).toEqual([{ path: 'rules.16.match.0.vars', message: 'must be array' }]);
    }
  });

  // Fix round 1, Y3: where a failing anyOf / oneOf weighs its branches, one place is turned per round
  // (a branch may want the other type at another place); elsewhere every place in the round.
  it('an anyOf whose branches want the two types at two places (a custom plugin’s schema): taken, as APISIX takes it', () => {
    const either: Obj = { anyOf: [{ properties: { a: { type: 'array' }, b: { type: 'object' } } }, { properties: { a: { type: 'object' }, b: { type: 'array' } } }] };
    expect(fieldErrors(either, { a: {}, b: {} }, { luaTables: true })).toEqual([]);
    expect(fieldErrors(either, { a: [], b: [] }, { luaTables: true })).toEqual([]);
    // The same below a list, beside places no combinator weighs, many of them.
    const below: Obj = { type: 'object', properties: { items: { type: 'array', items: either }, lists: { type: 'array', items: { type: 'array' } } } };
    const many = { items: Array.from({ length: 20 }, () => ({ a: {}, b: {} })), lists: Array.from({ length: 200 }, () => ({})) };
    expect(fieldErrors(below, many, { luaTables: true })).toEqual([]);
    // A non-empty value of the wrong type is still refused.
    expect(fieldErrors(either, { a: { x: 1 }, b: { y: 1 } }, { luaTables: true })?.length).toBeGreaterThan(0);
  });

  // Codex final pass 2b, V4: a place whose error lies inside an anyOf, oneOf, not, if / then / else or
  // contains waits for a round with no other place, and is then turned alone: the schema is read again
  // (here, `if` decided anew) before it is judged.
  it('an if / then / else that depends on another place (a custom plugin’s schema): taken, as APISIX takes it, in either order', () => {
    const conditional: Obj = { if: { properties: { a: { type: 'array' } } }, then: { properties: { b: { type: 'object' } } }, else: { properties: { b: { type: 'array' } } } };
    const first: Obj = { allOf: [{ properties: { a: { type: 'array' } } }, conditional] };
    expect(fieldErrors(first, { a: {}, b: {} }, { luaTables: true })).toEqual([]);
    const last: Obj = { allOf: [conditional, { properties: { a: { type: 'array' } } }] };
    expect(fieldErrors(last, { a: {}, b: {} }, { luaTables: true })).toEqual([]);
    // What the branch that applies refuses is still refused.
    expect(fieldErrors(first, { a: {}, b: [1] }, { luaTables: true })).toEqual([{ path: 'b', message: 'must be object' }]);
  });

  // APISIX fills the defaults in after it took [] for an object, and some defaults hold a {} for a list.
  it('a whole config of [] is {}, defaults and all, whatever the plugin', () => {
    for (const { schema, label } of everySchema()) {
      expect({ label, errors: fieldErrors(schema, [], { luaTables: true }) }).toEqual({ label, errors: fieldErrors(schema, {}, { luaTables: true }) });
    }
  });
});

describe('specificErrors', () => {
  it.each<[string, string, Obj, string, RegExp]>([
    [
      'traffic-split: the bad host in a list of nodes, which may also be a map',
      'traffic-split',
      { rules: [{ weighted_upstreams: [{ upstream: { type: 'roundrobin', nodes: [{ host: 'bad host', port: 80, weight: 1 }] } }] }] },
      'rules.0.weighted_upstreams.0.upstream.nodes.0.host',
      /^must match pattern/,
    ],
    ['ai-proxy-multi: the bad member of a list, which may also be one word', 'ai-proxy-multi', { instances: [], fallback_strategy: ['x', 'y'] }, 'fallback_strategy.0', /^must be one of/],
    ['proxy-rewrite: the bad item of a header’s values, which may also be one text', 'proxy-rewrite', { headers: { set: { 'X-A': [true] } } }, 'headers.set.X-A.0', /^must be string/],
  ])('%s is named, not the other form the value does not have', (_, plugin, value, path, message) => {
    const errors = fieldErrors(schemaOf(plugin), value, { luaTables: true }) ?? [];
    expect(errors.filter((e) => path.startsWith(`${e.path}.`))).toEqual([]);
    expect(errors.find((e) => e.path === path)?.message).toMatch(message);
  });

  it.each<[string, Obj, string]>([
    ['redirect', { uri: '/new', http_to_https: true }, 'must have only one of: uri, http_to_https'],
    // A false counts as well: what is asked is that the key is there.
    ['redirect', { uri: '/new', http_to_https: false }, 'must have only one of: uri, http_to_https'],
    ['limit-count', { count: 1, time_window: 1, rules: [{ count: 1, time_window: 1, key: 'k' }] }, 'must have only one of: count + time_window, rules'],
    ['authz-casbin', { model_path: 'a', policy_path: 'b', model: 'c', policy: 'd', username: 'u' }, 'must have only one of: model_path + policy_path, model + policy'],
  ])('%s %j: two forms at once are named, not what a third one lacks', (plugin, value, message) => {
    expect(fieldErrors(schemaOf(plugin), value, { luaTables: true })).toEqual([{ path: '', message }]);
  });

  it('two forms that ask for no keys of their own: the usual message', () => {
    const schema: Obj = { oneOf: [{ minimum: 1 }, { maximum: 5 }, { type: 'string' }] };
    expect(fieldErrors(schema, 3)).toEqual([{ path: '', message: 'must match exactly one schema in oneOf' }]);
  });

  it('wrong items of one list are each explained by the form they have', () => {
    const split = (...nodes: unknown[]): Obj => ({ rules: [{ weighted_upstreams: nodes.map((n) => ({ upstream: { type: 'roundrobin', nodes: n }, weight: 1 })) }] });
    const errorsOf = (...nodes: unknown[]) => fieldErrors(schemaOf('traffic-split'), split(...nodes), { luaTables: true }) ?? [];
    const at = (i: number, tail: string) => `rules.0.weighted_upstreams.${i}.upstream.nodes${tail}`;
    const map = { '127.0.0.1:80': 'x' };
    const list = [{ host: 'a', port: 80, weight: 'x' }];
    const weight = (i: number, tail: string) => ({ path: at(i, tail), message: 'must be integer' });
    expect(errorsOf(map)).toEqual([weight(0, '.127.0.0.1:80')]);
    expect(errorsOf(map, list)).toEqual([weight(0, '.127.0.0.1:80'), weight(1, '.0.weight')]);
    expect(errorsOf(list, map)).toEqual([weight(0, '.0.weight'), weight(1, '.127.0.0.1:80')]);
  });

  // It took a minute: each wrong item had the errors of all of them read again.
  it('thousands of wrong items are told apart at once', () => {
    const whitelist = Array.from({ length: 4000 }, (_, i) => ({ ip_prefix: `10.0.${i >> 8}.${i & 255}/32` }));
    expect(fieldErrors(schemaOf('ip-restriction'), { whitelist }, { luaTables: true })).toHaveLength(4000);
  });

  it('leaves errors outside any combinator alone', () => {
    const schema: Obj = { type: 'object', properties: { a: { type: 'string' } } };
    const errors = schemaErrors(schema, { a: 1 }) ?? [];
    expect(specificErrors(schema, { a: 1 }, errors)).toEqual(errors);
  });
});

// Final wave C2: Ajv's verbose errors carry the value checked (`data`), and a compiled validator keeps
// its last errors (as does each part of it compiled on its own, a recursive $ref). A secret typed into
// a form and then discarded must not stay in memory through them.
describe('validation keeps nothing it was given', () => {
  const SECRET = 'unsaved-client-s3cret';
  const holds = (v: unknown) => JSON.stringify(v ?? null).includes(SECRET);

  it('openid-connect (3.20): fieldErrors names the missing discovery; neither its errors nor the cached validators hold the secret', () => {
    const schema = schemaOf('openid-connect');
    const errors = fieldErrors(schema, { client_id: 'c', client_secret: SECRET }, { luaTables: true });
    expect(errors?.map((e) => e.path)).toContain('discovery');
    expect(holds(errors)).toBe(false);
    expect(keptByValidators(schema)).toEqual([]);
    // Without the secret references skipped (the plain validator) too.
    expect(fieldErrors(schema, { client_id: 'c', client_secret: SECRET }, { secretRefs: false })?.map((e) => e.path)).toContain('discovery');
    expect(keptByValidators(schema)).toEqual([]);
  });

  it('schemaErrors: the errors returned carry no data, and keep parentSchema (the error mapping reads it)', () => {
    const schema = schemaOf('openid-connect');
    const errors = schemaErrors(schema, { client_id: 'c', client_secret: SECRET }) ?? [];
    expect(errors.length).toBeGreaterThan(0);
    // Everything an error carries besides the schema parts (which hold the schema, not the value).
    expect(holds(errors.map((e) => ({ path: e.instancePath, params: e.params, message: e.message, data: e.data })))).toBe(false);
    expect(errors.every((e) => !('data' in e) && e.parentSchema !== undefined)).toBe(true);
    expect(keptByValidators(schema)).toEqual([]);
  });

  it('a part compiled on its own (a recursive $ref) keeps nothing either', () => {
    const schema: Obj = {
      definitions: { node: { type: 'object', properties: { child: { $ref: '#/definitions/node' }, pin: { type: 'integer' } } } },
      type: 'object',
      properties: { tree: { $ref: '#/definitions/node' } },
    };
    expect(fieldErrors(schema, { tree: { child: { pin: SECRET } } })?.map((e) => e.path)).toEqual(['tree.child.pin']);
    expect(keptByValidators(schema)).toEqual([]);
  });

  it('a direct validatorFor() call (the form conditions) keeps nothing', () => {
    const when: Obj = { properties: { client_secret: { enum: ['x'] } }, required: ['client_secret'] };
    expect(validatorFor(when)?.({ client_secret: SECRET })).toBe(false);
    expect(keptByValidators(when)).toEqual([]);
  });
});
