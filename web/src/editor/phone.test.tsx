import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef } from '../test/editor';
import { json } from '../test/fakeAdmin';
import { onPhone } from '../test/phone';

// An object's page on a phone: a bar that stays (back, the name, the actions), and under it what tells of
// the object. How it looks is measured in e2e/phone-editors.spec.ts.

const undo: (() => void)[] = [];
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
  delete document.documentElement.dataset.layout;
});

const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', status: 1, upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] }, create_time: 1700000000, update_time: 1700000100 };
const strict = (d: Obj) => (typeof d.uri === 'string' && d.uri.startsWith('/strict') ? [{ path: 'uri', message: 'refused here' }] : []);

async function openRoute(opts: Parameters<typeof openEditor>[1] = {}, name = 'web') {
  undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], validate: strict }));
  const app = await openEditor('#/routes/r1', { objects: { routes: [ROUTE] }, ...opts });
  await main().findByRole('heading', { level: 1, name });
  return app;
}

/** The bar, and what follows it. */
const bar = () => document.querySelector<HTMLElement>('.ed-head')!;
const facts = () => document.querySelector<HTMLElement>('.ed-facts')!;
const named = (el: HTMLElement) => el.getAttribute('aria-label') ?? el.textContent;
/** The bar's controls, in reading order. */
const controls = () => [...bar().querySelectorAll<HTMLElement>('a, button')].map(named);
const button = (name: string) => within(bar()).getByRole('button', { name });
type User = Awaited<ReturnType<typeof openEditor>>['user'];
const tap = (user: User, target: Element) => user.pointer([{ keys: '[TouchA>]', target }, { keys: '[/TouchA]' }]);

describe('the way back', () => {
  it.each([
    ['an object’s page', '#/routes/r1'],
    ['the page that says there is none', '#/routes/gone'],
  ])('from %s leads to the list as it was left: its search, its page, its place', async (_, hash) => {
    const { user } = await openEditor('#/routes?q=web', { objects: { routes: [ROUTE] } });
    window.location.hash = hash;
    const back = await main().findByRole('link', { name: 'Back to Routes' });
    // jsdom has no Navigation API, which tells what was shown before.
    const url = (to: string) => ({ url: `${window.location.href.split('#')[0]}${to}` });
    vi.stubGlobal('navigation', { currentEntry: { index: 1 }, entries: () => [url('#/routes?q=web'), url(hash)] });
    undo.push(() => vi.unstubAllGlobals());
    await tap(user, back);
    await waitFor(() => expect(window.location.hash).toBe('#/routes?q=web'));
  });
});

describe('the header', () => {
  it('locked: back, the name, Edit and the menu in the bar; the state, id and times under it', async () => {
    await openRoute();
    expect(controls()).toEqual(['Back to Routes', t('editor.edit'), t('editor.more')]);
    expect(within(bar()).queryByText(t('editor.locked'))).toBeNull();
    expect(bar().nextElementSibling).toBe(facts());
    expect(facts()).toHaveTextContent(t('editor.locked'));
    expect(facts()).toHaveTextContent(t('table.status.enabled'));
    expect(facts()).toHaveTextContent('r1');
    // No keyboard, no key cap.
    expect(bar().querySelector('kbd')).toBeNull();
  });

  it('editing: Discard and Save in the bar; the status’s switch and "Unsaved changes" under it', async () => {
    const { user } = await openRoute();
    await tap(user, button(t('editor.edit')));
    expect(controls()).toEqual(['Back to Routes', t('editor.discard'), t('editor.save'), t('editor.more')]);
    expect(within(facts()).getByRole('switch')).toBeChecked();
    expect(facts()).not.toHaveTextContent(t('editor.unsaved'));
    await user.type(main().getByRole('textbox', { name: 'URI' }), 'b');
    expect(facts()).toHaveTextContent(t('editor.unsaved'));
  });

  it('a long name goes on in a second line after a mark in it, and is one name all the same', async () => {
    const name = 'mobile_app.eu/v2';
    await openRoute({ objects: { routes: [{ ...ROUTE, name }] } }, name);
    expect(within(bar()).getByRole('heading', { level: 1, name }).innerHTML).toBe('mobile_<wbr>app.<wbr>eu/<wbr>v2');
  });

  it('Edit gives the focus to Save, not to a field: its keyboard would cover half of the page', async () => {
    const { user } = await openRoute();
    await tap(user, button(t('editor.edit')));
    expect(button(t('editor.save'))).toHaveFocus();
  });

  it('with Save anyway: the menu stays with the name, the three buttons follow; Save keeps its focus', async () => {
    const { user } = await openRoute();
    await tap(user, button(t('editor.edit')));
    const uri = main().getByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/strict');
    const save = button(t('editor.save'));
    await user.click(save);
    await waitFor(() => expect(controls()).toEqual(['Back to Routes', t('editor.more'), t('editor.discard'), t('editor.anyway.action'), t('editor.save')]));
    expect(button(t('editor.save'))).toBe(save);
  });

  it('a tap tells the exact time of the last change, and what locked means, without a key to press', async () => {
    const { user } = await openRoute();
    await tap(user, within(facts()).getByText(/^Updated /));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('2023-11-1');
    await tap(user, within(facts()).getByText(t('editor.locked')));
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(t('editor.lockedHintPhone')));
  });

  it('a read-only key: a tap on Edit says why it is off', async () => {
    // The key is found read-only by the first write APISIX refuses.
    const { user } = await openRoute({
      replies: { 'routes/r1': (req) => (req.method === 'PUT' ? json(401, { error_msg: 'failed to check token', description: 'invalid method for role viewer' }) : undefined) },
    });
    await tap(user, button(t('editor.edit')));
    await user.type(main().getByRole('textbox', { name: 'URI' }), 'b');
    await user.click(button(t('editor.save')));
    await waitFor(() => expect(button(t('editor.save'))).toHaveAttribute('aria-disabled', 'true'));
    await user.click(button(t('editor.discard')));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('editor.leave.confirm') }));
    const edit = await waitFor(() => {
      const found = bar().querySelector<HTMLElement>('.ed-tipwrap');
      if (!found) throw new Error('Edit is not off');
      return found;
    });
    await tap(user, edit);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(t('editor.readOnlyKey'));
  });
});

// A toast says so at the bottom of the page, and the bar covers its top: in a field WebKit brings only the cursor into view (ui/focusInView.ts).
it.each([
  ['on another tab', true],
  ['typed in last', false],
])('a refused Save brings the field %s into view, not only its cursor', async (_, elsewhere) => {
  // jsdom has no scrollIntoView.
  const scrolled = vi.fn<(this: Element) => void>();
  Element.prototype.scrollIntoView = scrolled;
  undo.push(() => delete (Element.prototype as Partial<Element>).scrollIntoView);
  const { user } = await openRoute();
  await tap(user, button(t('editor.edit')));
  const uri = () => main().getByRole('textbox', { name: 'URI' });
  await user.clear(uri());
  await user.type(uri(), '/strict');
  if (elsewhere) await tap(user, main().getByRole('tab', { name: 'JSON' }));
  scrolled.mockClear();
  await tap(user, button(t('editor.save')));
  await waitFor(() => expect(uri()).toHaveFocus());
  expect(scrolled.mock.contexts).toContain(uri());
});

it('turning the phone swaps the header; the field typed in, its text and its focus stay', async () => {
  const turn = onPhone();
  const { user } = await openRoute();
  await user.click(button(t('editor.edit')));
  const uri = main().getByRole('textbox', { name: 'URI' });
  await user.type(uri, 'more');
  turn(false);
  expect(document.querySelector('.ed-facts')).toBeNull();
  expect(within(bar()).getByText(t('editor.unsaved'))).toBeInTheDocument();
  expect(main().getByRole('textbox', { name: 'URI' })).toBe(uri);
  expect(uri).toHaveValue('/amore');
  expect(uri).toHaveFocus();
});
