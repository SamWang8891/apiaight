// What a secret is and how it reads while hidden, shared by the schema form (its secret inputs and
// locked JSON), the plugin cards and the editor's JSON views. Small and free of the form's analysis,
// so the editor frame can mask a locked object without loading the form.
import type { Obj } from '../api/types';
import { holdsKeyPart, holdsPrivateKey, withoutPrivateKeys } from '../ui/privateKeys';
import { expand, isObj, ownValue, testPattern } from './refs';

// The detection of a PEM private key lives with the kit, which needs it too (fix round 1, Y2).
export { holdsKeyPart, holdsPrivateKey, withoutPrivateKeys };

/** What a secret reads as while hidden (the kit's masked input shows the same). */
export const MASK = '••••••••';

const SECRET_KEY = /secret|password|passwd|passphrase|private_key|token/i;
/** Names that contain a secret word but name something else: token_endpoint, client_rsa_private_key_id, … */
const NOT_SECRET_KEY = /(^|_)(url|uri|endpoint|method|expected|id|header|name|field|path|in|alg|type)$/i;
/** How many tokens an LLM reads or writes (`max_tokens`, `llm_prompt_tokens`). Any other `tokens` are taken for secret ones (`admin_tokens`). */
const TOKEN_COUNT = /(^|_)(prompt|completion|input|output|reasoning|cached|total|budget|max|max_new|min)_tokens/i;

/** Whether a property's name says that all it holds is secret (client_secret, redis_password, service_token, but not token_endpoint). */
function isSecretName(key: string): boolean {
  return SECRET_KEY.test(key.replace(TOKEN_COUNT, '')) && !NOT_SECRET_KEY.test(key);
}

/**
 * Names that say so for a text only: `authorization` is also a group that holds a region or a client id
 * (aws-lambda, azure-functions), and `hide_credentials` a flag. APISIX leaves most fields that take one
 * out of `encrypt_fields` (any header map), so it stores and returns them in clear.
 */
const CREDENTIAL_KEY = /(authorization|api[-_]?key|credentials?)$/i;
/** Headers and parameters that carry a credential. As a field of its own such a name only says which one to read (jwt-auth's `cookie`) or whose key it is (rocketmq-logger's `access_key`). */
const CREDENTIAL_ENTRY = /^cookie$|(auth|access|subscription|functions)[-_]?key$/i;
/** Only a variable (a log format's `"cookie": "$http_cookie"`): where the value comes from, not the value. */
const VARIABLE = /^\$(\w+|\{\w+\})$/;

/** Whether a field a schema declares as text is a secret by its name. */
export const isSecretTextName = (key: string): boolean => isSecretName(key) || CREDENTIAL_KEY.test(key);

/** Whether `test` holds for a text or a number, or for one in a list of them (a header given several values). */
const someText = (v: unknown, test: (v: string | number) => boolean): boolean =>
  Array.isArray(v) ? v.some((x) => !Array.isArray(x) && someText(x, test)) : (typeof v === 'string' || typeof v === 'number') && test(v);

/**
 * Whether `value` is a secret by the name `key` it stands under. `declared`: the key is a field of the
 * schema, not an entry of a map, whose keys name headers, parameters or log fields.
 */
export function isSecretEntry(key: string, value: unknown, declared: boolean): boolean {
  if (isSecretName(key)) return true;
  if (declared) return CREDENTIAL_KEY.test(key) && someText(value, () => true);
  return (CREDENTIAL_KEY.test(key) || CREDENTIAL_ENTRY.test(key)) && someText(value, (v) => !VARIABLE.test(String(v)));
}

/**
 * Keys whose value no view shows, not even on "Show secrets": a PEM private key APISIX may return as
 * stored, an upstream's `tls.client_key`, also in a plugin's own upstream (traffic-split's, which no
 * encrypt_conf reaches: apisix/upstream.lua 748–753 runs for a route's or service's own upstream only).
 */
export const NEVER_SHOWN: ReadonlySet<string> = new Set(['client_key']);

/** Whether a property's value is never shown (NEVER_SHOWN). */
export const isNeverShownName = (key: string): boolean => NEVER_SHOWN.has(key);

/**
 * `value` with what is never shown masked, at any depth (final wave fix round 1, R1): the text of every
 * never-shown key whole (`under`: the value itself sits at such a key, all of its text then masked),
 * and every PEM private-key block in any other text, in place (holdsPrivateKey: the SSL editor's
 * detection), whatever field it is in; empty text stays. `hidden` says whether anything was. What every
 * view of a value starts from, "Show secrets" included.
 */
export function hideNeverShown(value: unknown, under = false): { value: unknown; hidden: boolean } {
  let hidden = false;
  const walk = (v: unknown, never: boolean): unknown => {
    if (typeof v === 'string') {
      if (v === '' || (!never && !holdsPrivateKey(v))) return v;
      hidden = true;
      return never ? MASK : withoutPrivateKeys(v, MASK);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, never));
    return isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, never || isNeverShownName(k))])) : v;
  };
  const out = walk(value, under);
  return hidden ? { value: out, hidden } : { value, hidden };
}

/** The object keys of a dotted field path, array indices left out (as APISIX's encrypt_fields write paths). */
export const keyPath = (path: string): string[] => (path === '' ? [] : path.split('.').filter((seg) => !/^\d+$/.test(seg)));

/** What `atEncryptPath`'s `leaf` returns to remove the value it was given. */
export const REMOVE: unique symbol = Symbol('remove');

/**
 * `conf` with `leaf` applied to the value an `encrypt_fields` path names, walked as APISIX walks it
 * (process_encrypt_field, apisix/plugin.lua 1116–1190): the path is dotted; an array met on the way
 * is walked element by element; whatever sits at the end goes to `leaf` (APISIX itself encrypts a
 * string there, each string of a list, or each string of a map). `leaf` returns the new value, or
 * REMOVE to delete the key. Nothing is changed where the path leads nowhere. The one walk shared by
 * the masking below, a copy's cleared sign-in secrets (plugins/auth.ts) and the fake Admin API's
 * encryption (test/fakeAdmin.ts).
 */
export function atEncryptPath(conf: unknown, path: readonly string[], leaf: (value: unknown) => unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return conf;
  if (Array.isArray(conf)) return conf.map((item) => atEncryptPath(item, path, leaf));
  if (!isObj(conf) || conf[head] === undefined) return conf;
  const next = rest.length > 0 ? atEncryptPath(conf[head], rest, leaf) : leaf(conf[head]);
  if (next === REMOVE) {
    const out = { ...conf };
    delete out[head];
    return out;
  }
  return next === conf[head] ? conf : { ...conf, [head]: next };
}

/**
 * A value a secret can be: text, or a number (a PIN, a numeric key). A boolean is a flag (`base64_secret`),
 * never one; empty text is none either: masked, it would read as a secret that is set.
 */
const secretValue = (v: unknown): boolean => (typeof v === 'string' && v !== '') || typeof v === 'number';

/** Every string and number at any depth in `value` masked. */
function maskStrings(value: unknown): unknown {
  if (secretValue(value)) return MASK;
  if (Array.isArray(value)) return value.map(maskStrings);
  return isObj(value) ? Object.fromEntries(Object.entries(value).map(([k, x]) => [k, maskStrings(x)])) : value;
}

/**
 * The schema of property `key` of what `at` describes (properties, a matching patternProperties,
 * additionalProperties), through $ref and combinators, and whether `at` declares it as a field of its own.
 */
function childSchema(root: Obj, at: Obj | undefined, key: string): { schema?: Obj; declared: boolean } {
  if (!at) return { declared: false };
  const all = expand(root, at);
  for (const s of all) {
    const schema = isObj(s.properties) ? ownValue(s.properties, key) : undefined;
    if (isObj(schema)) return { schema, declared: true };
  }
  for (const s of all) {
    if (isObj(s.patternProperties)) for (const [pattern, sub] of Object.entries(s.patternProperties)) if (isObj(sub) && testPattern(pattern, key)) return { schema: sub, declared: false };
    if (isObj(s.additionalProperties)) return { schema: s.additionalProperties, declared: false };
  }
  return { declared: false };
}

/** The schema of the items of what `at` describes. */
function itemsSchema(root: Obj, at: Obj | undefined): Obj | undefined {
  return at ? expand(root, at).find((s) => isObj(s.items))?.items as Obj | undefined : undefined;
}

/** Whether `at` types its value as a number only (number or integer; not also text). */
function numeric(root: Obj, at: Obj | undefined): boolean {
  if (!at) return false;
  const types = expand(root, at).flatMap((s): unknown[] => (Array.isArray(s.type) ? (s.type as unknown[]) : s.type !== undefined ? [s.type] : []));
  return types.length > 0 && types.every((type) => type === 'number' || type === 'integer');
}

/**
 * `value` (shown at the field `path`) with every secret string or number masked: those an encrypt path names
 * (atEncryptPath; all of a map or object there, a map of headers say) or that lie below one, and those
 * under a key whose name says secret (isSecretEntry), at any depth from the field's own key down. A number that
 * `schema` (the schema of `value`, when known) types as a number is masked only where an encrypt path
 * names it, never for its name alone (`max_tokens`, `access_token_expires_leeway`). `redacted` says
 * whether anything was.
 */
export function redactSecrets(value: unknown, path: string, encrypt: string[], schema?: Obj): { value: unknown; redacted: boolean } {
  const keys = keyPath(path);
  let out = value;
  for (const e of encrypt) {
    const segments = e.split('.');
    // The value lies at or below this encrypt path: all of it is secret.
    if (segments.length <= keys.length && segments.every((s, i) => keys[i] === s)) out = maskStrings(out);
    // The path leads into the value: mask what it names.
    else if (keys.every((k, i) => segments[i] === k)) out = atEncryptPath(out, segments.slice(keys.length), maskStrings);
  }
  const root = schema ?? {};
  const entry = (key: string, v: unknown, secret: boolean, at: Obj | undefined): unknown => {
    const child = childSchema(root, at, key);
    return walk(v, secret || isSecretEntry(key, v, child.declared), child.schema);
  };
  const walk = (v: unknown, secret: boolean, at: Obj | undefined): unknown => {
    if (typeof v === 'number') return secret && !numeric(root, at) ? MASK : v;
    if (secretValue(v)) return secret ? MASK : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, secret, itemsSchema(root, at)));
    if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, entry(k, x, secret, at)]));
    return v;
  };
  const own = keys.at(-1);
  out = walk(out, own !== undefined && isSecretEntry(own, out, false), schema);
  return { value: out, redacted: JSON.stringify(out) !== JSON.stringify(value) };
}

/** The certificate texts of an object, each at its path (an SSL's: resources/ssls/validate.ts; an upstream's: upstream/validate.ts). */
export type CertTexts = [path: string, text: unknown][];

/**
 * The paths of the certificate texts that also hold a private key, or a part of one, and that `there`, the
 * object as loaded or as stored now, has nowhere: a save would put that key where every reader of the Admin
 * API sees it, again if someone took it out meanwhile (an Overwrite, editor/save.ts). A text that is there
 * already stops no other change.
 */
export function addedKeyTexts(texts: CertTexts, there: CertTexts): string[] {
  const known = there.map(([, text]) => text);
  return texts.filter(([, text]) => holdsKeyPart(text) && !known.includes(text)).map(([path]) => path);
}

/**
 * Private-key material in a box's text, as every PEM box judges it (the SSL editor's, resources/ssls/
 * pemBox.ts heldWhy; the upstream form's certificate fields, upstream/fields.tsx), in this order: the
 * marker line left where a key was taken out of the page ('marker'), then a private key or a part of one
 * ('key', holdsKeyPart).
 */
export function keyMaterialIn(text: string): 'marker' | 'key' | undefined {
  if (text.includes(MASK.slice(0, 1))) return 'marker';
  return holdsKeyPart(text) ? 'key' : undefined;
}
