// A combined PEM (Task 16 B23): a text or file given to either box of a pair that holds certificate
// blocks and exactly one private-key block offers one action that puts the certificates in the
// certificate box and gives the key to the key box, through each box's own path. Nothing is taken
// before that action, and no key rests in the page meanwhile. Not for the CA box, nor where a pair
// has no certificate box. And a key with lines before its first -----BEGIN line is taken from that
// line, saying the lines were left out.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../../api/types';
import { t } from '../../i18n';
import { RSA_CA, RSA_LEAF } from '../../test/certs';
import { itemOf } from '../../test/ctx';
import { BAG_KEY, EC_PAIR, RSA_PAIR } from '../../test/pairs';
import { SEED_CERT, SEED_KEY } from '../../test/sslSeed';
import { deferredFile } from '../../test/deferredFile';
import { renderTab } from '../../test/tab';
import { CertificateTab } from './CertificateTab';
import { ClientTab } from './ClientTab';
import { fingerprintOf } from './fingerprint';
import { leftOutBefore, splitOf, takenValue, takes } from './pemBox';
import { sslIssues } from './validate';

beforeAll(async () => {
  await Promise.all([SEED_CERT, RSA_LEAF, RSA_CA, EC_PAIR.cert, RSA_PAIR.cert].map(fingerprintOf));
});

const WHOLE_KEY = /-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/;
/** What `openssl pkcs12 -nodes` prints: Bag Attributes, the key, then the certificate and its chain. */
const P12 = `Bag Attributes\n    localKeyID: 01 02\nKey Attributes: <No Attributes>\n${RSA_PAIR.key}Bag Attributes\n    localKeyID: 01 02\nsubject=CN=rsa-extra.apiaight.test\nissuer=CN=rsa-extra.apiaight.test\n${RSA_PAIR.cert}${RSA_CA}`;
const ENCRYPTED = `-----BEGIN ENCRYPTED PRIVATE KEY-----\n${'E'.repeat(80)}\n-----END ENCRYPTED PRIVATE KEY-----\n`;

describe('splitOf', () => {
  it('certificate blocks in their order, and the one key block alone', () => {
    expect(splitOf(SEED_CERT + SEED_KEY)).toEqual({ certs: SEED_CERT, key: SEED_KEY });
    expect(splitOf(SEED_KEY + SEED_CERT)).toEqual({ certs: SEED_CERT, key: SEED_KEY });
    expect(splitOf(P12)).toEqual({ certs: RSA_PAIR.cert + RSA_CA, key: RSA_PAIR.key });
  });

  it('nothing to split: no certificate, two keys, a half key, a key the key box would not take', () => {
    expect(splitOf(SEED_KEY)).toBeUndefined();
    expect(splitOf(SEED_CERT)).toBeUndefined();
    expect(splitOf(SEED_CERT + SEED_KEY + EC_PAIR.key)).toBeUndefined();
    expect(splitOf(`${SEED_CERT}-----BEGIN PRIVATE KEY-----\nMIGH`)).toBeUndefined();
    expect(splitOf(SEED_CERT + ENCRYPTED)).toBeUndefined();
  });
});

describe('a key from its first -----BEGIN line', () => {
  it('taken, with what came before left out; white space alone is no reason to hold, nor said', () => {
    for (const text of [BAG_KEY, `# my key\n${SEED_KEY}`, `\n\n  ${SEED_KEY}`, `${SEED_KEY}\n\n`]) expect(takes('key', text), text.slice(0, 12)).toBe(true);
    expect(takenValue('key', BAG_KEY)).toBe(RSA_PAIR.key);
    expect(takenValue('key', `\n${SEED_KEY}`)).toBe(SEED_KEY);
    expect(leftOutBefore(BAG_KEY)).toBe(true);
    expect(leftOutBefore(`\n  \n${SEED_KEY}`)).toBe(false);
    expect(leftOutBefore(SEED_KEY)).toBe(false);
    // A certificate is taken as it is.
    expect(takenValue('cert', `\n${SEED_CERT}`)).toBe(`\n${SEED_CERT}`);
  });

  it('in the box: the key from its BEGIN line, the box closed, one line saying the lines before it were left out', async () => {
    const { user, value } = renderTab('ssls', CertificateTab, { status: 1, cert: RSA_PAIR.cert }, sslIssues, { isNew: true });
    await user.click(screen.getByRole('textbox', { name: t('ssl.pem.key') }));
    await user.paste(BAG_KEY);
    expect(value().key).toBe(RSA_PAIR.key);
    expect(screen.getByText(t('ssl.key.entered'))).toBeInTheDocument();
    expect(screen.getByText(t('ssl.key.leftOut'))).toBeInTheDocument();
    // Replace key opens the box: the line goes with what it was about.
    await user.click(screen.getByRole('button', { name: t('ssl.key.replaceKey') }));
    expect(screen.queryByText(t('ssl.key.leftOut'))).toBeNull();
    await user.paste(`\n\n${SEED_KEY}`);
    expect(value().key).toBe(SEED_KEY);
    expect(screen.queryByText(t('ssl.key.leftOut'))).toBeNull();
  });
});

async function paste(user: UserEvent, scope: HTMLElement, label: string, text: string) {
  await user.click(within(scope).getByRole('textbox', { name: label }));
  await user.paste(text);
}
/** No whole private key in the markup, nor in a box without focus. */
function noKeyInPage() {
  expect(WHOLE_KEY.test(document.body.innerHTML)).toBe(false);
  for (const box of document.querySelectorAll('textarea')) if (box !== document.activeElement) expect(WHOLE_KEY.test(box.value)).toBe(false);
}

describe('the split, in a new SSL', () => {
  const renderNew = (draft: Obj = { status: 1 }) => renderTab('ssls', CertificateTab, draft, sslIssues, { isNew: true });

  it('pasted in the certificate box: held until the action; the action puts the certificate here and takes the key in the key box', async () => {
    const { user, value, held } = renderNew();
    const certBox = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await paste(user, document.body, t('ssl.pem.cert'), RSA_PAIR.cert + RSA_PAIR.key);
    // Nothing taken yet: the text is held, the draft as it was.
    expect(held()).toHaveLength(1);
    expect(value()).toEqual({ status: 1 });
    const action = screen.getByRole('button', { name: t('ssl.split.toKeyBox') });
    await user.click(action);
    expect(certBox).toHaveValue(RSA_PAIR.cert);
    expect(value()).toEqual({ status: 1, cert: RSA_PAIR.cert, key: RSA_PAIR.key });
    expect(held()).toEqual([]);
    expect(screen.queryByRole('textbox', { name: t('ssl.pem.key') })).toBeNull();
    expect(screen.getByText(t('ssl.key.entered'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBox') })).toBeNull();
    noKeyInPage();
    // The pair's check runs on the key taken this way too.
    expect(await screen.findByText(t('ssl.pair.matches'))).toBeInTheDocument();
  });

  it('a button that goes with what it did, pressed by key: the focus goes on to what is in its place', async () => {
    const { user } = renderNew();
    const press = async (name: string) => {
      screen.getByRole('button', { name }).focus();
      await user.keyboard('{Enter}');
    };
    await paste(user, document.body, t('ssl.pem.cert'), RSA_PAIR.cert + RSA_PAIR.key);
    await press(t('ssl.split.toKeyBox'));
    expect(screen.getByRole('textbox', { name: t('ssl.pem.cert') })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: t('ssl.key.replaceKey') }));
    await press(t('ssl.key.keep'));
    expect(screen.getByRole('button', { name: t('ssl.key.replaceKey') })).toHaveFocus();
    await press(t('ssl.key.remove'));
    expect(screen.getByRole('textbox', { name: t('ssl.pem.key') })).toHaveFocus();
    await user.paste(RSA_PAIR.cert + RSA_PAIR.key);
    await press(t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.cert') }));
    expect(screen.getByRole('button', { name: t('ssl.key.replaceKey') })).toHaveFocus();
    noKeyInPage();
  });

  it('a finger’s Remove of the key leaves the key box alone: its keyboard would come up', async () => {
    const { user } = renderNew({ status: 1, cert: RSA_PAIR.cert, key: RSA_PAIR.key });
    await user.pointer({ keys: '[TouchA]', target: screen.getByRole('button', { name: t('ssl.key.remove') }) });
    expect(screen.getByRole('textbox', { name: t('ssl.pem.key') })).not.toHaveFocus();
  });

  it('a combined file dropped on the certificate box: refused as before (nothing in the box), and the split offered; the action works', async () => {
    const { user, value } = renderNew();
    const certBox = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    const file = new File([P12], 'export.pem', { type: 'text/plain' });
    fireEvent.drop(certBox, { dataTransfer: { files: [file], getData: () => '' } });
    expect(await screen.findByRole('button', { name: t('ssl.split.toKeyBox') })).toBeInTheDocument();
    expect(certBox).toHaveValue('');
    expect(value()).toEqual({ status: 1 });
    expect(certBox).toHaveAccessibleDescription(expect.stringContaining(t('ssl.split.file')) as string);
    noKeyInPage();
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBox') }));
    expect(certBox).toHaveValue(RSA_PAIR.cert + RSA_CA);
    expect(value()).toEqual({ status: 1, cert: RSA_PAIR.cert + RSA_CA, key: RSA_PAIR.key });
    // The box changed: the file's reason goes with it (rule 5), and nothing says the box holds a problem.
    expect(certBox).not.toHaveAccessibleDescription(expect.stringContaining(t('ssl.split.file')) as string);
    expect(certBox).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('given to the key box: the action takes the key there and puts the certificate in the certificate box; it says when it replaces a key', async () => {
    const { user, value } = renderNew({ status: 1, cert: SEED_CERT, key: SEED_KEY });
    await user.click(screen.getByRole('button', { name: t('ssl.key.replaceKey') }));
    await user.paste(EC_PAIR.key + EC_PAIR.cert);
    // Left (the focus moves on): its key block is a marker at once, and the offer still stands.
    await user.tab();
    noKeyInPage();
    expect(value()).toEqual({ status: 1, cert: SEED_CERT, key: SEED_KEY });
    await user.click(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.both') }) }));
    expect(value()).toEqual({ status: 1, cert: EC_PAIR.cert, key: EC_PAIR.key });
    expect(screen.getByRole('textbox', { name: t('ssl.pem.cert') })).toHaveValue(EC_PAIR.cert);
    expect(screen.getByText(t('ssl.key.entered'))).toBeInTheDocument();
  });

  it('the certificate box says the key it gives replaces an entered one', async () => {
    const { user } = renderNew({ status: 1, key: SEED_KEY });
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + EC_PAIR.key);
    expect(screen.getByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.key') }) })).toBeInTheDocument();
  });

  it('while the split is offered, the messages point at it, not at doing it by hand: the key box after Tab, a refused combined file (fix round 1, R7)', async () => {
    const { user } = renderNew({ status: 1, cert: SEED_CERT });
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    await user.click(key);
    await user.paste(EC_PAIR.key + EC_PAIR.cert);
    await user.tab();
    expect(key).not.toHaveFocus();
    expect(key).toHaveAccessibleDescription(t('ssl.split.held'));
    expect(key).not.toHaveAccessibleDescription(expect.stringContaining(t('ssl.pem.markerKey')) as string);
    expect(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.cert') }) })).toBeInTheDocument();

    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    fireEvent.drop(cert, { dataTransfer: { files: [new File([P12], 'export.pem', { type: 'text/plain' })], getData: () => '' } });
    await waitFor(() => expect(cert).toHaveAccessibleDescription(expect.stringContaining(t('ssl.split.file')) as string));
    expect(cert).not.toHaveAccessibleDescription(expect.stringContaining(t('ssl.pem.fileHasKey')) as string);
  });

  /** The box's messages, as its field says them. */
  const says = (box: HTMLElement) => box.closest('.ui-field')?.querySelector('.ui-field__error')?.textContent ?? '';
  /** What a box says to do by hand: none of it while a split is offered (fix round 2, R7). */
  const BY_HAND = ['ssl.pem.markerCert', 'ssl.pem.markerKey', 'ssl.pem.hasKey', 'ssl.pem.notOneKey', 'ssl.pem.incomplete', 'ssl.pem.fileHasKey'];
  const noByHand = (box: HTMLElement) => {
    for (const key of BY_HAND) expect(says(box), key).not.toContain(t(key));
  };
  const dropFile = (box: HTMLElement, text: string) => fireEvent.drop(box, { dataTransfer: { files: [new File([text], 'both.pem', { type: 'text/plain' })], getData: () => '' } });

  it("a combined file refused over the key box's own combined text, with focus and after Tab: the messages point at the action (fix round 2, R7)", async () => {
    const { user } = renderNew({ status: 1, cert: SEED_CERT });
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    await user.click(key);
    await user.paste(EC_PAIR.key + EC_PAIR.cert);
    expect(says(key)).toBe(t('ssl.split.held'));
    dropFile(key, EC_PAIR.key + EC_PAIR.cert);
    await waitFor(() => expect(says(key)).toBe(`${t('ssl.split.file')} ${t('ssl.split.overKey')}`));
    noByHand(key);
    await user.tab();
    expect(says(key)).toBe(`${t('ssl.split.file')} ${t('ssl.split.overKey')}`);
    noByHand(key);
    expect(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.cert') }) })).toBeInTheDocument();
  });

  it('the same in the certificate box: no "put only the certificate here" beside the action (fix round 2, R7)', async () => {
    const { user, value } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + SEED_KEY);
    dropFile(cert, P12);
    await waitFor(() => expect(says(cert)).toBe(`${t('ssl.split.file')} ${t('ssl.split.overCert')}`));
    noByHand(cert);
    await user.tab();
    noByHand(cert);
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBox') }));
    // The file's parts, not the text's: the action replaced the text, as the message said.
    expect(value()).toEqual({ status: 1, cert: RSA_PAIR.cert + RSA_CA, key: RSA_PAIR.key });
    expect(says(cert)).toBe('');
  });

  it('a half key left in the key box, then a combined file: the half key is not asked to be finished (fix round 2, R7)', async () => {
    const { user } = renderNew({ status: 1, cert: SEED_CERT });
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    await user.click(key);
    await user.paste('-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG');
    expect(says(key)).toBe(t('ssl.pem.incomplete'));
    await user.tab();
    expect(says(key)).toBe(t('ssl.pem.markerKey'));
    dropFile(key, EC_PAIR.key + EC_PAIR.cert);
    await waitFor(() => expect(says(key)).toBe(`${t('ssl.split.file')} ${t('ssl.split.overKey')}`));
    noByHand(key);
  });

  it("a file that cannot be read ends a file's offer, and says why: the action never stands for a file no longer named", async () => {
    const { user } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await user.type(cert, 'junk');
    dropFile(cert, P12);
    expect(await screen.findByRole('button', { name: t('ssl.split.toKeyBox') })).toBeInTheDocument();
    fireEvent.drop(cert, { dataTransfer: { files: [new File([new Uint8Array([0x30, 0x82, 0x00, 0xff])], 'cert.der', { type: 'text/plain' })], getData: () => '' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBox') })).toBeNull());
    expect(says(cert)).toBe(`${t('ssl.pem.binary')} ${t('ssl.pem.noCertLabel')}`);
  });

  it("the certificate box's action says it replaces unfinished text in the key box (fix round 2, R8), as text, not as a key entered (Task 16b, item 143)", async () => {
    const { user, value } = renderNew();
    await paste(user, document.body, t('ssl.pem.key'), '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG');
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + SEED_KEY);
    expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBox') })).toBeNull();
    // The key box says no key is entered yet; the action names the text there, not a key.
    expect(screen.getByText(t('ssl.key.none'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.key') }) })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.keyText') }) }));
    expect(value()).toEqual({ status: 1, cert: SEED_CERT, key: SEED_KEY });
    // Emptied, the key box no longer counts: the plain name again.
    await user.click(screen.getByRole('button', { name: t('ssl.key.remove') }));
    await user.clear(screen.getByRole('textbox', { name: t('ssl.pem.cert') }));
    await user.paste(EC_PAIR.cert + EC_PAIR.key);
    expect(screen.getByRole('button', { name: t('ssl.split.toKeyBox') })).toBeInTheDocument();
  });

  it('"Enter the private key" gives way to the action while either box offers the split (fix round 2, R11)', async () => {
    const { user } = renderNew({ status: 1, cert: SEED_CERT });
    const needed = () => screen.queryByText(t('ssl.key.needed'));
    expect(needed()).toBeInTheDocument();
    await paste(user, document.body, t('ssl.pem.key'), EC_PAIR.key + EC_PAIR.cert);
    expect(needed()).toBeNull();
    await user.clear(screen.getByRole('textbox', { name: t('ssl.pem.key') }));
    expect(needed()).toBeInTheDocument();
    dropFile(screen.getByRole('textbox', { name: t('ssl.pem.cert') }), P12);
    expect(await screen.findByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.cert') }) })).toBeInTheDocument();
    expect(needed()).toBeNull();
  });

  it('the action says what it replaces: a certificate in the certificate box, even unfinished text, and a key (fix round 1, R8)', async () => {
    const { user, value } = renderNew();
    await user.type(screen.getByRole('textbox', { name: t('ssl.pem.cert') }), '-----BEGIN CERTIFICATE-----');
    await paste(user, document.body, t('ssl.pem.key'), EC_PAIR.key + EC_PAIR.cert);
    await user.click(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.cert') }) }));
    expect(value()).toEqual({ status: 1, cert: EC_PAIR.cert, key: EC_PAIR.key });
    // The certificate box's own action, over a certificate taken and with a key entered.
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    fireEvent.drop(cert, { dataTransfer: { files: [new File([P12], 'export.pem', { type: 'text/plain' })], getData: () => '' } });
    await user.click(await screen.findByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.both') }) }));
    expect(value()).toEqual({ status: 1, cert: RSA_PAIR.cert + RSA_CA, key: RSA_PAIR.key });
  });

  it('the offer goes when the text changes, and nothing is offered for what cannot be split', async () => {
    const { user } = renderNew();
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + SEED_KEY);
    expect(screen.getByRole('button', { name: t('ssl.split.toKeyBox') })).toBeInTheDocument();
    // A change that still leaves a certificate and its key keeps the offer; one that doesn't ends it.
    await user.keyboard('x');
    expect(screen.getByRole('button', { name: t('ssl.split.toKeyBox') })).toBeInTheDocument();
    await user.keyboard('{Control>}a{/Control}y');
    expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBox') })).toBeNull();
    await user.clear(screen.getByRole('textbox', { name: t('ssl.pem.cert') }));
    await user.paste(SEED_CERT + ENCRYPTED);
    expect(screen.queryByRole('button', { name: t('ssl.split.toKeyBox') })).toBeNull();
  });
});

describe('the split, Task 16b follow-ups', () => {
  const renderNew = (draft: Obj = { status: 1 }) => renderTab('ssls', CertificateTab, draft, sslIssues, { isNew: true });
  const says = (box: HTMLElement) => box.closest('.ui-field')?.querySelector('.ui-field__error')?.textContent ?? '';
  const HALF_KEY = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG';
  const list = (first: string, last: string) => t('ssl.split.what.list', { first: t(first), last: t(last) });

  it('item 143: the name tells a key entered from text the key box holds, and says both when both are there', async () => {
    const { user, value } = renderNew({ status: 1, key: SEED_KEY });
    await user.click(screen.getByRole('button', { name: t('ssl.key.replaceKey') }));
    await user.paste(HALF_KEY);
    await paste(user, document.body, t('ssl.pem.cert'), EC_PAIR.cert + EC_PAIR.key);
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: list('ssl.split.what.key', 'ssl.split.what.keyText') }) }));
    expect(value()).toEqual({ status: 1, cert: EC_PAIR.cert, key: EC_PAIR.key });
  });

  it('item 143, the other way: text in the certificate box, alone and over a certificate entered', async () => {
    const { user } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await user.type(cert, 'junk');
    await paste(user, document.body, t('ssl.pem.key'), EC_PAIR.key + EC_PAIR.cert);
    expect(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: t('ssl.split.what.certText') }) })).toBeInTheDocument();

    const over = renderNew({ status: 1, cert: SEED_CERT });
    const second = screen.getAllByRole('textbox', { name: t('ssl.pem.cert') }).at(-1) as HTMLElement;
    await over.user.click(second);
    await over.user.keyboard('{Control>}a{/Control}');
    await over.user.paste('junk');
    expect(over.value().cert).toBe(SEED_CERT);
    const key = screen.getAllByRole('textbox', { name: t('ssl.pem.key') }).at(-1) as HTMLElement;
    await over.user.click(key);
    await over.user.paste(EC_PAIR.key + EC_PAIR.cert);
    expect(screen.getByRole('button', { name: t('ssl.split.toCertBoxReplacing', { what: list('ssl.split.what.cert', 'ssl.split.what.certText') }) })).toBeInTheDocument();
  });

  it("item 144: a refused or unreadable file that offers nothing leaves the offer of the box's own text standing", async () => {
    const { user, value } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + SEED_KEY);
    const action = () => screen.queryByRole('button', { name: t('ssl.split.toKeyBox') });
    fireEvent.drop(cert, { dataTransfer: { files: [new File(['hello world'], 'notes.txt', { type: 'text/plain' })], getData: () => '' } });
    // The file's reason stays (rule 5), without telling the user to do by hand what the action does (fix round 1, R3.1).
    await waitFor(() => expect(says(cert)).toBe(`${t('ssl.split.fileOverText', { reason: t('ssl.pem.bare.noCertLabel') })} ${t('ssl.split.held')}`));
    expect(action()).toBeInTheDocument();
    fireEvent.drop(cert, { dataTransfer: { files: [new File([new Uint8Array([0x30, 0x82, 0x00, 0xff])], 'cert.der', { type: 'text/plain' })], getData: () => '' } });
    await waitFor(() => expect(says(cert)).toBe(`${t('ssl.split.fileOverText', { reason: t('ssl.pem.bare.binary') })} ${t('ssl.split.held')}`));
    // Left: the key in the text is a marker now; the offer still stands, and still splits the text as given.
    await user.tab();
    noKeyInPage();
    await user.click(action() as HTMLElement);
    expect(value()).toEqual({ status: 1, cert: SEED_CERT, key: SEED_KEY });
    expect(says(cert)).toBe('');
  });

  it('item 145: while the certificate box offers, the key box does not ask for the key by hand (its text is what the action replaces)', async () => {
    const { user, value } = renderNew();
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    await user.click(key);
    await user.paste(HALF_KEY);
    await user.tab();
    expect(says(key)).toBe(t('ssl.pem.markerKey'));
    await paste(user, document.body, t('ssl.pem.cert'), SEED_CERT + SEED_KEY);
    expect(says(key)).toBe(t('ssl.split.byCertBox'));
    expect(says(key)).not.toContain(t('ssl.pem.markerKey'));
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBoxReplacing', { what: t('ssl.split.what.keyText') }) }));
    expect(value()).toEqual({ status: 1, cert: SEED_CERT, key: SEED_KEY });
  });

  it('item 145, the other way: while the key box offers, the certificate box says the action replaces its text', async () => {
    const { user } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    await user.type(cert, 'junk');
    expect(says(cert)).toBe(t('ssl.pem.noCertLabel'));
    await paste(user, document.body, t('ssl.pem.key'), EC_PAIR.key + EC_PAIR.cert);
    expect(says(cert)).toBe(t('ssl.split.byKeyBox'));
    // The offer ends with the key box's text: the certificate box's own reason is back.
    await user.clear(screen.getByRole('textbox', { name: t('ssl.pem.key') }));
    expect(says(cert)).toBe(t('ssl.pem.noCertLabel'));
  });
});

/** A file whose text arrives only when `release` is called: a slow read (Task 16b, item 147). */
function slowFile(text: string, name: string) {
  const slow = deferredFile(new File([text], name, { type: 'text/plain' }), text);
  return {
    file: slow.file,
    release: () =>
      act(async () => {
        slow.release();
        await slow.file.text();
      }),
  };
}
const dropOn = (box: HTMLElement, file: File) => fireEvent.drop(box, { dataTransfer: { files: [file], getData: () => '' } });

describe('item 147: a file read that finishes after something else happened in the box is ignored', () => {
  const renderNew = (draft: Obj = { status: 1 }) => renderTab('ssls', CertificateTab, draft, sslIssues, { isNew: true });

  it('the certificate box: combined file A, then combined text B pasted, then A arrives: the box and the split are B’s', async () => {
    const { user, value } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    const a = slowFile(RSA_PAIR.cert + RSA_PAIR.key, 'a.pem');
    dropOn(cert, a.file);
    await paste(user, document.body, t('ssl.pem.cert'), EC_PAIR.cert + EC_PAIR.key);
    await a.release();
    expect(cert).toHaveValue(EC_PAIR.cert + EC_PAIR.key);
    expect(cert).not.toHaveAccessibleDescription(expect.stringContaining(t('ssl.split.file')) as string);
    await user.click(screen.getByRole('button', { name: t('ssl.split.toKeyBox') }));
    expect(value()).toEqual({ status: 1, cert: EC_PAIR.cert, key: EC_PAIR.key });
  });

  it('the certificate box: a refused file read late gives no reason after the box changed', async () => {
    const { user } = renderNew();
    const cert = screen.getByRole('textbox', { name: t('ssl.pem.cert') });
    const a = slowFile('hello world', 'notes.txt');
    dropOn(cert, a.file);
    await user.type(cert, 'x');
    await a.release();
    const refusedPrefix = t('ssl.pem.fileRefused', { problem: '\u0000' }).split('\u0000')[0] as string;
    expect(cert).toHaveAccessibleDescription(t('ssl.pem.noCertLabel'));
    expect(cert).not.toHaveAccessibleDescription(expect.stringContaining(refusedPrefix) as string);
  });

  it('a second file wins over a first one still being read', async () => {
    const { value } = renderNew({ status: 1, cert: SEED_CERT });
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    const a = slowFile(EC_PAIR.key, 'a.key');
    const b = slowFile(SEED_KEY, 'b.key');
    dropOn(key, a.file);
    dropOn(key, b.file);
    await b.release();
    expect(value().key).toBe(SEED_KEY);
    await a.release();
    expect(value().key).toBe(SEED_KEY);
  });

  it('the key box: a key file read late after a key was pasted (the box closed) changes nothing', async () => {
    const { user, value } = renderNew({ status: 1, cert: SEED_CERT });
    const key = screen.getByRole('textbox', { name: t('ssl.pem.key') });
    const a = slowFile(EC_PAIR.key, 'a.key');
    dropOn(key, a.file);
    await paste(user, document.body, t('ssl.pem.key'), SEED_KEY);
    expect(screen.getByText(t('ssl.key.entered'))).toBeInTheDocument();
    await a.release();
    expect(value().key).toBe(SEED_KEY);
  });

  it('the CA box: a certificate file read late after another was pasted, or after editing ended, changes nothing', async () => {
    const stored = { id: 's1', snis: ['apiaight.test'], cert: SEED_CERT, client: { ca: SEED_CERT } };
    const { user, value, lock } = renderTab('ssls', ClientTab, stored, sslIssues, { original: itemOf('s1', stored) });
    const ca = screen.getByRole('textbox', { name: t('ssl.client.ca') });
    const a = slowFile(RSA_LEAF, 'a.crt');
    dropOn(ca, a.file);
    await user.click(ca);
    await user.keyboard('{Control>}a{/Control}');
    await user.paste(RSA_CA);
    await a.release();
    expect((value().client as Obj).ca).toBe(RSA_CA);
    expect(ca).toHaveValue(RSA_CA);

    const b = slowFile(RSA_LEAF, 'b.crt');
    dropOn(ca, b.file);
    lock(true);
    lock(false);
    await b.release();
    expect((value().client as Obj).ca).toBe(RSA_CA);
  });

  it('the CA box: a file read that finishes after another field changed lands on the draft as it is then (final wave M1)', async () => {
    const stored = { id: 's1', snis: ['apiaight.test'], cert: SEED_CERT, client: { ca: SEED_CERT, depth: 1 } };
    const { user, value } = renderTab('ssls', ClientTab, stored, sslIssues, { original: itemOf('s1', stored) });
    const b = slowFile(RSA_CA, 'b.crt');
    dropOn(screen.getByRole('textbox', { name: t('ssl.client.ca') }), b.file);
    const depth = screen.getByRole('spinbutton', { name: t('ssl.client.depth') });
    await user.clear(depth);
    await user.type(depth, '2');
    expect(value().client).toEqual({ ca: SEED_CERT, depth: 2 });
    await b.release();
    expect(value().client).toEqual({ ca: RSA_CA, depth: 2 });
    expect(screen.getByRole('textbox', { name: t('ssl.client.ca') })).toHaveValue(RSA_CA);
  });
});

describe('the split in the pair dialog, and where it is not offered', () => {
  const STORED: Obj = { id: 's1', snis: ['apiaight.test'], cert: SEED_CERT };

  it('Replace certificate: the action fills both boxes; Apply hands the pair over', async () => {
    const { user, value } = renderTab('ssls', CertificateTab, STORED, sslIssues, { original: itemOf('s1', STORED) });
    await user.click(screen.getByRole('button', { name: t('ssl.replace') }));
    const dialog = await screen.findByRole('dialog', { name: t('ssl.replace.title') });
    const apply = within(dialog).getByRole('button', { name: t('ssl.replace.apply') });
    await paste(user, dialog, t('ssl.pem.cert'), P12);
    expect(apply).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: t('ssl.split.toKeyBox') }));
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(apply);
    expect(value()).toEqual({ ...STORED, cert: RSA_PAIR.cert + RSA_CA, key: RSA_PAIR.key });
  });

  it('not in the CA box, nor in the key box of Enter key (it has no certificate box)', async () => {
    const draft = { ...STORED, client: {} };
    const ca = renderTab('ssls', ClientTab, draft, sslIssues, { original: itemOf('s1', draft) });
    await paste(ca.user, document.body, t('ssl.client.ca'), SEED_CERT + SEED_KEY);
    expect(screen.queryByRole('button', { name: /^Use the/ })).toBeNull();
    ca.unmount();

    const withExtra = { ...STORED, certs: [EC_PAIR.cert], keys: [null] };
    const { user } = renderTab('ssls', CertificateTab, withExtra, sslIssues, { original: itemOf('s1', withExtra) });
    await user.click(screen.getByRole('button', { name: t('ssl.extra.enterKeyFor', { n: 1 }) }));
    const dialog = await screen.findByRole('dialog', { name: t('ssl.enterKey.title') });
    await paste(user, dialog, t('ssl.pem.key'), EC_PAIR.key + EC_PAIR.cert);
    expect(within(dialog).queryByRole('button', { name: /^Use the/ })).toBeNull();
  });
});
