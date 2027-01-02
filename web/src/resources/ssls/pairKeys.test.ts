import { describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { EC_PAIR, EC_RENEWED, RSA_PAIR } from '../../test/pairs';
import { OTHER_P224, RENEWED } from '../../test/renewed';
import { keyStates, keyWarnings, mainKeyStale, withKeyEntered, withPairAdded, withPairRemoved } from './pairKeys';

const STORED = { snis: ['a.test'], cert: 'C0', certs: ['C1', 'C2'] };

describe('keyStates: where each additional key stands for the next save', () => {
  it('stored while the save is a PATCH without keys and the certs are as loaded', () => {
    expect(keyStates(STORED, false, STORED)).toEqual(['stored', 'stored']);
  });

  it('still stored with a new main key: a stored SSL is saved as a PATCH, which keeps the stored keys', () => {
    expect(keyStates({ ...STORED, key: 'K' }, false, STORED)).toEqual(['stored', 'stored']);
  });

  it('needed on a create: no stored key goes along', () => {
    expect(keyStates({ certs: ['C1'] }, true)).toEqual(['needed']);
  });

  it('entered or needed, place by place, once keys are in the draft', () => {
    expect(keyStates({ ...STORED, keys: [null, 'K2'] }, false, STORED)).toEqual(['needed', 'entered']);
  });

  it('stale where a cert changed in place (APISIX keeps the stored key there); needed when their number changed', () => {
    expect(keyStates({ ...STORED, certs: ['C1', 'C9'] }, false, STORED)).toEqual(['stored', 'stale']);
    expect(keyStates({ ...STORED, certs: ['C1'] }, false, STORED)).toEqual(['needed']);
  });

  it('still stored where the cert was renewed for the same key', () => {
    const stored = { ...STORED, certs: [EC_PAIR.cert, EC_PAIR.cert] };
    expect(keyStates({ ...stored, certs: [EC_RENEWED, RSA_PAIR.cert] }, false, stored)).toEqual(['stored', 'stale']);
  });
});

// The JSON tab shows no key and asks for none, and APISIX checks no pair: a certificate changed there
// alone is stored beside the key of the one before, and TLS for its SNIs fails from then on.
describe('the main certificate changed without its key', () => {
  const stored = { snis: ['a.test'], cert: EC_PAIR.cert, certs: [EC_PAIR.cert] };

  it.each<[string, Record<string, unknown>, boolean]>([
    ['another certificate', { ...stored, cert: RSA_PAIR.cert }, true],
    ['one renewed for the same key', { ...stored, cert: EC_RENEWED }, false],
    ['a reference, whose certificate cannot be seen', { ...stored, cert: '$secret://vault/1/ssl/cert' }, true],
    ['one that cannot be read', { ...stored, cert: 'C9' }, true],
    ['the key given with it', { ...stored, cert: RSA_PAIR.cert, key: RSA_PAIR.key }, false],
    ['the certificate as stored', stored, false],
    ['no certificate: an issue of its own', { snis: ['a.test'] }, false],
    ['an empty one: the same', { ...stored, cert: ' ' }, false],
  ])('%s', (_what, draft, stale) => {
    expect(mainKeyStale(draft, stored)).toBe(stale);
    expect(keyWarnings(draft, stored)).toEqual(stale ? [{ path: 'key', message: t('ssl.key.stale') }] : []);
  });

  // Kinds of key that no private key is compared with here (keyMatch.ts): two certificates can be.
  it.each(Object.entries(RENEWED))('one renewed for the same %s key: nothing is said; one for another key is stale', (_kind, { before, after }) => {
    const of = { snis: ['a.test'], cert: before, certs: [before] };
    expect(keyWarnings({ ...of, cert: after, certs: [after] }, of)).toEqual([]);
    expect(keyWarnings({ ...of, cert: OTHER_P224, certs: [OTHER_P224] }, of).map((w) => w.path)).toEqual(['key', 'keys.0']);
  });

  it('a new object has no stored key', () => {
    expect(mainKeyStale({ cert: RSA_PAIR.cert }, undefined)).toBe(false);
    expect(keyWarnings({ cert: RSA_PAIR.cert, certs: [RSA_PAIR.cert] }, undefined)).toEqual([]);
  });

  it('an additional one changed in place: a warning at its key', () => {
    expect(keyWarnings({ ...stored, certs: [RSA_PAIR.cert] }, stored)).toEqual([{ path: 'keys.0', message: t('ssl.extra.stale') }]);
  });
});

describe('changing the pairs: every remaining key is entered again', () => {
  it('adding a pair to stored ones: their keys become to-be-entered (null), the new one is in place', () => {
    expect(withPairAdded(STORED, 'C3', 'K3')).toEqual({ ...STORED, certs: ['C1', 'C2', 'C3'], keys: [null, null, 'K3'] });
    expect(withPairAdded({ snis: ['a.test'] }, 'C1', 'K1')).toEqual({ snis: ['a.test'], certs: ['C1'], keys: ['K1'] });
  });

  it('removing one keeps the others in order, with their keys as entered or to be entered', () => {
    expect(withPairRemoved(STORED, 0, false, STORED)).toEqual({ ...STORED, certs: ['C2'], keys: [null] });
    expect(withPairRemoved({ ...STORED, keys: ['K1', 'K2'] }, 0, false, STORED)).toEqual({ ...STORED, certs: ['C2'], keys: ['K2'] });
  });

  it('removing the last one leaves neither list, stored or new, with or without a new main key', () => {
    const one = { ...STORED, certs: ['C1'] };
    expect(withPairRemoved(one, 0, false, one)).toEqual({ snis: ['a.test'], cert: 'C0' });
    expect(withPairRemoved({ ...one, key: 'K' }, 0, false, one)).toEqual({ snis: ['a.test'], cert: 'C0', key: 'K' });
    expect(withPairRemoved({ certs: ['C1'], keys: ['K1'] }, 0, true)).toEqual({});
  });

  it('a way back: a change that ends with the stored certs and no key entered returns them to stored, with no keys in the draft', () => {
    const added = withPairAdded(STORED, 'C3', 'K3');
    const back = withPairRemoved(added, 2, false, STORED);
    expect(back).toEqual(STORED);
    expect(keyStates(back, false, STORED)).toEqual(['stored', 'stored']);
    // A key entered for a stored cert is a change of its own: it stays.
    expect(withPairRemoved(withKeyEntered(added, 0, 'K1'), 2, false, STORED)).toEqual({ ...STORED, keys: ['K1', null] });
  });

  it('entering one key keeps the others as they are', () => {
    expect(withKeyEntered(STORED, 1, 'K2')).toEqual({ ...STORED, keys: [null, 'K2'] });
    expect(withKeyEntered({ ...STORED, keys: [null, 'K2'] }, 0, 'K1')).toEqual({ ...STORED, keys: ['K1', 'K2'] });
  });
});
