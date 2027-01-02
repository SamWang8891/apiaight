// The search box in a table: conditions narrow the rows, the suggestions and their keyboard, and what
// the list says of rows a condition can't decide on.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '../api/types';
import { t } from '../i18n';
import { routeColumns } from '../resources/routes/columns';
import { routeFilters } from '../resources/routes/filters';
import type { Ctx } from '../resources/ctx';
import { ctxOf, itemOf } from '../test/ctx';
import { pluginReplies } from '../test/plugins';
import { renderWithProviders } from '../test/providers';
import { DataTable } from './DataTable';

const ITEMS = [
  itemOf('r1', { name: 'one', host: 'api.test', plugins: { 'key-auth': {} } }),
  itemOf('r2', { name: 'two', host: 'shop.test', plugins: { cors: {}, 'key-auth': { _meta: { disable: true } } } }),
  itemOf('r3', { name: 'three', service_id: 's1' }),
];
const CTX = ctxOf({ routes: ITEMS, services: [itemOf('s1', { name: 'web', plugins: { 'key-auth': {} } })] });

/** `plugins`: APISIX answers the plugin list, which a search by word reads; without it that list fails to load. */
function show({ items = ITEMS, ctx = CTX, path = '/routes', plugins = false }: { items?: Item[]; ctx?: Ctx; path?: string; plugins?: boolean } = {}) {
  const user = userEvent.setup();
  const admin = { counts: {}, replies: plugins ? pluginReplies() : {} };
  return { user, ...renderWithProviders(<DataTable kind="routes" items={items} columns={routeColumns} filters={routeFilters} ctx={ctx} rowActions={() => []} />, { path, ...admin }) };
}

const box = () => screen.getByRole<HTMLInputElement>('searchbox');
/** The rows' names: each row's first link. */
const names = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('link')[0]?.textContent);
const options = () => screen.queryAllByRole('option').map((o) => o.querySelector('.tbl-suggest__text')?.textContent);
const active = () => box().getAttribute('aria-activedescendant');
const activeText = () => document.getElementById(active() ?? '')?.querySelector('.tbl-suggest__text')?.textContent;

describe('conditions in the list', () => {
  it('narrow the rows, with words, and are kept in the URL', async () => {
    const { user, router } = show();
    await user.type(box(), '-plugin=key-auth');
    expect(names()).toEqual(['two']);
    expect(screen.getByText(t('table.countFiltered', { shown: 1, total: 3 }))).toBeInTheDocument();
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('q')).toBe('-plugin=key-auth'));
    await user.clear(box());
    await user.type(box(), 'plugin=key-auth host:api one');
    expect(names()).toEqual(['one']);
  });

  it('are read from the URL', () => {
    show({ path: `/routes?q=${encodeURIComponent('plugin=key-auth')}` });
    expect(box()).toHaveValue('plugin=key-auth');
    expect(names()).toEqual(['one', 'three']);
    // Nothing pops up over a list that opens with a search in its URL.
    expect(options()).toEqual([]);
  });

  it('narrow nothing until they have a value', async () => {
    const { user } = show();
    await user.type(box(), 'host=');
    expect(names()).toEqual(['one', 'two', 'three']);
    expect(screen.queryByText(t('table.countFiltered', { shown: 3, total: 3 }))).toBeNull();
  });

  it('say how many rows can’t be told, and why; loading is not "no match"', () => {
    const loading = show({ path: '/routes?q=plugin%3Dgzip', ctx: ctxOf({ routes: ITEMS, loaded: { services: false } }) });
    expect(screen.getByText(t('table.search.undecided.loading', { count: 1 }))).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('table.search.waiting') })).toBeInTheDocument();
    loading.unmount();
    show({ path: '/routes?q=-plugin%3Dgzip', ctx: ctxOf({ routes: ITEMS, loaded: { services: false }, failed: { services: true } }) });
    expect(names()).toEqual(['one', 'two']);
    expect(screen.getByText(t('table.search.undecided.failed', { count: 1, lists: t('kind.services.plural') }))).toBeInTheDocument();
  });

  // Over rows it would push them down and let them go again, and a list just put back at its place with them.
  describe('over rows it is said that something still loads once that has taken half a second', () => {
    afterEach(() => vi.useRealTimers());
    const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    const note = () => screen.queryByText(t('table.search.undecided.loading', { count: 1 }));
    /** The list, loaded or not, and whether the services are, which say whether the third route has the plugin. */
    function open(loaded: boolean) {
      let set: (now: { loaded: boolean; services: boolean }) => void = () => {};
      function Live() {
        const [now, setNow] = useState({ loaded, services: false });
        set = setNow;
        return <DataTable kind="routes" items={now.loaded ? ITEMS : []} loading={!now.loaded} columns={routeColumns} filters={routeFilters} ctx={ctxOf({ routes: ITEMS, loaded: { services: now.services } })} rowActions={() => []} />;
      }
      renderWithProviders(<Live />, { path: '/routes?q=-plugin%3Dgzip', counts: {} });
      return (now: { services: boolean }) => act(() => set({ loaded: true, ...now }));
    }

    it('not before, nor ever if it has loaded by then', () => {
      vi.useFakeTimers();
      const now = open(true);
      expect(names()).toEqual(['one', 'two']);
      pass(499);
      expect(note()).toBeNull();
      pass(1);
      expect(note()).toBeInTheDocument();
      now({ services: true });
      expect(note()).toBeNull();
      expect(names()).toEqual(['one', 'two', 'three']);
      now({ services: false });
      pass(300);
      now({ services: true });
      pass(1000);
      expect(note()).toBeNull();
    });

    it('counted from when the rows are there', () => {
      vi.useFakeTimers();
      const now = open(false);
      pass(3000);
      now({ services: false });
      pass(499);
      expect(note()).toBeNull();
      pass(1);
      expect(note()).toBeInTheDocument();
    });

    it('so with the plugin list, which a search by word reads', async () => {
      const held = { plugins: () => new Promise<undefined>(() => {}) };
      renderWithProviders(<DataTable kind="routes" items={ITEMS} columns={routeColumns} ctx={CTX} rowActions={() => []} />, { path: '/routes?q=one', counts: {}, replies: held });
      expect(names()).toEqual(['one']);
      expect(screen.queryByText(t('table.search.plugins'))).toBeNull();
      expect(await screen.findByText(t('table.search.plugins'))).toBeInTheDocument();
    });
  });

  it('a quick filter says it the same way', () => {
    show({ path: '/routes?f.plugin=key-auth', ctx: ctxOf({ routes: ITEMS, loaded: { services: false }, failed: { services: true } }) });
    expect(names()).toEqual(['one', 'two']);
    expect(screen.getByText(t('table.search.undecided.failed', { count: 1, lists: t('kind.services.plural') }))).toBeInTheDocument();
  });

  it('a field the list doesn’t have is named when nothing matches, with the fields it has', async () => {
    const { user } = show({ plugins: true });
    await user.type(box(), 'hots=api.test');
    const none = await screen.findByRole('region', { name: t('table.empty.noMatch', { plural: t('kind.routes.plural') }) });
    expect(none).toHaveTextContent('“hots” is not a field here');
    expect(none).toHaveTextContent('host, uri, plugin, plugin-off');
  });
});

describe('suggestions', () => {
  it('complete a field, then its value, from the keyboard', async () => {
    const { user } = show();
    await user.type(box(), 'plugi');
    expect(options()).toEqual(['plugin', 'plugin-off', 'plugin-config']);
    expect(active()).toBeNull();
    await user.keyboard('{ArrowDown}');
    expect(activeText()).toBe('plugin');
    await user.keyboard('{Enter}');
    expect(box()).toHaveValue('plugin=');
    expect(options()).toEqual(['cors', 'key-auth']);
    expect(screen.getByRole('option', { name: 'key-auth 2' })).toBeInTheDocument();
    await user.keyboard('{ArrowUp}');
    expect(activeText()).toBe('key-auth');
    await user.keyboard('{Tab}');
    expect(box()).toHaveValue('plugin=key-auth ');
    expect(box()).toHaveFocus();
    expect(options()).toEqual([]);
    expect(names()).toEqual(['one', 'three']);
    // Typing goes on where the value ended.
    await user.keyboard('api');
    expect(box()).toHaveValue('plugin=key-auth api');
  });

  it('complete the word the caret is in, leaving the caret after it', async () => {
    const { user } = show();
    await user.type(box(), 'ho one');
    box().setSelectionRange(2, 2);
    await user.keyboard('s');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box()).toHaveValue('host= one');
    expect(box().selectionStart).toBe(5);
  });

  it('↓ in an empty box and the button list every field; the button and Escape close them', async () => {
    const { user } = show();
    await user.click(box());
    expect(options()).toEqual([]);
    await user.keyboard('{ArrowDown}');
    expect(options()).toEqual(['host', 'uri', 'plugin', 'plugin-off', 'method', 'status', 'name', 'service', 'upstream', 'node', 'health', 'plugin-config', 'label', 'addr', 'desc', 'id']);
    expect(activeText()).toBe('host');
    await user.keyboard('{Escape}');
    expect(options()).toEqual([]);
    const button = screen.getByRole('button', { name: t('table.suggest.help') });
    await user.click(button);
    expect(options()).toHaveLength(16);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // A popup's trigger, not the toggle of a collapsible part of the page.
    expect(button).toHaveAttribute('aria-haspopup', 'listbox');
    expect(box()).toHaveFocus();
    await user.click(button);
    expect(options()).toEqual([]);
  });

  it('Escape closes them first, then clears the box', async () => {
    const { user } = show();
    await user.type(box(), 'host=');
    expect(options()).toEqual(['api.test', 'shop.test', t('table.suggest.unset')]);
    await user.keyboard('{Escape}');
    expect(options()).toEqual([]);
    expect(box()).toHaveValue('host=');
    await user.keyboard('{Escape}');
    expect(box()).toHaveValue('');
  });

  it('Enter with none chosen closes them and keeps the text; leaving the box closes them', async () => {
    const { user } = show();
    await user.type(box(), 'host=a');
    expect(options()).toEqual(['api.test']);
    await user.keyboard('{Enter}');
    expect(options()).toEqual([]);
    expect(box()).toHaveValue('host=a');
    await user.keyboard('p');
    expect(options()).toEqual(['api.test']);
    await user.tab();
    expect(options()).toEqual([]);
    expect(box()).toHaveValue('host=ap');
  });

  it('a click takes one, and "not set" finds what has none', async () => {
    const { user } = show();
    await user.type(box(), 'host=');
    await user.click(screen.getByRole('option', { name: `${t('table.suggest.unset')} 1` }));
    expect(box()).toHaveValue('host="" ');
    expect(names()).toEqual(['three']);
  });

  it('writing the value that is there already moves the caret now, not at a later key', async () => {
    const items = [itemOf('a', { host: 'shop' }), itemOf('b', { host: 'shop-2' })];
    const { user } = show({ items });
    await user.type(box(), 'host=shop x');
    await user.keyboard('{ArrowLeft}{ArrowLeft}{ArrowDown}');
    expect(activeText()).toBe('shop');
    await user.keyboard('{Enter}{Escape}{End}yz');
    expect(box()).toHaveValue('host=shop xyz');
  });

  it('only the arrow keys choose one: not a moved caret, nor the pointer over the list', async () => {
    const { user } = show();
    await user.type(box(), 'host:sh');
    await user.keyboard('{ArrowDown}');
    expect(activeText()).toBe('shop.test');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(options()).toHaveLength(3);
    expect(active()).toBeNull();
    await user.hover(screen.getAllByRole('option')[1]!);
    await user.tab();
    expect(box()).toHaveValue('host:sh');
  });

  it('a value with line breaks, which an input drops, is written and found with spaces', async () => {
    const { user } = show({ items: [itemOf('a', { name: 'a', desc: 'first line\n  second line' }), itemOf('b', { name: 'b' })] });
    await user.type(box(), 'desc=');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(box()).toHaveValue('desc="first line second line" ');
    expect(names()).toEqual(['a']);
    await user.keyboard('a');
    expect(names()).toEqual(['a']);
  });

  it('the keys of an input method’s own window are left to it', async () => {
    const { user } = show();
    await user.type(box(), 'host=');
    // Safari sends the key that ends a composition after it: keyCode 229 is all that tells.
    fireEvent.keyDown(box(), { key: 'Escape', keyCode: 229 });
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(options()).toHaveLength(3);
  });

  it('are a listbox the search box names', async () => {
    const { user } = show();
    expect(box()).toHaveAttribute('aria-autocomplete', 'list');
    await user.type(box(), 'host=');
    const list = screen.getByRole('listbox', { name: t('table.suggest.values', { field: 'host' }) });
    expect(box()).toHaveAttribute('aria-controls', list.id);
    expect(screen.getByText(t('table.suggest.count', { count: 3 }))).toBeInTheDocument();
    await user.type(box(), 'a');
    expect(options()).toHaveLength(1);
    expect(screen.getByText(t('table.suggest.count.one'))).toBeInTheDocument();
  });
});
