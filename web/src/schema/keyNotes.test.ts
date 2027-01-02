// The cheap checks that let an editing JSON view skip walking a large value on every keystroke
// (fix round 2, R3.3): they must never say "nothing" for text that holds a note, a key or a never-shown name.
import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { holdsKeyMaterial, mayHoldKeys, mayHoldNotes, newKeyNotes, veilTypedText, veilValue } from './keyNotes';

describe('mayHoldKeys / mayHoldNotes', () => {
  const PEM = '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----';

  it('false for ordinary JSON; true for a note, what is left of one, a BEGIN line or a never-shown name', () => {
    const plain = JSON.stringify({ uri: '/a', labels: { a: 'b' }, desc: 'no keys here' });
    expect(mayHoldKeys(plain)).toBe(false);
    expect(mayHoldNotes(plain)).toBe(false);
    const veiled = JSON.stringify(veilValue({ desc: PEM }, newKeyNotes()).value);
    expect(mayHoldNotes(veiled)).toBe(true);
    expect(mayHoldNotes(JSON.stringify({ desc: t('json.keyNote', { id: 'abcdefgh.1' }).replace(/•/g, '') }))).toBe(true);
    expect(mayHoldNotes(JSON.stringify({ desc: 'one • dot' }))).toBe(true);
    expect(mayHoldKeys(JSON.stringify({ desc: PEM }))).toBe(true);
    expect(mayHoldKeys(JSON.stringify({ tls: { client_key: 'AES-ciphertext' } }))).toBe(true);
  });

  // Fix round 4, F6: rule 6 of keyNotes.ts.
  it('true for any text with a \\u escape, which can spell a note, a mask run or a BEGIN line the plain checks miss', () => {
    const escaped = (text: string) => JSON.stringify({ desc: '§' }).replace('"§"', `"${text}"`);
    for (const text of [escaped('\\u0078'), escaped('\\u2022'.repeat(8)), JSON.stringify({ desc: PEM }).replace(/-/g, '\\u002d')]) {
      expect(mayHoldNotes(text), text).toBe(true);
      expect(mayHoldKeys(text), text).toBe(true);
    }
  });
});

// Fix round 4, F4: what makes a view empty its undo history on leaving.
describe('holdsKeyMaterial', () => {
  const PEM = '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----';
  const CERT = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----';

  it('true for a private-key BEGIN line, as written or spelled with \\u escapes; false for a certificate or an escape that spells none', () => {
    expect(holdsKeyMaterial(JSON.stringify({ desc: PEM }))).toBe(true);
    expect(holdsKeyMaterial(JSON.stringify({ desc: PEM }).replace(/-/g, '\\u002d'))).toBe(true);
    expect(holdsKeyMaterial(JSON.stringify({ cert: CERT }))).toBe(false);
    expect(holdsKeyMaterial(JSON.stringify({ cert: CERT, desc: 'x' }).replace('"x"', '"caf\\u00e9"'))).toBe(false);
  });
});

// Leaving a JSON view whose text is broken by a key pasted without quotes.
describe('veilTypedText: a key between strings', () => {
  const HALF = '-----BEGIN PRIVATE KEY-----\nMIIEhalfBody\nAAAA';
  const WHOLE = `${HALF}\n-----END PRIVATE KEY-----`;
  const ENCRYPTED = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0011\n\nMIIEhalfBody';
  /** The text once the view is left, its notes as `<key>`, and the key texts they stand for. */
  const left = (text: string) => {
    const out = veilTypedText(text, newKeyNotes());
    return { text: out.text.replace(/•{8} private key [0-9a-z]{8}\.\d+, not shown/g, '<key>'), keys: [...out.notes.keys.values()] };
  };

  it.each<[string, string, string, string[]]>([
    ['a whole one, to its END line', `{"k": ${WHOLE}, "b": 1}`, '{"k": <key>, "b": 1}', [WHOLE]],
    ['one without an END line, before the next property', `{"k": ${HALF},\n"b": [1]}`, '{"k": <key>,\n"b": [1]}', [HALF]],
    ['… before a closing bracket', `{"a": {"k": ${HALF}\n}, "b": 1}`, '{"a": {"k": <key>\n}, "b": 1}', [HALF]],
    ['… with headers, which hold commas', `{"k": ${ENCRYPTED}, "b": 1}`, '{"k": <key>, "b": 1}', [ENCRYPTED]],
    ['… on one line, its line breaks escaped', `{"k": ${HALF.replace(/\n/g, '\\n')}, "b": 1}`, '{"k": <key>, "b": 1}', [HALF]],
    ['… at the end of the text', `{"b": 1, "k": ${HALF}`, '{"b": 1, "k": <key>', [HALF]],
    ['… twice', `[${HALF}, 1, {"k": ${ENCRYPTED}}]`, '[<key>, {"k": <key>}]', [`${HALF}, 1`, ENCRYPTED]],
    ['… in a string read wrongly after an unmatched quote', `{"a": "x, "k": ${JSON.stringify(HALF)}, "b": 1}`, '{"a": "x, "k": "<key>", "b": 1}', [HALF]],
  ])('%s', (_what, text, shown, keys) => {
    expect(left(text)).toEqual({ text: shown, keys });
  });
});
