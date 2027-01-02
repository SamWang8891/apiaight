// What APISIX 3.20 refuses in a route, checked in the browser so Save can say where: the `route`
// schema in apisix/schema_def.lua (uri/uris, host pattern, remote address formats, methods enum,
// timeout, filter_func, script, labels, uniqueItems, and its anyOf/not rules) and check_conf in
// apisix/admin/routes.lua (host with hosts, remote_addr with remote_addrs, references that must
// exist). Nothing stricter: `routeIssues` runs on the whole draft, so a check APISIX doesn't make
// would lock a stored route out of this editor. Advice that is stricter than APISIX (a URI must start
// with / or *, an IPv6 prefix of at most 128) applies where a value is typed: uriProblem and
// addrProblem, the Matching tab's tag boxes. Pure; the registry composes it into the route's
// `validate`, with the inline upstream's and the plugins' checks.
import { isObj } from '../../api/sanitize';
import { isLuaArray } from '../../api/lua';
import type { Obj } from '../../api/types';
import type { Issue } from '../../editor/issues';
import { t } from '../../i18n';
import { pluginIssues } from '../../plugins/validate';
import { upstreamIssues } from '../../upstream/validate';
import type { ValidateEnv } from '../registry';
import { resolveRef, type CtxKind } from '../resolve';
import type { CtxList } from '../ctx';
import { HOST, IPV4, IPV4_CIDR, isIPv6 } from '../ip';
import { labelsRefused } from '../labels';
import { readPair } from './pairs';

export { labelsRefused };

/** The methods a route can match, in the schema's order (method_schema in schema_def.lua). */
export const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE', 'PURGE'] as const;

// ip_def's IPv6/CIDR pattern, as schema_def.lua writes it: a loose IPv6 form (the source says so)
// with any 1–3 digit prefix. Its IPv4 forms are ../ip's.
const IPV6_CIDR = /^([a-fA-F0-9]{0,4}:){1,8}(:[a-fA-F0-9]{0,4}){0,8}([a-fA-F0-9]{0,4})?\/[0-9]{1,3}$/;

/** remote_addr_def exactly: format ipv4 or ipv6 (inet_pton in APISIX), or one of ip_def's CIDR patterns. */
export function schemaAddress(text: string): boolean {
  return IPV4.test(text) || isIPv6(text) || IPV4_CIDR.test(text) || IPV6_CIDR.test(text);
}

/** A sound address as typed: IPv4 or IPv6, either with a CIDR prefix that fits it (0–32, 0–128). */
function soundAddress(text: string): boolean {
  if (IPV4.test(text) || IPV4_CIDR.test(text)) return true;
  const [ip = '', prefix, ...rest] = text.split('/');
  if (rest.length > 0 || !isIPv6(ip)) return false;
  return prefix === undefined || (/^(0|[1-9][0-9]{0,2})$/.test(prefix) && Number(prefix) <= 128);
}

/** Why APISIX refuses this host (host_def_pat), or undefined; the same as typed and as stored. */
export function hostProblem(host: string): string | undefined {
  return HOST.test(host) ? undefined : t('rt.issue.host', { host });
}

/**
 * Why a URI is refused as it is typed: it must start with / (APISIX takes any text, but request
 * paths start with /, so it would never match) or with * (any path, or with more after a /, any that
 * ends so), and fit the schema's 4096 characters. Text right after that * only names it (resty.radixtree
 * fetch_pat), so *.php would match every path.
 */
export function uriProblem(uri: string): string | undefined {
  if (/^\*[^/]+$/.test(uri)) return t('rt.issue.uriStar', { uri });
  if (!/^[/*]/.test(uri)) return t('rt.issue.uriSlash', { uri });
  return uri.length > 4096 ? t('rt.issue.uriLong') : undefined;
}

/** Why a client address is refused as it is typed: stricter than the schema's loose IPv6/CIDR pattern. */
export function addrProblem(addr: string): string | undefined {
  return soundAddress(addr) ? undefined : t('rt.issue.addr', { addr });
}

// Notes on values APISIX takes that do not do what they look like, shown beside the field (Noted): never a problem.

/** What APISIX compares with a URI: the path alone, decoded (nginx's $uri). A % that encodes nothing stays. */
function comparedPath(uri: string): string {
  const [path = ''] = uri.split('?');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * `uri` without the text after a * that APISIX does not compare (resty.radixtree: fetch_pat, compare_param). A
 * part of the path that starts with * takes anything, and the rest of it is only a name. Where no part
 * starts with * or :, nothing after the first * is compared.
 */
function comparedStars(uri: string): string {
  const parts = uri.split('/');
  if (parts.some((part) => /^[*:]/.test(part))) return parts.map((part) => (part.startsWith('*') ? '*' : part)).join('/');
  const star = uri.indexOf('*');
  return star < 0 ? uri : uri.slice(0, star + 1);
}

/** Of a URI that matches every path beside others, and of each that holds what APISIX does not compare as it stands: text right after a *, a query, encoded characters. */
export function uriNotes(uris: string[]): string[] {
  const all = uris.length > 1 ? uris.find((uri) => /^\/?\*$/.test(comparedStars(uri))) : undefined;
  const each = uris.flatMap((uri) => {
    const same = comparedStars(uri);
    const path = comparedPath(same);
    const [bare = ''] = uri.split('?');
    const star = comparedStars(bare) === bare ? [] : [t('rt.match.note.star', { uri, same })];
    if (uri.includes('?')) return [...star, t('rt.match.note.query', { uri, path })];
    return path === same ? star : [...star, t('rt.match.note.encoded', { uri, path })];
  });
  return [...(all === undefined ? [] : [t('rt.match.note.all', { uri: all })]), ...each];
}

/** `host` without its port; undefined when it has none. An IPv6 address is in brackets, its port after them. */
export const withoutPort = (host: string): string | undefined => /^([^:]+|\*?\[.*\]):\d+$/.exec(host)?.[1];

const portNotes = (hosts: string[], note: 'rt.match.note.port' | 'sr.match.note.port'): string[] =>
  hosts.flatMap((host) => {
    const bare = withoutPort(host);
    return bare === undefined ? [] : [t(note, { host, bare })];
  });

/** Of each host with a port: APISIX compares nginx's $host, which has none. */
export const hostNotes = (hosts: string[]): string[] => portNotes(hosts, 'rt.match.note.port');

/** Of each SNI with a port, a stream route's or a certificate's: a TLS client sends the name alone (RFC 6066 section 3). */
export const sniNotes = (snis: string[]): string[] => portNotes(snis, 'sr.match.note.port');

type Add = (path: string, message: string) => void;

type Problem = (v: string) => string | undefined;

/**
 * A single/plural pair, each key as its schema has it: not both (check_conf / the schema's oneOf), the
 * single one text, the plural one a list of at least one text (at `plural.<i>`) without repeats.
 */
function checkPair(draft: Obj, single: string, plural: string, problems: { single: Problem; item: Problem }, add: Add): void {
  const one = draft[single];
  const many = draft[plural];
  if (one !== undefined && many !== undefined) add(plural, t('rt.issue.both', { single, plural }));
  if (one !== undefined) {
    const message = typeof one === 'string' ? problems.single(one) : t('rt.issue.text');
    if (message) add(single, message);
  }
  if (many === undefined) return;
  if (!Array.isArray(many) || many.length === 0) {
    // `{}` is an empty table, so an empty list to APISIX (isLuaArray).
    add(plural, t(isLuaArray(many) ? 'rt.issue.listEmpty' : 'rt.issue.list'));
    return;
  }
  const seen = new Set<unknown>();
  many.forEach((value: unknown, i) => {
    const problem = typeof value === 'string' ? problems.item(value) : t('rt.issue.text');
    const message = problem ?? (seen.has(value) ? t('rt.issue.twice', { value: String(value) }) : undefined);
    seen.add(value);
    if (message) add(`${plural}.${i}`, message);
  });
}

const REFERENCES: [field: string, kind: CtxKind, list: CtxList, message: string][] = [
  ['service_id', 'services', 'services', 'rt.issue.missing.service'],
  ['upstream_id', 'upstreams', 'upstreams', 'rt.issue.missing.upstream'],
  ['plugin_config_id', 'plugin_configs', 'pluginConfigs', 'rt.issue.missing.pluginConfig'],
];

const has = (draft: Obj, key: string): boolean => draft[key] !== undefined;

/**
 * Problems in a route draft, each at its path, for the editor to show on the right tab: URIs, hosts
 * and addresses (Matching), what the route does (Upstream), references to objects that don't exist
 * (once their list has loaded), the inline upstream (`upstream.…`) and the plugins (`plugins.…`).
 */
export function routeIssues(draft: Obj, env: ValidateEnv): Issue[] {
  const issues: Issue[] = [];
  const add: Add = (path, message) => issues.push({ path, message });

  // uri: a string of 1–4096 characters; uris: strings, no length set, no repeats.
  const uriLength: Problem = (v) => (v.length > 4096 ? t('rt.issue.uriLong') : undefined);
  if (readPair(draft, 'uri', 'uris').length === 0) add('uri', t('rt.issue.noUri'));
  else checkPair(draft, 'uri', 'uris', { single: uriLength, item: () => undefined }, add);
  checkPair(draft, 'host', 'hosts', { single: hostProblem, item: hostProblem }, add);
  const address: Problem = (v) => (schemaAddress(v) ? undefined : t('rt.issue.addr', { addr: v }));
  checkPair(draft, 'remote_addr', 'remote_addrs', { single: address, item: address }, add);

  // `methods: {}` is an empty table, so an empty list to APISIX (isLuaArray): any method.
  if (draft.methods !== undefined && !isLuaArray(draft.methods)) add('methods', t('rt.issue.list'));
  else if (Array.isArray(draft.methods)) {
    const methods: unknown[] = draft.methods;
    const bad = methods.find((m) => !(METHODS as readonly unknown[]).includes(m));
    const twice = methods.find((m, i) => methods.indexOf(m) !== i);
    if (bad !== undefined) add('methods', t('rt.issue.method', { method: typeof bad === 'string' ? bad : JSON.stringify(bad) }));
    else if (twice !== undefined) add('methods', t('rt.issue.twice', { value: typeof twice === 'string' ? twice : JSON.stringify(twice) }));
  }
  if (draft.vars !== undefined && !isLuaArray(draft.vars)) add('vars', t('rt.issue.vars'));
  const filter = draft.filter_func;
  if (filter !== undefined && !(typeof filter === 'string' && filter.length >= 10 && filter.startsWith('function'))) add('filter_func', t('rt.issue.filterFunc'));

  if (draft.priority !== undefined && !Number.isInteger(draft.priority)) add('priority', t('rt.issue.priority'));
  if (labelsRefused(draft.labels)) add('labels', t('rt.issue.labels'));
  if (draft.timeout !== undefined) {
    const timeout = isObj(draft.timeout) ? draft.timeout : {};
    for (const key of ['connect', 'send', 'read']) {
      const v = timeout[key];
      if (v === undefined) add(`timeout.${key}`, t('rt.issue.timeoutAll'));
      else if (typeof v !== 'number' || !(v > 0)) add(`timeout.${key}`, t('rt.issue.positive'));
    }
  }

  // The schema's anyOf: a route needs plugins, an upstream (by any of its three sources) or a
  // script. A plugin config alone is refused.
  if (!['plugins', 'upstream', 'upstream_id', 'service_id', 'script'].some((key) => has(draft, key))) {
    issues.push({ path: '', message: t('rt.issue.nothing'), tab: 'upstream', missing: true });
  }
  const script = draft.script;
  if (script !== undefined) {
    if (has(draft, 'plugins') || has(draft, 'plugin_config_id')) add('script', t('rt.issue.scriptWithPlugins'));
    else if (!(typeof script === 'string' && script.length >= 10 && script.length <= 102400)) add('script', t('rt.issue.scriptLength'));
  }

  for (const [field, kind, list, message] of REFERENCES) {
    const ref = resolveRef(kind, draft[field], env.ctx);
    if (ref && !ref.item && env.ctx.loaded[list]) add(field, t(message, { id: ref.id }));
  }

  // APISIX checks an inline upstream whenever it is there, also beside an upstream_id (which wins).
  if (isObj(draft.upstream)) issues.push(...upstreamIssues(draft.upstream, 'upstream', { stored: env.original?.value.upstream }));
  issues.push(...pluginIssues(draft, env, 'route'));
  return issues;
}
