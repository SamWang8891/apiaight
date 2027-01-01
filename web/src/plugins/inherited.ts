// The plugins an object also runs from the objects it uses: a route's service and plugin config, a
// stream route's service, a consumer's group.
import { isObj } from '../api/sanitize';
import type { Obj, PluginInfo } from '../api/types';
import type { Ctx, Waiting } from '../resources/ctx';
import { asStreamRoute, effectivePlugins, resolveRef } from '../resources/resolve';
import { isAuthPlugin } from './auth';
import { entryEffect } from './entryEffect';
import { isDisabled } from './meta';
import { runsOnStream } from './stream';
import { HTTP_PLUGINS, REWRITE_PLUGINS } from './subsystems';
import type { InheritedPlugin } from './PluginsTab';

/**
 * The plugins a route also runs from its service and its plugin config (APISIX lays the plugin
 * config's over the service's, so a name in both comes from the plugin config), sorted by name.
 */
export function inheritedPlugins(route: Obj, ctx: Ctx, all?: Record<string, PluginInfo>): InheritedPlugin[] {
  return effectivePlugins({ ...route, plugins: undefined }, ctx).flatMap(({ name, from, disabled }) =>
    from === 'service' || from === 'plugin_config' ? [withEffect({ name, from, disabled }, all?.[name])] : [],
  );
}

/**
 * A plugin run for the whole instance does nothing as an entry, on or off (entryEffect): never "off",
 * marked as such. `info`, once the plugin list has loaded, recognises a custom one it reports as global.
 */
export function withEffect(row: InheritedPlugin, info?: PluginInfo): InheritedPlugin {
  return entryEffect(row.name, undefined, info) === 'noEffect' ? { ...row, disabled: false, noEffect: true } : row;
}

/** A stream route's: only from a service it merges with, and only what the stream subsystem runs (asStreamRoute, runsOnStream). */
export function streamInheritedPlugins(route: Obj, ctx: Ctx, all?: Record<string, PluginInfo>): InheritedPlugin[] {
  return inheritedPlugins(asStreamRoute(route), ctx, all).filter((p) => runsOnStream(p.name));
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
 * `notApplied`. `all` is the plugin list, when it has loaded (else the source's auth list decides).
 * Empty while the group is unknown (missing, or the groups not there: consumerGroupWaiting).
 */
export function consumerInheritedPlugins(consumer: Obj, ctx: Ctx, all?: Record<string, PluginInfo>): InheritedPlugin[] {
  const plugins = resolveRef('consumer_groups', consumer.group_id, ctx)?.item?.value.plugins;
  if (!isObj(plugins)) return [];
  return Object.entries(plugins)
    .map(([name, conf]): InheritedPlugin => {
      const plugin = withEffect({ name, from: 'consumer_group', disabled: entryEffect(name, conf, all?.[name]) === 'off' }, all?.[name]);
      return isAuthPlugin(name, all) ? { ...plugin, notApplied: true } : plugin;
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Why what a consumer inherits is not known: its group (it has one) is still loading, or the groups could not be read. */
export const consumerGroupWaiting = (consumer: Obj, ctx: Ctx): Waiting | undefined => resolveRef('consumer_groups', consumer.group_id, ctx)?.waiting;
