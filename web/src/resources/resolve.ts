// Pure lookups over the Ctx lists: no React, no hooks. Each rule follows how APISIX itself resolves
// the object at request time (file names below are in the APISIX source).
import { isObj } from '../api/sanitize';
import type { Item, Kind, Obj } from '../api/types';
import { t } from '../i18n';
import { entryEffect } from '../plugins/entryEffect';
import { runsOnStream } from '../plugins/stream';
import { waitingFor, type Ctx, type CtxList, type Waiting } from './ctx';
import { parseCert } from './ssls/parseCert';

export interface UpstreamSummary {
  label: string;
  /** `host:port` (or the bare host when the node has no port); empty for a discovery upstream. */
  nodes: string[];
  /**
   * `missing`: its upstream_id names no upstream. `missing_service`: its service_id names no service.
   * `loading` / `failed`: that can't be told, as the upstreams are not there (`refId` is the
   * upstream_id), or the service it takes one from (no `refId`).
   */
  source: 'inline' | 'upstream' | 'service' | 'none' | 'missing' | 'missing_service' | Waiting;
  /** The upstream id (source `upstream`, `missing`, `loading`, `failed`) or the service id (source `service`, `missing_service`). */
  refId?: string;
}

export interface EffectivePlugin {
  name: string;
  from: 'route' | 'service' | 'plugin_config';
  /** `_meta.disable`: APISIX skips it for this object. Never for a `noEffect` entry. */
  disabled: boolean;
  /** A plugin APISIX runs for the whole instance (entryEffect): this entry does nothing here, on or off. */
  noEffect?: boolean;
}

export interface SslMatch {
  item: Item;
  /** Milliseconds since the epoch. */
  notAfter?: number;
  /**
   * Other certificates the SNI router puts level with `item` for this host (the same SNI, or the same
   * longest wildcard). APISIX serves whichever of them it loaded first, which the dashboard can't
   * know: `item` is only the first in the list's order (etcd key order, APISIX's own after a restart).
   */
  shared: Item[];
}

export interface Reference {
  kind: Kind;
  id: string;
  name: string;
}

/** An id as APISIX may store it (some come back as numbers), as a string; undefined when unset. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Each list's items by id (the first of a repeated id), built once per list: the lists are replaced, never changed in place. */
const indexes = new WeakMap<Item[], Map<string, Item>>();

function find(items: Item[], id: string | undefined): Item | undefined {
  if (id === undefined) return undefined;
  let index = indexes.get(items);
  if (!index) {
    index = new Map();
    for (const item of items) if (!index.has(String(item.id))) index.set(String(item.id), item);
    indexes.set(items, index);
  }
  return index.get(id);
}

/** A nested field, or undefined as soon as a step is not an object. */
function dig(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isObj(current)) return undefined;
    current = current[key];
  }
  return current;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
}

const compareText = (a: string, b: string): number => a.localeCompare(b);

/** A name as it is, or undefined for one that shows nothing: APISIX stores a name of spaces too, and its link could not be seen. */
function visible(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** The display name the registry's nameOf uses, before its fallback to the id: name, username, desc. */
export function nameOfValue(value: Obj): string | undefined {
  return visible(value.name) ?? visible(value.username) ?? visible(value.desc);
}

const itemName = (item: Item): string => nameOfValue(item.value) ?? item.id;

/** Routes and SSLs: `status` 0 is off; anything else, a missing status included, is on (APISIX's default is 1). */
export function isEnabled(value: Obj): boolean {
  return value.status !== 0;
}

/** The Ctx list each kind it carries lives in. */
const CTX_LISTS = {
  routes: 'routes',
  stream_routes: 'streamRoutes',
  services: 'services',
  upstreams: 'upstreams',
  ssls: 'ssls',
  plugin_configs: 'pluginConfigs',
  consumer_groups: 'consumerGroups',
  consumers: 'consumers',
} as const satisfies Partial<Record<Kind, keyof Ctx>>;

/** Kinds whose objects the Ctx holds, so a reference to one can be resolved. */
export type CtxKind = keyof typeof CTX_LISTS;

export interface RefTarget {
  id: string;
  /** Undefined when no object has the id, a dangling reference; or when that can't be told (`waiting`). */
  item?: Item;
  /** Without an `item`: the list it would be in is not there, and why. Never to be shown as missing. */
  waiting?: Waiting;
}

/** The object of `kind` with this id in the Ctx, once its list has loaded; undefined for a kind the Ctx doesn't hold. */
export function findInCtx(kind: Kind, id: string, ctx: Ctx): Item | undefined {
  const list = (CTX_LISTS as Partial<Record<Kind, keyof Ctx & keyof Ctx['loaded']>>)[kind];
  return list && ctx.loaded[list] ? find(ctx[list], id) : undefined;
}

/** What a reference field (`service_id`, `plugin_config_id`, `upstream_id`, …) points at; undefined when unset. */
export function resolveRef(kind: CtxKind, value: unknown, ctx: Ctx): RefTarget | undefined {
  const id = idOf(value);
  if (id === undefined) return undefined;
  const list = CTX_LISTS[kind];
  const waiting = waitingFor(ctx, list);
  return waiting ? { id, waiting } : { id, item: find(ctx[list], id) };
}

/** `labels` as [key, value] pairs, in stored order; anything but a string value is skipped. */
export function labelPairs(labels: unknown): [string, string][] {
  if (!isObj(labels)) return [];
  return Object.entries(labels).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
}

/** The route's own `hosts` / `host`, else its service's `hosts` (apisix/http/route.lua). */
export function routeHosts(route: Obj, ctx: Ctx): { hosts: string[]; viaService: boolean } {
  const own = strings(route.hosts);
  if (own.length > 0) return { hosts: own, viaService: false };
  const host = nonEmpty(route.host);
  if (host !== undefined) return { hosts: [host], viaService: false };
  const inherited = strings(find(ctx.services, idOf(route.service_id))?.value.hosts);
  return { hosts: inherited, viaService: inherited.length > 0 };
}

/** A route that sets no hosts of its own and takes them from a service. */
const hostsFromService = (route: Obj): boolean => strings(route.hosts).length === 0 && nonEmpty(route.host) === undefined && idOf(route.service_id) !== undefined;

/**
 * Whether a route's hosts can't be known yet: it sets none of its own and takes them from a service
 * whose list has not loaded (until then "any host" would be a guess: addendum rule 12), nor failed.
 */
export function routeHostsLoading(route: Obj, ctx: Ctx): boolean {
  return hostsFromService(route) && !ctx.loaded.services && !ctx.failed.services;
}

/** Whether a route's hosts can't be known at all: they come from a service, and the services read failed (Task 16b, item 162). */
export function routeHostsUnknown(route: Obj, ctx: Ctx): boolean {
  return hostsFromService(route) && ctx.failed.services;
}

/** A discovery upstream's `type:service`; undefined for one with nodes. */
export function discoveryOf(upstream: Obj): string | undefined {
  const type = nonEmpty(upstream.discovery_type);
  const service = nonEmpty(upstream.service_name);
  return type !== undefined && service !== undefined ? `${type}:${service}` : undefined;
}

function address(node: Obj): string | undefined {
  const host = nonEmpty(node.host);
  if (host === undefined || typeof node.port !== 'number') return host;
  return `${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${node.port}`;
}

/** Nodes come as a map `{ "host:port": weight }` or an array of `{ host, port, weight }`. */
export function nodesOf(upstream: Obj): string[] {
  if (discoveryOf(upstream) !== undefined) return [];
  const { nodes } = upstream;
  if (Array.isArray(nodes)) return nodes.flatMap((node) => (isObj(node) ? (address(node) ?? []) : []));
  return isObj(nodes) ? Object.keys(nodes) : [];
}

/** `name` is the referenced object's name; then the discovery service, then the nodes. */
function summarise(upstream: Obj, name: string | undefined): { label: string; nodes: string[] } {
  const nodes = nodesOf(upstream);
  const [first] = nodes;
  const fromNodes = first === undefined ? t('ui.empty') : nodes.length > 1 ? `${first} +${nodes.length - 1}` : first;
  return { label: name ?? discoveryOf(upstream) ?? fromNodes, nodes };
}

/** The subsystem a route runs in: http (routes) or stream (stream routes); they read a service's upstream differently. */
export type Subsystem = 'http' | 'stream';

/**
 * An object's own upstream: by default upstream_id over the inline one (with both set, APISIX
 * proxies to upstream_id: handle_upstream in apisix/init.lua 724–733, stream_preread_phase 1894);
 * `inlineFirst` the other way round, as the stream subsystem reads a service's (see upstreamSummary).
 */
export function ownUpstream(obj: Obj, ctx: Ctx, inlineFirst = false): UpstreamSummary | undefined {
  const inline: UpstreamSummary | undefined = isObj(obj.upstream) ? { ...summarise(obj.upstream, undefined), source: 'inline' } : undefined;
  if (inlineFirst && inline) return inline;
  const ref = resolveRef('upstreams', obj.upstream_id, ctx);
  if (!ref) return inline;
  if (ref.item) return { ...summarise(ref.item.value, visible(ref.item.value.name)), source: 'upstream', refId: ref.id };
  if (ref.waiting) return { label: ref.id, nodes: [], source: ref.waiting, refId: ref.id };
  return { label: t('ui.empty'), nodes: [], source: 'missing', refId: ref.id };
}

/**
 * Where a route, stream route or service proxies to: its own upstream_id or inline upstream, else
 * (routes and stream routes) its service's. A service with both is read per subsystem: a route
 * (http) takes its upstream_id (merge_service_route keeps both, and handle_upstream reads
 * upstream_id first: apisix/plugin.lua 705–731, init.lua 724–733); a stream route its inline
 * upstream (merge_service_stream_route copies it when the route has none, plugin.lua 793–799, and
 * stream_preread_phase reads upstream_id only without one, init.lua 1922–1934). A service whose
 * upstream_id can't be looked up yet is still named: that much is known. With a service that is
 * missing, APISIX answers 404 (init.lua 1031–1036) or ends the connection (1907–1912) before it looks
 * at an upstream of the object's own. A subordinate stream route (superiorOf) is never merged with its
 * service: xRPC takes its inline upstream, else its upstream_id (stream/xrpc/sdk.lua 165–177).
 */
export function upstreamSummary(object: Obj, ctx: Ctx, subsystem: Subsystem = 'http'): UpstreamSummary {
  if (subsystem === 'stream' && superiorOf(object) !== undefined) return ownUpstream(object, ctx, true) ?? { label: t('ui.empty'), nodes: [], source: 'none' };
  const obj = subsystem === 'stream' ? asStreamRoute(object) : object;
  const ref = resolveRef('services', obj.service_id, ctx);
  if (ref && !ref.item && !ref.waiting) return { label: t('ui.empty'), nodes: [], source: 'missing_service', refId: ref.id };
  const own = ownUpstream(obj, ctx);
  if (own) return own;
  if (ref?.waiting) return { label: t('ui.empty'), nodes: [], source: ref.waiting };
  const service = ref?.item;
  const inherited = service && ownUpstream(service.value, ctx, subsystem === 'stream');
  if (!service || !inherited) return { label: t('ui.empty'), nodes: [], source: 'none' };
  // The service's upstream_id points nowhere: APISIX answers 502, so report the missing upstream.
  if (inherited.source === 'missing') return inherited;
  const label = visible(service.value.name) ?? inherited.label;
  return { label, nodes: inherited.nodes, source: 'service', refId: service.id };
}

/**
 * What the Upstream columns sort by: the label, a missing upstream or service in words, the id of one not
 * known yet; undefined where the cell shows — (no upstream, or one with no name and no nodes).
 */
export function upstreamSortText({ source, label, refId }: UpstreamSummary): string | undefined {
  if (source === 'missing') return t('cell.missing.upstreams', { id: refId ?? '' });
  if (source === 'missing_service') return t('cell.missing.services', { id: refId ?? '' });
  if (source === 'loading' || source === 'failed') return refId;
  return label === t('ui.empty') ? undefined : label;
}

/**
 * The plugins that run for a route, one per name. APISIX fills the route's plugins from its plugin
 * config, then lays them over the service's (apisix/plugin_config.lua merge, then
 * merge_service_route), so the route wins over the plugin config, which wins over the service.
 */
export function effectivePlugins(route: Obj, ctx: Ctx): EffectivePlugin[] {
  const layers: [EffectivePlugin['from'], unknown][] = [
    ['route', route.plugins],
    ['plugin_config', find(ctx.pluginConfigs, idOf(route.plugin_config_id))?.value.plugins],
    ['service', find(ctx.services, idOf(route.service_id))?.value.plugins],
  ];
  const byName = new Map<string, EffectivePlugin>();
  for (const [from, plugins] of layers) {
    if (!isObj(plugins)) continue;
    for (const [name, conf] of Object.entries(plugins)) {
      if (byName.has(name)) continue;
      const effect = entryEffect(name, conf);
      byName.set(name, effect === 'noEffect' ? { name, from, disabled: false, noEffect: true } : { name, from, disabled: effect === 'off' });
    }
  }
  return [...byName.values()].sort((a, b) => compareText(a.name, b.name));
}

/**
 * Whose script runs for an HTTP route instead of every plugin: its own, else its service's. APISIX
 * copies the service into the route, the route's script over the service's (merge_service_route,
 * apisix/plugin.lua 705–735), and a merged route with a script runs it and none of its own, its
 * plugin config's or its service's plugins (apisix/init.lua 1064–1070). `loading` while the services
 * have not loaded, `unknown` when their read failed; undefined when no script runs. Never for a stream
 * route: the stream subsystem merges only plugins and upstream from a service
 * (merge_service_stream_route, apisix/plugin.lua 775–802) and loads no script.
 */
export function routeScript(route: Obj, ctx: Ctx): 'route' | 'service' | 'loading' | 'unknown' | undefined {
  if (route.script !== undefined) return 'route';
  const id = idOf(route.service_id);
  if (id === undefined) return undefined;
  if (!ctx.loaded.services) return ctx.failed.services ? 'unknown' : 'loading';
  return find(ctx.services, id)?.value.script !== undefined ? 'service' : undefined;
}

/**
 * Of effectivePlugins, those that are certain. None until the service is known, whose script may run instead
 * of them all (routeScript). While the plugin config is not, which may set any plugin over the service's,
 * only the route's own.
 */
export function certainPlugins(route: Obj, ctx: Ctx): EffectivePlugin[] {
  const script = routeScript(route, ctx);
  if (script === 'loading' || script === 'unknown') return [];
  const plugins = effectivePlugins(route, ctx);
  return resolveRef('plugin_configs', route.plugin_config_id, ctx)?.waiting ? plugins.filter((p) => p.from === 'route') : plugins;
}

/**
 * A stream route with only what the stream subsystem merges into it. stream_preread_phase merges a
 * route with its service (merge_service_stream_route: the service's plugins it doesn't set, and the
 * service's upstream when it has none) only when the route has no upstream_id of its own; with one,
 * neither its service's plugins nor its upstream apply (apisix/init.lua 1894–1907, 1947). Nor do they to
 * a subordinate, which never gets there (superiorOf). A stream route has no plugin config. Used for every
 * view of a stream route: its plugins, its inherited list, its upstream.
 */
export function asStreamRoute(route: Obj): Obj {
  const merged = idOf(route.upstream_id) === undefined && superiorOf(route) === undefined;
  return { ...route, plugin_config_id: undefined, ...(merged ? {} : { service_id: undefined }) };
}

/**
 * The id of a stream route's superior, if it has one: the route whose protocol (xRPC) hands this one
 * its requests. APISIX never matches such a route itself (apisix/stream/router/ip_port.lua 102–106), so
 * its plugins never run: only those of the route it matched do.
 */
export const superiorOf = (route: Obj): string | undefined => idOf(dig(route, 'protocol', 'superior_id'));

/**
 * The plugins that run for a stream route: its own, then those of its service that it merges and
 * doesn't set (asStreamRoute), of those only what the stream subsystem runs (plugin.stream_filter,
 * apisix/plugin.lua 675–702: runsOnStream), sorted by name. Of a subordinate (superiorOf), its own, which don't.
 */
export function streamEffectivePlugins(route: Obj, ctx: Ctx): EffectivePlugin[] {
  return effectivePlugins(asStreamRoute(route), ctx).filter((p) => runsOnStream(p.name));
}

/** An SNI as APISIX compares it: lower case, without a trailing dot (ssl.lua 68–69; radixtree_sni.lua 293–301 for stored ones). */
const normalSni = (sni: string): string => sni.replace(/\.$/, '').toLowerCase();

/**
 * The SNIs the router serves an SSL for: `snis` when it is a non-empty list, else `sni`
 * (radixtree_sni.lua 56–64), normalised (normalSni). Empty for neither.
 */
export function sniList(ssl: Obj): string[] {
  const list: unknown[] = Array.isArray(ssl.snis) && ssl.snis.length > 0 ? ssl.snis : [ssl.sni];
  return list.filter((s): s is string => typeof s === 'string' && s !== '').map(normalSni);
}

/**
 * Whether the SNI router serves this SSL to TLS clients at all: an enabled server certificate
 * (radixtree_sni.lua 51–52). A missing type is `server`, the schema's default, which APISIX applies
 * when it loads the object (checked live: an SSL stored without a type is served).
 */
export function servedToClients(ssl: Obj): boolean {
  return (ssl.type === undefined || ssl.type === 'server') && isEnabled(ssl);
}

const reversed = (text: string): string => [...text].reverse().join('');

/** An enabled server SSL as the router holds it: its SNIs reversed, and whether it has the single `sni`. */
interface SniRoute {
  item: Item;
  paths: string[];
  single: boolean;
}

/**
 * The SNI router's tree for one list of SSLs: the certificates at each exact path and at each
 * wildcard's prefix, in the list's order. A reversed SNI's `*` is its last character, so everything
 * before it is the prefix (radixtree.lua pre_insert_route: path_op "<=").
 */
interface SniIndex {
  exact: Map<string, SniRoute[]>;
  prefixes: Map<string, SniRoute[]>;
}

/** Built once per list, like `indexes`: the SSL list and a sort of the routes by expiry ask it about every route host. */
const sniIndexes = new WeakMap<Item[], SniIndex>();

function sniIndex(ssls: Item[]): SniIndex {
  let index = sniIndexes.get(ssls);
  if (index) return index;
  index = { exact: new Map(), prefixes: new Map() };
  for (const item of ssls) {
    const ssl = item.value;
    if (!servedToClients(ssl)) continue;
    const route: SniRoute = { item, paths: sniList(ssl).map(reversed), single: !(Array.isArray(ssl.snis) && ssl.snis.length > 0) };
    for (const path of new Set(route.paths)) {
      const star = path.indexOf('*');
      const [map, key] = star < 0 ? [index.exact, path] : [index.prefixes, path.slice(0, star)];
      const level = map.get(key);
      if (level) level.push(route);
      else map.set(key, [route]);
    }
  }
  sniIndexes.set(ssls, index);
  return index;
}

/**
 * The SSLs at the level of the SNI router that `name` (reversed) reaches: those with an exact path
 * equal to it; else those whose wildcard prefix is the longest one it starts with. resty.radixtree
 * looks the exact paths up first (hash_path), then walks the prefixes from the longest down
 * (radix_tree_search / radix_tree_up) and takes the first route of the first level that has one, in
 * insertion order (radixtree.lua match_route, insert_route with sort_route).
 */
function levelOf(name: string, { exact, prefixes }: SniIndex): SniRoute[] {
  const same = exact.get(name);
  if (same) return same;
  for (let end = name.length; end >= 0; end--) {
    const level = prefixes.get(name.slice(0, end));
    if (level) return level;
  }
  return [];
}

/**
 * The check the SNI router makes after the match (radixtree_sni.lua 188–215), which never sends it
 * back for another certificate: a single `sni` of `*` takes any name; otherwise the name must equal
 * one of the SSL's reversed SNIs or have no dot from that SNI's length on (Lua's 1-based
 * `find(name, ".", #sni)`), which is what limits a wildcard to one label, and lets a long name in the
 * same list wave deeper names through.
 */
function passes(route: SniRoute, name: string): boolean {
  const noDotFrom = (path: string): boolean => name.indexOf('.', path.length - 1) < 0;
  const [first = ''] = route.paths;
  if (route.single) return first === '*' || noDotFrom(first);
  return route.paths.some((p) => p === name || noDotFrom(p));
}

/** A literal address, which a client never sends as SNI (RFC 6066 section 3). */
const ADDRESS = /^\d{1,3}(\.\d{1,3}){3}$|:/;

/** A wildcard route host stands for a name under it that no exact SNI has: `*` becomes a character no SNI may hold. */
const ANY_LABEL = '\u0000';

/** When the first of an SSL's certificates ends. */
export interface SslEnd {
  /** Milliseconds since the epoch. */
  notAfter: number;
  /** Which additional certificate that is, from 1; none: the main one. */
  extra?: number;
}

const endOfCert = (cert: unknown): number | undefined => (typeof cert === 'string' ? parseCert(cert)?.notAfter : undefined);

/** Worked out once per stored object, as every sort and filter by expiry asks for each (parseCert remembers only the last few). */
const sslEnds = new WeakMap<Obj, SslEnd | undefined>();

/**
 * The end of an SSL's certificate, or of the additional one that ends before it: APISIX presents
 * each of a server certificate's pairs to the clients that can use it (radixtree_sni.lua 126–147), so
 * one that has ended breaks TLS for some, whatever the main one says. A client certificate's additional ones
 * are presented to no one. One our reader can't read, or a reference, is left out; undefined when
 * none can be told. APISIX before 3.7 stored the main one's end as `validity_end`, in seconds; 3.7
 * removed the field, so it is read from the certificate itself.
 */
export function sslEnd(ssl: Obj): SslEnd | undefined {
  if (sslEnds.has(ssl)) return sslEnds.get(ssl);
  const stored = ssl.validity_end;
  const main = typeof stored === 'number' && Number.isFinite(stored) ? stored * 1000 : endOfCert(ssl.cert);
  let end: SslEnd | undefined = main === undefined ? undefined : { notAfter: main };
  const extras: unknown[] = ssl.type !== 'client' && Array.isArray(ssl.certs) ? ssl.certs : [];
  for (const [i, cert] of extras.entries()) {
    const notAfter = endOfCert(cert);
    if (notAfter !== undefined && (end === undefined || notAfter < end.notAfter)) end = { notAfter, extra: i + 1 };
  }
  sslEnds.set(ssl, end);
  return end;
}

/** The time of it alone (sslEnd), in milliseconds. */
export const sslNotAfter = (ssl: Obj): number | undefined => sslEnd(ssl)?.notAfter;

/**
 * The certificates APISIX may present for `host` (as a route writes it; a wildcard host stands for a
 * name under it), following the SNI router: only enabled server certificates (servedToClients), an
 * exact SNI before a wildcard, the longest wildcard first, then its check (passes). Several only when
 * they are level with each other, in the list's order; one that the check would refuse is left out
 * (it takes a long SNI next to a wildcard in only one of them). None for an address, for which a
 * client sends no SNI (ssl.lua 42–71: no fallback_sni is assumed).
 */
export function sslsForHost(host: string, ctx: Ctx): Item[] {
  if (ADDRESS.test(host)) return [];
  const name = reversed(normalSni(host.startsWith('*') ? `${ANY_LABEL}${host.slice(1)}` : host));
  return levelOf(name, sniIndex(ctx.ssls))
    .filter((r) => passes(r, name))
    .map((r) => r.item);
}

/** The certificate APISIX presents for `host`, the ones level with it as `shared` (sslsForHost), and when it ends. */
export function sslForHost(host: string, ctx: Ctx): SslMatch | undefined {
  const [item, ...shared] = sslsForHost(host, ctx);
  return item && { item, notAfter: sslNotAfter(item.value), shared };
}

/** The expiries (ms) of every certificate a match may present: its own, then the shared ones'. */
export function sslExpiries(match: SslMatch | undefined): (number | undefined)[] {
  return match ? [match.notAfter, ...match.shared.map((item) => sslNotAfter(item.value))] : [];
}

/** The weighted upstreams of a traffic-split plugin's rules: each names an upstream (`upstream_id`), holds one (`upstream`), or neither. */
function splitUpstreams(plugins: unknown): unknown[] {
  const rules = dig(plugins, 'traffic-split', 'rules');
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((rule): unknown[] => {
    const weighted = dig(rule, 'weighted_upstreams');
    return Array.isArray(weighted) ? weighted : [];
  });
}

/** Upstream ids in a traffic-split plugin's rules. */
const splitUpstreamIds = (plugins: unknown): unknown[] => splitUpstreams(plugins).map((w) => dig(w, 'upstream_id'));

/**
 * For every object of `kind` the lists point at, the objects pointing at it, each sorted by kind then
 * name: one pass over each list it reads (REFERENCE_LISTS), whatever the number of objects asked
 * about. An object pointing at one id twice (an upstream_id and a traffic-split rule) is listed once.
 */
function buildReferencesByTarget(kind: Kind, ctx: Ctx): Map<string, Reference[]> {
  const index = new Map<string, Reference[]>();
  const collect = (from: Kind, items: Item[], targets: (value: Obj) => unknown[]): void => {
    for (const item of items) {
      const ids = new Set(targets(item.value).map(idOf).filter((id): id is string => id !== undefined));
      for (const id of ids) {
        const refs = index.get(id) ?? [];
        refs.push({ kind: from, id: item.id, name: itemName(item) });
        index.set(id, refs);
      }
    }
  };

  switch (kind) {
    case 'upstreams': {
      // APISIX also refuses to delete an upstream a traffic-split rule points at, in a global rule too
      // (apisix/admin/upstreams.lua delete_checker, 90–129; global rules 123–126), but never looks at a
      // stream route, whose traffic-split refuses connections once an upstream it names is gone.
      const inSplit = (v: Obj): unknown[] => splitUpstreamIds(v.plugins);
      const direct = (v: Obj): unknown[] => [v.upstream_id, ...inSplit(v)];
      collect('routes', ctx.routes, direct);
      collect('services', ctx.services, direct);
      collect('stream_routes', ctx.streamRoutes, direct);
      collect('plugin_configs', ctx.pluginConfigs, inSplit);
      collect('consumers', ctx.consumers, inSplit);
      collect('consumer_groups', ctx.consumerGroups, inSplit);
      collect('global_rules', ctx.globalRules, inSplit);
      break;
    }
    case 'services':
      collect('routes', ctx.routes, (v) => [v.service_id]);
      collect('stream_routes', ctx.streamRoutes, (v) => [v.service_id]);
      break;
    case 'plugin_configs':
      collect('routes', ctx.routes, (v) => [v.plugin_config_id]);
      break;
    case 'stream_routes':
      // A stream route another names as its protocol's superior (xRPC): APISIX refuses the delete
      // (apisix/admin/stream_routes.lua 150–152, tostring(superior_id) == id).
      collect('stream_routes', ctx.streamRoutes, (v) => [dig(v, 'protocol', 'superior_id')]);
      break;
    case 'consumer_groups':
      collect('consumers', ctx.consumers, (v) => [v.group_id]);
      break;
    case 'ssls': {
      // An inline upstream can name a client certificate just like a stored one, the upstream of a
      // traffic-split rule too, wherever that plugin is configured (init.lua 683–700).
      const inSplit = (v: Obj): unknown[] => splitUpstreams(v.plugins).map((w) => dig(w, 'upstream', 'tls', 'client_cert_id'));
      const inline = (v: Obj): unknown[] => [dig(v, 'upstream', 'tls', 'client_cert_id'), ...inSplit(v)];
      collect('upstreams', ctx.upstreams, (v) => [dig(v, 'tls', 'client_cert_id')]);
      collect('routes', ctx.routes, inline);
      collect('services', ctx.services, inline);
      collect('stream_routes', ctx.streamRoutes, inline);
      collect('plugin_configs', ctx.pluginConfigs, inSplit);
      collect('consumers', ctx.consumers, inSplit);
      collect('consumer_groups', ctx.consumerGroups, inSplit);
      collect('global_rules', ctx.globalRules, inSplit);
      break;
    }
    case 'protos': {
      // APISIX's delete check looks at routes and services (admin/proto.lua 61–101); the others use it
      // too, through grpc-transcode wherever it is configured (protoDeleteBlockers).
      const uses = (v: Obj): unknown[] => [dig(v, 'plugins', 'grpc-transcode', 'proto_id')];
      collect('routes', ctx.routes, uses);
      collect('services', ctx.services, uses);
      collect('plugin_configs', ctx.pluginConfigs, uses);
      collect('consumers', ctx.consumers, uses);
      collect('consumer_groups', ctx.consumerGroups, uses);
      collect('global_rules', ctx.globalRules, uses);
      break;
    }
    default:
      break;
  }
  for (const refs of index.values()) refs.sort((a, b) => compareText(a.kind, b.kind) || compareText(a.name, b.name) || compareText(a.id, b.id));
  return index;
}

/**
 * One reverse index per context and kind, built on first use and reused by every referenceUse and
 * referencesTo of that context (the Used-by cells and sorts, the filters, the Delete dialogs). useCtx
 * memoizes the context, and nothing changes one after it is built: a new list is a new context.
 */
const INDEXES = new WeakMap<Ctx, Map<Kind, Map<string, Reference[]>>>();

function referencesByTarget(kind: Kind, ctx: Ctx): Map<string, Reference[]> {
  let byKind = INDEXES.get(ctx);
  if (!byKind) {
    byKind = new Map();
    INDEXES.set(ctx, byKind);
  }
  let index = byKind.get(kind);
  if (!index) {
    index = buildReferencesByTarget(kind, ctx);
    byKind.set(kind, index);
  }
  return index;
}

/** The objects whose fields point at `kind` / `id`, sorted by kind then name (a copy). Kinds nothing points at give []. */
export function referencesTo(kind: Kind, id: string, ctx: Ctx): Reference[] {
  return [...(referencesByTarget(kind, ctx).get(id) ?? [])];
}

/**
 * The Ctx lists referencesTo reads for each kind (a kind not here is pointed at by nothing it knows
 * of): the one table every "what uses it" waits on (referenceUse, the Used-by columns, Delete). A test
 * runs referencesTo for every kind and compares the lists it reads with this table.
 */
const REFERENCE_LISTS: Partial<Record<Kind, CtxList[]>> = {
  upstreams: ['routes', 'services', 'streamRoutes', 'pluginConfigs', 'consumers', 'consumerGroups', 'globalRules'],
  services: ['routes', 'streamRoutes'],
  plugin_configs: ['routes'],
  consumer_groups: ['consumers'],
  ssls: ['upstreams', 'routes', 'services', 'streamRoutes', 'pluginConfigs', 'consumers', 'consumerGroups', 'globalRules'],
  protos: ['routes', 'services', 'pluginConfigs', 'consumers', 'consumerGroups', 'globalRules'],
  stream_routes: ['streamRoutes'],
};

/** The kind each Ctx list holds. */
export const LIST_KINDS: Readonly<Record<CtxList, Kind>> = {
  routes: 'routes',
  streamRoutes: 'stream_routes',
  services: 'services',
  upstreams: 'upstreams',
  ssls: 'ssls',
  pluginConfigs: 'plugin_configs',
  consumerGroups: 'consumer_groups',
  consumers: 'consumers',
  globalRules: 'global_rules',
};

/** The lists that can point at an object of `kind` (REFERENCE_LISTS); none for a kind nothing points at. */
export const referenceLists = (kind: Kind): readonly CtxList[] => REFERENCE_LISTS[kind] ?? [];

/** What uses an object: its references, `loading` while a list they come from has not loaded, or the kinds of the lists that `failed`. */
export type ReferenceUse = { refs: Reference[] } | { loading: true } | { failed: Kind[] };

/**
 * What uses `kind` / `id` (referencesTo), once every list it reads for that kind has loaded: until
 * then it can't be told (addendum rule 12), and a list that failed leaves it unknown.
 */
export function referenceUse(kind: Kind, id: string, ctx: Ctx): ReferenceUse {
  return referenceIndex(kind, ctx)(id);
}

/**
 * referenceUse for any object of `kind` in this context, from one reverse index (referencesByTarget):
 * build it once for a context, then ask it per object (the bulk Delete confirmation over many).
 */
export function referenceIndex(kind: Kind, ctx: Ctx): (id: string) => ReferenceUse {
  const lists = referenceLists(kind);
  const failed = lists.filter((list) => ctx.failed[list]);
  if (failed.length > 0) {
    const use: ReferenceUse = { failed: failed.map((list) => LIST_KINDS[list]) };
    return () => use;
  }
  if (!lists.every((list) => ctx.loaded[list])) return () => ({ loading: true });
  const byTarget = referencesByTarget(kind, ctx);
  return (id) => ({ refs: [...(byTarget.get(id) ?? [])] });
}
