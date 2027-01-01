// What another browser tab does to the saved connections, seen from a tab that is at work.
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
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
});
