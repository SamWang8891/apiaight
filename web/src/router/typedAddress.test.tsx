// An address the router did not change itself: typed in the address bar, or a bookmark of the app. Set
// through window.location here, as the browser does it: a new history entry, without the router's state.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import App from '../App';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef } from '../test/editor';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
});

const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } };

/** Moves in the browser's history arrive a task later, and holding one takes another move. */
const moved = (change: () => void) =>
  act(async () => {
    change();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
const type = (hash: string) => moved(() => void (window.location.hash = hash));
const uriBox = () => main().findByRole('textbox', { name: 'URI' });
const question = () => screen.findByRole('alertdialog', { name: t('editor.leave.title') });

async function open(hash: string) {
  undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
  const app = await openEditor(hash, { objects: { routes: [ROUTE], services: [] } });
  const answer = async (name: string) => app.user.click(within(await question()).getByRole('button', { name }));
  /** Waits for route r1's page, and changes it. */
  const edit = async () => {
    await main().findByRole('heading', { level: 1, name: 'web' });
    await app.user.keyboard('e');
    await app.user.type(await uriBox(), '/mine');
  };
  return { ...app, answer, edit };
}

describe('a typed address', () => {
  it('asks while there is unsaved work, like a link: Cancel stays, with the draft and the address; Discard goes there', async () => {
    const { answer, edit } = await open('#/routes/r1');
    await edit();
    await type('#/services');
    await question();
    expect(window.location.hash).toBe('#/routes/r1');
    await answer(t('ui.cancel'));
    expect(await uriBox()).toHaveValue('/a/mine');

    await type('#/services');
    await answer(t('editor.leave.confirm'));
    await waitFor(() => expect(window.location.hash).toBe('#/services'));
    expect(await main().findByRole('heading', { level: 1, name: 'Services' })).toBeInTheDocument();
  });

  it('goes there at once when nothing is unsaved, and for another tab of the page', async () => {
    const { edit } = await open('#/services');
    await type('#/routes/r1');
    await edit();
    await type('#/routes/r1?tab=json');
    expect(main().getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(main().getByText(t('editor.unsaved'))).toBeInTheDocument();
  });

  it('is an entry of its own, with a place and a page of the list of its own', async () => {
    await open('#/services');
    const key = () => (window.history.state as { key?: string }).key;
    await type('#/routes');
    const first = key();
    await type('#/services');
    expect(first).toEqual(expect.any(String));
    expect(key()).toEqual(expect.any(String));
    expect(key()).not.toBe(first);
    await moved(() => window.history.back());
    expect(key()).toBe(first);
  });

  it('has the app, not the browser, put back the place it was left at', async () => {
    await open('#/services');
    // As WebKit has it for such an entry, whatever the one before it was told; jsdom has neither.
    window.history.scrollRestoration = 'auto';
    await type('#/routes');
    expect(window.history.scrollRestoration).toBe('manual');
  });

  it('Back from a page opened by one asks too, and Cancel leaves the page its address', async () => {
    const { user, answer, edit } = await open('#/services');
    await user.click(within(screen.getByRole('navigation', { name: 'Resources' })).getByRole('link', { name: /^Routes/ }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    await type('#/routes/r1');
    await edit();
    await moved(() => window.history.back());
    await question();
    expect(window.location.hash).toBe('#/routes/r1');
    await answer(t('ui.cancel'));
    expect(await uriBox()).toHaveValue('/a/mine');

    await moved(() => window.history.back());
    await answer(t('editor.leave.confirm'));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
  });

  it('that is the page’s own (its bookmark) changes nothing, and Back still counts right', async () => {
    const { user, edit } = await open('#/routes');
    await user.click(await main().findByRole('link', { name: 'web' }));
    await edit();
    // The browser puts the entry again in its own place, without the router's state (jsdom ignores the same address).
    await moved(() => {
      window.history.replaceState(null, '');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    expect(await uriBox()).toHaveValue('/a/mine');
    await moved(() => window.history.back());
    await question();
    expect(window.location.hash).toBe('#/routes/r1');
  });
});

// The first entry of a loaded page: the browser brings it without a key as well.
describe('the app opened anew', () => {
  const key = () => (window.history.state as { key?: string } | null)?.key;
  const services = () => screen.findByRole('heading', { level: 1, name: 'Services' });

  it('has an entry with a place and a page of its own, which a reload finds again', async () => {
    const { unmount } = await open('#/services');
    const first = key();
    expect(first).toEqual(expect.any(String));
    unmount();
    render(<App />);
    await services();
    expect(key()).toBe(first);

    // Opened by a bookmark, in the same tab.
    const { unmount: close } = await open('#/services');
    expect(key()).toEqual(expect.any(String));
    expect(key()).not.toBe(first);
    close();
  });

  it('keeps what else the entry holds', async () => {
    window.history.replaceState({ usr: { a: 1 }, idx: 3 }, '', '/#/services');
    const { unmount } = await open('#/services');
    unmount();
    window.history.replaceState({ usr: { a: 1 }, idx: 3 }, '', '/#/services');
    render(<App />);
    await services();
    expect(window.history.state).toEqual({ usr: { a: 1 }, idx: 3, key: expect.any(String) as string });
  });
});
