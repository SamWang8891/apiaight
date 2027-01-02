// The plugins an object also runs from the objects it uses: a route's service and plugin config, a
// stream route's service, a consumer's group.
import { isObj } from '../api/sanitize';
import type { Obj, PluginInfo } from '../api/types';
import type { Ctx, Waiting } from '../resources/ctx';
import { asStreamRoute, certainPlugins, resolveRef } from '../resources/resolve';
import { authPluginOrUnknown } from './auth';
import { entryEffect } from './entryEffect';
import { isDisabled } from './meta';
import { infoOf } from './scope';
import { runsOnStream } from './stream';
import { HTTP_PLUGINS, REWRITE_PLUGINS } from './subsystems';
import type { InheritedPlugin } from './PluginsTab';

/**
 * The plugins a route also runs from its service and its plugin config (APISIX lays the plugin
 * config's over the service's, so a name in both comes from the plugin config), sorted by name; only
 * those that are certain while either is not known.
 */
export function inheritedPlugins(route: Obj, ctx: Ctx): InheritedPlugin[] {
  return certainPlugins({ ...route, plugins: undefined }, ctx).flatMap(({ name, from, disabled, noEffect }) =>
    from === 'service' || from === 'plugin_config' ? [noEffect ? { name, from, disabled, noEffect } : { name, from, disabled }] : [],
  );
}

/** A stream route's: only from a service it merges with, and only what the stream subsystem runs (asStreamRoute, runsOnStream). */
export function streamInheritedPlugins(route: Obj, ctx: Ctx): InheritedPlugin[] {
  return inheritedPlugins(asStreamRoute(route), ctx).filter((p) => runsOnStream(p.name));
}

const REWRITE = new Set(REWRITE_PLUGINS);
const BUILT_IN = new Set(HTTP_PLUGINS);

/**
 * Whether a plugin of a consumer's group (`row`) that the consumer sets too, as `own`, may run with
 * neither config: one that works in the rewrite phase. APISIX runs that phase once more for what a
 * consumer brings, but only for entries it marked as new to the route (`_from_consumer`), and the
 * consumer's own is not once the group brought the name (merge_consumer_route and filter,
 * apisix/plugin.lua 818–867, 612–614). The mark stays on the config in memory, so what was saved last
 * decides. A plugin that is not built in may be such a one: APISIX does not say. One the consumer
 * switched off is off, as asked.
 */
export const mayRunNeither = ({ name, from, notApplied, noEffect }: InheritedPlugin, own: unknown): boolean =>
  from === 'consumer_group' && !notApplied && !noEffect && (REWRITE.has(name) || !BUILT_IN.has(name)) && !isDisabled(own);

/**
 * A consumer's: its consumer group's plugins, sorted by name. For a request authenticated as the
 * consumer, APISIX lays the group's plugins over the route's and then the consumer's own over those
 * (merge_consumer_route, apisix/plugin.lua 818–867), so the consumer wins a name it sets too
 * ("overridden here"), but for one that may then not run at all (mayRunNeither). Nothing comes from
 * its credentials: a request signed with one runs as a copy
 * of the consumer with that credential as its auth config only (apisix/consumer.lua 103–118, 144).
 * A group's auth plugin is merged too, but never runs (isAuthPlugin, plugins/auth.ts): it is marked
 * `notApplied`. `all` is the plugin list, when it has loaded; before, the source's auth list decides, and
 * a plugin that is on and not built in is `unclassified`.
 * Empty while the group is unknown (missing, or the groups not there: consumerGroupWaiting).
 */
export function consumerInheritedPlugins(consumer: Obj, ctx: Ctx, all?: Record<string, PluginInfo>): InheritedPlugin[] {
  const plugins = resolveRef('consumer_groups', consumer.group_id, ctx)?.item?.value.plugins;
  if (!isObj(plugins)) return [];
  return Object.entries(plugins)
    .map(([name, conf]): InheritedPlugin => {
      const effect = entryEffect(name, conf);
      const row = { name, from: 'consumer_group', disabled: effect === 'off' } as const;
      if (effect === 'noEffect') return { ...row, noEffect: true };
      const auth = authPluginOrUnknown(name, all);
      if (auth) return { ...row, notApplied: true };
      return auth === undefined && !row.disabled ? { ...row, unclassified: true } : row;
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** What an inherited plugin's row says beside its origin and "off" (caveatOf). */
export type Caveat = 'notUsed' | 'notApplied' | 'mayNotRun' | 'mayBeSkipped' | 'overridden';

/**
 * Why an inherited plugin does not simply run here: this APISIX has not loaded it (a request goes through
 * the loaded ones only: filter and stream_filter, apisix/plugin.lua 587, 682); it is a group's auth plugin;
 * it is set here too (`local`, by name), which wins, or then neither may run (mayRunNeither); or it may be
 * an auth plugin of a group, which only the plugin list says (`all`, when it has loaded).
 */
export function caveatOf(row: InheritedPlugin, local: Record<string, unknown>, all?: Record<string, PluginInfo>): Caveat | undefined {
  if (all && !row.noEffect && !infoOf(all, row.name)) return 'notUsed';
  if (row.notApplied) return 'notApplied';
  const own = Object.hasOwn(local, row.name);
  if (own && mayRunNeither(row, local[row.name])) return 'mayNotRun';
  if (row.unclassified) return 'mayBeSkipped';
  return own ? 'overridden' : undefined;
}

/** Why what a consumer inherits is not known: its group (it has one) is still loading, or the groups could not be read. */
export const consumerGroupWaiting = (consumer: Obj, ctx: Ctx): Waiting | undefined => resolveRef('consumer_groups', consumer.group_id, ctx)?.waiting;
