// What an active probe sends as its Host header, and the name an https probe asks for: the upstream host that
// pass_host "rewrite" sets, else the name its node is given by, and only for a node given as an IP address
// `checks.active.host` (compute_targets, apisix/healthcheck_manager.lua 52–86). A tcp probe only connects. Pure.
import type { Obj } from '../api/types';
import { IPV4 } from '../resources/ip';
import { isIpv6, rowsOf } from './nodes';
import { obj, str } from './values';

/** The host that pass_host "rewrite" sends, with the probes too. */
export const rewrittenHost = (up: Obj): string | undefined => (up.pass_host === 'rewrite' && str(up.upstream_host)) || undefined;

/** Why the `checks.active.host` an upstream sets does nothing, if so. The nodes of service discovery may be names or addresses. */
export function hostUnused(up: Obj): 'tcp' | 'rewrite' | 'names' | undefined {
  const active = obj(obj(up.checks).active);
  if (!str(active.host)) return undefined;
  if (active.type === 'tcp') return 'tcp';
  if (rewrittenHost(up) !== undefined) return 'rewrite';
  const rows = rowsOf(up.nodes);
  const named = rows.every(({ host }) => !!host && !IPV4.test(host) && !isIpv6(host));
  return rows.length > 0 && named ? 'names' : undefined;
}
