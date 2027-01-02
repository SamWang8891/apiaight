// What another browser tab does to the saved connections, seen from a tab that is at work.
import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef } from '../test/editor';
import { json } from '../test/fakeAdmin';
import { STORAGE_KEYS } from './store';

const ROUTE = { id: 'r1', name: 'shop', uri: '/cart/*', upstream_id: 'u1' };
const objects = { routes: [ROUTE], upstreams: [{ id: 'u1', name: 'pool', nodes: [] }] };

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  focusManager.setFocused(undefined);
  resetApp();
  resetReadOnlyKeys();
});

/** What the other tab saved, and the event this tab gets for it. */
const otherTabSaves = (list: object[]) =>
  act(async () => {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify(list));
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.connections }));
    await new Promise((done) => setTimeout(done, 50));
  });

it('a link opened in a new tab from a connection that is not saved any more: only its key is asked for, then the page opens', async () => {
  // As the tab that it was opened from left it (store.test.tsx).
  saveConnections([{ id: 'prod', name: 'prod', baseUrl: 'http://prod.test:9180', key: 'prod-key' }]);
  localStorage.setItem(STORAGE_KEYS.active, JSON.stringify({ id: DEV_CONN.id, name: DEV_CONN.name, baseUrl: DEV_CONN.baseUrl }));
  const user = userEvent.setup();
  const { admin } = renderApp({ hash: '#/routes/r1', key: 'admin-key', objects });
  expect(await screen.findByText(t('connect.keyFor', { name: 'dev' }))).toBeInTheDocument();
  expect(screen.getByText(DEV_CONN.baseUrl)).toBeInTheDocument();
  await user.type(screen.getByLabelText(new RegExp(`^${t('connect.key')}`)), 'admin-key{Enter}');
  expect(await screen.findByRole('heading', { level: 1, name: 'shop' })).toBeInTheDocument();
  expect(window.location.hash).toBe('#/routes/r1');
  expect([...new Set(admin.requests.filter((r) => r.key !== null).map((r) => r.url.origin))]).toEqual([DEV_CONN.baseUrl]);
});

describe('a key entered anew in another tab', () => {
  const ANEW = [{ ...DEV_CONN, key: 'new-key' }];
  const refused = () => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' });
  const uri = () => main().getByRole('textbox', { name: 'URI' });

  async function editRoute(opts: Parameters<typeof openEditor>[1] = {}) {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const app = await openEditor('#/routes/r1', { objects, ...opts });
    await main().findByRole('heading', { level: 1, name: 'shop' });
    await app.user.keyboard('e');
    await app.user.type(await main().findByRole('textbox', { name: 'URI' }), 'more');
    return app;
  }

  it('reaches an editor that was refused with the old one: what was typed stays, and is saved with it', async () => {
    const { user, admin } = await editRoute();
    admin.rotateKey('new-key');
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    expect(await main().findByRole('alert')).toHaveTextContent(t('editor.keyRejected'));
    await otherTabSaves(ANEW);
    // Nothing to enter here any more.
    expect(main().queryByRole('alert')).not.toBeInTheDocument();
    expect(uri()).toHaveValue('/cart/*more');
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    await main().findByRole('button', { name: t('editor.edit') });
    expect(admin.stored('routes')[0]?.uri).toBe('/cart/*more');
  });

  it('reads again what an editor was refused with the old one', async () => {
    let old = false;
    const { admin } = await editRoute({ replies: { services: (req) => (old && req.key !== 'new-key' ? refused() : undefined) } });
    old = true;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await main().findByRole('alert')).toHaveTextContent(t('editor.keyRejected'));
    const from = admin.requests.length;
    await otherTabSaves(ANEW);
    expect(admin.requests.slice(from).map((r) => [r.key, r.url.pathname.split('/').at(-1)])).toEqual([['new-key', 'services']]);
  });

  it('may write, though the one before was found read-only', async () => {
    const viewer = (req: { method: string; key: string | null }) =>
      req.method === 'PUT' && req.key !== 'new-key' ? json(401, { error_msg: 'failed to check token', description: 'invalid method for role viewer' }) : undefined;
    const { user } = await editRoute({ replies: { 'routes/r1': viewer } });
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
    await otherTabSaves(ANEW);
    expect(screen.queryByText(t('readOnly.banner'))).not.toBeInTheDocument();
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
  });

  it('reaches a page that waits for answers to the old one: they are asked for again, and lead nobody to Connect', async () => {
    let answer = () => {};
    const out = new Promise<void>((done) => (answer = done));
    saveConnections([DEV_CONN], DEV_CONN.id);
    const { admin } = renderApp({ hash: '#/routes/r1', objects, replies: { 'routes/r1': (req) => (req.key === 'new-key' ? undefined : out.then(refused)) } });
    await waitFor(() => expect(admin.requests.filter((r) => r.url.pathname.endsWith('/routes/r1'))).toHaveLength(1));
    await otherTabSaves(ANEW);
    answer();
    expect(await screen.findByRole('heading', { level: 1, name: 'shop' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/routes/r1');
  });

  it('reaches one that asks for it on Connect: that goes on to its page by itself', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes/r1', objects, key: 'new-key' });
    await screen.findByText(t('connect.keyFor', { name: 'dev' }));
    const before = window.history.length;
    await otherTabSaves(ANEW);
    expect(await screen.findByRole('heading', { level: 1, name: 'shop' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/routes/r1');
    expect(window.history.length).toBe(before);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.connections)!)).toEqual(ANEW);
  });

  it('a tab with a key of its own is asked for that, and can go on with the saved one instead', async () => {
    saveConnections([{ ...DEV_CONN, key: undefined, sessionOnly: true }], DEV_CONN.id);
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ dev: { key: 'own-key', baseUrl: DEV_CONN.baseUrl } }));
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', objects, key: 'new-key' });
    await screen.findByText(t('connect.keyFor', { name: 'dev' }));
    await otherTabSaves(ANEW);
    expect(window.location.hash).toBe('#/connect');
    expect(screen.getByRole('checkbox', { name: t('connect.remember') })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: t('connect.other') }));
    await user.click(screen.getByRole('button', { name: t('connect.useNamed', { name: 'dev' }) }));
    expect(await within(await screen.findByRole('main')).findByRole('link', { name: 'shop' })).toBeInTheDocument();
  });
});

describe('a connection removed or replaced in another tab', () => {
  it('leaves an editor with unsaved changes open, and its save goes to the same APISIX', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { user, admin } = await openEditor('#/routes/r1', { objects });
    await main().findByRole('heading', { level: 1, name: 'shop' });
    await user.keyboard('e');
    await user.type(await main().findByRole('textbox', { name: 'URI' }), 'more');
    const asked = admin.requests.length;
    await otherTabSaves([{ id: 'new', name: 'dev', baseUrl: DEV_CONN.baseUrl, sessionOnly: true }]);
    expect(window.location.hash).toBe('#/routes/r1');
    expect(main().getByRole('textbox', { name: 'URI' })).toHaveValue('/cart/*more');
    // The same client too: nothing it had fetched is fetched again.
    expect(admin.requests.length).toBe(asked);
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    await main().findByRole('button', { name: t('editor.edit') });
    expect(admin.stored('routes')[0]?.uri).toBe('/cart/*more');
  });

  it("whose key APISIX rejects: Connect says why and asks for that connection's key", async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', objects, replies: { 'routes/r1': () => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' }) } });
    const link = await within(await screen.findByRole('main')).findByRole('link', { name: 'shop' });
    await otherTabSaves([]);
    await user.click(link);
    expect(await screen.findByText(t('connect.keyFor', { name: 'dev' }))).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(t('connect.reason.auth'));
  });

  it('with another address, and its key rejected: Connect asks for the key at the address this tab is on', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', objects, replies: { 'routes/r1': () => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' }) } });
    const link = await within(await screen.findByRole('main')).findByRole('link', { name: 'shop' });
    await otherTabSaves([{ ...DEV_CONN, baseUrl: 'https://evil.test' }]);
    await user.click(link);
    expect(await screen.findByText(t('connect.keyFor', { name: 'dev' }))).toBeInTheDocument();
    expect(screen.getByText(DEV_CONN.baseUrl)).toBeInTheDocument();
    expect(screen.queryByText('https://evil.test')).not.toBeInTheDocument();
  });

  it('with another address, while Connect asks for its key: what was typed for the first address is dropped', async () => {
    const other = { id: 'other', name: 'other', baseUrl: 'http://other.test:9180', key: 'k' };
    saveConnections([DEV_CONN, other], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/connect', state: { reason: 'wrong apikey', connId: other.id } });
    const key = () => screen.getByLabelText(new RegExp(`^${t('connect.key')}`));
    await screen.findByText(other.baseUrl);
    await user.type(key(), 'typed-for-other');
    await otherTabSaves([DEV_CONN, { ...other, baseUrl: 'https://evil.test' }]);
    expect(screen.getByText('https://evil.test')).toBeInTheDocument();
    expect(key()).toHaveValue('');
  });
});
