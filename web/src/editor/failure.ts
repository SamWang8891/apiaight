// What stopped the last save, for the banner above the tabs: APISIX's refusal, or the editor's own
// when a create's id is taken or could not be checked (saveResource never overwrites).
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
  /** Where to go about it (the object that holds the id). */
  link?: { to: string; label: string };
  /** The id a create found taken: the ID field says so while it still holds that id. */
  taken?: string;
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
 * A save that failed: APISIX's refusal, shown verbatim; apiaight's server's, named as its; no answer,
 * named as that; or our own, never sent for an id the Admin API's path can't hold (api/segments.ts)
 * or for an SSL's certificate without its key (save.ts), named as not sent.
 */
export function saveFailure(error: ApiError, path?: string): Failure {
  // Refused by apiaight's own server (Docker mode): not APISIX's refusal, and its sentence names the fix.
  if (error.kind === 'server' && error.refusal) return { title: refusalTitle(error.refusal), message: error.refusal.message };
  // No answer from APISIX (or the apiaight server could not reach it): nothing says it rejected the change.
  if (error.kind === 'network') {
    return error.refusal ? { title: t('api.server.upstream'), message: error.refusal.message } : { title: t('editor.unreachable'), message: error.message };
  }
  const message = error.errorMsg ?? error.message;
  return error.kind === 'refused' ? { title: t('editor.notSent'), message, path } : { message, path };
}

/** A create refused because whether the id is free could not be checked. */
export function uncheckedFailure(id: string, error: ApiError): Failure {
  return { title: t('editor.taken.title'), message: t('editor.taken.unchecked', { id, error: error.errorMsg ?? error.message }) };
}
