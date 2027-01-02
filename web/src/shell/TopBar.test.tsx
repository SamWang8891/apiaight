import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';
import { GENERAL_TAB, overrideDef } from '../test/editor';
import { onPhone } from '../test/phone';
import { toast } from '../ui';
import { followLayout } from '../ui/phone';

// The shell on a phone: the bar in place of the header, and the sidebar's content in a menu.

const undo: (() => void)[] = [];
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  delete document.documentElement.dataset.layout;
  delete document.documentElement.dataset.theme;
});

const PROD = { id: 'prod', name: 'prod', baseUrl: 'https://prod.test:9180', key: 'prod-key' };

async function open(hash: string, options: Parameters<typeof renderApp>[0] = {}) {
  saveConnections([DEV_CONN, PROD], DEV_CONN.id);
  const app = renderApp({ hash, ...options });
  await screen.findByRole('main');
  return { user: userEvent.setup(), ...app };
}

/** The shell's bar (an editor has a header of its own). */
const bar = () => within(document.querySelector('.shell-bar') as HTMLElement);
const menuButton = () => bar().getByRole('button', { name: t('shell.menu') });
const menu = () => screen.queryByRole('dialog', { name: t('shell.menu') });
const inMenu = () => within(menu() as HTMLElement);
const kind = (name: string) => inMenu().getByRole('link', { name: new RegExp(`^${name}`) });
/** That list is what the page shows: its address changes before it does, and a menu opened in between goes with the old page. */
const shows = (name: string) => bar().findByText(name, { selector: '[aria-current="page"]' });

describe('the bar', () => {
  it('has the menu, where you are, the connection and the search, and nothing else', async () => {
    await open('#/routes');
    expect(bar().getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      t('shell.menu'),
      t('header.connection', { name: 'dev', host: 'apisix.test:9180' }),
      t('palette.open'),
    ]);
    const where = bar().getByRole('navigation', { name: t('shell.breadcrumb') });
    expect(within(where).getByText('Routes')).toHaveAttribute('aria-current', 'page');
    expect(within(where).queryByRole('link')).toBeNull();
    // The sidebar is in the menu, not beside the page too; no keyboard hint is shown.
    expect(screen.queryByRole('navigation', { name: t('shell.nav') })).toBeNull();
    expect(document.querySelector('.shell-bar kbd')).toBeNull();
  });

  it.each([
    ['an object', '#/upstreams/u1', 'Upstreams', '#/upstreams'],
    ['a new object', '#/routes/~new', 'Routes', '#/routes'],
    ['a credential', '#/consumers/jo%20e/credentials/c1', 'Credentials', '#/consumers/jo%20e?tab=credentials'],
    ['a new credential', '#/consumers/jo%20e/credentials/~new', 'Credentials', '#/consumers/jo%20e?tab=credentials'],
  ])('on the page of %s: only the link back to its list', async (_, hash, name, href) => {
    await open(hash);
    const where = within(bar().getByRole('navigation', { name: t('shell.breadcrumb') }));
    expect(where.getAllByRole('link')).toHaveLength(1);
    expect(where.getByRole('link', { name })).toHaveAttribute('href', href);
  });

  it('the way back goes to the list as it was left: its search, its page, its place', async () => {
    const { user } = await open('#/routes?q=api');
    window.location.hash = '#/routes/r1';
    const back = await bar().findByRole('link', { name: 'Routes' });
    // jsdom has no Navigation API, which tells what was shown before.
    const url = (hash: string) => ({ url: `${window.location.href.split('#')[0]}${hash}` });
    vi.stubGlobal('navigation', { currentEntry: { index: 1 }, entries: () => [url('#/routes?q=api'), url('#/routes/r1')] });
    undo.push(() => vi.unstubAllGlobals());
    await user.click(back);
    await waitFor(() => expect(window.location.hash).toBe('#/routes?q=api'));
  });

  it('at an address no page lives at, names the app', async () => {
    await open('#/nowhere/at/all');
    expect(bar().queryByRole('navigation')).toBeNull();
    expect(bar().getByText(t('app.name'))).toBeInTheDocument();
  });

  it('opens the search', async () => {
    const { user } = await open('#/routes');
    await user.click(bar().getByRole('button', { name: t('palette.open') }));
    expect(await screen.findByRole('dialog', { name: t('palette.title') })).toBeInTheDocument();
  });

  it('switches connections', async () => {
    const { user } = await open('#/routes');
    await user.click(bar().getByRole('button', { name: /^Connection: dev/ }));
    await user.click(await screen.findByRole('menuitem', { name: /prod/ }));
    await waitFor(() => expect(bar().getByRole('button', { name: /^Connection: prod/ })).toBeInTheDocument());
  });
});

describe('the menu', () => {
  it('has the kinds with their counts, the theme and the versions', async () => {
    const { user } = await open('#/routes');
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    await user.click(menuButton());
    await waitFor(() => expect(inMenu().getByRole('link', { name: 'Routes 10' })).toHaveAttribute('aria-current', 'page'));
    expect(within(inMenu().getByRole('navigation', { name: t('shell.nav') })).getAllByRole('link')).toHaveLength(12);
    await user.click(within(inMenu().getByRole('group', { name: t('theme.label') })).getByRole('button', { name: t('theme.dark') }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    await waitFor(() => expect(inMenu().getByText('3.20.0')).toBeInTheDocument());
  });

  it('opens on the kind the user is in', async () => {
    const { user } = await open('#/upstreams');
    await user.click(menuButton());
    expect(kind('Upstreams')).toHaveFocus();
  });

  it.each(['its own button', 'Escape', 'the page behind it'])('closes with %s, and focus is back on the menu button', async (how) => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    expect(menu()).not.toBeNull();
    if (how === 'Escape') await user.keyboard('{Escape}');
    else if (how === 'its own button') await user.click(inMenu().getByRole('button', { name: t('ui.close') }));
    else await user.click(document.querySelector('.shell-scrim') as HTMLElement);
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(menuButton()).toHaveFocus());
    expect(window.location.hash).toBe('#/routes');
  });

  it('a link closes it and goes there, with focus on the menu button; the current one too', async () => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    await user.click(kind('Upstreams'));
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
    expect(menu()).toBeNull();
    expect(menuButton()).toHaveFocus();
    await shows('Upstreams');

    const entries = window.history.length;
    await user.click(menuButton());
    await user.click(kind('Upstreams'));
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(menuButton()).toHaveFocus());
    expect(window.location.hash).toBe('#/upstreams');
    // As a link to the page one is on: no second entry to go Back through.
    expect(window.history.length).toBe(entries);
  });

  it('leaves a link opened in a new tab to the browser, and stays', async () => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    // jsdom has no tabs: it would follow the link here.
    let left: boolean | undefined;
    const browser = (e: Event) => {
      left = !e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener('click', browser);
    undo.push(() => window.removeEventListener('click', browser));
    const click = createEvent.click(kind('Upstreams'), { ctrlKey: true });
    fireEvent(kind('Upstreams'), click);
    expect(left).toBe(true);
    expect(menu()).not.toBeNull();
    expect(window.location.hash).toBe('#/routes');
  });

  it('goes when the page changes under it (the browser’s Back), and does not come back with the page', async () => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    await user.click(kind('Upstreams'));
    await shows('Upstreams');
    await user.click(menuButton());
    expect(menu()).not.toBeNull();
    act(() => window.history.back());
    await shows('Routes');
    await waitFor(() => expect(menu()).toBeNull());
    act(() => window.history.forward());
    await shows('Upstreams');
    expect(menu()).toBeNull();
  });

  it('goes when another address is typed over the one it was opened on', async () => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    expect(menu()).not.toBeNull();
    act(() => {
      window.location.hash = '#/protos';
    });
    await waitFor(() => expect(menu()).toBeNull());
    expect(bar().getByText('Protos')).toBeInTheDocument();
  });

  it('a link out of an editor with unsaved changes asks first, over the page; Stay and Discard both leave nothing blocked', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { user } = await open('#/routes/r1', { counts: {}, objects: { routes: [{ id: 'r1', name: 'shop', uri: '/cart/*' }] } });
    const main = within(screen.getByRole('main'));
    await main.findByRole('heading', { level: 1, name: 'shop' });
    await user.keyboard('e');
    await user.type(await main.findByRole('textbox', { name: 'URI' }), 'more');

    await user.click(menuButton());
    await user.click(kind('Upstreams'));
    const question = await screen.findByRole('alertdialog', { name: t('editor.leave.title') });
    expect(menu()).toBeNull();
    await user.click(within(question).getByRole('button', { name: t('ui.cancel') }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(menuButton()).toHaveFocus());
    expect(window.location.hash).toBe('#/routes/r1');
    expect(main.getByRole('textbox', { name: 'URI' })).toHaveValue('/cart/*more');
    // Nothing of the two dialogs is left on the page: it scrolls, takes presses and is read.
    const free = () => {
      expect(document.body.style.pointerEvents).not.toBe('none');
      expect(document.body).not.toHaveAttribute('data-scroll-locked');
      expect(document.getElementById('root') ?? document.body.firstElementChild).not.toHaveAttribute('aria-hidden');
    };
    free();
    await user.type(main.getByRole('textbox', { name: 'URI' }), '!');
    expect(main.getByRole('textbox', { name: 'URI' })).toHaveValue('/cart/*more!');

    await user.click(menuButton());
    await user.click(kind('Upstreams'));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('editor.leave.confirm') }));
    await shows('Upstreams');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    free();
    await user.click(menuButton());
    expect(menu()).not.toBeNull();
  });

  it('a count that failed is marked, as in the sidebar', async () => {
    const { user } = await open('#/routes', { replies: { protos: () => new Response('<html></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }) } });
    await user.click(menuButton());
    await waitFor(() => expect(kind('Protos').querySelector('.shell-nav__count--error')).not.toBeNull());
  });
});

describe('turning the phone', () => {
  it('swaps the frame and leaves the page as it is: what was typed stays', async () => {
    const listeners = new Set<() => void>();
    const query = { matches: true, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: () => {} };
    vi.stubGlobal('matchMedia', () => query);
    followLayout();
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { user } = await open('#/routes/r1', { counts: {}, objects: { routes: [{ id: 'r1', name: 'shop', uri: '/cart/*' }] } });
    const main = within(screen.getByRole('main'));
    await main.findByRole('heading', { level: 1, name: 'shop' });
    await user.keyboard('e');
    const uri = await main.findByRole('textbox', { name: 'URI' });
    await user.type(uri, 'more');
    act(() => {
      query.matches = false;
      for (const listener of listeners) listener();
    });
    expect(screen.getByRole('navigation', { name: t('shell.nav') })).toBeInTheDocument();
    expect(document.querySelector('.shell-bar')).toBeNull();
    expect(main.getByRole('textbox', { name: 'URI' })).toBe(uri);
    expect(uri).toHaveValue('/cart/*more');
    expect(uri).toHaveFocus();
  });

  const object = { counts: {}, objects: { routes: [{ id: 'r1', name: 'shop', uri: '/cart/*' }] } };
  const button = (name: string) => screen.findByRole('button', { name });
  it.each<[string, string, () => Promise<HTMLElement>]>([
    ['the search', '#/routes', () => button(t('palette.open'))],
    ['the connection', '#/routes', () => button(t('header.connection', { name: 'dev', host: 'apisix.test:9180' }))],
    ['the way back in the bar', '#/routes/r1', () => within(screen.getByRole('navigation', { name: t('shell.breadcrumb') })).findByRole('link', { name: 'Routes' })],
    ['an editor’s way back', '#/routes/r1', () => screen.findByRole('link', { name: t('editor.back', { plural: 'Routes' }) })],
    ['Edit', '#/routes/r1', () => button(t('editor.edit'))],
    ['an editor’s menu', '#/routes/r1', () => button(t('editor.more'))],
  ])('leaves the focus on %s, there and back', async (_what, hash, control) => {
    const turn = onPhone();
    await open(hash, object);
    const first = await control();
    act(() => first.focus());
    turn(false);
    const other = await control();
    expect(other).not.toBe(first);
    expect(other).toHaveFocus();
    turn(true);
    expect(await control()).toHaveFocus();
  });

  it('from what the other layout has not, the focus goes to the page: its heading, or all of it', async () => {
    const turn = onPhone();
    await open('#/routes', object);
    menuButton().focus();
    turn(false);
    expect(screen.getByRole('heading', { level: 1, name: 'Routes' })).toHaveFocus();
    act(() => screen.getByRole('link', { name: /^Upstreams/ }).focus());
    turn(true);
    expect(screen.getByRole('heading', { level: 1, name: 'Routes' })).toHaveFocus();
    act(() => {
      window.location.hash = '#/routes/r1';
    });
    await button(t('editor.edit'));
    menuButton().focus();
    turn(false);
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('from an open menu, which closes, the focus goes to its button', async () => {
    const turn = onPhone();
    const { user } = await open('#/routes', object);
    await user.click(bar().getByRole('button', { name: /dev/ }));
    await waitFor(() => expect(screen.getByRole('menu')).toContainElement(document.activeElement as HTMLElement));
    turn(false);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(await button(t('header.connection', { name: 'dev', host: 'apisix.test:9180' }))).toHaveFocus();
  });

  // The question, or the search, stays open; what it was opened from is built anew under it.
  describe.each([
    ['turned once', [false]],
    ['turned there and back', [false, true]],
  ])('%s, what was opened gives the focus back to', (_how, turns) => {
    type User = ReturnType<typeof userEvent.setup>;
    const two = { counts: {}, objects: { routes: [{ id: 'r1', name: 'shop', uri: '/cart/*' }, { id: 'r2', name: 'blog', uri: '/blog/*' }] } };
    const actions = t('table.actionsFor', { name: 'blog' });
    const back = t('editor.back', { plural: 'Routes' });
    const press = async (user: User, name: string) => user.click(await button(name));
    const choose = async (user: User, menuOf: string, item: string) => {
      await press(user, menuOf);
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    const change = async (user: User) => {
      await press(user, t('editor.edit'));
      await user.type(await screen.findByRole('textbox', { name: 'URI' }), 'more');
    };
    it.each<[what: string, hash: string, opener: string, ask: (user: User) => Promise<void>, role?: string]>([
      ['Discard', '#/routes/r1', t('editor.discard'), async (user) => {
        await change(user);
        await press(user, t('editor.discard'));
      }],
      ['an editor’s menu', '#/routes/r1', t('editor.more'), (user) => choose(user, t('editor.more'), t('action.delete'))],
      ['an editor’s way back, with unsaved changes', '#/routes/r1', back, async (user) => {
        await change(user);
        await user.click(await screen.findByRole('link', { name: back }));
      }, 'link'],
      ['a card’s menu', '#/routes', actions, (user) => choose(user, actions, t('action.delete'))],
      ['the bar of what is selected', '#/routes', t('action.delete'), async (user) => {
        await user.click(await screen.findByRole('checkbox', { name: t('table.selectRow', { name: 'blog' }) }));
        await press(user, t('action.delete'));
      }],
      ['the search button', '#/routes', t('palette.open'), (user) => press(user, t('palette.open'))],
    ])('%s', async (_what, hash, opener, ask, role = 'button') => {
      const turn = onPhone();
      undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
      const { user } = await open(hash, two);
      await ask(user);
      const asked = () => document.querySelector('[role=alertdialog], [role=dialog]');
      await waitFor(() => expect(asked()).not.toBeNull());
      for (const phone of turns) turn(phone);
      expect(asked()).not.toBeNull();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(asked()).toBeNull());
      await waitFor(() => expect(screen.getByRole(role, { name: opener })).toHaveFocus());
    });
  });

  it('gives the focus to nothing when nothing had it', async () => {
    const turn = onPhone();
    await open('#/routes', object);
    act(() => (document.activeElement as HTMLElement).blur());
    turn(false);
    expect(document.body).toHaveFocus();
  });
});

describe('server-managed mode', () => {
  it('names this server, with what that means a tap away', async () => {
    renderApp({ config: { adminBase: '/apisix/admin', keyRequired: false } });
    await screen.findByRole('main');
    const user = userEvent.setup();
    await user.pointer([{ keys: '[TouchA>]', target: bar().getByRole('button', { name: location.host }) }, { keys: '[/TouchA]' }]);
    expect(screen.getByRole('tooltip')).toHaveTextContent(t('header.serverManaged'));
  });
});

describe('a toast while the menu is open', () => {
  it('stays where toasts are: the menu is no dialog they make room for', async () => {
    const { user } = await open('#/routes');
    await user.click(menuButton());
    act(() => toast.info('Saved'));
    expect(screen.getByText('Saved').closest('.ui-toast-viewport')).not.toHaveClass('ui-toast-viewport--modal');
  });
});
