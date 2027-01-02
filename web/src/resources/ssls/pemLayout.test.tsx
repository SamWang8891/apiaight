// A PEM box takes a PEM laid out as OpenSSL reads it, whatever it was copied out of (pem.ts laidOut):
// APISIX refuses it otherwise, while the details and the key check beside the box call it fine.
import { screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { RSA_CA, RSA_LEAF } from '../../test/certs';
import { BAG_KEY, EC_PAIR, EC_PARAMS_KEY, RSA_PAIR } from '../../test/pairs';
import { LAYOUTS } from '../../test/pemLayouts';
import { SEED_CERT, SEED_KEY } from '../../test/sslSeed';
import { renderTab } from '../../test/tab';
import { CertificateTab } from './CertificateTab';
import { fingerprintOf } from './fingerprint';
import { laidOut } from './pem';
import { splitOf, takenValue, takes } from './pemBox';
import { sslIssues } from './validate';

beforeAll(async () => {
  await Promise.all([SEED_CERT, EC_PAIR.cert].map(fingerprintOf));
});

/** What OpenSSL reads of a PEM: each mark alone on its line, and the base64 between two of them without white space. */
const read = (pem: string): string[] => pem.split(/^(-----[^-]+-----)\s*$/m).map((part) => (part.startsWith('-----') ? part : part.replace(/\s/g, '')));

describe('a PEM copied out of something else', () => {
  it.each(Object.entries(LAYOUTS))('%s: taken with each mark on its own line and its lines from their first character', (_name, layout) => {
    for (const [kind, pem] of [['cert', SEED_CERT], ['key', SEED_KEY], ['key', EC_PAIR.key]] as const) {
      const text = layout(pem);
      expect(takes(kind, text)).toBe(true);
      const value = takenValue(kind, text);
      // The mark, the base64 and the mark; what stood around the PEM is before and after them.
      expect(read(value).slice(1, 4)).toEqual(read(pem).slice(1, 4));
      // No line of it starts with white space, and none is blank before its end; CR alone ends no line to OpenSSL.
      expect(value.slice(value.indexOf('-----BEGIN'), value.indexOf('-----END'))).not.toMatch(/\n\s|\r(?!\n)/);
    }
  });

  it('a chain whose files were joined without a line end between them: each certificate on its own lines', () => {
    expect(takenValue('cert', SEED_CERT.trimEnd() + RSA_CA)).toBe(SEED_CERT + RSA_CA);
    expect(takenValue('cert', LAYOUTS['indented, as in YAML'](SEED_CERT + RSA_CA))).toBe(SEED_CERT + RSA_CA);
  });

  it('a certificate and its key together: each box gets its part so', () => {
    for (const layout of [LAYOUTS['indented, as in YAML'], LAYOUTS['its line ends written out, as in JSON']]) {
      expect(splitOf(layout(SEED_CERT + SEED_KEY))).toEqual({ certs: SEED_CERT, key: SEED_KEY });
    }
  });

  it('a text laid out so already comes out as it is, with CR LF, white space after its lines and what stands around it', () => {
    for (const pem of [SEED_CERT, RSA_LEAF + RSA_CA, EC_PARAMS_KEY, BAG_KEY, RSA_PAIR.key, `\n${SEED_CERT}`, `subject=CN=a\\new\n    indented\n${SEED_CERT}\n\n# end`, SEED_CERT.replace(/\n/g, '\r\n'), SEED_CERT.replace(/\n/g, '  \n'), '']) {
      expect(laidOut(pem)).toBe(pem);
    }
    // The blank line that ends a PEM's headers stays.
    const headed = `-----BEGIN RSA PRIVATE KEY-----\nComment: mine\n\n${'A'.repeat(64)}\n-----END RSA PRIVATE KEY-----\n`;
    expect(laidOut(headed)).toBe(headed);
  });

  it('pasted into the two boxes of a new SSL: the draft gets what APISIX reads, and the details show', async () => {
    const { user, value } = renderTab('ssls', CertificateTab, { status: 1 }, sslIssues, { isNew: true });
    await user.click(screen.getByRole('textbox', { name: t('ssl.pem.cert') }));
    await user.paste(LAYOUTS['its line ends written out, as in JSON'](EC_PAIR.cert));
    await user.click(screen.getByRole('textbox', { name: t('ssl.pem.key') }));
    await user.paste(LAYOUTS['indented, as in YAML'](EC_PAIR.key));
    expect(value()).toEqual({ status: 1, cert: EC_PAIR.cert, key: EC_PAIR.key });
    expect(screen.getByRole('definition', { name: t('ssl.cert.subject') })).toHaveTextContent('CN=rotated.apiaight.test');
  });
});
