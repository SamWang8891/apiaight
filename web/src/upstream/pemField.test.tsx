// The upstream's PEM fields (TLS): a file read that finishes late (final wave F1), private-key
// material where a certificate belongs (final wave F3), and what the boxes take of a PEM: what
// APISIX can read of it (ssls/pemBox.ts takenValue).
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { t } from '../i18n';
import { RSA_CA, RSA_LEAF } from '../test/certs';
import { deferredFile } from '../test/deferredFile';
import { BAG_KEY, EC_SEC1_KEY, RSA_PAIR, RSA_PKCS1_KEY } from '../test/pairs';
import { LAYOUTS } from '../test/pemLayouts';
import { renderUpstream } from '../test/upstream';
import { getToasts } from '../ui/toast';

/** The hidden file input beside the Upload button of the field labelled `label`. */
function fileInput(label: string): HTMLInputElement {
  const button = screen.getByRole('button', { name: t('up.tls.uploadLabel', { label }) });
  const input = button.parentElement?.querySelector('input[type=file]');
  if (!(input instanceof HTMLInputElement)) throw new Error(`no file input for ${label}`);
  return input;
}

const ca1 = () => t('up.tls.caN', { n: 1 });

async function choose(user: ReturnType<typeof renderUpstream>['user'], combobox: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: combobox }));
  await user.click(await screen.findByRole('option', { name: option }));
}

/** Lets a released read's promise chain run. */
async function settle(file: File) {
  await act(async () => {
    await file.text();
    await new Promise((done) => setTimeout(done, 0));
  });
}

describe('the focus after Remove of a CA certificate', () => {
  const removeN = (n: number) => screen.getByRole('button', { name: t('up.tls.removeCa', { n }) });

  it.each(['by key', 'by mouse'])('%s: on the one in its place, after the last one on the one before, and with none left on "Add a CA certificate"', async (how) => {
    const h = renderUpstream({ tls: { ca_certs: ['one', 'two', 'three'] } }, { section: 'tls' });
    const press = async (n: number) => {
      if (how === 'by mouse') return h.user.click(removeN(n));
      removeN(n).focus();
      return h.user.keyboard('{Enter}');
    };
    await press(2);
    expect(h.value()).toEqual({ tls: { ca_certs: ['one', 'three'] } });
    expect(removeN(2)).toHaveFocus();
    await press(2);
    expect(removeN(1)).toHaveFocus();
    await press(1);
    expect(screen.getByRole('button', { name: t('up.tls.addCa') })).toHaveFocus();
  });
});

describe('a PEM file read that finishes late (F1)', () => {
  it('is applied to the draft as it is then: an edit made meanwhile elsewhere stays', async () => {
    const h = renderUpstream({ tls: { verify: false, ca_certs: [''] } }, { section: 'tls' });
    const slow = deferredFile(new File([RSA_CA], 'ca.pem', { type: 'text/plain' }), RSA_CA);
    await h.user.upload(fileInput(ca1()), slow.file);
    await choose(h.user, t('up.tls.verify'), t('up.tls.verifyOn'));
    expect(h.value()).toEqual({ tls: { verify: true, ca_certs: [''] } });
    slow.release();
    await settle(slow.file);
    expect(h.value()).toEqual({ tls: { verify: true, ca_certs: [RSA_CA] } });
  });

  it('is stale once the field changed meanwhile: what was typed stays', async () => {
    const h = renderUpstream({ tls: { ca_certs: [''] } }, { section: 'tls' });
    const slow = deferredFile(new File([RSA_CA], 'ca.pem', { type: 'text/plain' }), RSA_CA);
    await h.user.upload(fileInput(ca1()), slow.file);
    await h.user.type(screen.getByRole('textbox', { name: ca1() }), 'typed');
    slow.release();
    await settle(slow.file);
    expect(h.value()).toEqual({ tls: { ca_certs: ['typed'] } });
    expect(screen.getByRole('textbox', { name: ca1() })).toHaveValue('typed');
  });

  it('is stale after a lock (a save in flight included), also once unlocked again', async () => {
    const h = renderUpstream({ tls: { ca_certs: [''] } }, { section: 'tls' });
    const slow = deferredFile(new File([RSA_CA], 'ca.pem', { type: 'text/plain' }), RSA_CA);
    await h.user.upload(fileInput(ca1()), slow.file);
    const changes = h.changes.mock.calls.length;
    h.update({ locked: true });
    slow.release();
    await settle(slow.file);
    h.update({ locked: false });
    expect(h.changes.mock.calls).toHaveLength(changes);
    expect(h.value()).toEqual({ tls: { ca_certs: [''] } });
  });

  it('is stale once the field is gone', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    const slow = deferredFile(new File([RSA_LEAF], 'leaf.pem', { type: 'text/plain' }), RSA_LEAF);
    await h.user.upload(fileInput(t('up.tls.cert')), slow.file);
    const changes = h.changes.mock.calls.length;
    h.unmount();
    slow.release();
    await settle(slow.file);
    expect(h.changes.mock.calls).toHaveLength(changes);
  });
});

describe('private-key material where a certificate belongs (F3)', () => {
  // Fix round 1, R2.1: text that is in the key, so "not in the page" means something.
  const KEY_LINE = 'BEGIN RSA PRIVATE KEY';
  const KEY_BODY = RSA_PKCS1_KEY.split('\n')[1]?.slice(0, 32) ?? '';
  const keyNotIn = (html: string) => {
    expect(KEY_BODY.length).toBe(32);
    expect(RSA_PKCS1_KEY).toContain(KEY_BODY);
    expect(html).not.toContain(KEY_LINE);
    expect(html).not.toContain(KEY_BODY);
  };

  it('a stored CA entry holding a key is never shown, locked or editing, and is kept by an unrelated edit', async () => {
    const stored = { tls: { verify: true, ca_certs: [RSA_PKCS1_KEY, RSA_CA] } };
    const locked = renderUpstream(stored, { section: 'tls', locked: true, subsystem: 'stream' });
    keyNotIn(locked.container.innerHTML);
    expect(screen.getByText(t('up.tls.keyInCert'))).toBeInTheDocument();
    locked.unmount();

    const h = renderUpstream(stored, { section: 'tls', subsystem: 'stream' });
    keyNotIn(h.container.innerHTML);
    expect(screen.getByRole('textbox', { name: ca1() })).toHaveValue('');
    // A CA row has no stored value of its own to go back to (rows move): the help says only what is true.
    expect(screen.getByText(t('up.tls.keyInCertHere'))).toBeInTheDocument();
    await choose(h.user, t('up.tls.verify'), t('up.tls.verifyOff'));
    expect(h.value()).toEqual({ tls: { verify: false, ca_certs: [RSA_PKCS1_KEY, RSA_CA] } });
    expect(h.held()).toEqual([]);
  });

  // Fix round 1, R2.5: as the SSL CA box (pemBox rule 4), an emptied box puts back the stored value it can't show.
  it('a stored client certificate holding a key: typed over, then emptied, the stored value is back, never shown', async () => {
    const stored = { tls: { client_cert: RSA_PKCS1_KEY, client_key: 'KEY' } };
    const h = renderUpstream(stored, { section: 'tls' });
    const box = screen.getByRole('textbox', { name: t('up.tls.cert') });
    expect(box).toHaveValue('');
    expect(box).toHaveAccessibleDescription(t('up.tls.keyInCertKept'));
    await h.user.type(box, 'x');
    expect(h.value()).toEqual({ tls: { client_cert: 'x', client_key: 'KEY' } });
    expect(box).toHaveAccessibleDescription(t('up.tls.keyInCertBack'));
    await h.user.clear(box);
    expect(h.value()).toEqual(stored);
    expect(box).toHaveValue('');
    expect(box).toHaveAccessibleDescription(t('up.tls.keyInCertKept'));
    keyNotIn(h.container.innerHTML);
  });

  // Fix round 1, R2.4: the SSL boxes' order: the marker first, then a key (schema/secrets.ts keyMaterialIn).
  it('text holding both the marker and a key reads as the marker, as in the SSL boxes', async () => {
    const h = renderUpstream({ tls: { ca_certs: [''] } }, { section: 'tls' });
    const box = screen.getByRole('textbox', { name: ca1() });
    await h.user.click(box);
    await h.user.paste(`${t('ssl.pem.marker')}\n${EC_SEC1_KEY}`);
    expect(box).toHaveAccessibleDescription(t('ssl.pem.markerCert'));
    expect(h.value()).toEqual({ tls: { ca_certs: [''] } });
  });

  // Fix round 1, R2.8: a file that can't be read is said, at the field and in a toast; nothing changes.
  it('a file that cannot be read says so and changes nothing', async () => {
    const h = renderUpstream({ tls: { ca_certs: [RSA_CA] } }, { section: 'tls' });
    const file = new File(['x'], 'ca.pem', { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: () => Promise.reject(new Error('unreadable')) });
    await h.user.upload(fileInput(ca1()), file);
    await waitFor(() => expect(screen.getByRole('textbox', { name: ca1() })).toHaveAccessibleDescription(t('ssl.pem.readFailed')));
    expect(getToasts().at(-1)?.message).toBe(t('ssl.pem.readFailed'));
    expect(h.value()).toEqual({ tls: { ca_certs: [RSA_CA] } });
  });

  it('a client certificate holding a key is not shown locked either', () => {
    const h = renderUpstream({ tls: { client_cert: `${RSA_LEAF}${EC_SEC1_KEY}`, client_key: 'KEY' } }, { section: 'tls', locked: true });
    expect(h.container.textContent).not.toContain('BEGIN EC PRIVATE KEY');
    expect(screen.getByText(t('up.tls.keyInCert'))).toBeInTheDocument();
  });

  it('key material typed or pasted into a certificate field is refused: held with a reason, the value as it was, masked on leaving', async () => {
    const h = renderUpstream({ tls: { ca_certs: [RSA_CA] } }, { section: 'tls' });
    const box = screen.getByRole('textbox', { name: ca1() });
    await h.user.clear(box);
    expect(h.value()).toEqual({ tls: { ca_certs: [''] } });
    await h.user.click(box);
    await h.user.paste(EC_SEC1_KEY);
    expect(h.value()).toEqual({ tls: { ca_certs: [''] } });
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription(t('ssl.pem.hasKey'));
    expect(h.held()).toEqual([t('ui.pending.problem', { field: ca1(), problem: t('ssl.pem.hasKey') })]);
    // Leaving masks the key; the text stays held.
    await h.user.tab();
    expect((box as HTMLTextAreaElement).value).not.toContain('BEGIN EC PRIVATE KEY');
    expect(h.container.innerHTML).not.toContain('BEGIN EC PRIVATE KEY');
    expect(h.held()).toHaveLength(1);
    // A certificate typed in its place is taken.
    await h.user.clear(box);
    await h.user.click(box);
    await h.user.paste(RSA_CA);
    expect(h.value()).toEqual({ tls: { ca_certs: [RSA_CA] } });
    expect(h.held()).toEqual([]);
  });

  it('a file holding a key is refused for a certificate field: nothing changes, and why is said', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    const combined = `${RSA_LEAF}${EC_SEC1_KEY}`;
    await h.user.upload(fileInput(t('up.tls.cert')), new File([combined], 'both.pem', { type: 'text/plain' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: t('up.tls.cert') })).toHaveAccessibleDescription(t('ssl.pem.fileHasKey')));
    expect(h.value()).toEqual({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } });
    expect(h.container.innerHTML).not.toContain('BEGIN EC PRIVATE KEY');
  });
});

// As in the SSL boxes (ssls/pemKeyEnd.test.ts): an RSA key's last lines are enough to work out the rest. APISIX stores
// them beside a certificate, and returns them in clear to every reader (checked live).
describe('the end of a private key where a certificate belongs', () => {
  const lines = RSA_PKCS1_KEY.trimEnd().split('\n');
  const head = `${lines.slice(0, 10).join('\n')}\n`;
  const end = `${lines.slice(10).join('\n')}\n`;
  const keyNotIn = (html: string) => {
    for (const line of [lines[1], lines.at(-2)]) expect(html).not.toContain(line);
  };
  const M = t('ssl.pem.marker');

  it.each([
    ['after a certificate', RSA_LEAF + end, `${RSA_LEAF}${M}\n`],
    ['before one', end + RSA_LEAF, `${M}\n${RSA_LEAF}`],
    ['with a certificate pasted into the middle of the key', head + RSA_LEAF + end, `${M}\n${RSA_LEAF}${M}\n`],
  ])('%s: refused in the client certificate and in a CA box, and hidden on leaving', async (_, text, left) => {
    const stored = { tls: { client_cert: '', client_key: 'KEY', ca_certs: [''] } };
    for (const label of [t('up.tls.cert'), ca1()]) {
      const h = renderUpstream(stored, { section: 'tls' });
      const box = screen.getByRole('textbox', { name: label });
      await h.user.click(box);
      await h.user.paste(text);
      expect(box).toHaveAccessibleDescription(t('ssl.pem.hasKey'));
      expect(h.value()).toEqual(stored);
      expect(h.held()).toEqual([t('ui.pending.problem', { field: label, problem: t('ssl.pem.hasKey') })]);
      await h.user.tab();
      expect(box).toHaveValue(left);
      keyNotIn(h.container.innerHTML);
      expect(h.held()).toHaveLength(1);
      h.unmount();
    }
  });

  it('a file holding it is refused', async () => {
    const h = renderUpstream({ tls: { ca_certs: [RSA_CA] } }, { section: 'tls' });
    await h.user.upload(fileInput(ca1()), new File([RSA_LEAF + end], 'ca.pem', { type: 'text/plain' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: ca1() })).toHaveAccessibleDescription(t('ssl.pem.fileHasKey')));
    expect(h.value()).toEqual({ tls: { ca_certs: [RSA_CA] } });
    keyNotIn(h.container.innerHTML);
  });

  it('stored, it is never shown, locked or editing; an unrelated edit keeps it, and a certificate takes its place', async () => {
    const stored = { tls: { client_cert: RSA_LEAF + end, client_key: 'KEY' } };
    const h = renderUpstream(stored, { section: 'tls', locked: true });
    keyNotIn(h.container.innerHTML);
    expect(screen.getByText(t('up.tls.keyInCert'))).toBeInTheDocument();
    h.update({ locked: false });
    keyNotIn(h.container.innerHTML);
    const box = screen.getByRole('textbox', { name: t('up.tls.cert') });
    expect(box).toHaveValue('');
    expect(box).toHaveAccessibleDescription(t('up.tls.keyInCertKept'));
    await choose(h.user, t('up.tls.verify'), t('up.tls.verifyOff'));
    expect(h.value()).toEqual({ tls: { ...stored.tls, verify: false } });
    expect(h.held()).toEqual([]);
    await h.user.click(box);
    await h.user.paste(RSA_LEAF);
    expect(h.value()).toEqual({ tls: { client_cert: RSA_LEAF, client_key: 'KEY', verify: false } });
  });
});

describe('the client key box', () => {
  const key = () => screen.getByRole('textbox', { name: t('up.tls.key') });
  const replaceKey = () => screen.getByRole('button', { name: t('up.tls.replaceKey') });
  const taken = (h: ReturnType<typeof renderUpstream>) => (h.value().tls as { client_key?: string }).client_key;

  // APISIX takes a text that does not start with "---" for a key it encrypted itself (apisix/ssl.lua 98–105): 400, "failed to decrypt previous encrypted key" (live).
  it('a key pasted with Bag Attributes before it is taken from its BEGIN line, and the box says what was left out', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await h.user.click(replaceKey());
    expect(key()).toHaveFocus();
    await h.user.paste(BAG_KEY);
    expect(taken(h)).toBe(RSA_PAIR.key);
    // A whole key closes the box: it is not on the page, and the focus is on what took the box's place.
    expect(screen.getByText(t('up.tls.keyEntered'))).toBeInTheDocument();
    expect(screen.getByText(t('ssl.key.leftOut'))).toBeInTheDocument();
    expect(h.container.innerHTML).not.toContain(RSA_PAIR.key.split('\n')[1]);
    expect(replaceKey()).toHaveFocus();
    // Nothing was left out of the next one.
    await h.user.click(replaceKey());
    expect(screen.queryByText(t('ssl.key.leftOut'))).not.toBeInTheDocument();
    await h.user.paste(EC_SEC1_KEY);
    expect(taken(h)).toBe(EC_SEC1_KEY);
    expect(screen.queryByText(t('ssl.key.leftOut'))).not.toBeInTheDocument();
  });

  it('so is one from a file', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await h.user.upload(fileInput(t('up.tls.key')), new File([BAG_KEY], 'client.key', { type: 'text/plain' }));
    await waitFor(() => expect(taken(h)).toBe(RSA_PAIR.key));
    expect(screen.getByText(t('ssl.key.leftOut'))).toBeInTheDocument();
  });

  it('a file given while the box is open closes it over the key', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await h.user.click(replaceKey());
    await h.user.upload(fileInput(t('up.tls.key')), new File([RSA_PAIR.key], 'client.key', { type: 'text/plain' }));
    await waitFor(() => expect(screen.getByText(t('up.tls.keyEntered'))).toBeInTheDocument());
    expect(taken(h)).toBe(RSA_PAIR.key);
    expect(h.container.innerHTML).not.toContain(RSA_PAIR.key.split('\n')[1]);
  });

  it('where none is set yet, one can be typed by hand: the box stays open until the key is whole', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: '' } }, { section: 'tls' });
    const text = '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY----';
    await h.user.type(key(), text);
    expect(key()).toHaveValue(text);
    expect(key()).toHaveFocus();
    expect(taken(h)).toBe(text);
    await h.user.type(key(), '-');
    expect(screen.queryByRole('textbox', { name: t('up.tls.key') })).not.toBeInTheDocument();
    expect(taken(h)).toBe(`${text}-`);
    expect(replaceKey()).toHaveFocus();
  });

  it('emptied again, it means no key where none is stored, and the stored one where there is one', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF } }, { section: 'tls' });
    await h.user.type(key(), 'ab');
    await h.user.clear(key());
    expect(h.value()).toEqual({ tls: { client_cert: RSA_LEAF } });
    h.unmount();
    const stored = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await stored.user.click(replaceKey());
    await stored.user.type(key(), 'ab');
    await stored.user.clear(key());
    expect(taken(stored)).toBe('KEY');
  });

  // A key copied from what the Admin API answers is in APISIX's own encrypted form: no BEGIN line, and APISIX takes it.
  it('text without a BEGIN line is taken as it is, and stays in the box', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await h.user.click(replaceKey());
    await h.user.paste('fzL1kq/encrypted+by+APISIX==');
    expect(taken(h)).toBe('fzL1kq/encrypted+by+APISIX==');
    expect(key()).toHaveValue('fzL1kq/encrypted+by+APISIX==');
  });

  it('a stored key that is not in the draft can be kept after all (the JSON tab took it out)', async () => {
    const h = renderUpstream({ tls: { client_cert: 'CERT' } }, { section: 'tls', stored: { tls: { client_cert: 'CERT', client_key: 'ENCRYPTED' } } });
    await h.user.click(screen.getByRole('button', { name: t('up.tls.keepKey') }));
    expect(h.value()).toEqual({ tls: { client_cert: 'CERT', client_key: 'ENCRYPTED' } });
    expect(screen.getByText(t('up.tls.keyStored'))).toBeInTheDocument();
  });

  it('Keep the stored key leaves the focus on Replace key', async () => {
    const h = renderUpstream({ tls: { client_cert: RSA_LEAF, client_key: 'KEY' } }, { section: 'tls' });
    await h.user.click(replaceKey());
    await h.user.click(screen.getByRole('button', { name: t('up.tls.keepKey') }));
    expect(screen.getByText(t('up.tls.keyStored'))).toBeInTheDocument();
    expect(replaceKey()).toHaveFocus();
  });
});

// Live: APISIX answers "failed to parse cert" / "failed to parse key" for a client certificate, a key and a CA laid out so.
describe('a PEM copied out of YAML or JSON', () => {
  const YAML = LAYOUTS['indented, as in YAML'];
  const JSON_TEXT = LAYOUTS['its line ends written out, as in JSON'];

  it('pasted into the client certificate, its key and a CA box: taken as APISIX reads it', async () => {
    const h = renderUpstream({ tls: { client_cert: 'x', ca_certs: [''] } }, { section: 'tls' });
    const cert = screen.getByRole('textbox', { name: t('up.tls.cert') });
    await h.user.type(cert, '{Backspace}');
    await h.user.click(screen.getByRole('radio', { name: t('up.tls.mode.inline') }));
    await h.user.click(screen.getByRole('textbox', { name: t('up.tls.cert') }));
    await h.user.paste(JSON_TEXT(RSA_LEAF));
    await h.user.click(screen.getByRole('textbox', { name: t('up.tls.key') }));
    await h.user.paste(YAML(RSA_PAIR.key));
    await h.user.click(screen.getByRole('textbox', { name: ca1() }));
    await h.user.paste(YAML(RSA_CA));
    expect(h.value()).toEqual({ tls: { client_cert: RSA_LEAF, client_key: RSA_PAIR.key, ca_certs: [RSA_CA] } });
    expect(screen.getByRole('textbox', { name: ca1() })).toHaveValue(RSA_CA);
  });

  it('from a file: the same', async () => {
    const h = renderUpstream({ tls: { ca_certs: [''] } }, { section: 'tls' });
    await h.user.upload(fileInput(ca1()), new File([YAML(RSA_CA)], 'ca.yaml', { type: 'text/plain' }));
    await waitFor(() => expect(h.value()).toEqual({ tls: { ca_certs: [RSA_CA] } }));
  });

  it('never under the typing hand: a line end typed, or a blank line, stays where it was typed', async () => {
    const h = renderUpstream({ tls: { ca_certs: [''] } }, { section: 'tls' });
    const box = screen.getByRole('textbox', { name: ca1() });
    const text = `${RSA_CA}-----BEGIN CERTIFICATE-----\n\nMIIB\n`;
    await h.user.click(box);
    await h.user.paste(RSA_CA);
    await h.user.type(box, text.slice(RSA_CA.length));
    expect(box).toHaveValue(text);
    expect(h.value()).toEqual({ tls: { ca_certs: [text] } });
  });
});
