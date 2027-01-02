// What a save of an object with an upstream is to leave stored of its certificates, where a text of them was
// loaded with a private key in it. Such a text may stay while it is what APISIX holds (validate.ts checkTls),
// but not go back in once someone else took it out, which an Overwrite would do. Pure; used by editor/save.ts.
import { isObj } from '../api/sanitize';
import type { Kind, Obj } from '../api/types';
import { deepEqual, getPath, setPathRaw, type Path } from '../editor/draft';
import { addedKeyTexts } from '../schema/secrets';
import { certTexts } from './validate';
import { obj } from './values';

/** Where the upstream of an object sits: the object itself, or its `upstream`; undefined for a kind without one. */
function pathIn(kind: Kind): Path | undefined {
  if (kind === 'upstreams') return [];
  return kind === 'routes' || kind === 'services' || kind === 'stream_routes' ? ['upstream'] : undefined;
}

/** The fields a certificate text goes with: a client certificate with its key, or the SSL object in its place; the CA list as a whole. */
const fieldsOf = (path: string): string[] => (path === 'tls.client_cert' ? ['client_cert', 'client_key', 'client_cert_id'] : ['ca_certs']);

/**
 * `draft` as it may be stored over `current`. For a certificate text that would put a private key back
 * (addedKeyTexts): theirs, if I didn't change mine since it was `loaded` (also when they left none); else, or
 * with no upstream of theirs to take it from, `keyBack`, the path of the text that can't be sent.
 *
 * An SSL's rule (editor/save.ts sslToStore) differs on purpose. It is saved as a PATCH, without the keys it can't read
 * back: what I didn't change stays theirs, a client CA they only renewed too. An upstream is sent whole, its
 * client key included (encrypted): there Overwrite means mine, but for a text that puts a key back. And where they
 * turned the feature off, an SSL refuses such a text, as mine asks for client certificates again; an
 * upstream leaves the certificate off. Shared is only which texts those are.
 */
export function upstreamToStore(kind: Kind, draft: Obj, loaded: Obj, current: Obj): { value: Obj; keepsTheirs: boolean } | { keyBack: string } {
  const at = pathIn(kind);
  const mine = at && getPath(draft, at);
  if (!isObj(mine)) return { value: draft, keepsTheirs: false };
  const theirs = getPath(current, at ?? []);
  const was = obj(obj(getPath(loaded, at ?? [])).tls);
  const now = obj(obj(theirs).tls);
  const tls = obj(mine.tls);
  const taken = new Set<string>();
  for (const path of addedKeyTexts(certTexts(mine), certTexts(theirs))) {
    const fields = fieldsOf(path);
    if (!isObj(theirs) || !fields.every((field) => deepEqual(tls[field], was[field]))) return { keyBack: [...(at ?? []), path].join('.') };
    for (const field of fields) taken.add(field);
  }
  if (taken.size === 0) return { value: draft, keepsTheirs: false };
  const entries = [...Object.entries(tls).filter(([key]) => !taken.has(key)), ...Object.entries(now).filter(([key]) => taken.has(key))];
  return { value: setPathRaw(draft, [...(at ?? []), 'tls'], Object.fromEntries(entries)), keepsTheirs: true };
}
