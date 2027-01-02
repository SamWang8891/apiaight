// The credential editor (#/consumers/<username>/credentials/<id>) on a fake Admin API: where it saves,
// its link back to the consumer, its one auth plugin, and its key, which is masked until revealed
// and sent back exactly as loaded when untouched.
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../../api/types';
import { resetReadOnlyKeys } from '../../api/write';
import { t } from '../../i18n';
import { resetApp } from '../../test/app';
import { jsonEditor, main, openEditor, writesOf } from '../../test/editor';
import { json, type FakeAdminOptions } from '../../test/fakeAdmin';
import { MASK_CHANGED } from '../../plugins/secrets';
import { pluginReplies } from '../../test/plugins';
import { pluginFixture } from '../../test/pluginFixture';
import { SIGN_IN_FIELD, signInOf } from '../../plugins/auth';
import { signInNote } from '../../plugins/signInText';
import { editableControls } from '../../test/schemaForm';
import { newPathFor } from '../../router/paths';

beforeAll(async () => {
  await import('./bodies');
  await import('../consumers/bodies');
  await import('../../plugins/PluginsTab');
  await import('../../schema-form/SchemaForm');
});

afterEach(() => {
  resetApp();
  resetReadOnlyKeys();
});

const tab = (label: string) => main().getByRole('tab', { name: new RegExp(`^${label}`) });
const KEY = 'c1-secret-key';
/** As APISIX stores it, plus a key no form shows (APISIX's schema forbids one today; a newer one may not). */
const C1: Obj = { id: 'c 1', name: 'first', desc: 'CI', labels: { env: 'ci' }, plugins: { 'key-auth': { key: KEY } }, x_future: { kept: true }, create_time: 1700000000, update_time: 1700000100 };
const CONSUMERS: Obj[] = [{ username: 'jo e' }, { username: 'jo', desc: 'Jo' }];

async function openCredential(hash = '#/consumers/jo%20e/credentials/c%201', opts: FakeAdminOptions = {}) {
  const app = await openEditor(hash, { objects: { consumers: CONSUMERS }, credentials: { 'jo e': [C1] }, replies: pluginReplies(), ...opts });
  await main().findByRole('heading', { level: 1, name: 'first' });
  return app;
}

async function settled() {
  const panel = await main().findByRole('tabpanel');
  await waitFor(() => expect(panel.querySelector('.ed-lazy__loading, [aria-busy="true"]')).toBeNull());
  return panel;
}

const loadedWith = (stored: Obj, change: Obj): Obj => {
  const rest = { ...stored };
  delete rest.create_time;
  delete rest.update_time;
  return { ...rest, ...change };
};
const save = async (user: UserEvent) => user.click(main().getByRole('button', { name: t('editor.save') }));

describe('the credential editor', () => {
  it('has General, Plugins and JSON; the header names its consumer and links back to its Credentials tab', async () => {
    await openCredential();
    expect(main().getAllByRole('tab').map((el) => el.textContent)).toEqual([t('cr.tab.general'), t('pl.tab'), t('editor.json.tab')]);
    expect(main().getByRole('link', { name: 'jo e' })).toHaveAttribute('href', '#/consumers/jo%20e?tab=credentials');
    expect(main().getByRole('link', { name: t('editor.backTo', { kind: t('kind.consumers.singular'), name: 'jo e' }) })).toHaveAttribute('href', '#/consumers/jo%20e?tab=credentials');
    expect(screen.getByRole('navigation', { name: t('shell.breadcrumb') })).toContainElement(screen.getByRole('link', { name: t('kind.credentials.plural') }));
    expect(screen.getByRole('link', { name: t('kind.credentials.plural') })).toHaveAttribute('href', '#/consumers/jo%20e?tab=credentials');
  });

  it('opened locked, General and Plugins read as text: no form controls, and the key is nowhere', async () => {
    const { user } = await openCredential();
    for (const label of [t('cr.tab.general'), t('pl.tab')]) {
      await user.click(tab(label));
      const panel = await settled();
      expect(editableControls(panel), label).toEqual([]);
    }
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it('for consumer "jo e" and id "c 1", Save PUTs consumers/jo%20e/credentials/c%201 with every other field as loaded', async () => {
    const { user, admin } = await openCredential();
    await user.keyboard('e');
    await settled();
    const desc = main().getByRole('textbox', { name: t('cr.general.desc') });
    await user.clear(desc);
    await user.type(desc, 'deploys');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]).toEqual({ method: 'PUT', path: 'consumers/jo%20e/credentials/c%201', body: loadedWith(C1, { desc: 'deploys' }) });
    expect(JSON.stringify(writesOf(admin))).not.toContain('$ENC$');
  });
});

describe('the key of a key-auth credential', () => {
  const openCard = async (user: UserEvent) => {
    const card = await main().findByRole('group', { name: 'key-auth' });
    if (within(card).getByRole('button', { name: 'key-auth' }).getAttribute('aria-expanded') !== 'true') await user.click(within(card).getByRole('button', { name: 'key-auth' }));
    return card;
  };

  it('is masked locked and while editing until revealed; untouched, Save sends the stored key', async () => {
    const { user, admin } = await openCredential('#/consumers/jo%20e/credentials/c%201?tab=plugins');
    await settled();
    let card = await openCard(user);
    expect(document.body.innerHTML).not.toContain(KEY);
    await user.click(within(card).getByRole('button', { name: t('ui.secret.show') }));
    expect(within(card).getByText(KEY)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: t('ui.secret.hide') }));
    expect(document.body.innerHTML).not.toContain(KEY);

    await user.keyboard('e');
    card = await openCard(user);
    const key = within(card).getByLabelText(/^key\b(?!-)/);
    expect(key).toHaveAttribute('type', 'password');
    await user.click(within(card).getByRole('button', { name: t('ui.secret.show') }));
    expect(key).toHaveAttribute('type', 'text');
    expect(key).toHaveValue(KEY);

    await user.click(tab(t('cr.tab.general')));
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.name') }), '!');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual(loadedWith(C1, { name: 'first!' }));
  });

  it('a key revealed and changed: Save sends the new key; locked again, nothing of it shows, and the next Edit masks it', async () => {
    const { user, admin } = await openCredential('#/consumers/jo%20e/credentials/c%201?tab=plugins');
    await settled();
    await user.keyboard('e');
    const card = await openCard(user);
    const key = within(card).getByLabelText(/^key\b(?!-)/);
    await user.click(within(card).getByRole('button', { name: t('ui.secret.show') }));
    await user.clear(key);
    await user.type(key, 'rotated-key-2');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual(loadedWith(C1, { plugins: { 'key-auth': { key: 'rotated-key-2' } } }));
    await main().findByRole('button', { name: t('editor.edit') });
    expect(document.body.innerHTML).not.toContain('rotated-key-2');
    await user.keyboard('e');
    expect(within(main().getByRole('group', { name: 'key-auth' })).getByLabelText(/^key\b(?!-)/)).toHaveAttribute('type', 'password');
  });
});

describe('a conflict (someone changed the key meanwhile)', () => {
  it('the dialog shows neither key until revealed, flags the key as changed, and "Overwrite with mine" sends my real key', async () => {
    const { user, admin } = await openCredential();
    await user.keyboard('e');
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.desc') }), '!');
    admin.touch('credentials', 'c 1', { plugins: { 'key-auth': { key: 'their-new-key' } } }, 'jo e');
    await save(user);
    const dialog = await screen.findByRole('dialog', { name: t('editor.conflict.title', { kind: t('kind.credentials.singular'), name: 'first' }) });
    expect(writesOf(admin)).toEqual([]);
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(document.body.innerHTML).not.toContain('their-new-key');
    const inserted = [...dialog.querySelectorAll('ins .ed-diff__text')].map((el) => el.textContent?.trim());
    expect(inserted).toContain(`"key": "${MASK_CHANGED}"`);

    await user.click(within(dialog).getByRole('button', { name: t('pl.card.secrets.show') }));
    expect(dialog.textContent).toContain(KEY);
    expect(dialog.textContent).toContain('their-new-key');
    await user.click(within(dialog).getByRole('button', { name: t('pl.card.secrets.hide') }));
    expect(document.body.innerHTML).not.toContain('their-new-key');

    await user.click(within(dialog).getByRole('button', { name: t('editor.conflict.overwrite') }));
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]).toEqual({ method: 'PUT', path: 'consumers/jo%20e/credentials/c%201', body: loadedWith(C1, { desc: 'CI!' }) });
    expect(((writesOf(admin)[0]?.body?.plugins as Obj)['key-auth'] as Obj).key).toBe(KEY);
  });

  it('"Reload theirs" takes their real key: the next untouched save sends it', async () => {
    const { user, admin } = await openCredential();
    await user.keyboard('e');
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.desc') }), '!');
    admin.touch('credentials', 'c 1', { plugins: { 'key-auth': { key: 'their-new-key' } } }, 'jo e');
    await save(user);
    const dialog = await screen.findByRole('dialog', { name: t('editor.conflict.title', { kind: t('kind.credentials.singular'), name: 'first' }) });
    await user.click(within(dialog).getByRole('button', { name: t('editor.conflict.reload') }));
    await main().findByRole('button', { name: t('editor.edit') });
    await user.keyboard('e');
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.name') }), '2');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(((writesOf(admin)[0]?.body?.plugins as Obj)['key-auth'] as Obj).key).toBe('their-new-key');
  });
});

describe('a save from the Plugins tab sends every other field as loaded', () => {
  it('the key changed in the form: name, description, labels and the unknown key as loaded', async () => {
    const { user, admin } = await openCredential('#/consumers/jo%20e/credentials/c%201?tab=plugins');
    await settled();
    await user.keyboard('e');
    const card = await main().findByRole('group', { name: 'key-auth' });
    await user.click(within(card).getByRole('button', { name: 'key-auth' }));
    const key = within(card).getByLabelText(/^key\b(?!-)/);
    await user.clear(key);
    await user.type(key, 'new-key');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual(loadedWith(C1, { plugins: { 'key-auth': { key: 'new-key' } } }));
  });
});

describe('an auth plugin of a credential signs in whatever "off" says (consumer.lua plugin_consumer)', () => {
  const MY_AUTH = { schema: { type: 'object' }, type: 'auth', consumer_schema: { type: 'object' } };

  it.each(['key-auth', 'basic-auth', 'jwt-auth', 'hmac-auth', 'jwe-decrypt', 'ldap-auth', 'ldap-auth-advanced', 'wolf-rbac'])(
    '%s: no on/off switch, locked or editing (header and run options); the card says how to revoke it',
    async (plugin) => {
      const { user } = await openEditor('#/consumers/jo/credentials/c9?tab=plugins', {
        objects: { consumers: CONSUMERS },
        credentials: { jo: [{ id: 'c9', plugins: { [plugin]: {} } }] },
        replies: pluginReplies(),
      });
      await main().findByRole('heading', { level: 1, name: 'c9' });
      await settled();
      const card = await main().findByRole('group', { name: plugin });
      for (const step of ['locked', 'editing']) {
        if (step === 'editing') await user.keyboard('e');
        expect(within(card).queryByRole('switch'), step).toBeNull();
        expect(within(card).getByText(t('pl.card.signIn.always'))).toBeInTheDocument();
      }
      if (within(card).getByRole('button', { name: plugin }).getAttribute('aria-expanded') !== 'true') await user.click(within(card).getByRole('button', { name: plugin }));
      // The note names the field this plugin is looked up by, as what to change, and the one a request is then checked against.
      const field = SIGN_IN_FIELD[plugin] ?? '';
      const checked = { 'basic-auth': 'password', 'hmac-auth': 'secret_key', 'jwt-auth': 'secret' }[plugin];
      const note = plugin === 'jwe-decrypt' ? t('pl.card.signIn.noteDecrypt', { field }) : checked ? t('pl.card.signIn.noteChecked', { field, checked }) : t('pl.card.signIn.note', { field });
      expect(within(card).getAllByRole('note')[0]).toHaveTextContent(note);
      expect(signInNote(plugin, signInOf(plugin, {}))).toBe(note);
      await user.click(within(card).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) }));
      expect(within(card).queryByRole('switch')).toBeNull();
      // Run options are shown, editable, and say they change nothing here (a credential's plugin never runs).
      expect(within(card).getByText(t('pl.meta.signInCredential', { name: plugin }))).toBeInTheDocument();
      const priority = card.querySelector('input[id$="-meta-priority"]');
      expect(priority).not.toBeNull();
      expect(priority).not.toHaveAttribute('readonly');
      expect(priority).not.toBeDisabled();
    },
  );

  it.each([['on', {}], ['stored off', { _meta: { disable: true } }]])('multi-auth %s, which APISIX never looks up: the card says it does nothing here, without advice on revoking it', async (_state, meta) => {
    const { user } = await openEditor('#/consumers/jo/credentials/c9?tab=plugins', {
      objects: { consumers: CONSUMERS },
      credentials: { jo: [{ id: 'c9', plugins: { 'multi-auth': { auth_plugins: [{ 'key-auth': {} }, { 'basic-auth': {} }], ...meta } } }] },
      replies: pluginReplies(),
    });
    await main().findByRole('heading', { level: 1, name: 'c9' });
    await settled();
    const card = await main().findByRole('group', { name: 'multi-auth' });
    expect(within(card).getByText(t('pl.card.instance'))).toBeInTheDocument();
    for (const claim of ['always', 'offIgnored'] as const) expect(within(card).queryByText(t(`pl.card.signIn.${claim}`))).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'multi-auth' }));
    expect(within(card).getAllByRole('note')[0]).toHaveTextContent(t('pl.card.signIn.multiAuthNote', { name: 'multi-auth' }));
    await user.click(within(card).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) }));
    expect(within(card).getByText(t('pl.meta.multiAuth', { name: 'multi-auth' }))).toBeInTheDocument();
    expect(within(card).queryByRole('switch')).toBeNull();
  });

  it('a custom auth plugin too: a credential is only looked up, so its run options offer no disable', async () => {
    const { user } = await openEditor('#/consumers/jo/credentials/c9?tab=plugins', {
      objects: { consumers: CONSUMERS },
      credentials: { jo: [{ id: 'c9', plugins: { 'my-auth': { token: 't' } } }] },
      replies: { ...pluginReplies(), plugins: () => json(200, { ...pluginFixture().http, 'my-auth': MY_AUTH }) },
    });
    await main().findByRole('heading', { level: 1, name: 'c9' });
    await settled();
    await user.keyboard('e');
    const card = await main().findByRole('group', { name: 'my-auth' });
    await user.click(within(card).getByRole('button', { name: 'my-auth' }));
    await user.click(within(card).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) }));
    expect(within(card).getByText(t('pl.card.signIn.always'))).toBeInTheDocument();
    expect(within(card).getByText(t('pl.meta.signInCredential', { name: 'my-auth' }))).toBeInTheDocument();
    expect(within(card).queryByRole('switch')).toBeNull();
  });

  it('jwt-auth with RS256, stored: the note names its key as what to change, not a secret it does not use', async () => {
    const RS: Obj = { id: 'c5', plugins: { 'jwt-auth': { key: 'jo-rs', algorithm: 'RS256', public_key: 'PUBLIC' } } };
    const { user } = await openEditor('#/consumers/jo/credentials/c5?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [RS] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'c5' });
    await settled();
    const card = await main().findByRole('group', { name: 'jwt-auth' });
    await user.click(within(card).getByRole('button', { name: 'jwt-auth' }));
    const note = within(card).getAllByRole('note')[0];
    expect(note).toHaveTextContent(t('pl.card.signIn.noteChecked', { field: 'key', checked: 'public_key' }));
    expect(note?.textContent).not.toMatch(/\bsecret\b/);
  });

  it("a plugin this APISIX doesn't know: not used (plugin_consumer skips it), no switch; before the list loads, nothing definite", async () => {
    const GONE: Obj = { id: 'c6', plugins: { 'gone-auth': { token: 'T', _meta: { disable: true } } } };
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const replies = { ...pluginReplies(), plugins: async () => {
      await held;
      return json(200, pluginFixture().http);
    } };
    const { user } = await openEditor('#/consumers/jo/credentials/c6?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [GONE] }, replies });
    await main().findByRole('heading', { level: 1, name: 'c6' });
    const card = await main().findByRole('group', { name: 'gone-auth' });
    expect(within(card).queryByRole('switch')).toBeNull();
    expect(card.querySelector('.pl-card__signin')).toBeNull();
    release();
    expect(await within(card).findByText(t('pl.card.signIn.unused'))).toBeInTheDocument();
    await user.keyboard('e');
    expect(within(card).queryByRole('switch')).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'gone-auth' }));
    expect(within(card).getByText(t('pl.card.signIn.unusedNote', { name: 'gone-auth' }))).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/Always on|signs in|Off ignored/);
  });

  it('stored off without the field it matches by, it signs nobody in (create_consume_cache skips it): never "still signs in"; the unchecked note fits a card with no switch', async () => {
    const BARE: Obj = { id: 'c3', plugins: { 'key-auth': { _meta: { disable: true } } } };
    const { user } = await openEditor('#/consumers/jo/credentials/c3?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [BARE] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'c3' });
    await settled();
    const card = await main().findByRole('group', { name: 'key-auth' });
    expect(within(card).getByText(t('pl.card.signIn.signsNobodyIn'))).toBeInTheDocument();
    expect(within(card).queryByText(t('pl.card.signIn.stillSignsIn'))).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'key-auth' }));
    const notes = within(card).getAllByRole('note').map((n) => n.textContent);
    expect(notes).toContain(t('pl.card.signIn.incompleteNote', { missing: 'key' }));
    expect(notes).toContain(t('pl.card.uncheckedSignIn', { first: 'key: Required' }));
    expect(card.textContent).not.toContain(t('pl.card.unchecked', { first: 'key: Required' }));
  });

  it('jwe-decrypt that is on with a secret of the wrong length, which APISIX stores: says it decrypts nothing, never "always on", and Save takes it', async () => {
    const SHORT: Obj = { id: 'c7', name: 'short', plugins: { 'jwe-decrypt': { key: 'jo-jwe', secret: 'short' } } };
    const { user, admin } = await openEditor('#/consumers/jo/credentials/c7?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [SHORT] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'short' });
    await settled();
    const card = await main().findByRole('group', { name: 'jwe-decrypt' });
    expect(within(card).getByText(t('pl.card.signIn.decryptsNothing'))).toBeInTheDocument();
    expect(within(card).queryByText(t('pl.card.signIn.always'))).toBeNull();
    await user.click(within(card).getByRole('button', { name: 'jwe-decrypt' }));
    expect(within(card).getAllByRole('note').map((n) => n.textContent)).toEqual([t('pl.card.signIn.unusable.notKeyLength')]);

    await user.keyboard('e');
    await user.click(tab(t('cr.tab.general')));
    await user.type(main().getByRole('textbox', { name: t('cr.general.desc') }), 'x');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual(loadedWith(SHORT, { desc: 'x' }));
  });

  it('a basic-auth password typed with a space: the card says at once that it signs nobody in, and Save takes it, as APISIX does', async () => {
    const BASIC: Obj = { id: 'c8', name: 'basic', plugins: { 'basic-auth': { username: 'jo', password: 'correct' } } };
    const { user, admin } = await openEditor('#/consumers/jo/credentials/c8?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [BASIC] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'basic' });
    await settled();
    const card = await main().findByRole('group', { name: 'basic-auth' });
    await user.click(within(card).getByRole('button', { name: 'basic-auth' }));
    expect(within(card).getByText(t('pl.card.signIn.always'))).toBeInTheDocument();
    await user.keyboard('e');
    await user.type(within(card).getByLabelText(/^password/i), ' horse');
    expect(within(card).getByText(t('pl.card.signIn.signsNobodyIn'))).toBeInTheDocument();
    expect(within(card).getAllByRole('note').map((n) => n.textContent)).toContain(t('pl.card.signIn.unusable.whiteSpace', { field: 'password' }));
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual(loadedWith(BASIC, { plugins: { 'basic-auth': { username: 'jo', password: 'correct horse' } } }));
  });

  it('a custom auth plugin stored off: "off ignored", and nothing said about whom it signs in', async () => {
    const CUSTOM: Obj = { id: 'c4', plugins: { 'my-auth': { token: 't', _meta: { disable: true } } } };
    const replies = { ...pluginReplies(), plugins: () => json(200, { ...pluginFixture().http, 'my-auth': MY_AUTH }) };
    const { user } = await openEditor('#/consumers/jo/credentials/c4?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [CUSTOM] }, replies });
    await main().findByRole('heading', { level: 1, name: 'c4' });
    await settled();
    const card = await main().findByRole('group', { name: 'my-auth' });
    expect(within(card).getByText(t('pl.card.signIn.offIgnored'))).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'my-auth' }));
    expect(within(card).getAllByRole('note')[0]).toHaveTextContent(t('pl.card.signIn.offIgnoredNote'));
    expect(card.textContent).not.toContain(t('pl.card.signIn.stillSignsIn'));
  });

  it('stored with _meta.disable: true, it reads "still signs in" (never "off"), says why, and a save keeps _meta as loaded', async () => {
    const OFF: Obj = { id: 'c2', name: 'revoked?', plugins: { 'key-auth': { key: 'k2', _meta: { disable: true } } } };
    const { user, admin } = await openEditor('#/consumers/jo/credentials/c2?tab=plugins', { objects: { consumers: CONSUMERS }, credentials: { jo: [OFF] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'revoked?' });
    await settled();
    const card = await main().findByRole('group', { name: 'key-auth' });
    expect(within(card).getByText(t('pl.card.signIn.stillSignsIn'))).toHaveClass('pl-card__signin--on-anyway');
    expect(card.textContent).not.toMatch(/\boff\b|\bOff\b/);
    await user.click(within(card).getByRole('button', { name: 'key-auth' }));
    expect(within(card).getByRole('note')).toHaveTextContent(t('pl.card.signIn.offNote', { field: 'key' }));
    await user.keyboard('e');
    await user.click(main().getByRole('tab', { name: new RegExp(`^${t('cr.tab.general')}`) }));
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.desc') }), 'x');
    await save(user);
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toEqual({ ...OFF, desc: 'x' });
  });
});

describe('one auth plugin', () => {
  it('with one set, Add is replaced by a note; the picker offered only auth plugins before', async () => {
    const { user } = await openCredential('#/consumers/jo%20e/credentials/c%201?tab=plugins');
    await settled();
    await user.keyboard('e');
    expect(main().queryByRole('button', { name: t('pl.add') })).not.toBeInTheDocument();
    expect(main().getByText(t('pl.credentialOne'))).toBeInTheDocument();
  });

  it('with none, a note says nobody can sign in with it (APISIX stores it, so Save is not refused)', async () => {
    const { user, admin } = await openEditor(`#${newPathFor('credentials', { consumer: 'jo' })}?tab=plugins`, { objects: { consumers: CONSUMERS }, credentials: {}, replies: pluginReplies() });
    await settled();
    expect(main().getByText(t('pl.credentialNone'))).toBeInTheDocument();
    await user.type(main().getByRole('textbox', { name: /^ID/ }), 'c2');
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(writesOf(admin)).toEqual([{ method: 'PUT', path: 'consumers/jo/credentials/c2', body: {} }]));
  });

  it('two (pasted in JSON): Save is refused and the Plugins tab is badged', async () => {
    const { user, admin } = await openCredential('#/consumers/jo%20e/credentials/c%201?tab=json');
    await user.keyboard('e');
    const box = await jsonEditor(t('kind.credentials.singular'));
    await user.click(box);
    await user.keyboard('{Control>}a{/Control}');
    await user.paste(JSON.stringify({ ...loadedWith(C1, {}), plugins: { 'key-auth': { key: KEY }, 'basic-auth': { username: 'u', password: 'p' } } }));
    await save(user);
    expect(writesOf(admin)).toEqual([]);
    await waitFor(() => expect(tab(t('pl.tab'))).toHaveAccessibleName(`${t('pl.tab')} ${t('ui.tabs.errors', { count: 1 })}`));
  });
});

describe('Duplicate', () => {
  it('a copy of a credential takes its name and labels, not its key', async () => {
    const { user, admin } = await openEditor(`#${newPathFor('credentials', { consumer: 'jo e' })}?from=c%201&tab=plugins`, { objects: { consumers: CONSUMERS }, credentials: { 'jo e': [C1] }, replies: pluginReplies() });
    await main().findByRole('button', { name: t('editor.create') });
    await settled();
    expect(document.body.innerHTML).not.toContain(KEY);
    const notice = main().getByRole('note', { name: t('editor.copyNotice.title') });
    expect(notice).toHaveTextContent(t('editor.copyNotice.secrets', { list: [t('editor.copyNotice.secretItem', { plugin: 'key-auth', fields: 'key' })].join(', ') }));
    await user.type(main().getByRole('textbox', { name: /^ID/ }), 'c2');
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    expect(writesOf(admin)).toEqual([]);
  });
});

describe('creating a credential', () => {
  it('asks for an ID; key-auth from the picker, its key typed: Create PUTs under the consumer, then opens it', async () => {
    const { user, admin } = await openEditor(`#${newPathFor('credentials', { consumer: 'jo' })}`, { objects: { consumers: CONSUMERS }, credentials: {}, replies: pluginReplies() });
    await settled();
    await user.type(main().getByRole('textbox', { name: /^ID/ }), 'ci-key');
    await user.type(main().getByRole('textbox', { name: t('cr.general.name') }), 'CI');
    await user.click(tab(t('pl.tab')));
    await settled();
    await user.click(main().getByRole('button', { name: t('pl.add') }));
    const picker = await screen.findByRole('dialog', { name: t('pl.picker.title') });
    const offered = within(picker).getAllByRole('option').map((o) => o.getAttribute('data-plugin'));
    expect(offered).toContain('key-auth');
    expect(offered).not.toContain('limit-count');
    await user.click(within(picker).getByRole('option', { name: /^key-auth\b/ }));
    const card = await main().findByRole('group', { name: 'key-auth' });
    await user.type(within(card).getByLabelText(/^key\b(?!-)/), 'ci-secret');
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(writesOf(admin)).toEqual([{ method: 'PUT', path: 'consumers/jo/credentials/ci-key', body: { name: 'CI', plugins: { 'key-auth': { key: 'ci-secret' } } } }]));
    await waitFor(() => expect(window.location.hash).toBe('#/consumers/jo/credentials/ci-key'));
  });
});

describe("the consumer's Credentials tab follows the credential's saves", () => {
  it('Edit from the tab, rename, Save, back to the consumer: the list shows the new name (its query was invalidated)', async () => {
    const { user } = await openEditor('#/consumers/jo%20e?tab=credentials', { objects: { consumers: CONSUMERS }, credentials: { 'jo e': [C1] }, replies: pluginReplies() });
    const region = await main().findByRole('region', { name: t('kind.credentials.plural') });
    await user.click(await within(region).findByRole('button', { name: t('table.actionsFor', { name: 'first' }) }));
    await user.click(await screen.findByRole('menuitem', { name: t('action.edit') }));
    await main().findByRole('heading', { level: 1, name: 'first' });
    await user.keyboard('e');
    await settled();
    await user.type(main().getByRole('textbox', { name: t('cr.general.name') }), '-renamed');
    await save(user);
    await main().findByRole('heading', { level: 1, name: 'first-renamed' });
    await main().findByRole('button', { name: t('editor.edit') });
    await user.click(main().getByRole('link', { name: 'jo e' }));
    const back = await main().findByRole('region', { name: t('kind.credentials.plural') });
    expect(await within(back).findByRole('link', { name: 'first-renamed' })).toBeInTheDocument();
  });
});
