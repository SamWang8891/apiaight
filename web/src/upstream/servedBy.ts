// Which routes send requests to an upstream that others can use: an upstream object, or a service's own.
// A stream connection and an HTTP request read some of its settings differently (the timeouts). Pure.
import type { Obj } from '../api/types';
import type { Ctx } from '../resources/ctx';
import { ownUpstream, referenceLists, referencesTo, resolveRef, upstreamSummary, type Subsystem } from '../resources/resolve';

/** The stored object an upstream belongs to, where others can use it through that object. */
export interface UpstreamOwner {
  kind: 'upstreams' | 'services';
  id: string;
}

/**
 * Whether HTTP routes and stream routes use it: naming it, in a traffic-split rule too, or through their
 * service, whose upstream the two read differently (upstreamSummary). Undefined until every list that may
 * name it has loaded: "stream routes only" would be a guess before.
 */
export function servedBy({ kind, id }: UpstreamOwner, ctx: Ctx): { http: boolean; stream: boolean } | undefined {
  if (![...referenceLists(kind), kind].every((list) => ctx.loaded[list])) return undefined;
  const inherits = (value: Obj, subsystem: Subsystem): boolean => {
    const { source, refId } = upstreamSummary(value, ctx, subsystem);
    if (source !== 'service' || (kind === 'services' && refId !== id)) return false;
    const service = resolveRef('services', refId, ctx)?.item;
    const own = service && ownUpstream(service.value, ctx, subsystem === 'stream');
    return kind === 'services' ? own?.source === 'inline' : own?.source === 'upstream' && own.refId === id;
  };
  const named = kind === 'upstreams' ? referencesTo('upstreams', id, ctx) : [];
  // A service names it as its upstream (inherits), or in a traffic-split rule, which its routes run.
  const inRule = (service: string): boolean => String(resolveRef('services', service, ctx)?.item?.value.upstream_id) !== id;
  return {
    http: named.some((ref) => (ref.kind === 'services' ? inRule(ref.id) : ref.kind !== 'stream_routes')) || ctx.routes.some((route) => inherits(route.value, 'http')),
    stream: named.some((ref) => ref.kind === 'stream_routes') || ctx.streamRoutes.some((route) => inherits(route.value, 'stream')),
  };
}
