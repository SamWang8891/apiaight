import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { t } from './i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from './test/app';
import { html502, json } from './test/fakeAdmin';

afterEach(resetApp);

const nav = async () => within(await screen.findByRole('navigation', { name: t('shell.nav') }));

describe('App', () => {
  it('renders the UI kit gallery at #/__kit, every component in every state', async () => {
    renderApp({ hash: '#/__kit' });
    expect(await screen.findByRole('heading', { name: /UI kit/ })).toBeInTheDocument();
    expect(await screen.findByRole('textbox', { name: 'limit-count config' })).toBeInTheDocument();
  });

  it('renders the schema form playground at #/__schema, from the plugin in the URL', async () => {
    renderApp({ hash: '#/__schema?plugin=limit-count' });
    expect(await screen.findByRole('heading', { name: /schema form/ })).toBeInTheDocument();
    expect(await screen.findByRole('textbox', { name: 'count (required)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^Fallbacks: \d+ of \d+ top-level properties/ })).toBeInTheDocument();
  });

  it('shows a splash, not the Connect page, while config.json loads', async () => {
    let answer!: (r: Response) => void;
    const pending = new Promise<Response>((resolve) => (answer = resolve));
    vi.stubGlobal('fetch', vi.fn(() => pending));
    window.history.replaceState(null, '', '/#/connect');
    render(<App />);
    expect(screen.getByRole('status', { name: t('app.loading') })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('connect.title') })).toBeNull();
    answer(new Response('Not Found', { status: 404 }));
    expect(await screen.findByRole('heading', { level: 1, name: t('connect.title') })).toBeInTheDocument();
  });

  it('opens the shell for a saved connection, with the sidebar counts', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const { admin } = renderApp({ hash: '#/routes', key: DEV_CONN.key });
    const sidebar = await nav();
    await waitFor(() => expect(sidebar.getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
    expect(admin.requests.filter((r) => r.url.pathname.includes('/apisix/admin/')).every((r) => r.key === DEV_CONN.key)).toBe(true);
    expect(await screen.findByText('3.20.0')).toBeInTheDocument();
  });

  it('a file dropped where nothing takes it is refused, not left to the browser to open (Task 16b, item 128)', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes' });
    const link = (await nav()).getByRole('link', { name: new RegExp(`^${t('kind.routes.plural')}`) });
    const over = createEvent.dragOver(link, { dataTransfer: { types: ['Files'], dropEffect: 'copy' } });
    fireEvent(link, over);
    expect(over.defaultPrevented).toBe(true);
    const drop = createEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [] } });
    fireEvent(document.body, drop);
    expect(drop.defaultPrevented).toBe(true);
  });

  it('a file dragged over the JSON tab’s editor is refused like anywhere outside a drop zone, locked or editing: nothing changes and the page stays (fix round 1, F1)', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    const { admin } = renderApp({ hash: '#/routes/r1?tab=json', counts: {}, objects: { routes: [{ id: 'r1', name: 'shop', uri: '/a', upstream_id: 'u1' }] } });
    const main = within(await screen.findByRole('main'));
    await main.findByRole('heading', { level: 1, name: 'shop' });
    const editor = await main.findByRole('textbox', { name: t('editor.json.label', { kind: t('kind.routes.singular') }) });
    const file = new File(['{"desc": "dropped"}'], 'route.json', { type: 'application/json' });
    const dragAndDrop = () => {
      const over = createEvent.dragOver(editor, { dataTransfer: { types: ['Files'], dropEffect: 'copy' } });
      fireEvent(editor, over);
      const drop = createEvent.drop(editor, { dataTransfer: { types: ['Files'], files: [file], getData: () => '' } });
      fireEvent(editor, drop);
      return { overPrevented: over.defaultPrevented, effect: (over as unknown as { dataTransfer: { dropEffect: string } }).dataTransfer.dropEffect, dropPrevented: drop.defaultPrevented };
    };
    // Code editors take no files (Task 15 F4): the pointer says nothing will happen, and nothing does.
    expect(dragAndDrop()).toEqual({ overPrevented: true, effect: 'none', dropPrevented: true });
    expect(editor.textContent).not.toContain('dropped');
    await user.keyboard('e');
    expect(dragAndDrop()).toEqual({ overPrevented: true, effect: 'none', dropPrevented: true });
    expect(editor.textContent).not.toContain('dropped');
    // Text dragged over it is the editor's, untouched by the guard.
    const text = createEvent.dragOver(editor, { dataTransfer: { types: ['text/plain'], dropEffect: 'copy' } });
    fireEvent(editor, text);
    expect(text.defaultPrevented).toBe(false);
    expect(admin.requests.filter((r) => r.method !== 'GET')).toEqual([]);
  });

});

describe('config.json could not be read', () => {
  const alert = () => screen.findByRole('alert');

  it.each([
    ['HTTP 502', () => html502()],
    ['Failed to fetch', () => 'network' as const],
  ])("%s: Connect says so before an address or a key is entered, since apiaight's server may be behind it", async (reason, config) => {
    renderApp({ hash: '#/upstreams', config });
    expect(await alert()).toHaveTextContent(t('connect.configError'));
    expect(await alert()).toHaveTextContent(reason);
    expect(within(await alert()).getByRole('button', { name: t('error.reload') })).toBeInTheDocument();
    // Some static hosts answer 5xx for a file they lack: the form works as ever.
    expect(screen.getByLabelText(t('connect.url'))).toBeInTheDocument();
    expect(window.location.hash).toBe('#/connect');
  });

  it('the reload then opens the page that was asked for', async () => {
    renderApp({ hash: '#/connect', state: { to: '/upstreams' }, config: { adminBase: '/apisix/admin', keyRequired: false } });
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
  });

  it('a saved connection opens all the same', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes', config: () => html502() });
    expect(await screen.findByRole('heading', { level: 1, name: new RegExp(`^${t('kind.routes.plural')}`) })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a 404 is a static host without one: nothing to say', async () => {
    renderApp({ hash: '#/connect' });
    expect(await screen.findByLabelText(t('connect.url'))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('server-managed (config.json)', () => {
  it('{adminBase, keyRequired: false} skips the Connect page and talks to the page origin without a key', async () => {
    const { admin } = renderApp({ config: { adminBase: '/apisix/admin', keyRequired: false } });
    const sidebar = await nav();
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    await waitFor(() => expect(sidebar.getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
    const adminCalls = admin.requests.filter((r) => r.url.pathname.includes('/apisix/admin/'));
    expect(adminCalls.length).toBeGreaterThan(0);
    for (const r of adminCalls) {
      expect(r.url.origin).toBe(location.origin);
      expect(r.key).toBeNull();
    }
    expect(screen.queryByRole('heading', { name: t('connect.title') })).toBeNull();
  });

  it('#/connect without a reason goes back to the routes', async () => {
    renderApp({ hash: '#/connect', config: { adminBase: '/apisix/admin', keyRequired: false } });
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
  });

  it("a rejected server-side key is a full-page error, not a form", async () => {
    renderApp({ hash: '#/routes', config: { adminBase: '/apisix/admin', keyRequired: false }, key: 'server-side-key' });
    expect(await screen.findByRole('heading', { level: 1, name: t('connect.serverKeyRejected.title') })).toBeInTheDocument();
    expect(screen.getByText(/APISIX_ADMIN_KEY/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(window.location.hash).toBe('#/connect');
  });

  it('once the key is corrected, Try again opens the page the user was on', async () => {
    const user = userEvent.setup();
    const wrong = () => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' });
    let corrected = false;
    renderApp({ hash: '#/upstreams?q=pool', config: { adminBase: '/apisix/admin', keyRequired: false }, replies: { upstreams: () => (corrected ? undefined : wrong()) } });
    const retry = await screen.findByRole('button', { name: t('connect.retry') });
    corrected = true;
    await user.click(retry);
    expect(await screen.findByRole('heading', { level: 1, name: new RegExp(`^${t('kind.upstreams.plural')}`) })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/upstreams?q=pool');
  });

  it('and so does a reload: the reason it finds may be out of date', async () => {
    const state = { reason: 'failed to check token: wrong apikey', connId: 'server', to: '/upstreams' };
    renderApp({ hash: '#/connect', state, config: { adminBase: '/apisix/admin', keyRequired: false } });
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
    expect(screen.queryByRole('heading', { name: t('connect.serverKeyRejected.title') })).toBeNull();
  });

  it('a reload with the key still wrong comes back to it', async () => {
    const state = { reason: 'failed to check token: wrong apikey', connId: 'server', to: '/upstreams' };
    renderApp({ hash: '#/connect', state, config: { adminBase: '/apisix/admin', keyRequired: false }, key: 'server-side-key' });
    expect(await screen.findByRole('heading', { level: 1, name: t('connect.serverKeyRejected.title') })).toBeInTheDocument();
  });
});

describe('errors', () => {
  it('a query failing with an auth error redirects to Connect, showing the reason', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/upstreams', key: 'the-real-key' });
    await waitFor(() => expect(window.location.hash).toBe('#/connect'));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent(t('connect.reason.auth'));
    expect(banner).toHaveTextContent('failed to check token: wrong apikey');
    // Connect offers to fix the key of the connection that failed.
    expect(screen.getByText(DEV_CONN.baseUrl)).toBeInTheDocument();
    expect(screen.getByLabelText(t('connect.key'), { exact: false })).toBeInTheDocument();
  });

  // Task 16b item 4: the redirect replaces the failing page, so Back does not lead into it again.
  it('the auth redirect to Connect replaces the failing page in the history', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/upstreams', key: 'the-real-key' });
    const before = window.history.length;
    await waitFor(() => expect(window.location.hash).toBe('#/connect'));
    await screen.findByRole('alert');
    expect(window.history.length).toBe(before);
  });

  it('a key refused for a connection that was left meanwhile is no reason to leave the one in use', async () => {
    const prod = { id: 'prod', name: 'prod', baseUrl: 'http://prod.test:9180', key: 'prod-key' };
    saveConnections([DEV_CONN, prod], DEV_CONN.id);
    let answer = () => {};
    const out = new Promise<void>((done) => (answer = done));
    const user = userEvent.setup();
    renderApp({
      hash: '#/routes',
      replies: { routes: (req) => (req.url.origin === DEV_CONN.baseUrl ? out.then(() => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' })) : undefined) },
    });
    await user.click(await screen.findByRole('button', { name: /^Connection: dev/ }));
    await user.click(await screen.findByRole('menuitem', { name: /^prod/ }));
    await screen.findByRole('button', { name: /^Connection: prod/ });
    answer();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(window.location.hash).toBe('#/routes');
    expect(screen.getByRole('button', { name: /^Connection: prod/ })).toBeInTheDocument();
  });

  it('an HTML 502 on one list keeps the shell and marks that sidebar entry', async () => {
    const unhandled = vi.fn();
    window.addEventListener('unhandledrejection', unhandled);
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes', replies: { upstreams: html502 } });
    const sidebar = await nav();
    const upstreams = sidebar.getByRole('link', { name: /^Upstreams/ });
    await waitFor(() => expect(upstreams.querySelector('.shell-nav__count--error')).not.toBeNull());
    await waitFor(() => expect(sidebar.getByRole('link', { name: `${t('kind.routes.plural')} 10` })).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 1, name: t('kind.routes.plural') })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/routes');
    window.removeEventListener('unhandledrejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('a 500 from the Admin API is not a reason to leave', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes', replies: { routes: () => json(500, { error_msg: 'etcd down' }) } });
    const sidebar = await nav();
    await waitFor(() => expect(sidebar.getByRole('link', { name: /^Routes/ }).querySelector('.shell-nav__count--error')).not.toBeNull());
    expect(window.location.hash).toBe('#/routes');
  });
});
