// The PEM boxes and the end of a private key whose BEGIN line is not with it: what is left of a key a
// certificate was pasted into, or a selection that began too late. An RSA key's last lines hold enough
// of its numbers to work out the whole key, so they are treated as one.
import { describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { RSA_CA, RSA_LEAF } from '../../test/certs';
import { RSA_PAIR, RSA_PKCS1_KEY } from '../../test/pairs';
import { fileRefusal, heldWhy, shown, takes } from './pemBox';

const M = t('ssl.pem.marker');
/** A key cut in two after its tenth line. */
function cut(key: string): { head: string; end: string } {
  const lines = key.trimEnd().split('\n');
  return { head: `${lines.slice(0, 10).join('\n')}\n`, end: `${lines.slice(10).join('\n')}\n` };
}
const { head, end } = cut(RSA_PAIR.key);
const pkcs1 = cut(RSA_PKCS1_KEY);

describe('the end of a private key without its BEGIN line', () => {
  it.each([
    ['a certificate pasted into the middle of a key', head + RSA_LEAF + end, `${M}\n${RSA_LEAF}${M}\n`],
    ['a chain pasted there', head + RSA_LEAF + RSA_CA + end, `${M}\n${RSA_LEAF}${RSA_CA}${M}\n`],
    ['a PKCS#1 key', pkcs1.head + RSA_LEAF + pkcs1.end, `${M}\n${RSA_LEAF}${M}\n`],
    ['a certificate cut short there', `${head}-----BEGIN CERTIFICATE-----\nMIID\n${end}`, `${M}\n-----BEGIN CERTIFICATE-----\n${M}\n`],
    ['before a certificate', end + RSA_LEAF, `${M}\n${RSA_LEAF}`],
    ['after a certificate', RSA_LEAF + end, `${RSA_LEAF}${M}\n`],
    ['alone', end, `${M}\n`],
  ])('%s: a marker line once the box is left, as given while it has focus', (_what, text, left) => {
    for (const kind of ['cert', 'key'] as const) {
      expect(shown(kind, text, true)).toBe(text);
      expect(shown(kind, text, false)).toBe(left);
      expect(takes(kind, text)).toBe(false);
    }
  });

  it('beside a certificate is refused like a whole key: APISIX would keep it in clear in the certificate', () => {
    for (const text of [end + RSA_LEAF, RSA_LEAF + end]) {
      expect(heldWhy('cert', text)).toBe(t('ssl.pem.hasKey'));
      expect(fileRefusal('cert', text)).toEqual({ full: t('ssl.pem.fileHasKey'), bare: t('ssl.pem.bare.hasKey') });
    }
  });

  it('after a whole key changes nothing: the key box takes the key, as OpenSSL reads it', () => {
    expect(takes('key', RSA_PAIR.key + end)).toBe(true);
  });
});
