// The fields a list's search conditions can name, per kind, and what an object holds in each. The
// values are those its columns and filters show, from the same functions (resolve.ts, each kind's
// columns), so a condition never contradicts the row it finds. Where a value comes from a list that
// has not loaded, the field says so (FieldValues.missing) instead of guessing.
import { isObj } from '../api/sanitize';
import type { Item, Kind, Obj, PluginInfo } from '../api/types';
import { t } from '../i18n';
import { runsForInstance } from '../plugins/scope';
import type { FieldValues, Missing, SearchField } from '../table/query';
import { servedBy } from '../upstream/servedBy';
import type { PluginChip } from './cells';
import type { Ctx, CtxList } from './ctx';
import {
  asStreamRoute,
  discoveryOf,
  isEnabled,
  labelPairs,
  LIST_KINDS,
  nameOfValue,
  nodesOf,
  ownUpstream,
  referenceUse,
  resolveRef,
  routeHosts,
  upstreamSummary,
  type Subsystem,
} from './resolve';
import { certainChips, oneOrMany } from './routes/columns';
import { inheritMissing } from './routes/inherit';
import { methodsOf } from './routes/methods';
import { scopedPlugins, type PluginOwner } from './scopedPlugins';
import { managerName } from './secrets/columns';
import { serviceChips, servicePlugins } from './services/columns';
import { expiryOf } from './ssls/filters';
import { sniNames, statusApplies, typeOf as sslTypeOf, usageOf } from './ssls/usage';
import { snisOf, streamChips } from './stream_routes/columns';
import { healthOf, schemeOf, typeOf as upstreamTypeOf } from './upstreams/columns';

/** The value of `upstream` for an object with an upstream of its own, which has no ID. */
export const INLINE = 'inline';

const text = (value: unknown): string[] => (typeof value === 'string' && value !== '' ? [value] : typeof value === 'number' ? [String(value)] : []);
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(text) : []);

type Hint = Parameters<typeof t>[0];

/** A field; `hint` is a key of the language table, read on each access. */
function field(id: string, hint: Hint, values: SearchField['values'], more: Pick<SearchField, 'readsPlugins' | 'needsPluginList'> = {}): SearchField {
  return {
    id,
    get hint() {
      return t(hint);
    },
    values,
    ...more,
  };
}

/** A field whose values are all in the object. */
const own = (id: string, hint: Hint, values: (value: Obj, item: Item) => string[]): SearchField => field(id, hint, (item) => ({ values: values(item.value, item) }));

/** Why what a list would tell can't be told; undefined once it has loaded. */
function missingList(list: CtxList, ctx: Ctx): Missing | undefined {
  if (ctx.loaded[list]) return undefined;
  return ctx.failed[list] ? [LIST_KINDS[list]] : 'loading';
}

const REF_LISTS = { services: 'services', plugin_configs: 'pluginConfigs', upstreams: 'upstreams', consumer_groups: 'consumerGroups' } as const satisfies Partial<Record<Kind, CtxList>>;

/** What a reference is found by: the object's name and its id. */
function refValues(kind: keyof typeof REF_LISTS, ref: unknown, ctx: Ctx): FieldValues {
  const target = resolveRef(kind, ref, ctx);
  if (!target) return { values: [] };
  if (!target.item) return { values: [target.id], missing: missingList(REF_LISTS[kind], ctx) };
  const name = nameOfValue(target.item.value);
  return name === undefined ? { values: [target.id] } : { values: [name, target.id], offered: [name] };
}

// --- upstreams ---------------------------------------------------------------------------------

interface UsedUpstream {
  /** The upstream; undefined without one, for a dangling reference, and while it is not known. */
  upstream?: Obj;
  /** The referenced upstream's id. */
  id?: string;
  /** The id of the service it is taken from, when it is not the object's own. */
  service?: string;
  missing?: Missing;
}

/** The upstream an object proxies to, as its Upstream column tells it (upstreamSummary, resolve.ts). */
function usedUpstream(value: Obj, ctx: Ctx, subsystem: Subsystem): UsedUpstream {
  const summary = upstreamSummary(value, ctx, subsystem);
  // Taken from its service: the summary names the service, whose own upstream it is.
  const service = summary.source === 'service' ? resolveRef('services', summary.refId, ctx)?.item : undefined;
  const { source, refId } = (service && ownUpstream(service.value, ctx, subsystem === 'stream')) ?? summary;
  if (source === 'inline') return { upstream: (service?.value ?? value).upstream as Obj, service: service?.id };
  if (source === 'none' || source === 'missing_service') return {};
  // Its service is not known, and with it its upstream.
  if (refId === undefined) return { missing: missingList('services', ctx) };
  const item = resolveRef('upstreams', refId, ctx)?.item;
  return { id: refId, upstream: item?.value, service: service?.id, missing: item ? undefined : missingList('upstreams', ctx) };
}

/** `host:port` per node, or `consul:billing` for a discovery upstream. */
function nodeValues(upstream: Obj): string[] {
  const discovery = discoveryOf(upstream);
  return discovery === undefined ? nodesOf(upstream) : [discovery];
}

/** Of its own inline one only: an upstream object's are found in the upstreams, a service's in the services. */
const inlineHealth = (subsystem: Subsystem): SearchField =>
  field('health', 'field.health.inline', (item, ctx) => {
    const { upstream, id, service } = usedUpstream(item.value, ctx, subsystem);
    return { values: upstream && id === undefined && service === undefined ? [healthOf(upstream, subsystem)] : [] };
  });

/**
 * A service's, as the routes that use its inline upstream run the checks: its stream routes take it beside an
 * `upstream_id` too (ownUpstream), and where no HTTP route does, passive checks count whatever is stored in them.
 */
const serviceHealth = field('health', 'field.health.inline', (item, ctx) => {
  const { upstream, upstream_id } = item.value;
  if (!isObj(upstream)) return { values: [] };
  const beside = resolveRef('upstreams', upstream_id, ctx) !== undefined;
  const states = { http: healthOf(upstream), stream: healthOf(upstream, 'stream') };
  if (!beside && states.http === states.stream) return { values: [states.http] };
  const by = servedBy({ kind: 'services', id: item.id }, ctx);
  if (!by) {
    const use = referenceUse('services', item.id, ctx);
    return { values: [], missing: 'failed' in use ? use.failed : 'loading' };
  }
  if (beside) return { values: by.stream ? [states.stream] : [] };
  return { values: [by.stream && !by.http ? states.stream : states.http] };
});

const upstreamFields = (subsystem: Subsystem = 'http', health = inlineHealth(subsystem)): SearchField[] => [
  field('upstream', 'field.upstream', (item, ctx) => {
    const used = usedUpstream(item.value, ctx, subsystem);
    if (used.id !== undefined) return refValues('upstreams', used.id, ctx);
    if (!used.upstream) return { values: [], missing: used.missing };
    // Its service's inline one has no ID and is not its own: the service finds it, as the Upstream column names it.
    if (used.service !== undefined) return refValues('services', used.service, ctx);
    return { values: [INLINE, ...text(used.upstream.name)] };
  }),
  field('node', 'field.node', (item, ctx) => {
    const { upstream, missing } = usedUpstream(item.value, ctx, subsystem);
    return { values: upstream ? nodeValues(upstream) : [], missing };
  }),
  health,
];

// --- plugins -----------------------------------------------------------------------------------

interface Plugins {
  chips: PluginChip[];
  missing?: Missing;
}

type PluginsOf = (item: Item, ctx: Ctx, all?: Record<string, PluginInfo>) => Plugins;

/**
 * Whether a chip says the plugin runs for its object: "still signs in" does, "off", "not run" and
 * "not used" don't. "No effect" does where APISIX runs that plugin for the whole instance, whatever the
 * entry says, and doesn't on a consumer's multi-auth.
 */
const runs = (chip: PluginChip): boolean => !(chip.disabled || chip.notRun || chip.notApplied || chip.notUsed || (chip.noEffect && !runsForInstance(chip.name)));

/** `plugin` (it runs) and `plugin-off` (it is set and doesn't), as the list's plugin chips tell them apart. */
function pluginFields(pluginsOf: PluginsOf, hint: Hint = 'field.plugin', needsPluginList = false): SearchField[] {
  const having =
    (on: boolean): SearchField['values'] =>
    (item, ctx, all) => {
      const { chips, missing } = pluginsOf(item, ctx, all);
      // What an unclassified one does is known only from the plugin list.
      const known = chips.filter((chip) => !chip.unclassified);
      return { values: known.filter((chip) => runs(chip) === on).map((chip) => chip.name), missing: missing ?? (known.length < chips.length ? 'plugins' : undefined) };
    };
  const more = { readsPlugins: true, needsPluginList };
  return [field('plugin', hint, having(true), more), field('plugin-off', 'field.pluginOff', having(false), more)];
}

const routePlugins: PluginsOf = ({ value }, ctx) => ({ chips: certainChips(value, ctx), missing: inheritMissing(value, ctx) });

const streamRoutePlugins: PluginsOf = ({ value }, ctx) => ({ chips: streamChips(value, ctx), missing: inheritMissing(asStreamRoute(value), ctx) });

const ownPlugins: PluginsOf = ({ value }) => ({ chips: servicePlugins(value) });

const ofService: PluginsOf = ({ value }) => ({ chips: serviceChips(value) });

const scoped = (owner: PluginOwner): SearchField[] => pluginFields(({ value }, _ctx, all) => ({ chips: scopedPlugins(value, owner, all) }), 'field.plugin', true);

// --- shared fields -------------------------------------------------------------------------------

const id = own('id', 'field.id', (_value, item) => [item.id]);
const name = own('name', 'field.name', (value) => text(value.name));
const desc = own('desc', 'field.desc', (value) => text(value.desc));
const label = own('label', 'field.label', (value) => labelPairs(value.labels).map(([key, v]) => `${key}:${v}`));
const status = own('status', 'field.status', (value) => [isEnabled(value) ? 'enabled' : 'disabled']);
const service = field('service', 'field.service', (item, ctx) => refValues('services', item.value.service_id, ctx));

/** Whether something uses the object (referenceUse, as the Used by column). */
const used = (kind: Kind): SearchField =>
  field('used', 'field.used', (item, ctx) => {
    const use = referenceUse(kind, item.id, ctx);
    if ('refs' in use) return { values: [use.refs.length > 0 ? 'yes' : 'no'] };
    return { values: [], missing: 'failed' in use ? use.failed : 'loading' };
  });

const sslUsed = field('used', 'field.used.ssl', (item, ctx) => {
  const usage = usageOf(item, ctx);
  if (!usage) return { values: [], missing: 'loading' };
  if (usage.type === 'unknown') return { values: [], missing: usage.failed };
  return { values: [(usage.type === 'server' ? usage.hosts : usage.refs).length > 0 ? 'yes' : 'no'] };
});

export const searchFields: Record<Kind, SearchField[]> = {
  routes: [
    field('host', 'field.host', (item, ctx) => {
      const { hosts } = routeHosts(item.value, ctx);
      const inherits = hosts.length === 0 && resolveRef('services', item.value.service_id, ctx) !== undefined;
      return { values: hosts, missing: inherits ? missingList('services', ctx) : undefined };
    }),
    own('uri', 'field.uri', (value) => oneOrMany(value, 'uris', 'uri')),
    ...pluginFields(routePlugins, 'field.plugin.route'),
    own('method', 'field.method', methodsOf),
    status,
    name,
    service,
    ...upstreamFields(),
    field('plugin-config', 'field.pluginConfig', (item, ctx) => refValues('plugin_configs', item.value.plugin_config_id, ctx)),
    label,
    own('addr', 'field.addr', (value) => oneOrMany(value, 'remote_addrs', 'remote_addr')),
    desc,
    id,
  ],
  stream_routes: [
    own('sni', 'field.sni', snisOf),
    own('addr', 'field.addr.stream', (value) => [...text(value.server_addr), ...text(value.remote_addr)]),
    own('port', 'field.port', (value) => text(value.server_port)),
    ...pluginFields(streamRoutePlugins, 'field.plugin.stream'),
    name,
    service,
    ...upstreamFields('stream'),
    label,
    desc,
    id,
  ],
  services: [own('host', 'field.host.own', (value) => texts(value.hosts)), ...pluginFields(ofService), name, ...upstreamFields('http', serviceHealth), used('services'), label, desc, id],
  upstreams: [
    own('node', 'field.node', nodeValues),
    own('type', 'field.type.upstream', (value) => [upstreamTypeOf(value)]),
    own('scheme', 'field.scheme', (value) => [schemeOf(value)]),
    own('health', 'field.health', (value) => [healthOf(value)]),
    used('upstreams'),
    name,
    label,
    desc,
    id,
  ],
  // A consumer's name is its username, which is also its id.
  consumers: [
    own('name', 'field.username', (value, item) => (typeof value.username === 'string' ? text(value.username) : [item.id])),
    ...scoped('consumer'),
    field('group', 'field.group', (item, ctx) => refValues('consumer_groups', item.value.group_id, ctx)),
    label,
    desc,
    id,
  ],
  credentials: [...scoped('credential'), name, label, desc, id],
  consumer_groups: [...scoped('consumer_group'), name, label, desc, id],
  ssls: [
    own('sni', 'field.sni', sniNames),
    own('expiry', 'field.expiry', (value) => [expiryOf(value)]),
    own('type', 'field.type.ssl', (value) => [sslTypeOf(value)]),
    // A client certificate has none: APISIX uses it whatever its status.
    own('status', 'field.status', (value) => (statusApplies(value) ? [isEnabled(value) ? 'enabled' : 'disabled'] : [])),
    sslUsed,
    label,
    desc,
    id,
  ],
  // These have no name, description or labels in APISIX.
  secrets: [own('manager', 'field.manager', (_value, item) => text(managerName(item))), id],
  global_rules: [...pluginFields(ownPlugins), id],
  plugin_metadata: [id],
  plugin_configs: [...pluginFields(ownPlugins), used('plugin_configs'), name, label, desc, id],
  protos: [used('protos'), name, label, desc, id],
};
