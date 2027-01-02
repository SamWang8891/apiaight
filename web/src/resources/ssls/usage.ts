// What an SSL is used for, as APISIX uses it: a server certificate is presented to TLS clients for
// its SNIs (the hosts of routes and the SNIs of stream routes below are the ones it is presented
// for), a client certificate only by the upstreams that name it in tls.client_cert_id (upstream.lua
// 646–665, init.lua 683–700). Pure.
import type { Item, Kind, Obj } from '../../api/types';
import type { Ctx } from '../ctx';
import { LIST_KINDS, referenceUse, routeHosts, sniList, sslsForHost, superiorOf, type Reference } from '../resolve';
import { parseCert, type CertInfo } from './parseCert';
import { isSecretRef } from './validate';

/** `client`, or `server` (also when unset: the schema's default). */
export const typeOf = (ssl: Obj): 'server' | 'client' => (ssl.type === 'client' ? 'client' : 'server');

/** The SNIs as stored, in the order the router reads them: `snis` when it is a non-empty list, else `sni` (radixtree_sni.lua 56–64). */
export function sniNames(ssl: Obj): string[] {
  const list: unknown[] = Array.isArray(ssl.snis) && ssl.snis.length > 0 ? ssl.snis : [ssl.sni];
  return list.filter((s): s is string => typeof s === 'string' && s !== '');
}

/** The main certificate's details, unless it is a reference or our reader can't read it. */
export function certOf(ssl: Obj): CertInfo | undefined {
  return typeof ssl.cert === 'string' && !isSecretRef(ssl.cert) ? parseCert(ssl.cert) : undefined;
}

/**
 * Whether `status` does anything for this SSL: APISIX serves only enabled server certificates
 * (radixtree_sni.lua 51–52), but resolves a client certificate by id whatever its status
 * (init.lua 694–700, router get_by_id).
 */
export const statusApplies = (ssl: Obj): boolean => typeOf(ssl) === 'server';

/**
 * A route host or a stream route's SNI this certificate is presented for; `others`: how many other
 * certificates share its SNI level (APISIX serves the one it loaded first); `stream`: only stream
 * routes name it.
 */
export interface ServedHost {
  host: string;
  others: number;
  stream: boolean;
}

/**
 * The SNIs a stream route is matched by, `snis` or `sni` like an SSL's (stream/router/ip_port.lua
 * 69–85). None for one below another route, which APISIX never matches itself, nor for one that
 * passes TLS through: on a listen that has the choice no certificate is presented for it
 * (init.lua 1815–1848), and the Admin API doesn't say what a listen does.
 */
const streamSnis = (route: Obj): string[] => (superiorOf(route) !== undefined || route.tls_passthrough === true ? [] : sniList(route));

/** Per Ctx (it keeps its identity until a list changes): each SSL id → the hosts it is presented for. */
const servedByCtx = new WeakMap<Ctx, Map<string, ServedHost[]>>();

function servedMap(ctx: Ctx): Map<string, ServedHost[]> {
  let map = servedByCtx.get(ctx);
  if (map) return map;
  map = new Map();
  const hosts = new Set(ctx.routes.flatMap((route) => routeHosts(route.value, ctx).hosts));
  const snis = ctx.streamRoutes.flatMap((route) => streamSnis(route.value));
  for (const host of [...new Set([...hosts, ...snis])].sort()) {
    const level = sslsForHost(host, ctx);
    for (const { id } of level) {
      const served = map.get(id) ?? [];
      served.push({ host, others: level.length - 1, stream: !hosts.has(host) });
      map.set(id, served);
    }
  }
  servedByCtx.set(ctx, map);
  return map;
}

/** The lists that say what a server certificate is presented for. */
const HOST_LISTS = ['routes', 'services', 'streamRoutes'] as const;

/**
 * The distinct route hosts (a route's own, else its service's: routeHosts) and stream route SNIs for
 * which APISIX presents this certificate (sslsForHost); undefined while a list they are in loads.
 */
export function servedHosts(item: Item, ctx: Ctx): ServedHost[] | undefined {
  if (HOST_LISTS.some((list) => !ctx.loaded[list])) return undefined;
  return servedMap(ctx).get(item.id) ?? [];
}

/** What uses it; `unknown` when lists it depends on could not be read (the kinds that `failed`). */
export type Usage = { type: 'server'; hosts: ServedHost[] } | { type: 'client'; refs: Reference[] } | { type: 'unknown'; failed: Kind[] };

/**
 * What uses the SSL (see the head comment); undefined while a list it depends on loads. A client
 * certificate's users are referenceUse's, so they wait on the one table of lists (resolve.ts).
 */
export function usageOf(item: Item, ctx: Ctx): Usage | undefined {
  if (typeOf(item.value) === 'server') {
    const failed = HOST_LISTS.filter((list) => ctx.failed[list]).map((list) => LIST_KINDS[list]);
    if (failed.length > 0) return { type: 'unknown', failed };
    const hosts = servedHosts(item, ctx);
    return hosts && { type: 'server', hosts };
  }
  const use = referenceUse('ssls', item.id, ctx);
  if ('failed' in use) return { type: 'unknown', failed: use.failed };
  return 'refs' in use ? { type: 'client', refs: use.refs } : undefined;
}

/** How many things use it (hosts, or referrers); undefined while loading or unknown. */
export function usageCount(item: Item, ctx: Ctx): number | undefined {
  const usage = usageOf(item, ctx);
  if (!usage || usage.type === 'unknown') return undefined;
  return usage.type === 'server' ? usage.hosts.length : usage.refs.length;
}
