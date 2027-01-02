// Writing a draft back to APISIX. Pure (no React): the frame decides what to show for each outcome.
import type { AdminClient } from '../api/client';
import { ApiError, isAbsent, maybeStored } from '../api/errors';
import { isObj, stripTimestamps } from '../api/sanitize';
import type { Item, Kind, Obj, Parent } from '../api/types';
import { t } from '../i18n';
import { certTexts } from '../resources/ssls/validate';
import { withoutId } from '../resources/withoutId';
import { addedKeyTexts } from '../schema/secrets';
import { upstreamToStore } from '../upstream/toStore';
import { deepEqual, isEmptyValue } from './draft';

export interface SaveArgs {
  kind: Kind;
  /** The object's id (edit), or the chosen id for a new one (undefined: APISIX generates one). */
  id?: string;
  isNew: boolean;
  draft: Obj;
  /** The stored item the draft was loaded from (edit); its modifiedIndex is the conflict check. */
  original?: Item;
  parent?: Parent;
  /** The version the conflict dialog showed and the user agreed to overwrite: the conflict check is on that one then. */
  agreed?: Item;
  /** Earlier saves of this draft whose answer was lost, as the last result returned them. */
  lost?: LostSave[];
}

/** A save that may be stored, as its answer was lost (maybeStored). */
export interface LostSave {
  /** The id it went to. */
  id?: string;
  draft: Obj;
  /** The modifiedIndex it was found stored at. The same content at another one is someone else's, who put it back. */
  at?: number;
}

export type SaveResult =
  | { ok: true; item: Item }
  | { ok: false; conflict: Item }
  /**
   * `read`: the read before the write failed (the conflict check), so nothing was written. `path`:
   * the draft field to fix, for a save this file refused to send (an SSL's certificate without its key,
   * or a certificate whose text would store a private key again). `lost`: what the next save is to get as such.
   */
  | { ok: false; error: ApiError; read?: true; path?: string; lost?: LostSave[] }
  /** A create whose id is taken: nothing was written; `exists` is what holds the id. */
  | { ok: false; exists: Item }
  /** A create whose id could not be checked (the GET failed for another reason than 404): nothing was written. */
  | { ok: false; unchecked: ApiError };

const nonEmptyObj = (v: unknown): v is Obj => isObj(v) && Object.keys(v).length > 0;

/**
 * The PATCH body that turns `before` into `after` under APISIX's merge (core.table.merge): only the
 * keys that changed; a removed key as null; a nested object that is non-empty on both sides as its
 * own patch (APISIX merges those, so a removed nested key must be sent as null too); anything else
 * (arrays, scalars, an empty object on either side, which APISIX replaces) as the new value.
 */
export function mergePatch(before: Obj, after: Obj): Obj {
  // Made from entries: assigned, a key named `__proto__` would be lost.
  const patch: [string, unknown][] = [];
  for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) patch.push([key, null]);
  for (const [key, value] of Object.entries(after)) {
    const old = Object.hasOwn(before, key) ? before[key] : undefined;
    if (deepEqual(old, value)) continue;
    patch.push([key, nonEmptyObj(old) && nonEmptyObj(value) ? mergePatch(old, value) : value]);
  }
  return Object.fromEntries(patch);
}

/** An SSL's certificates, each with the field of the private keys that go with them. */
const SSL_PAIRS = [
  ['cert', 'key'],
  ['certs', 'keys'],
] as const;

/**
 * Whose certificates a save of an SSL leaves stored. A GET never returns a private key, so a draft
 * has none to go with the certificates it was loaded with, and APISIX doesn't check that a stored key
 * belongs to the certificate beside it (ssl.lua 131): one without the other breaks TLS for its SNIs.
 * - theirs: I didn't change them, so what is stored now stays, each certificate with its key
 * - mine: their keys are in the draft; or no one else changed them, so the stored keys are still the
 *   ones I left in place (the tab warns when they belong to another certificate)
 * - needKey: I changed them without their keys, and meanwhile someone else did too
 */
function pairSide([certs, keys]: (typeof SSL_PAIRS)[number], draft: Obj, loaded: Obj, current: Obj): 'mine' | 'theirs' | 'needKey' {
  if (draft[keys] !== undefined) return 'mine';
  if (deepEqual(draft[certs], loaded[certs])) return 'theirs';
  if (isEmptyValue(draft[certs]) || deepEqual(current[certs], loaded[certs]) || deepEqual(draft[certs], current[certs])) return 'mine';
  return 'needKey';
}

const caOf = (ssl: Obj): unknown => (isObj(ssl.client) ? ssl.client.ca : undefined);

/** Whether the client CA stored now stays: I didn't change mine. If they stopped asking for client certificates there is none to keep, and mine are asked for again. */
const theirCaStays = (draft: Obj, loaded: Obj, current: Obj): boolean => caOf(draft) !== undefined && caOf(current) !== undefined && deepEqual(caOf(draft), caOf(loaded));

/**
 * What a save of a stored SSL is to leave stored: the draft, with their certificates and client CA where
 * they stay (pairSide, theirCaStays); or the keys it cannot go without; or the path of a certificate's
 * text that would store a private key again that they took out of it.
 */
function sslToStore(draft: Obj, loaded: Obj, current: Obj): { value: Obj } | { needKey: 'key' | 'keys' } | { keyBack: string } {
  const value: Obj = { ...draft };
  for (const pair of SSL_PAIRS) {
    const [certs, keys] = pair;
    const side = pairSide(pair, draft, loaded, current);
    if (side === 'needKey') return { needKey: keys };
    if (side === 'mine') continue;
    if (current[certs] === undefined) delete value[certs];
    else value[certs] = current[certs];
  }
  // With no additional certificate left the stored keys, which no GET shows, go too: APISIX counts them
  // against the certificates (ssl.lua 205–208).
  if (draft.keys === undefined && isEmptyValue(value.certs) && !isEmptyValue(current.certs)) value.keys = [];
  if (theirCaStays(draft, loaded, current)) value.client = { ...(draft.client as Obj), ca: caOf(current) };
  const keyBack = addedKeyTexts(certTexts(value), certTexts(current))[0];
  return keyBack === undefined ? { value } : { keyBack };
}

/** What of theirs an Overwrite leaves in place, each with its sentence in the conflict dialog: `editor.conflict.<it>`. */
export type Kept = 'keepsCerts' | 'keepsCa' | 'keepsUpstreamCerts';

/** What of theirs that changed since the draft was loaded overwriting `current` with it keeps, for the conflict dialog to say. */
export function keptByOverwrite(kind: Kind, draft: Obj, loaded: Obj, current: Obj): Kept[] {
  if (kind !== 'ssls') {
    const next = upstreamToStore(kind, draft, loaded, current);
    return 'value' in next && next.keepsTheirs ? ['keepsUpstreamCerts'] : [];
  }
  const certs = SSL_PAIRS.some((pair) => pairSide(pair, draft, loaded, current) === 'theirs' && !deepEqual(current[pair[0]], loaded[pair[0]]));
  const ca = theirCaStays(draft, loaded, current) && !deepEqual(caOf(current), caOf(loaded));
  return [...(certs ? (['keepsCerts'] as const) : []), ...(ca ? (['keepsCa'] as const) : [])];
}

function asApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  return new ApiError('http', err instanceof Error ? err.message : String(err), { cause: err });
}

/**
 * What already holds `id`, if anything: a create with a chosen id (typed, a consumer's username, a
 * copy's) is a PUT, which APISIX takes as a replace of whatever has that id, so the editor looks
 * first. APISIX's own "not stored" (isAbsent) is free; any other failure is reported, as the id could
 * not be checked: a proxy's 404 page too, and the client's refusal of an id no path can hold (Task 16b, item 142).
 * Someone could still create the same id between this GET and the PUT: the Admin API has no "create
 * only" PUT (no If-None-Match, no PUT that fails on an existing key) to close that window.
 */
async function holderOf(client: AdminClient, kind: Kind, id: string, parent?: Parent): Promise<{ exists: Item } | { unchecked: ApiError } | undefined> {
  try {
    return { exists: await client.get(kind, id, parent) };
  } catch (err) {
    const error = asApiError(err);
    return isAbsent(error) ? undefined : { unchecked: error };
  }
}

/**
 * Whether what is stored is just what a save of `body` would leave there: by an earlier save whose answer
 * was lost, or by someone who made the same change. The id aside, which a create's body has only when it
 * was typed. A new private key in `body` is never found: no GET returns one as it was sent.
 */
const isStored = (body: Obj, stored: Item): boolean => deepEqual(withoutId(body), withoutId(stripTimestamps(stored.value)));

/** What only a write's response can tell about the object: its id (APISIX generates one on POST) and its timestamps. */
const SERVER_ONLY = ['id', 'create_time', 'update_time'];

/**
 * The stored object after a write, read back with GET. Never the write's response: it carries no
 * modifiedIndex (the next conflict check needs it), and it echoes secrets as APISIX stored them
 * (checked on 3.20): a plugin's `encrypt_fields` in any kind as `$ENC$v1$…`, which a GET returns in
 * clear, and a PEM private key (an SSL's `key`, an upstream's or an inline upstream's
 * `tls.client_key`) as AES ciphertext. Put in a draft and saved again, a `$ENC$` value would be
 * encrypted twice and the real secret lost.
 * When the read fails, what was sent stands in, for every kind; the response gives only what it alone
 * knows (SERVER_ONLY: the id APISIX assigned, the timestamps) and the item's id, no other value. An
 * SSL's `key` / `keys` are left out, as a GET leaves them out (the next save is then a PATCH that
 * keeps the stored key). It has no modifiedIndex, so the next save of it reports a conflict instead
 * of overwriting blindly.
 */
async function reread(client: AdminClient, kind: Kind, written: Item, sent: Obj, parent?: Parent): Promise<Item> {
  try {
    return await client.get(kind, written.id, parent);
  } catch {
    const value: Obj = { ...sent };
    for (const key of SERVER_ONLY) if (written.value[key] !== undefined) value[key] = written.value[key];
    if (kind === 'ssls') {
      delete value.key;
      delete value.keys;
    }
    return { id: written.id, value };
  }
}

/**
 * Saves a draft: create (POST, or PUT with an id) or edit (full PUT), with the timestamps APISIX
 * refuses stripped. An edit first re-reads the object, and a create with an id looks whether it is
 * free; what is stored there as it would be anyway (isStored) is returned as saved, with no write. When
 * an edited object's modifiedIndex moved since `original` was loaded (someone else saved) it writes
 * nothing and returns the server's item as `conflict`, unless that is the version the user `agreed` to
 * overwrite, or what an earlier save whose answer was `lost` left there: then it goes on from that, and so
 * does a create whose id holds it. A stored SSL is the exception to the full PUT: its private keys can't be read back, so only
 * the changes go, as a PATCH (see mergePatch) computed against the server's current value. A new main
 * `key` goes in it too: APISIX's PATCH encrypts `key` / `keys` and merges into the stored object
 * (admin/resource.lua 471–483), so the stored extra keys stay. Overwriting, a certificate someone else
 * changed meanwhile is never replaced by mine without its key (pairSide), and a private key they took out of
 * a certificate's text, an upstream's too, is never stored again (addedKeyTexts). Never throws.
 */
export async function saveResource(client: AdminClient, a: SaveArgs): Promise<SaveResult> {
  const body = stripTimestamps(a.draft);
  let lost = a.lost ?? [];
  const mine = (stored: Item): boolean => {
    const found = lost.find(({ id, draft, at }) => id === stored.id && (at ?? stored.modifiedIndex) === stored.modifiedIndex && isStored(stripTimestamps(draft), stored));
    lost = lost.map((save) => (save === found ? { ...save, at: stored.modifiedIndex } : save));
    return found !== undefined;
  };
  try {
    if (a.isNew && a.id !== undefined) {
      const taken = await holderOf(client, a.kind, a.id, a.parent);
      if (taken && 'unchecked' in taken) return { ok: false, unchecked: taken.unchecked };
      if (taken && isStored(body, taken.exists)) return { ok: true, item: taken.exists };
      if (taken && !mine(taken.exists)) return { ok: false, exists: taken.exists };
    }
    if (a.isNew) {
      const created = await client.create(a.kind, body, a.id, a.parent);
      return { ok: true, item: await reread(client, a.kind, created, body, a.parent) };
    }
    if (a.id === undefined) throw new Error('saving an existing object needs its id');
    let current: Item;
    try {
      current = await client.get(a.kind, a.id, a.parent);
    } catch (err) {
      return { ok: false, error: asApiError(err), read: true };
    }
    if (isStored(body, current)) return { ok: true, item: current };
    const own = mine(current);
    if (!own && current.modifiedIndex !== (a.agreed ?? a.original)?.modifiedIndex) return { ok: false, conflict: current };
    const stored = stripTimestamps(current.value);
    const loaded = (own ? current : a.original)?.value ?? {};
    const next = a.kind === 'ssls' ? sslToStore(body, loaded, stored) : upstreamToStore(a.kind, body, loaded, stored);
    if ('needKey' in next) {
      const message = t(next.needKey === 'key' ? 'editor.conflict.needKey' : 'editor.conflict.needKeys');
      return { ok: false, error: new ApiError('refused', message), path: next.needKey, lost };
    }
    if ('keyBack' in next) return { ok: false, error: new ApiError('refused', t('editor.conflict.keyBack')), path: next.keyBack, lost };
    const written = a.kind === 'ssls' ? await client.patch(a.kind, a.id, mergePatch(stored, next.value)) : await client.replace(a.kind, a.id, next.value, a.parent);
    return { ok: true, item: await reread(client, a.kind, written, next.value, a.parent) };
  } catch (err) {
    const error = asApiError(err);
    return { ok: false, error, lost: maybeStored(error) ? [...lost, { id: a.id, draft: a.draft }] : lost };
  }
}
