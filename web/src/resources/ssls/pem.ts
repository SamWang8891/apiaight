// What a certificate or private-key field takes as it is typed: PEM text with the right label (a
// $secret:// / $env:// reference is judged before these run, pemBox.ts). This is entry-time guidance
// (addendum rule 10): APISIX itself parses the text with OpenSSL on save, and its verdict is shown as
// it is. Text without any PEM label is refused here, as it can only be a mistake.
import { t } from '../../i18n';
import { holdsPrivateKey } from '../../schema/secrets';
import { hostProblem } from '../routes/validate';
import { CERT_LABEL } from './parseCert';

const CERT_BEGIN = new RegExp(`-----BEGIN ${CERT_LABEL}-----`);
const KEY_LABEL = /-----BEGIN (?:RSA |EC |DSA )?PRIVATE KEY-----/;
/** PKCS#8 encrypted, or a traditional (PKCS#1 / SEC1) key with a Proc-Type: 4,ENCRYPTED header. */
const ENCRYPTED_KEY = /-----BEGIN ENCRYPTED PRIVATE KEY-----|Proc-Type:\s*4,ENCRYPTED/;

/**
 * Why `text` can't be a certificate as typed, or undefined (also for nothing typed). Text that holds a
 * private key is refused even beside a certificate (a combined file): APISIX would store and return
 * the key in clear inside `cert` (checked live: GET returned it).
 */
export function certProblem(text: string): string | undefined {
  if (text.trim() === '') return undefined;
  if (holdsPrivateKey(text)) return t('ssl.pem.hasKey');
  return CERT_BEGIN.test(text) ? undefined : t('ssl.pem.noCertLabel');
}

/**
 * Why `text` can't be a private key as typed, or undefined (also for nothing typed). An encrypted key
 * is refused: APISIX parses the key without a passphrase (ngx.ssl parse_pem_priv_key, ssl.lua 126).
 */
export function keyProblem(text: string): string | undefined {
  if (text.trim() === '') return undefined;
  if (ENCRYPTED_KEY.test(text)) return t('ssl.pem.encrypted');
  if (KEY_LABEL.test(text)) return undefined;
  return CERT_BEGIN.test(text) ? t('ssl.pem.isCert') : t('ssl.pem.noKeyLabel');
}

/** A BEGIN mark followed by a line end written out, as JSON has it: `-----BEGIN CERTIFICATE-----\nMIIB…`. */
const WRITTEN_ENDS = /-----BEGIN [A-Z0-9 ]+-----\\[rn]/;

/**
 * `text` with its PEM blocks laid out as APISIX's OpenSSL reads them: each BEGIN and END mark alone on
 * its line, the lines between them from their first character, and none of those blank but the one
 * that ends a block's headers (`Name: value`). Copied out of YAML a block is indented, out of JSON its
 * line ends are written out, files joined without a last line end have an END and a BEGIN on one line:
 * OpenSSL finds no PEM in any of these ("failed to parse cert", checked live), though our own reader
 * does. A text laid out so already, and what stands outside the blocks, comes out as it is.
 */
export function laidOut(text: string): string {
  const lines = (WRITTEN_ENDS.test(text) ? text.replace(/\\r\\n|\\[rn]/g, '\n') : text)
    .replace(/\r(?!\n)/g, '\n')
    .replace(/(-----(?:BEGIN|END) [A-Z0-9 ]+-----)[ \t]*(?=\S)/g, '$1\n')
    .replace(/(\S)[ \t]*(?=-----(?:BEGIN|END) )/g, '$1\n')
    .split('\n');
  const out: string[] = [];
  let inside = false;
  for (const line of lines) {
    const own = line.trimStart();
    if (own.startsWith('-----BEGIN ')) inside = true;
    if (!inside) out.push(line);
    else if (own !== '' || out.at(-1)?.includes(':')) out.push(own);
    if (own.startsWith('-----END ')) inside = false;
  }
  return out.join('\n');
}

/**
 * Why a typed SNI is refused: the schema's pattern (host_def_pat), or a wildcard that is not `*.`
 * followed by a name. The router takes "*foo.test" as covering "foo.test" and "xfoo.test" (a prefix
 * of the reversed name), which is never what is meant; "*" alone is taken.
 */
export function sniProblem(sni: string): string | undefined {
  const pattern = hostProblem(sni);
  if (pattern) return pattern;
  return sni.startsWith('*') && sni !== '*' && !sni.startsWith('*.') ? t('ssl.sni.wildcard') : undefined;
}
