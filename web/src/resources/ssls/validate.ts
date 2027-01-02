// What APISIX 3.20 refuses in an SSL, checked in the browser so Save can say where: the `ssl` schema
// in apisix/schema_def.lua (901–994, with certificate_scheme 407–410 and private_key_schema
// 412–415) and check_ssl_conf in apisix/ssl.lua (184–236), which admin/ssl.lua runs (22–29).
// Nothing stricter (addendum rule 10), but for a private key inside a certificate's text, which APISIX
// would store in clear, and a certificate there that it would leave out (certCheck): APISIX parses the
// certificates and keys with OpenSSL, which this file doesn't try to repeat (our certificate reader is
// not OpenSSL), and it does not check that a key belongs to its certificate (ssl.lua 131). Advice beyond
// that is given where a value is typed (the SNI box, the certificate dialog). Pure; the registry uses it
// as the SSL's `validate`.
import { isLuaArray, isLuaObject } from '../../api/lua';
import { isObj } from '../../api/sanitize';
import type { Obj } from '../../api/types';
import type { Issue } from '../../editor/issues';
import { t } from '../../i18n';
import { holdsKeyPart, MASK, withoutPrivateKeys } from '../../schema/secrets';
import type { ValidateEnv } from '../registry';
import { hostProblem, labelsRefused } from '../routes/validate';
import { leavesOutTrusted } from './parseCert';

/**
 * A `$secret://` or `$env://` reference (case-insensitive for env): APISIX's validator skips any
 * string field holding one (secret.lua 268–280, core/schema.lua 43–45), and check_ssl_conf doesn't
 * parse a pair with one (ssl.lua 192–199).
 */
export function isSecretRef(value: unknown): value is string {
  return typeof value === 'string' && (value.startsWith('$secret://') || value.toUpperCase().startsWith('$ENV://'));
}

/**
 * A certificate text that is a reference, as shown: trimmed, with every private-key block in it
 * masked. APISIX takes a text that starts with a reference as one and parses nothing after it
 * (secret.lua 91–103, ssl.lua 192–199), so a key pasted after the reference is stored with it; it
 * never reaches the page (final wave M2). With the last lines of a key after it, only the reference,
 * its first word, is shown.
 */
export function referenceText(pem: string): string {
  const text = withoutPrivateKeys(pem.trim(), MASK);
  return holdsKeyPart(text) ? `${text.split(/\s/, 1)[0]} ${MASK}` : text;
}

/** A string of `min`–65536 characters (certificate_scheme 128, private_key_schema 64), or a reference. */
const pemOk = (value: unknown, min: number): boolean => isSecretRef(value) || (typeof value === 'string' && value.length >= min && value.length <= 64 * 1024);

const CERT_MIN = 128;
const KEY_MIN = 64;

/** The values of ssl_protocols (schema_def.lua 969–977). */
export const SSL_PROTOCOLS = ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'] as const;

const unique = (list: unknown[]): boolean => new Set(list.map((v) => JSON.stringify(v))).size === list.length;

/** `noAnyway`: Save anyway never goes past it (Issue). */
type Add = (path: string, message: string, noAnyway?: boolean) => void;
/** Checks a certificate field's text; `length` is what to say of one that is no PEM text by its length. */
type CheckCert = (path: string, text: unknown, length: string) => void;

/** Every certificate text of an SSL at its path: the main one, the additional ones and the client CA. */
const certTexts = (ssl: Obj): [path: string, text: unknown][] => [
  ['cert', ssl.cert],
  ...(Array.isArray(ssl.certs) ? (ssl.certs as unknown[]) : []).map((text, i): [string, unknown] => [`certs.${i}`, text]),
  ['client.ca', isObj(ssl.client) ? ssl.client.ca : undefined],
];

/**
 * The path of a certificate's text in `next` that also holds a private key, or a part of one, and that
 * `stored` has nowhere: storing `next` over it would put that key where every reader of the Admin API
 * sees it, again if someone took it out meanwhile (an Overwrite, editor/save.ts).
 */
export function addedKeyText(next: Obj, stored: Obj): string | undefined {
  const there = certTexts(stored).map(([, text]) => text);
  return certTexts(next).find(([, text]) => holdsKeyPart(text) && !there.includes(text))?.[0];
}

/**
 * The check of a certificate's text. One that also holds a private key, or a part of one, is refused
 * with no way past it, as the boxes refuse it: APISIX takes it without a word, keeps the key unencrypted
 * and returns it with every GET (checked live in all three places). Not a text the object was loaded
 * with: another tool stored it, and the tabs say so, but it stops no other change. Whether APISIX still
 * holds that text is for the save to see (addedKeyText). A text of which APISIX would leave a certificate
 * out (leavesOutTrusted) is refused under the same exception, but Save anyway may go past it.
 */
function certCheck(original: Obj | undefined, add: Add): CheckCert {
  const loaded = certTexts(original ?? {}).map(([, text]) => text);
  return (path, text, length) => {
    const isNew = !loaded.includes(text);
    if (isNew && holdsKeyPart(text)) add(path, t('ssl.cert.holdsKey'), true);
    else if (!pemOk(text, CERT_MIN)) add(path, length);
    else if (isNew && !isSecretRef(text) && leavesOutTrusted(text as string)) add(path, t('ssl.issue.trustedLater'));
  };
}

/** `sni` / `snis` and their pattern (host_def_pat, 57; 922–933); for a server, exactly one of them (the `then` oneOf, 986–991). */
function checkSnis(draft: Obj, server: boolean, add: Add): void {
  const hasSni = draft.sni !== undefined;
  const hasSnis = draft.snis !== undefined;
  if (server && hasSni && hasSnis) add('snis', t('ssl.issue.both'));
  else if (server && !hasSni && !hasSnis) add('snis', t('ssl.issue.sniRequired'));
  if (hasSni && !isSecretRef(draft.sni)) {
    const problem = typeof draft.sni === 'string' ? hostProblem(draft.sni) : t('ssl.issue.notText');
    if (problem) add('sni', problem);
  }
  if (!hasSnis) return;
  if (!isLuaArray(draft.snis)) return add('snis', t('ssl.issue.list'));
  const snis = Array.isArray(draft.snis) ? draft.snis : [];
  // minItems 1 (932): an empty list is no SNI at all.
  if (snis.length === 0 && !(server && hasSni)) return add('snis', t(server ? 'ssl.issue.sniRequired' : 'ssl.issue.snisEmpty'));
  snis.forEach((sni, i) => {
    if (isSecretRef(sni)) return;
    const problem = typeof sni === 'string' ? hostProblem(sni) : t('ssl.issue.notText');
    if (problem) add(`snis.${i}`, problem);
  });
}

/**
 * The extra pairs: each cert and key a PEM string (934–941), and for a server certificate as many
 * keys as certs in what APISIX will check (ssl.lua 205–208). For a stored object, that is the draft
 * merged into the stored object (every save of one is a PATCH, editor/save.ts): the stored keys, which
 * a GET never shows, stay unless `keys` is sent, and there are as many of them as the stored certs
 * (the same check ran when they were saved). Checked live: a PATCH of `certs` alone that
 * changes their number answers "mismatched number of certs and keys". With no certs left the save
 * drops the stored keys itself. Keys that are no text, one still to enter (null) included, are never
 * sent: a PATCH encrypts them before it checks them (admin/resource.lua 471–481) and crashes on one,
 * a 500 that does not say why (checked live).
 */
function checkPairs(draft: Obj, env: ValidateEnv, server: boolean, checkCert: CheckCert, add: Add): void {
  const certs = draft.certs;
  const keys = draft.keys;
  if (certs !== undefined && !isLuaArray(certs)) add('certs', t('ssl.issue.list'));
  if (keys !== undefined && !isLuaArray(keys)) add('keys', t('ssl.issue.list'), true);
  if (Array.isArray(certs)) certs.forEach((cert, i) => checkCert(`certs.${i}`, cert, t('ssl.issue.certsItem', { n: i + 1 })));
  if (Array.isArray(keys)) {
    keys.forEach((key, i) => {
      if (key === null || key === undefined) add(`keys.${i}`, t('ssl.issue.keyMissing', { n: i + 1 }), true);
      else if (!pemOk(key, KEY_MIN)) add(`keys.${i}`, t('ssl.issue.keysItem', { n: i + 1 }), typeof key !== 'string');
    });
  }
  // A client certificate is not counted: check_ssl_conf returns before (ssl.lua 201–203).
  if (!server) return;
  // A create sends the draft as it is; a stored SSL is saved as a PATCH (editor/save.ts), merged into
  // the stored keys unless `keys` is sent, also with a new main key (admin/resource.lua 471–483).
  const stored = env.original?.value.certs;
  const certCount = Array.isArray(certs) ? certs.length : 0;
  const keyCount = Array.isArray(keys) ? keys.length : isLuaArray(keys) || env.isNew || certCount === 0 ? 0 : Array.isArray(stored) ? stored.length : 0;
  if (certCount === keyCount) return;
  if (Array.isArray(keys)) {
    const certText = certCount === 1 ? t('ssl.issue.certCountOne') : t('ssl.issue.certCount', { count: certCount });
    const keyText = keyCount === 1 ? t('ssl.issue.keyCountOne') : t('ssl.issue.keyCount', { count: keyCount });
    add('keys', t('ssl.issue.countKeys', { certs: certText, keys: keyText }));
  } else add('keys', t(env.isNew ? 'ssl.issue.needKeys' : 'ssl.issue.reenterKeys'));
}

/** `client` (942–962): an object with a CA; depth a whole number ≥ 0; the skip list non-empty and unique. An empty table is an object to APISIX. */
function checkClient(client: unknown, checkCert: CheckCert, add: Add): void {
  if (client === undefined) return;
  if (!isLuaObject(client)) return add('client', t('ssl.issue.notObject'));
  const c = isObj(client) ? client : {};
  if (c.ca === undefined) add('client.ca', t('ssl.issue.caRequired'));
  else checkCert('client.ca', c.ca, t('ssl.issue.caLength'));
  if (c.depth !== undefined && !(typeof c.depth === 'number' && Number.isInteger(c.depth) && c.depth >= 0)) add('client.depth', t('ssl.issue.depth'));
  const skip = c.skip_mtls_uri_regex;
  if (skip === undefined) return;
  if (!isLuaArray(skip) || (Array.isArray(skip) && skip.some((s) => typeof s !== 'string'))) add('client.skip_mtls_uri_regex', t('ssl.issue.list'));
  else if (!Array.isArray(skip) || skip.length === 0) add('client.skip_mtls_uri_regex', t('ssl.issue.skipEmpty'));
  else if (!unique(skip)) add('client.skip_mtls_uri_regex', t('ssl.issue.skipRepeat'));
}

/** Problems in an SSL draft, each at its path, for the editor to show on the right tab. */
export function sslIssues(draft: Obj, env: ValidateEnv): Issue[] {
  const issues: Issue[] = [];
  const add: Add = (path, message, noAnyway) => {
    issues.push({ path, message, ...(noAnyway && { noAnyway }) });
  };
  const checkCert = certCheck(env.original?.value, add);
  // A missing type is `server`, the schema's default (912–919), and the `if` (979–985) holds then too.
  const server = draft.type === undefined || draft.type === 'server';

  // cert and key: required for both types (`then` 986–991, `else` 992); a stored object's key stays
  // in APISIX, and the PATCH that saves it without a new one keeps it (admin/resource.lua 471–483).
  if (draft.cert === undefined) add('cert', t('ssl.issue.certRequired'));
  else checkCert('cert', draft.cert, t('ssl.issue.certLength'));
  if (draft.key === undefined) {
    if (env.isNew) add('key', t('ssl.issue.keyRequired'));
  } else if (!pemOk(draft.key, KEY_MIN)) add('key', t('ssl.issue.keyLength'), typeof draft.key !== 'string');

  checkSnis(draft, server, add);
  checkPairs(draft, env, server, checkCert, add);
  checkClient(draft.client, checkCert, add);

  if (draft.type !== undefined && draft.type !== 'server' && draft.type !== 'client') add('type', t('ssl.issue.type'));
  if (draft.status !== undefined && draft.status !== 0 && draft.status !== 1) add('status', t('ssl.issue.status'));
  // desc_def (124–127): a character is a code point, not one of JavaScript's units.
  if (draft.desc !== undefined && !isSecretRef(draft.desc) && !(typeof draft.desc === 'string' && [...draft.desc].length <= 256)) add('desc', t('ssl.issue.desc'));
  if (labelsRefused(draft.labels)) add('labels', t('rt.issue.labels'));
  const protocols = draft.ssl_protocols;
  if (
    protocols !== undefined &&
    !(isLuaArray(protocols) && (!Array.isArray(protocols) || (protocols.length <= 3 && unique(protocols) && protocols.every((p) => (SSL_PROTOCOLS as readonly unknown[]).includes(p)))))
  ) {
    add('ssl_protocols', t('ssl.issue.protocols'));
  }
  return issues;
}
