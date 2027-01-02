// The parts of a health check block (`checks.active`, `checks.passive`): `healthy` and `unhealthy`. APISIX
// runs a part only where it is stored, if only as {}. The schema's defaults (an interval of 1 second, the
// statuses to count) are filled in inside a stored part, never for a missing one (schema_def.lua 150–330).
// Without one, lua-resty-healthcheck, which gets `checks` as it is (healthcheck_manager.lua 100–105), probes
// no node in that state (its own interval is 0, "disabled by default"), and none of those responses count
// (init.lua `healthcheck_passive`). APISIX stores such a block without a word, so it is no issue of the
// form's: it is said where the checks are shown, and the form never writes one itself. Nor does the schema
// bound every number as the library does, which throws on one outside 0 to 2^31 - 1 (fill_in_settings): the
// checker is then never created, and the error also ends the round that creates the others
// (healthcheck_manager.lua `timer_create_checker`; counted live). Pure.
import { isLuaObject } from '../api/lua';
import { isObj } from '../api/sanitize';
import type { Obj } from '../api/types';
import { getPath, type Path } from '../editor/draft';
import { t } from '../i18n';
import type { Subsystem } from '../resources/resolve';
import { isKafka, servesStream } from './meta';

export type CheckBlock = 'active' | 'passive';
export type CheckPart = 'healthy' | 'unhealthy';

const PARTS: CheckPart[] = ['healthy', 'unhealthy'];

/** Whether the part is stored, empty or not ([] too: to APISIX an empty table like {}). */
export const hasPart = (block: Obj, part: CheckPart): boolean => typeof block[part] === 'object' && block[part] !== null;

/** `block` with the parts it lacks, at APISIX's defaults: what a check switched on is stored with. */
export function withParts(block: Obj): Obj {
  return PARTS.reduce((at, part) => (hasPart(at, part) ? at : { ...at, [part]: {} }), block);
}

/**
 * Which parts a block lacks: one of them, `both`, or undefined when it is whole. A stream route's passive
 * check lacks none: it counts failed connections, whatever is stored in it (init.lua, `if not is_http`).
 */
export function lackOf(which: CheckBlock, block: Obj, subsystem?: Subsystem): CheckPart | 'both' | undefined {
  if (which === 'passive' && subsystem === 'stream') return undefined;
  const missing = PARTS.filter((part) => !hasPart(block, part));
  return missing.length === PARTS.length ? 'both' : missing[0];
}

/** The largest number lua-resty-healthcheck takes. */
export const MAX_NUMBER = 2 ** 31 - 1;

/** The numbers of the active block that the schema leaves open at one end or both, and the labels of their fields. */
const OPEN: [path: Path, label: string][] = [
  [['timeout'], 'up.hc.timeout'],
  [['concurrency'], 'up.hc.concurrency'],
  [['healthy', 'interval'], 'up.hc.interval'],
  [['unhealthy', 'interval'], 'up.hc.interval'],
];

/** The fields of the active block holding a number the checker can't be created with, by label; empty when it can. */
export function outOfRange(active: Obj): string[] {
  const labels = OPEN.filter(([path]) => {
    const v = getPath(active, path);
    return typeof v === 'number' && (v < 0 || v > MAX_NUMBER);
  }).map(([, label]) => t(label));
  return [...new Set(labels)];
}

/** The subsystem an upstream's checks run in: stream also for an upstream object with an L4 scheme. */
export const checksRunIn = (up: Obj, subsystem?: Subsystem): Subsystem | undefined => (servesStream(up.scheme, subsystem) ? 'stream' : subsystem);

/** A check block of an upstream, {} for an empty table ([]), which is on like any other; undefined when it is not there. */
export function blockOf(up: Obj, which: CheckBlock): Obj | undefined {
  const block = isObj(up.checks) ? up.checks[which] : undefined;
  return isObj(block) ? block : isLuaObject(block) ? {} : undefined;
}

/** What a block of an upstream's checks does not do, as it lacks a part or can't start, in a few words; undefined when it runs in full or is not there. */
export function gapOf(up: Obj, which: CheckBlock, subsystem?: Subsystem): string | undefined {
  const block = blockOf(up, which);
  if (!block) return undefined;
  // A Kafka upstream's checks, the passive ones too, are never read: said once.
  if (isKafka(up.scheme, subsystem)) return which === 'active' ? t('up.hc.gap.active.kafka') : undefined;
  if (which === 'active' && outOfRange(block).length > 0) return t('up.hc.gap.active.range');
  const lack = lackOf(which, block, checksRunIn(up, subsystem));
  return lack && t(`up.hc.gap.${which}.${lack}`);
}

/** The gaps of both blocks (gapOf); empty when the checks run in full, and when there are none. */
export const gapsOf = (up: Obj, subsystem?: Subsystem): string[] => (['active', 'passive'] as const).map((which) => gapOf(up, which, subsystem)).filter((gap) => gap !== undefined);
