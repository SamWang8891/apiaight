// X.509 certificate details from PEM, with a minimal DER reader (der.ts): pure, synchronous, no
// dependencies. It reads what the dashboard shows (names, SANs, validity, serial, the public key a
// private key is compared with) and verifies nothing.
import { BOOLEAN, bytesOf, children, fail, hex, INTEGER, Malformed, OCTET_STRING, OID, oid, ofTag, readNode, SEQUENCE, SET, type Node } from './der';
import { spkiPublicKey } from './publicKey';

export interface CertInfo {
  subject: string;
  issuer: string;
  /** The issuer in short: its CN, else its O, else all of it. */
  issuerName: string;
  /** dNSName and iPAddress entries of subjectAltName, in certificate order. */
  sans: string[];
  /** The dNSName entries alone, in order: the names a client can send as SNI (an address is not one). */
  dns: string[];
  /** The iPAddress entries alone, in order (IPv6 as eight groups, not shortened). */
  ips: string[];
  /** Milliseconds since the epoch. */
  notBefore: number;
  notAfter: number;
  /** As `openssl x509 -serial` prints it: uppercase hex, with a minus sign before a negative one. */
  serial: string;
  /** Its public key as publicKey.ts writes one (keyMatch compares it); undefined for a kind not compared (DSA, RSA-PSS…). */
  publicKey: string | undefined;
  /** A public key of such a kind: its SubjectPublicKeyInfo in hex, which tells whether another certificate is for the same key. */
  otherKey: string | undefined;
}

const UTC_TIME = 0x17;
const GENERALIZED_TIME = 0x18;
const VERSION = 0xa0; // [0] EXPLICIT
const EXTENSIONS = 0xa3; // [3] EXPLICIT
const DNS_NAME = 0x82; // [2] IMPLICIT IA5String
const IP_ADDRESS = 0x87; // [7] IMPLICIT OCTET STRING

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

const utf8 = new TextDecoder();

/** A directory string; other value types come out as `#` + hex, as RFC 4514 writes them. */
function text(der: Uint8Array, node: Node): string {
  const bytes = bytesOf(der, node);
  switch (node.tag) {
    case 0x0c: // UTF8String
      return utf8.decode(bytes);
    case 0x13: // PrintableString
    case 0x16: // IA5String
    case 0x14: // TeletexString: Latin-1 in practice
      return latin1(bytes);
    case 0x1e: {
      // BMPString: UTF-16 big-endian
      if (bytes.length % 2 !== 0) fail();
      let out = '';
      for (let i = 0; i < bytes.length; i += 2) {
        out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
      }
      return out;
    }
    default:
      return `#${hex(bytes)}`;
  }
}

const ATTRIBUTES: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
};

/** A name's attributes in certificate order, each type by its short form, or its dotted OID when it has none. */
function name(der: Uint8Array, node: Node): { type: string; value: string }[] {
  const parts: { type: string; value: string }[] = [];
  for (const rdn of children(der, ofTag(node, SEQUENCE))) {
    for (const atv of children(der, ofTag(rdn, SET))) {
      const [type, value] = children(der, ofTag(atv, SEQUENCE));
      const id = oid(bytesOf(der, ofTag(type, OID)));
      parts.push({ type: ATTRIBUTES[id] ?? id, value: text(der, value ?? fail()) });
    }
  }
  return parts;
}

/** `CN=…, O=…`. */
const written = (parts: { type: string; value: string }[]): string => parts.map(({ type, value }) => `${type}=${value}`).join(', ');

/** UTCTime (two-digit year: 50–99 → 19xx, else 20xx, RFC 5280) or GeneralizedTime, in UTC. */
function time(der: Uint8Array, node: Node): number {
  const value = latin1(bytesOf(der, node));
  const match =
    node.tag === UTC_TIME
      ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(value)
      : node.tag === GENERALIZED_TIME
        ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z$/.exec(value)
        : null;
  if (!match) fail();
  const [y, mo, d, h, mi, s] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  const year = node.tag === UTC_TIME ? (y >= 50 ? 1900 + y : 2000 + y) : y;
  // Not Date.UTC, which reads the years 0–99 as 1900–1999. A day its month doesn't have (31 February)
  // lands in another month, on another day.
  const date = new Date(0);
  date.setUTCFullYear(year, mo - 1, d);
  if (mo < 1 || mo > 12 || date.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) fail();
  return date.setUTCHours(h, mi, s);
}

function ip(bytes: Uint8Array): string | undefined {
  if (bytes.length === 4) return [...bytes].join('.');
  if (bytes.length !== 16) return undefined;
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push((((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0)).toString(16));
  return groups.join(':');
}

const SUBJECT_ALT_NAME = '2.5.29.17';

function subjectAltNames(der: Uint8Array, extensions: Node | undefined): { sans: string[]; dns: string[]; ips: string[] } {
  const none = { sans: [], dns: [], ips: [] };
  if (!extensions) return none;
  const [list] = children(der, extensions);
  for (const extension of children(der, ofTag(list, SEQUENCE))) {
    const parts = children(der, ofTag(extension, SEQUENCE));
    if (oid(bytesOf(der, ofTag(parts[0], OID))) !== SUBJECT_ALT_NAME) continue;
    // extnID, optional critical BOOLEAN, extnValue OCTET STRING wrapping GeneralNames.
    const value = ofTag(parts[1]?.tag === BOOLEAN ? parts[2] : parts[1], OCTET_STRING);
    const [names] = children(der, value);
    const sans: string[] = [];
    const dns: string[] = [];
    const ips: string[] = [];
    for (const general of children(der, ofTag(names, SEQUENCE))) {
      // Other name forms (email, URI, directory name…) are not host names.
      if (general.tag === DNS_NAME) {
        const host = latin1(bytesOf(der, general));
        sans.push(host);
        dns.push(host);
      }
      const address = general.tag === IP_ADDRESS ? ip(bytesOf(der, general)) : undefined;
      if (address !== undefined) {
        sans.push(address);
        ips.push(address);
      }
    }
    return { sans, dns, ips };
  }
  return none;
}

/** An INTEGER's contents, a two's complement, as `openssl x509 -serial` prints them: the number in whole bytes of hex, its sign before it. */
function serialOf(bytes: Uint8Array): string {
  if (bytes.length === 0) fail();
  const value = BigInt.asIntN(8 * bytes.length, BigInt(`0x${hex(bytes)}`));
  const digits = (value < 0n ? -value : value).toString(16).toUpperCase();
  return `${value < 0n ? '-' : ''}${digits.length % 2 === 0 ? '' : '0'}${digits}`;
}

/** The certificate's public key; a key it can't read leaves the rest of the certificate readable. */
function publicKeyOf(der: Uint8Array, spki: Node): string | undefined {
  try {
    return spkiPublicKey(der, spki);
  } catch (err) {
    if (err instanceof Malformed) return undefined;
    throw err;
  }
}

function parseDer(der: Uint8Array): CertInfo {
  const certificate = ofTag(readNode(der, 0, der.length), SEQUENCE);
  // Only trust settings may follow it, one element: what a TRUSTED CERTIFICATE has, and OpenSSL reads under any label.
  if (certificate.end !== der.length && ofTag(readNode(der, certificate.end, der.length), SEQUENCE).end !== der.length) fail();
  const [tbs] = children(der, certificate);
  const fields = children(der, ofTag(tbs, SEQUENCE));
  // v1 certificates have no version field.
  const rest = fields[0]?.tag === VERSION ? fields.slice(1) : fields;
  const [serialNode, signature, issuerNode, validityNode, subjectNode, publicKey, ...optional] = rest;
  ofTag(signature, SEQUENCE);
  const spki = ofTag(publicKey, SEQUENCE);
  const comparable = publicKeyOf(der, spki);
  const [notBefore, notAfter] = children(der, ofTag(validityNode, SEQUENCE));

  const { sans, dns, ips } = subjectAltNames(der, optional.find((node) => node.tag === EXTENSIONS));
  const issuer = name(der, issuerNode ?? fail());
  const issuerPart = (type: string) => issuer.find((part) => part.type === type)?.value;
  return {
    publicKey: comparable,
    otherKey: comparable === undefined ? hex(bytesOf(der, spki)) : undefined,
    subject: written(name(der, subjectNode ?? fail())),
    issuer: written(issuer),
    issuerName: issuerPart('CN') ?? issuerPart('O') ?? written(issuer),
    sans,
    dns,
    ips,
    notBefore: time(der, notBefore ?? fail()),
    notAfter: time(der, notAfter ?? fail()),
    serial: serialOf(bytesOf(der, ofTag(serialNode, INTEGER))),
  };
}

/**
 * The labels OpenSSL reads a certificate under where APISIX does (PEM_read_bio_X509_AUX; checked live),
 * as a regular expression: the usual one, its old name, and the one `openssl x509 -trustout` writes.
 */
export const CERT_LABEL = '(?:X509 |TRUSTED )?CERTIFICATE';

const CERT_BEGINS = new RegExp(`-----BEGIN ${CERT_LABEL}-----`, 'g');

/**
 * Whether APISIX leaves a certificate of this text out without a word: OpenSSL reads the TRUSTED label on
 * the first one alone, so a later one is neither served in the chain nor a CA for clients (checked live).
 */
export const leavesOutTrusted = (pem: string): boolean => (pem.match(CERT_BEGINS) ?? []).slice(1).some((line) => line.includes('TRUSTED'));

const PEM_BLOCK = new RegExp(`-----BEGIN (${CERT_LABEL})-----([^-]*)-----END \\1-----`);

/**
 * The base64 of the first certificate block in `pem`, without its white space, or undefined when
 * there is none: all that the readers here read of a text, whatever the block's label, and so the key
 * their caches use. Never the text around the block, which may hold a private key (a combined PEM): a
 * module cache outlives the field and the draft (final wave M3).
 */
export function certBlockOf(pem: string): string | undefined {
  return PEM_BLOCK.exec(pem)?.[2]?.replace(/\s+/g, '');
}

/** The DER bytes of a certificate block's base64, or undefined when it is missing or broken. */
function derOf(body: string | undefined): Uint8Array<ArrayBuffer> | undefined {
  if (!body || body.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return undefined;
  // A loop: Uint8Array.from over the text takes longer than all the rest of a parse, and a list of
  // certificates is sorted and filtered by what they say.
  const text = atob(body);
  const der = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) der[i] = text.charCodeAt(i);
  return der;
}

const CACHE_SIZE = 200;
/** By certificate block (certBlockOf), never by the whole text. */
const cache = new Map<string, CertInfo | undefined>();

/**
 * The first certificate in `pem`, or undefined for anything it cannot read. Never throws. Results
 * are memoised per certificate block (lists call this per row on every render) and frozen: don't
 * mutate them.
 */
export function parseCert(pem: string): CertInfo | undefined {
  const block = certBlockOf(pem);
  if (block === undefined) return undefined;
  if (cache.has(block)) return cache.get(block);
  let info: CertInfo | undefined;
  try {
    const der = derOf(block);
    info = der && parseDer(der);
  } catch {
    info = undefined;
  }
  if (info) {
    Object.freeze(info.sans);
    Object.freeze(info.dns);
    Object.freeze(info.ips);
    Object.freeze(info);
  }
  if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  cache.set(block, info);
  return info;
}

/**
 * SHA-256 of the first certificate's DER, without trust settings after it, as uppercase hex pairs
 * joined by `:` (openssl's `-fingerprint -sha256`). Undefined without a readable block, or where the
 * browser offers no crypto.subtle (it does only in secure contexts: https or localhost). Only the
 * block's bytes wait for the digest, not the text they came from.
 */
export function fingerprintSha256(pem: string): Promise<string | undefined> {
  return sha256Of(derOf(certBlockOf(pem)));
}

async function sha256Of(der: Uint8Array<ArrayBuffer> | undefined): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle as SubtleCrypto | undefined;
  if (!der || !subtle) return undefined;
  try {
    const digest = new Uint8Array(await subtle.digest('SHA-256', der.subarray(0, readNode(der, 0, der.length).end)));
    return hex(digest).replace(/(..)(?!$)/g, '$1:');
  } catch {
    return undefined;
  }
}
