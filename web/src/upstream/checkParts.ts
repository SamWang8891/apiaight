// The parts of a health check block (`checks.active`, `checks.passive`): `healthy` and `unhealthy`. APISIX
// runs a part only where it is stored, if only as {}. The schema's defaults (an interval of 1 second, the
// statuses to count) are filled in inside a stored part, never for a missing one (schema_def.lua 150–330).
// Without one, lua-resty-healthcheck, which gets `checks` as it is (healthcheck_manager.lua 100–105), probes
// no node in that state (its own interval is 0, "disabled by default"), and none of those responses count
// (init.lua `healthcheck_passive`). APISIX stores such a block without a word, so it is no issue of the
// form's: it is said where the checks are shown, and the form never writes one itself. Pure.
import type { Obj } from '../api/types';
import { t } from '../i18n';
import type { Subsystem } from '../resources/resolve';

export type CheckBlock = 'active' | 'passive';
export type CheckPart = 'healthy' | 'unhealthy';

const PARTS: CheckPart[] = ['healthy', 'unhealthy'];

/** Whether the part is stored, empty or not ([] too: to APISIX an empty table like {}). */
export const hasPart = (block: Obj, part: CheckPart): boolean => typeof block[part] === 'object' && block[part] !== null;

/** `block` with the parts it lacks, at APISIX's defaults. */
export function withParts(block: Obj): Obj {
  return PARTS.reduce((at, part) => (hasPart(at, part) ? at : { ...at, [part]: {} }), block);
}

/** A check just switched on: both parts, at APISIX's defaults. */
export const newBlock = (): Obj => withParts({});

/**
 * Which parts a block lacks: one of them, `both`, or undefined when it is whole. A stream route's passive
 * check lacks none: it counts failed connections, whatever is stored in it (init.lua, `if not is_http`).
 */
export function lackOf(which: CheckBlock, block: Obj, subsystem?: Subsystem): CheckPart | 'both' | undefined {
  if (which === 'passive' && subsystem === 'stream') return undefined;
  const missing = PARTS.filter((part) => !hasPart(block, part));
  return missing.length === PARTS.length ? 'both' : missing[0];
}

/** What a block that lacks a part does not do, in a few words; undefined when it is whole. */
export function gapOf(which: CheckBlock, block: Obj, subsystem?: Subsystem): string | undefined {
  const lack = lackOf(which, block, subsystem);
  return lack && t(`up.hc.gap.${which}.${lack}`);
}
