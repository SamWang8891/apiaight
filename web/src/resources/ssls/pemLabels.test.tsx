// The labels OpenSSL reads a certificate under where APISIX does (checked live): the usual one, its old
// name, and the one `openssl x509 -trustout` writes. Every PEM box takes all three, as given.
import { screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { RSA_CA, SEED_TRUSTED } from '../../test/certs';
import { itemOf } from '../../test/ctx';
import { SEED_CERT, SEED_KEY } from '../../test/sslSeed';
import { renderTab } from '../../test/tab';
import { certLine } from '../../upstream/values';
import { ClientTab } from './ClientTab';
import { fingerprintOf } from './fingerprint';
import { fileRefusal, heldWhy, splitOf, takenValue, takes } from './pemBox';
import { sslIssues } from './validate';

beforeAll(async () => {
  await Promise.all([SEED_CERT, SEED_TRUSTED].map(fingerprintOf));
});

describe.each([
  ['X509 CERTIFICATE', SEED_CERT.replaceAll('CERTIFICATE', 'X509 CERTIFICATE')],
  ['TRUSTED CERTIFICATE', SEED_TRUSTED],
])('a certificate labelled %s', (_label, pem) => {
  it('is taken as it is, alone or in a chain, typed or as a file; a key box says what it is', () => {
    for (const text of [pem, pem + RSA_CA, RSA_CA + pem]) {
      expect(takes('cert', text)).toBe(true);
      expect(takenValue('cert', text)).toBe(text);
      expect(fileRefusal('cert', text)).toBeUndefined();
    }
    expect(heldWhy('key', pem)).toBe(t('ssl.pem.isCert'));
  });

  it('given with its key: split as any other', () => {
    expect(splitOf(pem + SEED_KEY)).toEqual({ certs: pem, key: SEED_KEY });
    expect(splitOf(SEED_KEY + pem + RSA_CA)).toEqual({ certs: pem + RSA_CA, key: SEED_KEY });
  });

  it('stored as the CA: Client mTLS shows its details and holds nothing', () => {
    const stored = { id: 's1', snis: ['a.test'], cert: SEED_CERT, client: { ca: pem } };
    const { held } = renderTab('ssls', ClientTab, stored, sslIssues, { original: itemOf('s1', stored) });
    expect(screen.getByRole('textbox', { name: t('ssl.client.ca') })).toHaveValue(pem);
    expect(screen.getByRole('definition', { name: t('ssl.cert.subject') })).toHaveTextContent('CN=apiaight.test');
    expect(held()).toEqual([]);
  });

  it('in an upstream: its line', () => {
    expect(certLine(pem)).toBe(certLine(SEED_CERT));
  });
});

it('a certificate request is no certificate', () => {
  expect(heldWhy('cert', SEED_CERT.replaceAll('CERTIFICATE', 'CERTIFICATE REQUEST'))).toBe(t('ssl.pem.noCertLabel'));
});
