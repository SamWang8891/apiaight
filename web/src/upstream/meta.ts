// The upstream form's sections: ids, labels and the top-level upstream keys each one owns. Light on
// purpose: the editor's tab list and issue attribution need this in the main bundle, while the
// section bodies (sections.tsx) load with the form.
import { t } from '../i18n';
import type { Subsystem } from '../resources/resolve';

export type SectionId = 'nodes' | 'balancing' | 'health' | 'connection' | 'tls';

export interface SectionMeta {
  id: SectionId;
  label: string;
  /** Top-level upstream keys the section owns. */
  fields: string[];
}

// Labels are getters, so they follow the language table at use; build new entries, never spread one.
export const SECTION_META: SectionMeta[] = [
  {
    id: 'nodes',
    get label() {
      return t('up.section.nodes');
    },
    fields: ['nodes', 'discovery_type', 'service_name', 'discovery_args'],
  },
  {
    id: 'balancing',
    get label() {
      return t('up.section.balancing');
    },
    fields: ['type', 'hash_on', 'key', 'warm_up_conf'],
  },
  {
    id: 'health',
    get label() {
      return t('up.section.health');
    },
    fields: ['checks'],
  },
  {
    id: 'connection',
    get label() {
      return t('up.section.connection');
    },
    fields: ['scheme', 'retries', 'retry_timeout', 'timeout', 'keepalive_pool', 'pass_host', 'upstream_host'],
  },
  {
    id: 'tls',
    get label() {
      return t('up.section.tls');
    },
    fields: ['tls'],
  },
];

/** What the standalone editor's General tab owns (an inline upstream has no such tab). */
export const GENERAL_FIELDS = ['name', 'desc', 'labels'];

/** The section owning a top-level key; undefined for keys no section owns. */
export function sectionOfField(field: string): SectionId | undefined {
  return SECTION_META.find((s) => s.fields.includes(field))?.id;
}

/** The algorithms APISIX ships (apisix/balancer/*.lua); the schema leaves `type` an open string. */
export const BALANCERS = ['roundrobin', 'chash', 'ewma', 'least_conn'] as const;

/** What `type` is when unset (schema default). */
export const DEFAULT_TYPE = 'roundrobin';

/** The balancer's display name: ours for the known ones, else the value itself. */
export function balancerLabel(type: string): string {
  return (BALANCERS as readonly string[]).includes(type) ? t(`up.balance.${type}`) : type;
}

/** `scheme` when unset (schema default). */
export const DEFAULT_SCHEME = 'http';

/** The schemes of an L4 (stream) upstream (schema_def.lua 549–557: "For L4 proxy, it can be one of tcp/tls/udp"). */
export const STREAM_SCHEMES = ['tcp', 'tls', 'udp'];

/** What an unset (or `http`) scheme is for a stream upstream: filter_upstream makes it tcp (apisix/upstream.lua 763–766). */
export const DEFAULT_STREAM_SCHEME = 'tcp';

/** Whether only stream routes use the upstream: a stream route's own, or one with an L4 scheme, which no HTTP route can proxy to. */
export const servesStream = (scheme: unknown, subsystem?: Subsystem): boolean => subsystem === 'stream' || (typeof scheme === 'string' && STREAM_SCHEMES.includes(scheme));

/**
 * Whether APISIX hands the upstream to its Kafka client (init.lua 775–780, pubsub/kafka.lua), which reads the
 * nodes' hosts and ports, whether there is a `tls`, and its `verify`; nothing else of it has an effect.
 */
export const isKafka = (scheme: unknown, subsystem?: Subsystem): boolean => scheme === 'kafka' && subsystem !== 'stream';

/** scheme_to_port (apisix/upstream.lua 188–195): none for tcp, tls, udp or kafka. */
const SCHEME_PORTS = new Map([['http', 80], ['https', 443], ['grpc', 80], ['grpcs', 443], ['ws', 80], ['wss', 443]]);

/**
 * The port a node without one gets, by the scheme (fill_node_info, apisix/upstream.lua 232–252); undefined
 * where every node needs its own: for a scheme that has none, and on a stream route, where APISIX fills none in.
 */
export const portByScheme = (scheme: unknown, subsystem?: Subsystem): number | undefined =>
  subsystem === 'stream' ? undefined : SCHEME_PORTS.get(typeof scheme === 'string' ? scheme : DEFAULT_SCHEME);
