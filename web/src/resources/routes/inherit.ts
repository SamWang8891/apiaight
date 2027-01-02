// What a route takes from the objects it references can't be told while their lists are loading
// (Ctx.loaded): a locked view then says "loading…", never a definite "Any host" or "no plugins"; and
// once a list's read failed it can't be told at all: "unknown", naming the list.
import type { Kind, Obj } from '../../api/types';
import type { Missing } from '../../table/query';
import type { Ctx, Waiting } from '../ctx';
import { resolveRef } from '../resolve';

const hasId = (v: unknown): boolean => (typeof v === 'string' && v !== '') || typeof v === 'number';

/**
 * Which inherited parts are not known yet: the service's (hosts, plugins, upstream), the plugin
 * config's (plugins), each true while its list has not loaded; `failed`, the kinds whose list's read
 * failed among those (then never "loading": unknown).
 */
export function inheritLoading(draft: Obj, ctx: Ctx): { service: boolean; pluginConfig: boolean; failed: Kind[] } {
  const service = hasId(draft.service_id) && !ctx.loaded.services;
  const pluginConfig = hasId(draft.plugin_config_id) && !ctx.loaded.pluginConfigs;
  return {
    service,
    pluginConfig,
    failed: [...(service && ctx.failed.services ? ['services' as const] : []), ...(pluginConfig && ctx.failed.pluginConfigs ? ['plugin_configs' as const] : [])],
  };
}

/**
 * The id of the route's plugin config when there is no such one: APISIX then answers every request with 503,
 * before it looks for the service, a script or a plugin (apisix/init.lua 1019–1026).
 */
export function missingPluginConfig(route: Obj, ctx: Ctx): string | undefined {
  const config = resolveRef('plugin_configs', route.plugin_config_id, ctx);
  return config && !config.item && !config.waiting ? config.id : undefined;
}

/** Why not all it inherits can be told, and the list that would tell: its service's, then its plugin config's; undefined once all is known. */
export function inheritWaiting(route: Obj, ctx: Ctx): { waiting: Waiting; kind: 'services' | 'plugin_configs' } | undefined {
  const service = resolveRef('services', route.service_id, ctx)?.waiting;
  if (service) return { waiting: service, kind: 'services' };
  const config = resolveRef('plugin_configs', route.plugin_config_id, ctx)?.waiting;
  return config && { waiting: config, kind: 'plugin_configs' };
}

/** The same, as a list's search and filters say it. */
export function inheritMissing(route: Obj, ctx: Ctx): Missing | undefined {
  const unknown = inheritWaiting(route, ctx);
  return unknown && (unknown.waiting === 'loading' ? 'loading' : [unknown.kind]);
}
