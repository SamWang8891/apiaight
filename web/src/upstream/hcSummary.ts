// One-line summaries of the health checks' sections (Probe, Mark healthy / unhealthy after, and the
// passive counts), shown while a section is closed: every value the upstream sets that the open
// section shows for the check's protocol (HealthChecks.tsx: the active probe's HTTP fields hide for
// tcp, the certificate check shows for https only; the passive ones always show), in the order of
// the fields, or "defaults"; for a part that is not stored, that it is off (checkParts.ts). Pure.
import type { Obj } from '../api/types';
import { t } from '../i18n';
import type { Subsystem } from '../resources/resolve';
import { hasPart, lackOf, type CheckBlock, type CheckPart } from './checkParts';
import { num, obj, str } from './values';

const SEP = ' · ';

function join(parts: (string | undefined | false)[]): string {
  const set = parts.filter((p): p is string => typeof p === 'string' && p !== '');
  return set.length > 0 ? set.join(SEP) : t('up.hc.sum.defaults');
}

/** "off: …" for a part that is not stored, which APISIX then does not run; undefined for one that is, or is not missed. */
const off = (which: CheckBlock, block: Obj, part: CheckPart, subsystem?: Subsystem): string | undefined =>
  hasPart(block, part) || lackOf(which, block, subsystem) === undefined ? undefined : t('up.hc.sum.off', { gap: t(`up.hc.gap.${which}.${part}`) });

/** The statuses stored, as written ("200, 302"); undefined when none are. */
function statuses(v: unknown): string | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  return t('up.hc.sum.statuses', { list: v.map(String).join(', ') });
}

/** The singular of the texts that count something, for one of it. */
const ONE: Record<string, string> = {
  'up.hc.sum.headers': 'up.hc.sum.headersOne',
  'up.hc.sum.successes': 'up.hc.sum.successesOne',
  'up.hc.sum.httpFailures': 'up.hc.sum.httpFailuresOne',
  'up.hc.sum.tcpFailures': 'up.hc.sum.tcpFailuresOne',
  'up.hc.sum.timeouts': 'up.hc.sum.timeoutsOne',
};

const count = (key: string, v: unknown): string | undefined => {
  const n = num(v);
  return n === undefined ? undefined : t((n === 1 && ONE[key]) || key, { n });
};

/** Whether a check block reads HTTP's fields: any protocol but tcp (http is the default). */
const http = (block: Obj): boolean => (str(block.type) ?? 'http') !== 'tcp';

/** The active probe: protocol, method, path, host (`hostUnused`: it does nothing, probeHost.ts), port, timeout, concurrency, TLS check, body, headers. */
export function probeSummary(active: Obj, hostUnused = false): string {
  const web = http(active);
  const headers = Array.isArray(active.req_headers) ? active.req_headers.length : 0;
  return join([
    str(active.type),
    web && str(active.http_method),
    web && str(active.http_path),
    str(active.host) && t(hostUnused ? 'up.hc.sum.hostUnused' : 'up.hc.sum.host', { host: str(active.host) ?? '' }),
    count('up.hc.sum.port', active.port),
    count('up.hc.sum.timeout', active.timeout),
    count('up.hc.sum.concurrency', active.concurrency),
    str(active.type) === 'https' && active.https_verify_certificate === false && t('up.hc.sum.noVerify'),
    web && str(active.http_req_body) && t('up.hc.sum.body'),
    web && headers > 0 && count('up.hc.sum.headers', headers),
  ]);
}

/** Active "Mark healthy after": interval, successes, statuses (HTTP). */
export function healthySummary(active: Obj): string {
  const healthy = obj(active.healthy);
  return off('active', active, 'healthy') ?? join([count('up.hc.sum.every', healthy.interval), count('up.hc.sum.successes', healthy.successes), http(active) && statuses(healthy.http_statuses)]);
}

/** Active "Mark unhealthy after": interval, HTTP failures, TCP failures, timeouts, statuses (HTTP's for HTTP only). */
export function unhealthySummary(active: Obj): string {
  const unhealthy = obj(active.unhealthy);
  const web = http(active);
  return (
    off('active', active, 'unhealthy') ??
    join([
      count('up.hc.sum.every', unhealthy.interval),
      web && count('up.hc.sum.httpFailures', unhealthy.http_failures),
      count('up.hc.sum.tcpFailures', unhealthy.tcp_failures),
      count('up.hc.sum.timeouts', unhealthy.timeouts),
      web && statuses(unhealthy.http_statuses),
    ])
  );
}

/** Passive "Count as healthy": successes, statuses (whatever the type: they count on HTTP routes, HealthChecks.tsx). */
export function passiveHealthySummary(passive: Obj, subsystem?: Subsystem): string {
  const healthy = obj(passive.healthy);
  return off('passive', passive, 'healthy', subsystem) ?? join([count('up.hc.sum.successes', healthy.successes), statuses(healthy.http_statuses)]);
}

/** Passive "Count as unhealthy": HTTP failures, TCP failures, timeouts, statuses (whatever the type, as the section shows them). */
export function passiveUnhealthySummary(passive: Obj, subsystem?: Subsystem): string {
  const unhealthy = obj(passive.unhealthy);
  return (
    off('passive', passive, 'unhealthy', subsystem) ??
    join([
      count('up.hc.sum.httpFailures', unhealthy.http_failures),
      count('up.hc.sum.tcpFailures', unhealthy.tcp_failures),
      count('up.hc.sum.timeouts', unhealthy.timeouts),
      statuses(unhealthy.http_statuses),
    ])
  );
}
