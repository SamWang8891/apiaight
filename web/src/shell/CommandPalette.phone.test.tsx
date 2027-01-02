import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { pathFor } from '../router/paths';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';
import { json, type FakeAdminOptions } from '../test/fakeAdmin';
import { followTaps } from '../ui/doubleTap';

// The palette on a phone (ui/phone.ts), where it takes the whole screen. How it looks is measured in
// e2e/phone-shell.spec.ts.

beforeAll(async () => {
  followTaps();
  await import('./CommandPalette');
});
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  resetApp();
  delete document.documentElement.dataset.layout;
});

const OBJECTS: Record<string, Obj[]> = {
  routes: [
    { id: 'r1', name: 'shop', uri: '/cart/*' },
    { id: 'r2', name: 'shop-old', uri: '/old/*' },
  ],
  ssls: [{ id: 's1', snis: ['shop.example.com'], validity_end: 1_000_000_000 }],
};

const searchButton = () => screen.getByRole('button', { name: t('palette.open') });
const palette = () => screen.queryByRole('dialog', { name: t('palette.title') });
const box = () => screen.getByRole('combobox', { name: t('palette.input') });
const option = (name: RegExp) => screen.findByRole('option', { name });

async function openPalette(hash = '#/routes', opts: FakeAdminOptions = {}) {
  saveConnections([DEV_CONN], DEV_CONN.id);
  const user = userEvent.setup();
  renderApp({ hash, counts: {}, objects: OBJECTS, ...opts });
  await screen.findByRole('main');
  await user.click(searchButton());
  await screen.findByRole('dialog', { name: t('palette.title') });
  return user;
}

describe('the palette on a phone', () => {
  it('starts with its box, in focus; the button that closes it comes next, and no keys are explained', async () => {
    const user = await openPalette();
    expect(box()).toHaveFocus();
    const buttons = within(palette() as HTMLElement).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([t('ui.close')]);
    // Read in the order they are in on the screen: the box, its button, the results.
    const order = [box(), buttons[0] as HTMLElement, screen.getByRole('listbox')];
    for (const [i, el] of order.slice(1).entries()) expect((order[i] as HTMLElement).compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('.cp-hints')).toBeNull();

    await user.click(buttons[0] as HTMLElement);
    expect(palette()).toBeNull();
    await waitFor(() => expect(searchButton()).toHaveFocus());
  });

  it('a double tap on its button opens it, and no more: its own button, which comes up there, is not pressed', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', counts: {}, objects: OBJECTS });
    await screen.findByRole('main');
    const tap = (target: Element, clientX: number) => user.pointer({ keys: '[TouchA]', target, coords: { clientX, clientY: 28 } });
    await tap(searchButton(), 360);
    await screen.findByRole('dialog', { name: t('palette.title') });
    const close = within(palette() as HTMLElement).getByRole('button', { name: t('ui.close') });
    await tap(close, 364);
    expect(palette()).not.toBeNull();
    // Nor does it take the keyboard away.
    expect(box()).toHaveFocus();
    await act(() => new Promise((later) => setTimeout(later, 600)));
    await tap(close, 364);
    expect(palette()).toBeNull();
  });

  it('takes what is typed as it is, and its keyboard says that Enter goes there', async () => {
    await openPalette();
    expect(box()).toHaveAttribute('autocapitalize', 'none');
    expect(box()).toHaveAttribute('autocorrect', 'off');
    expect(box()).toHaveAttribute('enterkeyhint', 'go');
  });

  it('a finger that scrolls the results leaves the highlight where it is', async () => {
    const user = await openPalette();
    await user.type(box(), 'shop');
    const first = await option(/^shop$/);
    const second = await option(/^shop-old/);
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.pointerMove(second, { pointerType: 'touch', clientX: 20, clientY: 300 });
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.pointerMove(second, { pointerType: 'mouse', clientX: 20, clientY: 301 });
    expect(second).toHaveAttribute('aria-selected', 'true');
  });

  it('a tap on a result’s badge opens the result: in a list of choices the badge is no button of its own', async () => {
    const user = await openPalette();
    await user.type(box(), 'example');
    const row = await option(/^shop\.example\.com/);
    expect(within(row).queryByRole('button')).toBeNull();
    await user.click(within(row).getByText(/^expired /));
    await waitFor(() => expect(window.location.hash).toBe(`#${pathFor('ssls', 's1')}`));
    expect(palette()).toBeNull();
  });

  it('says why a list is missing, which the desktop tells on hover', async () => {
    const user = await openPalette('#/routes', {
      objects: { ...OBJECTS, protos: [] },
      replies: { secrets: (req) => (req.url.searchParams.get('page_size') === '500' ? json(500, { error_msg: 'etcd down' }) : undefined) },
    });
    await user.type(box(), 'shop');
    const failed = await option(new RegExp(`^${t('palette.failed', { plural: t('kind.secrets.plural') })}`));
    expect(failed).toHaveTextContent('etcd down');
  });

  it('Back closes it, as the page under it, which nobody sees, changes; focus is on the button that opened it', async () => {
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', counts: {}, objects: OBJECTS });
    await screen.findByRole('main');
    act(() => {
      window.location.hash = '#/upstreams';
    });
    await screen.findByText('Upstreams', { selector: '[aria-current]' });
    await user.click(searchButton());
    await screen.findByRole('dialog', { name: t('palette.title') });
    act(() => window.history.back());
    await waitFor(() => expect(palette()).toBeNull());
    expect(window.location.hash).toBe('#/routes');
    await waitFor(() => expect(searchButton()).toHaveFocus());
  });
});
