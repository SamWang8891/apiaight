import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';
import { json, type FakeAdminOptions, type FakeRequest } from '../test/fakeAdmin';
import { onPhone } from '../test/phone';
import { pluginFixture } from '../test/pluginFixture';
import { pluginReplies } from '../test/plugins';

afterEach(() => {
  resetApp();
  resetReadOnlyKeys();
});

const ROUTES: Obj[] = [
  { id: 'r1', name: 'alpha', uri: '/a', upstream_id: 'u1', status: 1 },
  { id: 'r2', name: 'beta', uri: '/b', upstream_id: 'u1' },
  { id: 'r3', name: 'gamma', uri: '/c', status: 0 },
];

/** The app at `hash`, once the shell's main area is there. */
async function open(hash: string, opts: FakeAdminOptions = {}) {
  saveConnections([DEV_CONN], DEV_CONN.id);
  const user = userEvent.setup();
  const app = renderApp({ hash, counts: {}, objects: { routes: ROUTES, upstreams: [{ id: 'u1', name: 'backend' }] }, ...opts });
  await screen.findByRole('main');
  return { user, ...app };
}

const main = () => within(screen.getByRole('main'));
const rowOf = async (name: string) => (await main().findByRole('link', { name })).closest('tr') as HTMLElement;
const requestsTo = (admin: Awaited<ReturnType<typeof open>>['admin'], method: string) =>
  admin.requests.filter((r) => r.method === method).map((r) => ({ path: r.url.pathname.replace(/^.*\/apisix\/admin\//, ''), body: r.body }));

async function rowAction(user: ReturnType<typeof userEvent.setup>, name: string, action: string) {
  const row = await rowOf(name);
  await user.click(within(row).getByRole('button', { name: t('table.actionsFor', { name }) }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
}

describe('ListPage', () => {
  it('shows the plural name with the count, and every row', async () => {
    await open('#/routes');
    expect(await main().findByRole('heading', { level: 1, name: t('kind.routes.plural') })).toBeInTheDocument();
    await main().findByRole('link', { name: 'gamma' });
    expect(main().getByText('3', { selector: '.list-title__count' })).toBeInTheDocument();
    expect(main().getAllByRole('link', { name: /^(alpha|beta|gamma)$/ })).toHaveLength(3);
  });

  it('with zero items shows the empty state and a Create link to #/<kind>/~new', async () => {
    await open('#/protos');
    const empty = await main().findByRole('region', { name: t('table.empty.title', { plural: t('kind.protos.plural') }) });
    expect(within(empty).getByRole('link', { name: t('page.new', { kind: t('kind.protos.singular') }) })).toHaveAttribute(
      'href',
      '#/protos/~new',
    );
  });

  it('Edit opens the editor and Duplicate the create page with ?from=<encoded id>', async () => {
    // An id with a slash names no object since fix round 2 (R4); one with a space still needs encoding.
    const { user } = await open('#/routes', { objects: { routes: [{ id: 'a b', name: 'slashy' }] } });
    await rowAction(user, 'slashy', t('action.duplicate'));
    await waitFor(() => expect(window.location.hash).toBe('#/routes/~new?from=a%20b'));
    window.history.back();
    // The copy is unsaved work (a duplicate starts dirty), so leaving it asks first.
    await user.click(await screen.findByRole('button', { name: t('editor.leave.confirm') }));
    await rowAction(user, 'slashy', t('action.edit'));
    await waitFor(() => expect(window.location.hash).toBe('#/routes/a%20b'));
  });

  // EXPLORE-32: the row and its menu went with the list, and focus fell to body; the next Tab was the logo.
  it.each(['action.edit', 'action.duplicate'])('a row menu\'s %s puts focus on the page it opens', async (action) => {
    const { user } = await open('#/routes');
    await rowAction(user, 'alpha', t(action));
    await main().findByRole('tablist');
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });

  it('View JSON shows the stored value, pretty-printed, and copies it', async () => {
    const { user } = await open('#/routes');
    await rowAction(user, 'alpha', t('action.viewJson'));
    const dialog = await screen.findByRole('dialog', { name: t('json.title', { kind: t('kind.routes.singular'), name: 'alpha' }) });
    const text = JSON.stringify(ROUTES[0], null, 2);
    expect(await within(dialog).findByRole('textbox', { name: t('json.title', { kind: t('kind.routes.singular'), name: 'alpha' }) })).toHaveTextContent(
      '"upstream_id": "u1"',
    );
    await user.click(within(dialog).getByRole('button', { name: t('json.copy') }));
    expect(await navigator.clipboard.readText()).toBe(text);
    expect(await screen.findByText(t('json.copied'))).toBeInTheDocument();
  });

  // UI-12: the page as the container serves it, opened as http://server:8080.
  it('Copy works where the browser has no navigator.clipboard (plain http), and says why where it may not copy', async () => {
    const { user } = await open('#/routes');
    const clipboard = vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
    // As a browser does: where it may copy, it asks the page for the text with a copy event.
    let allowed = true;
    const copied = vi.fn<(type: string, text: string) => void>();
    document.execCommand = () => {
      if (allowed) document.getSelection()?.anchorNode?.dispatchEvent(Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: { setData: copied } }));
      return allowed;
    };
    try {
      await rowAction(user, 'alpha', t('action.viewJson'));
      const button = within(await screen.findByRole('dialog')).getByRole('button', { name: t('json.copy') });
      await user.click(button);
      expect(copied.mock.calls).toEqual([['text/plain', JSON.stringify(ROUTES[0], null, 2)]]);
      expect(await screen.findByText(t('json.copied'))).toBeInTheDocument();
      allowed = false;
      await user.click(button);
      expect(await screen.findByText(t('json.copyFailed', { error: t('ui.copy.refused') }))).toBeInTheDocument();
    } finally {
      clipboard.mockRestore();
      Reflect.deleteProperty(document, 'execCommand');
    }
  });
});

// A route's hosts, plugins and upstream come from other lists: Refresh reloads what the rows show.
describe('Refresh', () => {
  const ROUTE: Obj = { id: 'r', name: 'r', uri: '/', service_id: 's' };
  const refresh = (user: ReturnType<typeof userEvent.setup>) => user.click(main().getByRole('button', { name: t('table.refresh') }));

  it('reloads the lists its rows read from too', async () => {
    let hosts = ['old.test'];
    const { user } = await open('#/routes', {
      objects: { routes: [ROUTE] },
      replies: { services: () => json(200, { total: 1, list: [{ key: '/apisix/services/s', value: { id: 's', name: 's', hosts } }] }) },
    });
    expect(await main().findByText('old.test')).toBeInTheDocument();
    hosts = ['new.test'];
    await refresh(user);
    expect(await main().findByText('new.test')).toBeInTheDocument();
    expect(main().queryByText('old.test')).not.toBeInTheDocument();
  });

  it('asks again for one of them that could not be read', async () => {
    let fail = true;
    const { user } = await open('#/routes', {
      objects: { routes: [ROUTE], services: [{ id: 's', name: 's', hosts: ['svc.test'] }] },
      replies: { services: () => (fail ? json(500, { error_msg: 'etcd down' }) : undefined) },
    });
    await main().findAllByText(t('cell.hostsUnknown'));
    fail = false;
    await refresh(user);
    expect(await main().findByText('svc.test')).toBeInTheDocument();
  });

  it('so does Retry, once the list itself could not be read: what failed with it is asked again', async () => {
    let down = true;
    const reply = () => (down ? json(500, { error_msg: 'etcd down' }) : undefined);
    const { user } = await open('#/routes', {
      objects: { routes: [ROUTE], services: [{ id: 's', name: 's', hosts: ['svc.test'] }] },
      replies: { routes: reply, services: reply },
    });
    const retry = await main().findByRole('button', { name: t('table.retry') });
    down = false;
    await user.click(retry);
    expect(await main().findByText('svc.test')).toBeInTheDocument();
  });
});

describe('delete', () => {
  it('lists the objects that use an upstream before deleting it', async () => {
    const { user } = await open('#/upstreams');
    await rowAction(user, 'backend', t('action.delete'));
    const dialog = await screen.findByRole('alertdialog', {
      name: t('delete.title', { kind: t('kind.upstreams.singular'), name: 'backend', id: 'u1' }),
    });
    expect(within(dialog).getByText(t('delete.inUse'))).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /alpha/ })).toHaveAttribute('href', '#/routes/r1');
    expect(within(dialog).getByRole('link', { name: /beta/ })).toHaveAttribute('href', '#/routes/r2');
    expect(within(dialog).queryByRole('link', { name: /gamma/ })).not.toBeInTheDocument();
  });

  // Fix round 1, R1.5: the single dialog waits for the lists what uses it comes from, for every kind.
  it('says checking… while a list what uses an upstream comes from loads, then the users', async () => {
    let release = () => {};
    const gate = new Promise<undefined>((done) => (release = () => done(undefined)));
    const { user } = await open('#/upstreams', { replies: { routes: () => gate } });
    await rowAction(user, 'backend', t('action.delete'));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(t('delete.checking'))).toBeInTheDocument();
    expect(within(dialog).queryByText(t('delete.inUse'))).not.toBeInTheDocument();
    act(() => release());
    expect(await within(dialog).findByText(t('delete.inUse'))).toBeInTheDocument();
    expect(within(dialog).queryByText(t('delete.checking'))).not.toBeInTheDocument();
  });

  it('says which list could not be read when one failed: unknown, never "in use by none"', async () => {
    const { user } = await open('#/upstreams', { replies: { global_rules: () => json(500, { error_msg: 'etcd down' }) } });
    await rowAction(user, 'backend', t('action.delete'));
    const dialog = await screen.findByRole('alertdialog');
    expect(await within(dialog).findByText(t('delete.unknown', { lists: t('kind.global_rules.plural') }))).toBeInTheDocument();
    expect(within(dialog).queryByText(t('delete.inUse'))).not.toBeInTheDocument();
  });

  it('confirming removes the object, and its row goes once the list is reloaded', async () => {
    const { user, admin } = await open('#/routes');
    await rowAction(user, 'gamma', t('action.delete'));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).queryByText(t('delete.inUse'))).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('delete.confirm', { kind: t('kind.routes.singular') }) }));
    await waitFor(() => expect(main().queryByRole('link', { name: 'gamma' })).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(requestsTo(admin, 'DELETE')).toEqual([{ path: 'routes/r3', body: undefined }]);
    expect(await screen.findByText(t('delete.done', { name: 'gamma' }))).toBeInTheDocument();
  });

  it("keeps the dialog open with APISIX's message when it refuses", async () => {
    const refusal = 'can not delete this upstream, route [r1] is still using it now';
    const { user } = await open('#/upstreams', {
      replies: { 'upstreams/u1': (req) => (req.method === 'DELETE' ? json(400, { error_msg: refusal }) : undefined) },
    });
    await rowAction(user, 'backend', t('action.delete'));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: t('delete.confirm', { kind: t('kind.upstreams.singular') }) }));
    expect(await within(dialog).findByText(refusal)).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    // Still listed (behind the modal dialog, so outside the accessibility tree for now).
    expect(main().getByRole('link', { name: 'backend', hidden: true })).toBeInTheDocument();
  });
});

describe('status', () => {
  const toggle = (name: string) => main().findByRole('switch', { name: t('table.status.toggle', { name }) });

  it('a status column comes first, with a switch and a text badge', async () => {
    await open('#/routes');
    const headers = (await main().findAllByRole('columnheader')).map((th) => th.textContent);
    expect(headers.filter(Boolean)[0]).toMatch(new RegExp(`^${t('table.status')}`));
    expect(await toggle('alpha')).toBeChecked();
    expect(await toggle('beta')).toBeChecked(); // no status means enabled
    expect(await toggle('gamma')).not.toBeChecked();
    expect(within(await rowOf('gamma')).getByText(t('table.status.disabled'))).toBeInTheDocument();
    expect(within(await rowOf('alpha')).getByText(t('table.status.enabled'))).toBeInTheDocument();
  });

  it('PATCHes {status: 0} and stays off once the list is reloaded', async () => {
    const { user, admin } = await open('#/routes');
    await user.click(await toggle('alpha'));
    expect(await toggle('alpha')).not.toBeChecked();
    await waitFor(() => expect(requestsTo(admin, 'PATCH')).toEqual([{ path: 'routes/r1', body: { status: 0 } }]));
    // The reload after the write brings the stored value back: still off.
    await waitFor(() => expect(admin.requests.filter((r) => r.method === 'GET' && r.url.pathname.endsWith('/routes')).length).toBeGreaterThan(1));
    expect(await toggle('alpha')).not.toBeChecked();
    await user.click(await toggle('alpha'));
    await waitFor(() => expect(requestsTo(admin, 'PATCH').at(-1)).toEqual({ path: 'routes/r1', body: { status: 1 } }));
    await waitFor(async () => expect(await toggle('alpha')).toBeChecked());
  });

  it('shows what is stored once the list is back, also when someone else has switched it again meanwhile', async () => {
    const alpha = { ...ROUTES[0], status: 1, update_time: 1 };
    let stored = alpha;
    const { user, admin } = await open('#/routes', {
      replies: {
        routes: () => json(200, { total: 1, list: [{ key: '/apisix/routes/r1', value: stored }] }),
        'routes/r1': (req) => {
          if (req.method !== 'PATCH') return undefined;
          // Enabled again, right after this write switched it off.
          stored = { ...alpha, update_time: 2 };
          return json(200, { key: '/apisix/routes/r1', value: { ...alpha, status: 0, update_time: 2 } });
        },
      },
    });
    await user.click(await toggle('alpha'));
    await waitFor(async () => expect(await toggle('alpha')).not.toHaveAttribute('aria-busy'));
    expect(requestsTo(admin, 'PATCH')).toEqual([{ path: 'routes/r1', body: { status: 0 } }]);
    await waitFor(async () => expect(await toggle('alpha')).toBeChecked());
  });

  it('rolls back and shows the error when the write is rejected', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user, admin } = await open('#/routes', {
      replies: {
        'routes/r1': (req) => (req.method === 'PATCH' ? gate.then(() => json(500, { error_msg: 'etcd down' })) : undefined),
      },
    });
    await user.click(await toggle('alpha'));
    // Optimistic: off before APISIX answers.
    expect(await toggle('alpha')).not.toBeChecked();
    expect(within(await rowOf('alpha')).getByText(t('table.status.disabled'))).toBeInTheDocument();
    expect(requestsTo(admin, 'PATCH')).toEqual([{ path: 'routes/r1', body: { status: 0 } }]);
    release();
    await waitFor(async () => expect(await toggle('alpha')).toBeChecked());
    expect(await screen.findByText('etcd down')).toBeInTheDocument();
  });

  it('toggled from the keyboard, the switch keeps focus while its write is out: busy and aria-disabled (not disabled), it says it is saving and takes no change; free again once the write settles, still focused', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user, admin } = await open('#/routes', {
      replies: { 'routes/r1': (req) => (req.method === 'PATCH' ? gate.then(() => undefined) : undefined) },
    });
    (await toggle('alpha')).focus();
    await user.keyboard(' ');
    const busy = await toggle('alpha');
    expect(busy).not.toBeChecked();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(busy).toHaveAttribute('aria-disabled', 'true');
    // Not disabled: a focused control that becomes disabled loses focus in a browser (jsdom does not show that).
    expect(busy).not.toBeDisabled();
    expect(busy).toHaveFocus();
    expect(busy).toHaveAccessibleDescription(t('table.status.saving'));
    // Said once, in a polite live region beside it.
    expect(within(await rowOf('alpha')).getByText(t('table.status.saving'), { selector: '[aria-live="polite"]' })).toBeInTheDocument();
    // The value stays readable while it saves.
    expect(within(await rowOf('alpha')).getByText(t('table.status.disabled'))).toBeInTheDocument();
    await user.keyboard(' ');
    await user.click(busy);
    expect(busy).not.toBeChecked();
    expect(requestsTo(admin, 'PATCH')).toEqual([{ path: 'routes/r1', body: { status: 0 } }]);
    release();
    await waitFor(async () => expect(await toggle('alpha')).not.toHaveAttribute('aria-busy'));
    expect(await toggle('alpha')).not.toHaveAttribute('aria-disabled');
    expect(await toggle('alpha')).not.toBeChecked();
    expect(await toggle('alpha')).toHaveFocus();
    await user.keyboard(' ');
    await waitFor(() => expect(requestsTo(admin, 'PATCH').at(-1)).toEqual({ path: 'routes/r1', body: { status: 1 } }));
  });

  it('after a refused write the switch is free again, back at the stored state, and still has focus', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user } = await open('#/routes', {
      replies: { 'routes/r1': (req) => (req.method === 'PATCH' ? gate.then(() => json(500, { error_msg: 'etcd down' })) : undefined) },
    });
    (await toggle('alpha')).focus();
    await user.keyboard(' ');
    expect(await toggle('alpha')).toHaveAttribute('aria-disabled', 'true');
    expect(await toggle('alpha')).toHaveFocus();
    release();
    await waitFor(async () => expect(await toggle('alpha')).not.toHaveAttribute('aria-busy'));
    expect(await toggle('alpha')).not.toHaveAttribute('aria-disabled');
    expect(await toggle('alpha')).toBeChecked();
    expect(await toggle('alpha')).toHaveFocus();
  });

  // The layout's change builds the rows anew (ui/phone.ts), and a list grouped by host has a route under each of its hosts.
  describe('while its write is out', () => {
    afterEach(() => void delete document.documentElement.dataset.layout);
    const held = async (answer?: () => Response, opts: FakeAdminOptions = {}) => {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const app = await open('#/routes', { replies: { 'routes/r1': (req) => (req.method === 'PATCH' ? gate.then(() => answer?.()) : undefined) }, ...opts });
      return { ...app, release: () => release() };
    };

    it('the switch stays as it was asked, and busy, when the layout changes; then the answer counts', async () => {
      const turn = onPhone();
      const { user, admin, release } = await held();
      await user.click(await toggle('alpha'));
      for (const phone of [false, true]) {
        turn(phone);
        expect(await toggle('alpha')).not.toBeChecked();
        expect(await toggle('alpha')).toHaveAttribute('aria-busy', 'true');
        await user.click(await toggle('alpha'));
      }
      expect(await toggle('beta')).not.toHaveAttribute('aria-busy');
      release();
      await waitFor(async () => expect(await toggle('alpha')).not.toHaveAttribute('aria-busy'));
      expect(await toggle('alpha')).not.toBeChecked();
      turn(false);
      expect(await toggle('alpha')).not.toBeChecked();
      expect(requestsTo(admin, 'PATCH')).toEqual([{ path: 'routes/r1', body: { status: 0 } }]);
      await user.click(await toggle('alpha'));
      await waitFor(() => expect(requestsTo(admin, 'PATCH').at(-1)).toEqual({ path: 'routes/r1', body: { status: 1 } }));
    });

    it('a refusal after the change puts it back', async () => {
      const turn = onPhone();
      const { user, release } = await held(() => json(500, { error_msg: 'etcd down' }));
      await user.click(await toggle('alpha'));
      turn(false);
      expect(await toggle('alpha')).not.toBeChecked();
      release();
      await waitFor(async () => expect(await toggle('alpha')).toBeChecked());
      expect(await toggle('alpha')).not.toHaveAttribute('aria-busy');
    });

    it('a route under two of its hosts shows it at both', async () => {
      localStorage.setItem('apiaight.table.routes.group', 'host');
      const { user, admin, release } = await held(undefined, { objects: { routes: [{ id: 'r1', name: 'alpha', uri: '/a', hosts: ['a.test', 'b.test'] }] } });
      const both = () => main().findAllByRole('switch', { name: t('table.status.toggle', { name: 'alpha' }) });
      const [first, second] = await both();
      await user.click(first!);
      expect(second).not.toBeChecked();
      expect(second).toHaveAttribute('aria-busy', 'true');
      await user.click(second!);
      release();
      await waitFor(() => expect(second).not.toHaveAttribute('aria-busy'));
      for (const at of await both()) expect(at).not.toBeChecked();
      expect(requestsTo(admin, 'PATCH')).toHaveLength(1);
    });
  });

  it('bulk Disable on three selected routes sends three PATCHes with {status: 0}', async () => {
    const { user, admin } = await open('#/routes');
    await main().findByRole('link', { name: 'gamma' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(main().getByRole('button', { name: t('action.disable') }));
    await waitFor(() => expect(requestsTo(admin, 'PATCH')).toHaveLength(3));
    expect(requestsTo(admin, 'PATCH')).toEqual([
      { path: 'routes/r1', body: { status: 0 } },
      { path: 'routes/r2', body: { status: 0 } },
      { path: 'routes/r3', body: { status: 0 } },
    ]);
    expect(await screen.findByText(t('bulk.done', { action: t('action.disable'), done: 3 }))).toBeInTheDocument();
    await waitFor(async () => expect(await toggle('alpha')).not.toBeChecked());
  });

  it('bulk Delete confirms with the count and names, and reports failures by name', async () => {
    const { user, admin } = await open('#/routes', {
      replies: { 'routes/r2': (req) => (req.method === 'DELETE' ? json(400, { error_msg: 'in use' }) : undefined) },
    });
    await main().findByRole('link', { name: 'gamma' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(main().getByRole('button', { name: t('action.delete') }));
    const dialog = await screen.findByRole('alertdialog', { name: t('bulk.delete.title', { count: 3, plural: t('kind.routes.plural') }) });
    expect(within(dialog).getByText('alpha')).toBeInTheDocument();
    expect(within(dialog).getByText('gamma')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: t('bulk.delete.confirm', { count: 3 }) }));
    await waitFor(() => expect(requestsTo(admin, 'DELETE')).toHaveLength(3));
    expect(
      await screen.findByText(t('bulk.someFailed', { action: t('action.delete'), done: 2, failed: 1, names: 'beta', error: 'in use' })),
    ).toBeInTheDocument();
    await waitFor(() => expect(main().queryByRole('link', { name: 'alpha' })).not.toBeInTheDocument());
    expect(main().getByRole('link', { name: 'beta' })).toBeInTheDocument();
  });

  it('bulk Delete asks about one selected object in the singular, and about several as "them"', async () => {
    const { user } = await open('#/routes');
    await main().findByRole('link', { name: 'gamma' });
    const question = async (name: string) => {
      await user.click(main().getByRole('button', { name: t('action.delete') }));
      const dialog = await screen.findByRole('alertdialog', { name });
      const text = dialog.textContent;
      await user.click(within(dialog).getByRole('button', { name: t('ui.cancel') }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      return text;
    };
    await user.click(main().getByRole('checkbox', { name: t('table.selectRow', { name: 'alpha' }) }));
    expect(await question('Delete 1 Route?')).toContain('This removes it from APISIX');
    await user.click(main().getByRole('checkbox', { name: t('table.selectRow', { name: 'beta' }) }));
    expect(await question('Delete 2 Routes?')).toContain('This removes them from APISIX');
  });

  it('bulk Delete that fails for several says whose reason it shows: each has one of its own', async () => {
    const inUse = (by: string) => (req: FakeRequest) => (req.method === 'DELETE' ? json(400, { error_msg: `route [${by}] is still using it now` }) : undefined);
    const { user } = await open('#/upstreams', {
      objects: { upstreams: [{ id: 'u1', name: 'pool' }, { id: 'u2', name: 'spare' }] },
      replies: { 'upstreams/u1': inUse('r1'), 'upstreams/u2': inUse('r2') },
    });
    await main().findByRole('link', { name: 'spare' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 2 }) }));
    await user.click(main().getByRole('button', { name: t('action.delete') }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('bulk.delete.confirm', { count: 2 }) }));
    expect(
      await screen.findByText(t('bulk.someFailed', { action: t('action.delete'), done: 0, failed: 2, names: 'pool, spare', error: 'pool: route [r1] is still using it now' })),
    ).toBeInTheDocument();
  });

  it('bulk Delete that fails for many names the first ten: a toast with every name filled the window', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `u${i + 1}`, name: `pool-${i + 1}` }));
    const { user } = await open('#/upstreams', {
      objects: { upstreams: many },
      replies: Object.fromEntries(many.map((u) => [`upstreams/${u.id}`, (req: FakeRequest) => (req.method === 'DELETE' ? json(400, { error_msg: 'in use' }) : undefined)])),
    });
    await main().findByRole('link', { name: 'pool-1' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 12 }) }));
    await user.click(main().getByRole('button', { name: t('action.delete') }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('bulk.delete.confirm', { count: 12 }) }));
    const first = many.slice(0, 10).map((u) => u.name).join(', ');
    expect(
      await screen.findByText(t('bulk.someFailed', { action: t('action.delete'), done: 0, failed: 12, names: t('bulk.names', { names: first, count: 2 }), error: 'pool-1: in use' })),
    ).toBeInTheDocument();
  });

  it('deleting an object that someone else deleted first: it is gone, as asked, and the list is read again', async () => {
    const { user, admin } = await open('#/routes');
    const beta = await rowOf('beta');
    // Another user deletes it, and adds a route.
    await admin.fetch(`${DEV_CONN.baseUrl}/apisix/admin/routes/r2`, { method: 'DELETE' });
    await admin.fetch(`${DEV_CONN.baseUrl}/apisix/admin/routes/r4`, { method: 'PUT', body: '{"name":"delta","uri":"/d"}' });
    expect(beta).toBeInTheDocument();
    await rowAction(user, 'beta', t('action.delete'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('delete.confirm', { kind: t('kind.routes.singular') }) }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(main().queryByRole('link', { name: 'beta' })).toBeNull());
    expect(main().getByRole('link', { name: 'delta' })).toBeInTheDocument();
  });

  // Final wave G2: the bulk confirmation shows what uses each selected object, as the single dialog does.
  describe('bulk Delete names what uses each selected object', () => {
    const UPSTREAMS = [{ id: 'u1', name: 'backend' }, { id: 'u2', name: 'spare' }, { id: 'u3', name: 'split-target' }];
    const RULES = [{ id: 'g1', plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: 'u3' }] }] } } }];
    const selectAll = async (user: ReturnType<typeof userEvent.setup>) => {
      await main().findByRole('link', { name: 'spare' });
      await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
      await user.click(main().getByRole('button', { name: t('action.delete') }));
      return screen.findByRole('alertdialog', { name: t('bulk.delete.title', { count: 3, plural: t('kind.upstreams.plural') }) });
    };

    it('each object in use is named with its users, linked; one in use by none is not', async () => {
      const { user } = await open('#/upstreams', { objects: { routes: ROUTES, upstreams: UPSTREAMS, global_rules: RULES } });
      const dialog = await selectAll(user);
      const backend = await within(dialog).findByRole('group', { name: 'backend' });
      expect(within(backend).getByText(t('delete.inUse'))).toBeInTheDocument();
      expect(within(backend).getByRole('link', { name: /alpha/ })).toHaveAttribute('href', '#/routes/r1');
      expect(within(backend).getByRole('link', { name: /beta/ })).toHaveAttribute('href', '#/routes/r2');
      const split = within(dialog).getByRole('group', { name: 'split-target' });
      expect(within(split).getByRole('link', { name: /g1/ })).toHaveAttribute('href', '#/global_rules/g1');
      expect(within(dialog).queryByRole('group', { name: 'spare' })).not.toBeInTheDocument();
    });

    it('says checking… while a list they come from loads, then the users, the dialog still open', async () => {
      let release = () => {};
      const gate = new Promise<undefined>((done) => (release = () => done(undefined)));
      const { user } = await open('#/upstreams', { objects: { routes: ROUTES, upstreams: UPSTREAMS, global_rules: RULES }, replies: { routes: () => gate } });
      const dialog = await selectAll(user);
      expect(within(dialog).getByText(t('bulk.delete.checking'))).toBeInTheDocument();
      expect(within(dialog).queryByRole('group')).not.toBeInTheDocument();
      act(() => release());
      const backend = await within(dialog).findByRole('group', { name: 'backend' });
      expect(within(backend).getByRole('link', { name: /alpha/ })).toBeInTheDocument();
      expect(within(dialog).queryByText(t('bulk.delete.checking'))).not.toBeInTheDocument();
    });

    it('says which list could not be read when one failed: unknown, never "in use by none"', async () => {
      const { user } = await open('#/upstreams', {
        objects: { routes: ROUTES, upstreams: UPSTREAMS },
        replies: { global_rules: () => json(500, { error_msg: 'etcd down' }) },
      });
      const dialog = await selectAll(user);
      expect(await within(dialog).findByText(t('bulk.delete.unknown', { lists: t('kind.global_rules.plural') }))).toBeInTheDocument();
      expect(within(dialog).queryByText(t('bulk.delete.checking'))).not.toBeInTheDocument();
    });
  });

  // Task 16b item 13: a key refused once is refused for the rest.
  it('a bulk action stops at the first write refused for the key, and says how many were done', async () => {
    const { user, admin } = await open('#/routes', {
      replies: { 'routes/r2': (req) => (req.method === 'PATCH' ? json(401, { error_msg: 'invalid method for role viewer' }) : undefined) },
    });
    await main().findByRole('link', { name: 'gamma' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(main().getByRole('button', { name: t('action.disable') }));
    expect(
      await screen.findByText(t('bulk.stopped', { action: t('action.disable'), done: 1, total: 3, why: t('bulk.stopped.key'), error: 'invalid method for role viewer' })),
    ).toBeInTheDocument();
    expect(requestsTo(admin, 'PATCH')).toEqual([
      { path: 'routes/r1', body: { status: 0 } },
      { path: 'routes/r2', body: { status: 0 } },
    ]);
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
  });

  it('a bulk action stops when APISIX stops answering: each further write would wait as long', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveConnections([DEV_CONN], DEV_CONN.id);
      const user = userEvent.setup({ advanceTimers: (ms) => void vi.advanceTimersByTime(ms) });
      const { admin } = renderApp({ hash: '#/routes', counts: {}, objects: { routes: ROUTES } });
      await screen.findByRole('main');
      await main().findByRole('link', { name: 'gamma' });
      // From the second write on: silence, until the client gives the request up.
      vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
        init?.method === 'PATCH' && !input.endsWith('/r1')
          ? (void admin.requests.push({ url: new URL(input), method: 'PATCH', key: null }), new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))))
          : admin.fetch(input, init),
      );
      await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
      await user.click(main().getByRole('button', { name: t('action.disable') }));
      await waitFor(() => expect(requestsTo(admin, 'PATCH')).toHaveLength(2));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      const reason = t('api.noAnswerToWrite', { seconds: 60 });
      expect(await screen.findByText(t('bulk.stopped', { action: t('action.disable'), done: 1, total: 3, why: t('bulk.stopped.noAnswer'), error: reason }))).toBeInTheDocument();
      expect(requestsTo(admin, 'PATCH')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // In Docker mode it is the server that waits for APISIX, as long for each write, and then answers itself.
  it("a bulk action stops when apiaight's server gets no answer from APISIX", async () => {
    const message = 'apiaight: cannot reach the APISIX Admin API at apisix:9180: dial tcp 10.0.0.5:9180: i/o timeout';
    const unreached = () => new Response(JSON.stringify({ error_msg: message }), { status: 502, headers: { 'X-Apiaight-Refusal': 'upstream' } });
    const { user, admin } = await open('#/routes', {
      config: { adminBase: 'apisix/admin', keyRequired: false },
      replies: { 'routes/r2': (req) => (req.method === 'PATCH' ? unreached() : undefined) },
    });
    await main().findByRole('link', { name: 'gamma' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(main().getByRole('button', { name: t('action.disable') }));
    const error = `${t('api.server.upstream')}: ${message}`;
    expect(await screen.findByText(t('bulk.stopped', { action: t('action.disable'), done: 1, total: 3, why: t('bulk.stopped.noAnswer'), error }))).toBeInTheDocument();
    expect(requestsTo(admin, 'PATCH')).toHaveLength(2);
  });

  // Fix round 1, R3.1: an item that failed for another reason before the key was refused is named too.
  it('stopped by a refused key after an item failed for another reason: both are said', async () => {
    const { user } = await open('#/routes', {
      replies: {
        'routes/r1': (req) => (req.method === 'PATCH' ? json(400, { error_msg: 'in use' }) : undefined),
        'routes/r2': (req) => (req.method === 'PATCH' ? json(401, { error_msg: 'invalid method for role viewer' }) : undefined),
      },
    });
    await main().findByRole('link', { name: 'gamma' });
    await user.click(main().getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(main().getByRole('button', { name: t('action.disable') }));
    expect(
      await screen.findByText(
        t('bulk.stoppedAfterFailures', { action: t('action.disable'), done: 0, total: 3, failed: 1, names: 'alpha', reason: 'in use', why: t('bulk.stopped.key'), error: 'invalid method for role viewer' }),
      ),
    ).toBeInTheDocument();
  });
});

// Fix round 1, R1: a confirm opened from a row's menu gives focus back to that row, or to the table when the row went.
describe('focus after a row action confirm', () => {
  const actionsOf = async (name: string) => within(await rowOf(name)).getByRole('button', { name: t('table.actionsFor', { name }) });
  const deleteDialog = () => screen.findByRole('alertdialog');

  it("Cancel: back on the row's ⋯", async () => {
    const { user } = await open('#/routes');
    await rowAction(user, 'beta', t('action.delete'));
    await user.click(within(await deleteDialog()).getByRole('button', { name: t('ui.cancel') }));
    await waitFor(async () => expect(await actionsOf('beta')).toHaveFocus());
  });

  it("a confirmed delete: the table's first row action; with no row left, the list's heading", async () => {
    const { user } = await open('#/routes', { objects: { routes: ROUTES.slice(0, 2), upstreams: [{ id: 'u1', name: 'backend' }] } });
    await rowAction(user, 'beta', t('action.delete'));
    const dialog = await deleteDialog();
    await user.click(within(dialog).getAllByRole('button').find((b) => b.textContent?.startsWith('Delete')) as HTMLElement);
    await waitFor(() => expect(main().queryByRole('link', { name: 'beta' })).not.toBeInTheDocument());
    await waitFor(async () => expect(await actionsOf('alpha')).toHaveFocus());
    await rowAction(user, 'alpha', t('action.delete'));
    await user.click(within(await deleteDialog()).getAllByRole('button').find((b) => b.textContent?.startsWith('Delete')) as HTMLElement);
    await waitFor(() => expect(main().getByRole('heading', { level: 1, name: t('kind.routes.plural') })).toHaveFocus());
  });

  // Not in a dialog: what had the focus goes when the filter no longer shows the rows it was about.
  it("a bulk action that leaves no row the filter shows: the list's heading", async () => {
    const { user } = await open('#/routes?f.status=enabled');
    await user.click(await main().findByRole('checkbox', { name: t('table.selectAll', { count: 2 }) }));
    main().getByRole('button', { name: t('action.disable') }).focus();
    await user.keyboard('{Enter}');
    expect(await main().findByRole('button', { name: t('table.clearFilters') })).toBeInTheDocument();
    expect(main().getByRole('heading', { level: 1, name: t('kind.routes.plural') })).toHaveFocus();
  });

  it("the editor's ⋯ → Delete → Cancel: back on the editor's ⋯", async () => {
    const { user } = await open('#/routes/r1');
    await main().findByRole('heading', { level: 1, name: 'alpha' });
    const more = main().getByRole('button', { name: t('editor.more') });
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: t('action.delete') }));
    await user.click(within(await deleteDialog()).getByRole('button', { name: t('ui.cancel') }));
    await waitFor(() => expect(more).toHaveFocus());
  });
});

// Task 16b item 38: the list page itself, its search and its filters over rows of odd shapes.
describe('rows of odd shapes', () => {
  it('the routes list shows every row, and searching them throws nothing', async () => {
    const odd: Obj[] = [
      { id: 'o1', name: 'one', desc: 5 },
      { id: 'o2', name: 'two', labels: 'x' },
      { id: 'o3', name: 'three', plugins: null },
      { id: 'o4', name: 'four', methods: 'GET', hosts: 'a', uris: 7 },
      // In microseconds: past the last date a Date holds.
      { id: 'o5', name: 'five', update_time: 1.7e15 },
    ];
    const { user } = await open('#/routes', { objects: { routes: odd, upstreams: [] } });
    for (const name of ['one', 'two', 'three', 'four', 'five']) expect(await main().findByRole('link', { name })).toBeInTheDocument();
    expect(screen.queryByText(t('error.title'))).not.toBeInTheDocument();
    await user.type(main().getByRole('searchbox'), 'GET');
    await waitFor(() => expect(main().queryByRole('link', { name: 'one' })).not.toBeInTheDocument());
    expect(screen.queryByText(t('error.title'))).not.toBeInTheDocument();
  });
});

// Task 16b item 72: a list's search reads each object as its locked view shows it, so no secret finds it.
describe('search never finds an object by a secret it holds', () => {
  const search = async (user: ReturnType<typeof userEvent.setup>, kindPlural: string, text: string) => {
    const box = main().getByRole('searchbox', { name: t('table.search.label', { plural: kindPlural }) });
    await user.clear(box);
    await user.type(box, text);
  };

  it.each([
    ['consumers', { username: 'jo', desc: 'Jo', plugins: { 'key-auth': { key: 'jo-stored-key' } } }, 'jo-stored-key', 'Jo'],
    ['routes', { id: 'r9', name: 'login', uri: '/login', plugins: { 'basic-auth': {}, 'limit-count': { count: 1, time_window: 1, redis_password: 'redis-stored-pass' } } }, 'redis-stored-pass', 'login'],
    ['upstreams', { id: 'u9', name: 'mtls', nodes: [], tls: { client_cert: 'CERT', client_key: 'AES-stored-ciphertext' } }, 'AES-stored', 'mtls'],
    ['services', { id: 's9', name: 'svc', password: 'svc-stored-pass' }, 'svc-stored-pass', 'svc'],
  ] as const)('%s', async (kind, value, secret, visible) => {
    const { user } = await open(`#/${kind}`, { objects: { [kind]: [value] } });
    const plural = t(`kind.${kind}.plural`);
    const name = 'username' in value ? value.username : value.name;
    expect(await main().findByRole('link', { name })).toBeInTheDocument();
    await search(user, plural, secret);
    await waitFor(() => expect(main().queryByRole('link', { name })).not.toBeInTheDocument());
    await search(user, plural, visible);
    expect(await main().findByRole('link', { name })).toBeInTheDocument();
  });
});

// Fix round 1, R2: what a search finds does not depend on which pages were visited first.
describe('search through plugin settings', () => {
  const searchbox = (plural: string) => main().getByRole('searchbox', { name: t('table.search.label', { plural }) });

  it("loads the plugin list once a search is typed: a plugin setting is found, key-auth's key (an encrypt field, not named like a secret) never", async () => {
    const consumers: Obj[] = [{ username: 'jo', plugins: { 'key-auth': { key: 'jo-stored-key' }, 'proxy-rewrite': { uri: '/rewritten-path' } } }];
    const { user, admin } = await open('#/consumers', { objects: { consumers }, replies: pluginReplies() });
    expect(await main().findByRole('link', { name: 'jo' })).toBeInTheDocument();
    expect(admin.requests.some((r) => r.url.pathname.endsWith('/plugins'))).toBe(false);
    await user.type(searchbox(t('kind.consumers.plural')), 'rewritten-path');
    expect(await main().findByRole('link', { name: 'jo' })).toBeInTheDocument();
    expect(admin.requests.some((r) => r.url.pathname.endsWith('/plugins'))).toBe(true);
    await user.clear(searchbox(t('kind.consumers.plural')));
    await user.type(searchbox(t('kind.consumers.plural')), 'jo-stored-key');
    await waitFor(() => expect(main().queryByRole('link', { name: 'jo' })).not.toBeInTheDocument());
  });

  it("ai-request-rewrite's provider key, which its schema does not list as secret, never finds the service", async () => {
    const services: Obj[] = [{ id: 's1', name: 'llm', plugins: { 'ai-request-rewrite': { provider: 'openai', prompt: 'be brief', auth: { header: { Authorization: 'Bearer sk-live-1' } } } } }];
    const { user } = await open('#/services', { objects: { services }, replies: pluginReplies() });
    expect(await main().findByRole('link', { name: 'llm' })).toBeInTheDocument();
    await user.type(searchbox(t('kind.services.plural')), 'openai');
    expect(await main().findByRole('link', { name: 'llm' })).toBeInTheDocument();
    await user.clear(searchbox(t('kind.services.plural')));
    await user.type(searchbox(t('kind.services.plural')), 'sk-live');
    await waitFor(() => expect(main().queryByRole('link', { name: 'llm' })).not.toBeInTheDocument());
  });

  it('naming a field that needs the plugin list loads it, so a custom plugin is suggested too', async () => {
    const consumers: Obj[] = [{ username: 'jo', plugins: { 'key-auth': { key: 'k' }, mine: {} } }];
    const plugins = (req: Parameters<NonNullable<NonNullable<ReturnType<typeof pluginReplies>>['plugins']>>[0]) =>
      json(200, { ...(req.url.searchParams.get('subsystem') === 'stream' ? {} : pluginFixture().http), mine: { schema: {}, priority: 1 } });
    const { user } = await open('#/consumers', { objects: { consumers }, replies: { plugins } });
    await main().findByRole('link', { name: 'jo' });
    await user.type(searchbox(t('kind.consumers.plural')), 'plugin=');
    expect(await screen.findByRole('option', { name: 'mine 1' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'key-auth 1' })).toBeInTheDocument();
  });

  it('while the plugin list loads it says it is still looking, not "No … match"; then it finds the row', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const routes: Obj[] = [{ id: 'r9', name: 'login', uri: '/login', plugins: { 'proxy-rewrite': { uri: '/rewritten-path' } } }];
    const { user } = await open('#/routes', {
      objects: { routes },
      replies: {
        plugins: async (req) => {
          await gate;
          return pluginReplies().plugins?.(req) as Response;
        },
      },
    });
    await main().findByRole('link', { name: 'login' });
    await user.type(searchbox(t('kind.routes.plural')), 'rewritten-path');
    expect(await main().findByText(t('table.search.plugins'))).toBeInTheDocument();
    expect(main().queryByText(t('table.empty.noMatch', { plural: t('kind.routes.plural') }))).not.toBeInTheDocument();
    release();
    expect(await main().findByRole('link', { name: 'login' })).toBeInTheDocument();
    expect(main().queryByText(t('table.search.plugins'))).not.toBeInTheDocument();
  });
});

// Fix round 2, R1.4: a plugin list that cannot be loaded is said next to the result, with a retry.
describe('search when the plugin list cannot be loaded', () => {
  it('says plugin settings could not be searched, with the error and Try again; a retry that works finds the row', async () => {
    let calls = 0;
    const routes: Obj[] = [{ id: 'r9', name: 'login', uri: '/login', plugins: { 'proxy-rewrite': { uri: '/rewritten-path' } } }];
    const { user } = await open('#/routes', {
      objects: { routes },
      replies: { plugins: (req) => (++calls === 1 ? json(500, { error_msg: 'etcd down' }) : pluginReplies().plugins?.(req)) },
    });
    await main().findByRole('link', { name: 'login' });
    await user.type(main().getByRole('searchbox', { name: t('table.search.label', { plural: t('kind.routes.plural') }) }), 'rewritten-path');
    const note = await main().findByText(t('table.search.pluginsFailed', { error: 'HTTP 500: etcd down' }));
    // The route holds it, in a plugin setting that could not be read as one that is no secret.
    expect(main().getByRole('region', { name: t('table.empty.noKnownMatch', { plural: t('kind.routes.plural') }) })).toBeInTheDocument();
    await user.click(within(note.closest('[role="status"]') as HTMLElement).getByRole('button', { name: t('table.retry') }));
    expect(await main().findByRole('link', { name: 'login' })).toBeInTheDocument();
    expect(main().queryByText(t('table.search.pluginsFailed', { error: 'HTTP 500: etcd down' }))).not.toBeInTheDocument();
  });
});

describe('read-only key', () => {
  it('a rejected write shows the error, marks the key read-only with a banner, and stays on the page', async () => {
    const { user } = await open('#/routes', {
      replies: {
        'routes/r1': (req) => (req.method === 'PATCH' ? json(401, { error_msg: 'invalid method for role viewer' }) : undefined),
      },
    });
    expect(screen.queryByText(t('readOnly.banner'))).not.toBeInTheDocument();
    await user.click(await toggle('alpha'));
    expect(await screen.findByText('invalid method for role viewer')).toBeInTheDocument();
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
    // Final wave J2 (in place of known item 1's badge alone): once the key is read-only, every status
    // switch stays, unavailable (aria-disabled, focusable) and saying why, at the stored state.
    await waitFor(() => expect(main().getByRole('switch', { name: t('table.status.toggle', { name: 'alpha' }) })).toHaveAttribute('aria-disabled', 'true'));
    for (const sw of main().getAllByRole('switch', { name: /enabled$/ })) {
      expect(sw).toHaveAttribute('aria-disabled', 'true');
      expect(sw).not.toBeDisabled();
      expect(sw).toHaveAccessibleDescription(t('readOnly.unavailable'));
    }
    expect(main().getByRole('switch', { name: t('table.status.toggle', { name: 'alpha' }) })).toBeChecked();
    expect(within(await rowOf('alpha')).getByText(t('table.status.enabled'))).toBeInTheDocument();
    expect(within(await rowOf('gamma')).getByText(t('table.status.disabled'))).toBeInTheDocument();
    expect(window.location.hash).toBe('#/routes');
    // Nothing it leads to could be saved: no New.
    expect(main().queryByRole('link', { name: t('page.new', { kind: t('kind.routes.singular') }) })).not.toBeInTheDocument();
    // The banner stays on other pages of the same connection.
    await user.click(screen.getByRole('link', { name: /^Upstreams/ }));
    expect(await main().findByRole('heading', { level: 1, name: t('kind.upstreams.plural') })).toBeInTheDocument();
    expect(screen.getByText(t('readOnly.banner'))).toBeInTheDocument();
    // An empty list (known item 12) still says what the kind is for, without the New button.
    await user.click(screen.getByRole('link', { name: /^Protos/ }));
    const empty = await main().findByRole('region', { name: t('table.empty.title', { plural: t('kind.protos.plural') }) });
    expect(within(empty).getByText(t('kind.protos.about'))).toBeInTheDocument();
    expect(within(empty).queryByRole('link')).not.toBeInTheDocument();
  });

  it('toggled from the keyboard and refused for the key: the switch keeps focus, unavailable with the reason; a press sends nothing more (J2)', async () => {
    const { user, admin } = await open('#/routes', {
      replies: {
        'routes/r1': (req) => (req.method === 'PATCH' ? json(401, { error_msg: 'invalid method for role viewer' }) : undefined),
      },
    });
    (await toggle('alpha')).focus();
    await user.keyboard(' ');
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
    await waitFor(async () => expect(await toggle('alpha')).toHaveAttribute('aria-disabled', 'true'));
    const sw = await toggle('alpha');
    expect(sw).toHaveFocus();
    expect(sw).toBeChecked();
    expect(sw).toHaveAccessibleDescription(t('readOnly.unavailable'));
    await user.keyboard(' ');
    await user.click(sw);
    expect(sw).toBeChecked();
    expect(requestsTo(admin, 'PATCH')).toHaveLength(1);
    expect(sw).toHaveFocus();
  });

  // Fix round 1, R3: Duplicate goes where New goes; both come back on a connection whose key can write.
  it('a read-only key: no Duplicate in the row menu or the editor menu; another connection has them again', async () => {
    const prod = { id: 'prod', name: 'prod', baseUrl: 'https://prod.test:9180', key: 'k' };
    saveConnections([DEV_CONN, prod], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({
      hash: '#/routes',
      counts: {},
      objects: { routes: ROUTES, upstreams: [{ id: 'u1', name: 'backend' }] },
      replies: { 'routes/r1': (req) => (req.method === 'PATCH' && req.url.origin === 'http://apisix.test:9180' ? json(401, { error_msg: 'invalid method for role viewer' }) : undefined) },
    });
    await screen.findByRole('main');
    const rowMenu = async (name: string) => {
      await user.click(within(await rowOf(name)).getByRole('button', { name: t('table.actionsFor', { name }) }));
      const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
      await user.keyboard('{Escape}');
      return items;
    };
    expect(await rowMenu('beta')).toContain(t('action.duplicate'));
    await user.click(await toggle('alpha'));
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
    expect(await rowMenu('beta')).not.toContain(t('action.duplicate'));
    // The editor's ⋯ menu.
    await user.click(main().getByRole('link', { name: 'beta' }));
    await main().findByRole('heading', { level: 1, name: 'beta' });
    await user.click(main().getByRole('button', { name: t('editor.more') }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).not.toContain(t('action.duplicate'));
    await user.keyboard('{Escape}');
    // Another connection, whose key can write: both are back.
    await user.click(screen.getByRole('button', { name: /^Connection: dev/ }));
    await user.click(await screen.findByRole('menuitem', { name: /prod/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Connection: prod/ })).toBeInTheDocument());
    expect(screen.queryByText(t('readOnly.banner'))).not.toBeInTheDocument();
    expect(await rowMenu('beta')).toContain(t('action.duplicate'));
    await user.click(main().getByRole('link', { name: 'beta' }));
    await main().findByRole('heading', { level: 1, name: 'beta' });
    await user.click(main().getByRole('button', { name: t('editor.more') }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toContain(t('action.duplicate'));
  });

  async function toggle(name: string) {
    return main().findByRole('switch', { name: t('table.status.toggle', { name }) });
  }
});

describe('the Usage filter', () => {
  it('says it is loading, not "no match", until the lists that tell are in', async () => {
    let answer: () => void = () => {};
    const held = new Promise<undefined>((resolve) => (answer = () => resolve(undefined)));
    await open('#/upstreams?f.unused=unused', {
      objects: { routes: ROUTES, upstreams: [{ id: 'u1', name: 'backend' }, { id: 'u2', name: 'spare' }] },
      replies: { routes: () => held },
    });
    expect(await main().findByRole('heading', { name: t('table.search.waiting') })).toBeInTheDocument();
    expect(main().getByText(t('table.search.undecided.loading', { count: 2 }))).toBeInTheDocument();
    answer();
    expect(await main().findByRole('link', { name: 'spare' })).toBeInTheDocument();
    expect(main().queryByRole('link', { name: 'backend' })).not.toBeInTheDocument();
  });

  it('names one that could not be read, and does not claim that nothing matches', async () => {
    await open('#/upstreams?f.unused=unused', {
      objects: { upstreams: [{ id: 'u1', name: 'backend' }, { id: 'u2', name: 'spare' }] },
      replies: { routes: () => json(500, { error_msg: 'etcd down' }) },
    });
    expect(await main().findByText(t('table.search.undecided.failed', { count: 2, lists: t('kind.routes.plural') }))).toBeInTheDocument();
    expect(main().getByRole('region', { name: t('table.empty.noKnownMatch', { plural: t('kind.upstreams.plural') }) })).toBeInTheDocument();
    expect(main().queryByText(t('table.empty.noMatchBody'))).not.toBeInTheDocument();
  });
});

describe('group by host', () => {
  const DAY = 86_400_000;
  const objects = {
    routes: [
      { id: 'r1', name: 'both', hosts: ['b.example', 'a.example'] },
      { id: 'r2', name: 'only-a', host: 'a.example' },
      { id: 'r3', name: 'anywhere', uri: '/*' },
    ],
    ssls: [{ id: 'c1', snis: ['a.example'], validity_end: Math.floor((Date.now() + 10 * DAY) / 1000) }],
  };
  const groupSwitch = () => main().findByRole('switch', { name: t('group.byHost') });
  /** Group headers and route names, top to bottom. */
  const layout = () =>
    within(main().getByRole('table'))
      .getAllByRole('row')
      .slice(1)
      .map((row) => {
        const head = within(row).queryByRole('rowheader');
        return head ? `# ${head.textContent}` : (row.querySelector('.tbl-name')?.textContent ?? '');
      });

  it('lists a route under each of its hosts, host-less ones under (any host), and keeps the choice', async () => {
    const { user, unmount } = await open('#/routes', { objects });
    await main().findByRole('link', { name: 'anywhere' });
    expect(main().queryByRole('rowheader')).not.toBeInTheDocument();
    expect(await groupSwitch()).not.toBeChecked();

    await user.click(await groupSwitch());
    expect(await groupSwitch()).toBeChecked();
    expect(localStorage.getItem('apiaight.table.routes.group')).toBe('host');
    const heads = layout().filter((line) => line.startsWith('# '));
    expect(heads).toHaveLength(3);
    expect(heads[0]).toMatch(/^# a\.example2/);
    expect(heads[1]).toMatch(/^# b\.example1/);
    expect(heads[2]).toBe(`# ${t('group.anyHost')}1`);
    expect(layout().filter((line) => !line.startsWith('# '))).toEqual(['both', 'only-a', 'both', 'anywhere']);

    // Remounted (a reload): still grouped.
    unmount();
    await open('#/routes', { objects });
    expect(await groupSwitch()).toBeChecked();
    await main().findByRole('link', { name: 'anywhere' });
    expect(main().getAllByRole('rowheader')).toHaveLength(3);
  });

  it("heads a host's group with its certificate expiry", async () => {
    const { user } = await open('#/routes', { objects });
    await user.click(await groupSwitch());
    const [a, b] = await main().findAllByRole('rowheader');
    expect(a?.querySelector('.ui-badge')).toHaveClass('expiry--warn');
    expect(b?.querySelector('.ui-badge')).toBeNull();
    expect(b).toHaveTextContent(t('ui.empty'));
  });

  it('switching it off forgets the choice', async () => {
    localStorage.setItem('apiaight.table.routes.group', 'host');
    const { user } = await open('#/routes', { objects });
    expect(await groupSwitch()).toBeChecked();
    await user.click(await groupSwitch());
    expect(await groupSwitch()).not.toBeChecked();
    expect(main().queryByRole('rowheader')).not.toBeInTheDocument();
    expect(localStorage.getItem('apiaight.table.routes.group')).toBeNull();
  });

  it('ignores a stored grouping the kind does not have, and kinds without groupings show no switch', async () => {
    localStorage.setItem('apiaight.table.routes.group', 'nope');
    const { user } = await open('#/routes', { objects });
    expect(await groupSwitch()).not.toBeChecked();
    await main().findByRole('link', { name: 'anywhere' });
    expect(main().queryByRole('rowheader')).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^Upstreams/ }));
    expect(await main().findByRole('heading', { level: 1, name: t('kind.upstreams.plural') })).toBeInTheDocument();
    expect(main().queryByRole('switch', { name: t('group.byHost') })).not.toBeInTheDocument();
  });
});

describe('a deleted object', () => {
  it('reopened (Back, a bookmark) shows "not found", not what was cached of it', async () => {
    const { user } = await open('#/routes/r1');
    await main().findByRole('heading', { level: 1, name: 'alpha' });
    await user.click(main().getByRole('link', { name: t('editor.back', { plural: t('kind.routes.plural') }) }));
    await rowAction(user, 'alpha', t('action.delete'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('delete.confirm', { kind: t('kind.routes.singular') }) }));
    await waitFor(() => expect(main().queryByRole('link', { name: 'alpha' })).not.toBeInTheDocument());
    act(() => {
      window.location.hash = '#/routes/r1';
    });
    expect(await main().findByRole('heading', { level: 1, name: t('editor.notFound.title', { kind: t('kind.routes.singular'), id: 'r1' }) })).toBeInTheDocument();
  });
});
