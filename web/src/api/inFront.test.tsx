// Answers made in front of the Admin API, not by it: nginx's page for an address that allow_admin does
// not list, a proxy's or a WAF's. They say nothing about the key, its role, or whether an object is
// stored (api/errors.ts), so no place may explain them as APISIX's.
import { act, screen, waitFor, within } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { newPathFor } from '../router/paths';
import { renderApp, resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef, writesOf } from '../test/editor';
import { errorPage, json, type FakeRequest } from '../test/fakeAdmin';
import { resetReadOnlyKeys } from './write';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  focusManager.setFocused(undefined);
  resetApp();
  resetReadOnlyKeys();
});

const ROUTE = { id: 'r1', name: 'shop', uri: '/cart/*', upstream_id: 'u1' };
const objects = { routes: [ROUTE], upstreams: [{ id: 'u1', name: 'pool', nodes: [] }] };
const button = (name: string) => main().getByRole('button', { name });

describe('an address that allow_admin does not list', () => {
  const replies = { routes: () => errorPage(403) };

  it('Docker, the key on the server: the page stays and names allow_admin, not the key', async () => {
    renderApp({ hash: '#/routes', config: { adminBase: '/apisix/admin', keyRequired: false }, replies });
    const alert = within(await screen.findByRole('main')).findByRole('alert');
    expect(await alert).toHaveTextContent(`HTTP 403. ${t('api.blocked')}`);
    expect(window.location.hash).toBe('#/routes');
    expect(screen.queryByRole('heading', { name: t('connect.serverKeyRejected.title') })).toBeNull();
  });

  it('Docker, the key in the browser: Connect names allow_admin and the container, not the key', async () => {
    const user = userEvent.setup();
    renderApp({ hash: '#/connect', config: { adminBase: '/apisix/admin', keyRequired: true }, replies });
    await user.type(await screen.findByLabelText(t('connect.key'), { exact: false }), 'a-good-key');
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('connect.blocked'));
    expect(alert).toHaveTextContent('allow_admin');
    expect(alert).toHaveTextContent('container');
    expect(alert).not.toHaveTextContent(t('connect.badKey'));
  });
});

describe('a save', () => {
  async function editedRoute(refusePut: (n: number) => Response | undefined) {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    let puts = 0;
    const app = await openEditor('#/routes/r1', { objects, replies: { 'routes/r1': (req) => (req.method === 'PUT' ? refusePut(++puts) : undefined) } });
    await main().findByRole('heading', { level: 1, name: 'shop' });
    await app.user.keyboard('e');
    await app.user.type(await main().findByRole('textbox', { name: 'URI' }), 'more');
    await app.user.click(button(t('editor.save')));
    return app;
  }

  it('a WAF refused can be sent again: the key is not called read-only', async () => {
    const { user, admin } = await editedRoute((n) => (n === 1 ? errorPage(403) : undefined));
    expect(await main().findByRole('alert')).toHaveTextContent(t('api.blocked'));
    expect(screen.queryByText(t('readOnly.banner'))).toBeNull();
    await user.click(button(t('editor.save')));
    await waitFor(() => expect(admin.stored('routes')[0]?.uri).toBe('/cart/*more'));
  });

  it('refused because the key is wrong by now: Connect, asking first, as for a refused read; never read-only', async () => {
    const { user, admin } = await editedRoute(() => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' }));
    const leave = await screen.findByRole('alertdialog', { name: t('editor.leave.title') });
    expect(screen.queryByText(t('readOnly.banner'))).toBeNull();
    expect(writesOf(admin)).toHaveLength(1);
    await user.click(within(leave).getByRole('button', { name: t('editor.leave.confirm') }));
    await waitFor(() => expect(window.location.hash).toBe('#/connect'));
    expect(await screen.findByRole('alert')).toHaveTextContent('wrong apikey');
  });
});

describe("a proxy's 404 page", () => {
  /** The route, until `down`: then the proxy answers for it (APISIX restarts behind it). */
  const behindProxy = () => {
    const state = { down: false };
    return { state, replies: { 'routes/r1': (req: FakeRequest) => (req.method === 'GET' && state.down ? errorPage(404) : undefined) } };
  };
  /** Focus leaves and comes back (the user switched browser tabs): what is stale is read again. */
  const refocus = () =>
    act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((done) => setTimeout(done, 50));
    });

  it.each(['locked', 'being edited'])('an open route, %s, is not "deleted in APISIX"', async (how) => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { state, replies } = behindProxy();
    const { user, admin } = await openEditor('#/routes/r1', { objects, replies });
    await main().findByRole('heading', { level: 1, name: 'shop' });
    if (how === 'being edited') {
      await user.keyboard('e');
      await user.type(await main().findByRole('textbox', { name: 'URI' }), 'more');
    }
    state.down = true;
    const reads = () => admin.requests.filter((r) => r.url.pathname.endsWith('/routes/r1')).length;
    const before = reads();
    // Older than the query's staleTime, so that the focus reads it again.
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    await refocus();
    clock.mockRestore();
    expect(reads()).toBe(before + 1);
    expect(main().getByRole('heading', { level: 1, name: 'shop' })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: t('editor.removed.title') })).toBeNull();
  });

  it.each([
    ['a route opened by its link', '#/routes/r1'],
    ['the route to copy', `#${newPathFor('routes')}?from=r1`],
  ])('%s: the read failed and can be tried again, not "not found"', async (_, hash) => {
    const { state, replies } = behindProxy();
    state.down = true;
    const { user } = await openEditor(hash, { objects, replies });
    const alert = await main().findByRole('alert');
    expect(alert).toHaveTextContent(t('editor.loadFailed', { kind: 'Route', id: 'r1' }));
    state.down = false;
    await user.click(within(alert).getByRole('button', { name: t('table.retry') }));
    await waitFor(() => expect(main().queryByRole('alert')).toBeNull());
  });
});
