// What stopped the last save, for the banner above the tabs: APISIX's refusal, something between here and
// APISIX, or the editor's own when a create's id is taken or could not be checked (saveResource never
// overwrites).
import { refusalTitle, type ApiError } from '../api/errors';
import type { Item, Kind, Parent } from '../api/types';
import { t } from '../i18n';
import { registry } from '../resources/registry';
import { pathFor } from '../router/paths';

export interface Failure {
  message: string;
  /** The draft path it is about, when that is certain: its tab is badged and its field told. */
  path?: string;
  /** The banner's title; default: APISIX's refusal (and the message is APISIX's own, in mono). */
  title?: string;
  /** What to do before trying again. */
  advice?: string;
  /** Where to go about it (the object that holds the id). */
  link?: { to: string; label: string };
  /** The id a create found taken: the ID field says so while it still holds that id. */
  taken?: string;
  /** APISIX takes the connection's key no more: the banner says what to do about it. */
  badKey?: true;
  /**
   * What holds the id, when it belongs on this very page (a plugin's metadata page whose entry was
   * configured meanwhile): the banner offers to show it instead of linking to the page it is on.
   */
  holder?: Item;
}

/**
 * A create refused because `holder` already has the id (on the kind's id field, when the id is one: a
 * consumer's username). `here`: the page is that id's own (ResourceDef.createWhenMissing), so instead
 * of a link to it the banner offers to show what is stored.
 */
export function takenFailure(kind: Kind, holder: Item, parent?: Parent, here = false): Failure {
  const def = registry[kind];
  return {
    title: t('editor.taken.title'),
    message: t('editor.taken.message', { kind: def.singular, id: holder.id }),
    path: def.idField,
    ...(here ? { holder } : { link: { to: pathFor(kind, holder.id, parent), label: t('editor.taken.open', { kind: def.singular, id: holder.id }) } }),
    taken: holder.id,
  };
}

/**
 * Whether a write that failed may have been carried out all the same: it got no answer, or one that is
 * neither the object nor a refusal (a 5xx: a proxy that gave up waiting, or APISIX that got no answer
 * from etcd; a page with a 2xx).
 */
export function maybeStored({ kind, status }: ApiError): boolean {
  if (kind === 'network') return true;
  return (kind === 'http' || kind === 'parse') && !(status !== undefined && status >= 400 && status < 500);
}

/**
 * A save that failed, called what is known of it. Only the Admin API's own words are APISIX's refusal
 * (verbatim, and `path` is the field they are about); the others have a title:
 * - apiaight's server's refusal, which names the fix
 * - `read`: the read before the write failed (SaveResult), so nothing was sent
 * - a write that may have been carried out (maybeStored); a create without an ID (`noId`) says to look
 *   in the list first, as APISIX gives each one sent a new ID: nothing tells the second from the first
 * - our own, never sent: an id the Admin API's path can't hold (api/segments.ts), or an SSL's
 *   certificate without its key (save.ts)
 * - refused by something in front of the Admin API: a proxy, or nginx for an address allow_admin lacks
 */
export function saveFailure(error: ApiError, { path, read = false, noId = false }: { path?: string; read?: boolean; noId?: boolean } = {}): Failure {
  const { kind, refusal, errorMsg, message } = error;
  if (kind === 'server' && refusal) return { title: refusalTitle(refusal), message: refusal.message };
  if (read) return { title: t('editor.readFailed'), message };
  if (maybeStored(error)) {
    const advice = noId ? t('editor.lookInList') : undefined;
    if (refusal) return { title: t('api.server.upstream'), message: refusal.message, advice };
    return { title: kind === 'network' ? t('editor.unreachable') : t('editor.unclear'), message, advice };
  }
  if (kind === 'refused') return { title: t('editor.notSent'), message: errorMsg ?? message, path };
  if (errorMsg === undefined) return { title: t('editor.refusedInFront'), message };
  return { message: errorMsg, path };
}

/** A create refused because whether the id is free could not be checked. */
export function uncheckedFailure(id: string, error: ApiError): Failure {
  return { title: t('editor.taken.title'), message: t('editor.taken.unchecked', { id, error: error.errorMsg ?? error.message }) };
}

/** The key turned out wrong or missing, in a save or in a read in the background. `reason`: APISIX's own words. */
export function keyFailure(reason: string): Failure {
  return { title: t('editor.keyRejected'), message: reason, badKey: true };
}
