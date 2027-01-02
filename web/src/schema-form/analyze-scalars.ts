// Strings, numbers and enums, with what property names tell about them: secret, multi-line, monospace.
import type { Obj } from '../api/types';
import { json, num, strings, text, type Ctx } from './analyze-ctx';
import type { Node, NumberNode, StringNode } from './node';
import { isNeverShownName, isSecretTextName } from '../schema/secrets';

// --- Heuristics on property names ------------------------------------------------------------

const MULTILINE_KEY = /(^|_)(body|template|pem|cert|certificate|private_key|public_key|lua|script|functions?|prompt|content|spec|example)(_|$)/i;
/**
 * Texts of several lines whose name does not say so, by dotted path, each with a key declared beside it, as
 * the name alone is common: authz-casbin's model and policy (opa's policy and the model of the ai-* plugins
 * are names), and the configuration of an external plugin (ext-plugin-*: conf[].name, value), often JSON.
 * What is in neither list still keeps its line breaks: a value that holds some gets a text area (ui/lineBreaks.ts).
 */
const MULTILINE_BESIDE: Readonly<Record<string, string>> = { model: 'policy', policy: 'model', 'conf.value': 'name' };
/**
 * Required texts for which empty text does something of its own, found the same way: response-rewrite deletes
 * what the regex matches; data-mask does too, or blanks the value; an external plugin takes no configuration.
 * Any other required text left empty is a mistake, and reads "Required".
 */
const MAY_BE_EMPTY_BESIDE: Readonly<Record<string, string>> = { 'filters.replace': 'regex', 'request.value': 'action', 'conf.value': 'name' };
const isListed = (list: Readonly<Record<string, string>>, at: string, ctx: Ctx): boolean => Object.hasOwn(list, at) && ctx.beside.has(list[at] ?? '');
const MULTILINE_DESCRIPTION = /\b(PEM|Lua (code|function)|template)\b/i;
/** Names of values that are one line however long they may be (URIs, hosts, names, patterns). */
const ONE_LINE_KEY = /(^|_)(uri|uris|url|urls|host|hosts|endpoint|path|paths|addr|address|addresses|domain|discovery|origin|origins|dn|server|servers|ip|ips|cidr|regex|pattern|name|names|rules)(_|$)/i;
const MONO_KEY = /(^|_)(uri|uris|url|urls|host|hosts|endpoint|addr|address|addresses|domain|discovery|origins?|ip|ips|cidr|id|ids|path|paths|regex|pattern)(_|$)/i;
/** Multi-line text that is code or data. */
const MONO_TEXT = /pem|cert|key|lua|function|script|spec|example/i;
const MONO_FORMATS = new Set(['ipv4', 'ipv6', 'uri', 'hostname', 'uri-reference', 'email']);
/** Names of lists whose items are one word each: names, addresses, header names, methods … */
const ONE_WORD_KEY = /(^|_)(uris?|urls?|hosts?|addrs?|address|addresses|domains?|nodes?|servers?|nameserver|origins?|ips?|cidrs?|ports?|ids?|names?|users?|roles?|groups?|whitelist|blacklist|headers?|remove|methods?|types?|scopes?|issuers?|audiences?|labels?|tags?|vars?|variables?|paths?|keys?|cache)(_|$)/i;
/** Names, and words of a description, that say the items are patterns all the same; `req_headers` are header lines ("Name: value"). */
const PATTERN_KEY = /(^|_)(regexp?|patterns?|req_headers)(_|$)/i;
const PATTERN_DESCRIPTION = /\b(regexp?|regular expressions?)\b/i;

export function enumNode(values: unknown[], s: Obj, ctx: Ctx): Node {
  if (values.every((v): v is string => typeof v === 'string')) return stringNode({ ...s, type: 'string' }, ctx, [...new Set(values)]);
  if (values.every((v) => v === null || typeof v !== 'object')) return { kind: 'enum', values };
  return json(s, ctx);
}

/** Whether the schema's encrypt_fields (or the caller's) list the field, or its name says it holds a secret. */
const isSecretField = (ctx: Ctx): boolean => ctx.encrypt.has(ctx.path.join('.')) || isSecretTextName(ctx.key);

export function stringNode(s: Obj, ctx: Ctx, enumValues?: string[]): StringNode {
  const { key, description } = ctx;
  const format = typeof s.format === 'string' ? s.format : undefined;
  const maxLength = num(s.maxLength);
  const at = ctx.path.join('.');
  // A private key no view shows (a plugin's own upstream's tls.client_key): a multi-line secret, never revealed.
  const neverShown = !enumValues && isNeverShownName(key);
  const secret = !enumValues && (isSecretField(ctx) || neverShown);
  const beside = isListed(MULTILINE_BESIDE, at, ctx);
  const oneLine = ONE_LINE_KEY.test(key) || (format !== undefined && MONO_FORMATS.has(format));
  const multiline =
    neverShown ||
    (!enumValues &&
      !oneLine &&
      (beside || MULTILINE_KEY.test(key) || MULTILINE_DESCRIPTION.test(description) || (maxLength !== undefined && maxLength > 256 && !secret)));
  const node: StringNode = {
    kind: 'string',
    multiline,
    secret,
    mono: !enumValues && (MONO_KEY.test(key) || (format !== undefined && MONO_FORMATS.has(format)) || (multiline && (beside || MONO_TEXT.test(key)))),
  };
  if (neverShown) node.neverShown = true;
  if (enumValues) node.enum = enumValues;
  if (typeof s.pattern === 'string') node.pattern = s.pattern;
  if (num(s.minLength) !== undefined) node.minLength = num(s.minLength);
  if (maxLength !== undefined) node.maxLength = maxLength;
  if (isListed(MAY_BE_EMPTY_BESIDE, at, ctx)) node.mayBeEmpty = true;
  return node;
}

/**
 * Whether a list's items are text that may hold commas and spaces, which typing and pasting must then not
 * split: one pattern split at its comma is two others (SSL-2). Not when an item can only be a fixed value,
 * an address or a number, nor when the list is named after things of one word (hosts, scopes) and nothing
 * says they are patterns. In doubt it is text: what is typed is then what is saved.
 */
export function isFreeText(item: Node, { key, description }: Ctx): boolean {
  const text = item.kind === 'string' ? !item.enum && !item.accepts : item.kind === 'number' && item.orText === true;
  return text && (!ONE_WORD_KEY.test(key) || PATTERN_KEY.test(key) || PATTERN_DESCRIPTION.test(description));
}

/** APISIX's own schema for the text of an object's ID (schema_def.lua, id_schema), the same wherever a plugin takes one. */
const ID_PATTERN = '^[a-zA-Z0-9-_.]+$';
const ID_KEY = /(^|_)ids?$/i;

/** A number, which also takes the text `orText` (its schema) allows, if given. */
export function numberNode(s: Obj, integer: boolean, orText: Obj | undefined, ctx: Ctx): NumberNode {
  const node: NumberNode = { kind: 'number', integer };
  const min = num(s.minimum);
  const max = num(s.maximum);
  // draft-07: exclusiveMinimum is the bound; draft-04: a boolean beside minimum.
  if (num(s.exclusiveMinimum) !== undefined) {
    node.min = num(s.exclusiveMinimum);
    node.exclusiveMin = true;
  } else if (min !== undefined) {
    node.min = min;
    if (s.exclusiveMinimum === true) node.exclusiveMin = true;
  }
  if (num(s.exclusiveMaximum) !== undefined) {
    node.max = num(s.exclusiveMaximum);
    node.exclusiveMax = true;
  } else if (max !== undefined) {
    node.max = max;
    if (s.exclusiveMaximum === true) node.exclusiveMax = true;
  }
  if (orText) {
    node.orText = true;
    if (orText.pattern === ID_PATTERN || ID_KEY.test(ctx.key)) node.id = true;
    if (isSecretField(ctx)) node.secret = true;
  }
  return node;
}

export function mergedStrings(s: Obj, options: Obj[], ctx: Ctx): StringNode {
  const enums = options.map((o) => (Array.isArray(o.enum) ? strings(o.enum) : undefined));
  const all = enums.every((e): e is string[] => e !== undefined) ? [...new Set(enums.flat())] : undefined;
  const node = stringNode({ ...s, type: 'string' }, ctx, all);
  const accepts = options.map((o) => text(o.title) ?? text(o.format)).filter((x): x is string => x !== undefined);
  if (accepts.length > 0) node.accepts = [...new Set(accepts)];
  return node;
}
