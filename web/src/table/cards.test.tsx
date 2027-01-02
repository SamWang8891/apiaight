import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item, Kind } from '../api/types';
import { t } from '../i18n';
import { registry, type ColumnDef } from '../resources/registry';
import { pathFor } from '../router/paths';
import { ctxOf, itemOf } from '../test/ctx';
import { onPhone } from '../test/phone';
import { locationOf, renderWithProviders } from '../test/providers';
import { followTaps } from '../ui/doubleTap';
import { titleColumn } from './columns';
import { DataTable, type DataTableProps } from './DataTable';
import type { FilterDef } from './filter';
import { tableStorageKey } from './tableState';

// A list on a phone: cards in the table's place (Cards.tsx), and the controls around them. That they fit a
// screen and a finger is proven in a browser (e2e/phone-lists.spec.ts).

const root = document.documentElement;
beforeAll(followTaps);
beforeEach(() => void (root.dataset.layout = 'phone'));
afterEach(() => {
  delete root.dataset.layout;
  localStorage.clear();
  vi.unstubAllGlobals();
});

const COLUMNS: ColumnDef[] = [
  { id: 'id', header: 'ID', accessor: (item) => item.id, defaultVisible: true, mono: true },
  { id: 'name', header: 'Name', accessor: (item) => item.value.name, defaultVisible: true },
  { id: 'hosts', header: 'Hosts', accessor: (item) => item.value.hosts, defaultVisible: true, mono: true },
  { id: 'priority', header: 'Priority', accessor: (item) => item.value.priority, defaultVisible: true },
  { id: 'vars', header: 'Vars', accessor: (item) => item.value.vars, defaultVisible: false, sortable: false },
  { id: 'size', header: 'Size', accessor: (item) => item.value.size, defaultVisible: false },
];
const ITEMS: Item[] = [
  itemOf('r1', { name: 'web', hosts: ['a.test', 'b.test'], priority: 10, size: 3 }),
  itemOf('r2', { name: 'api', hosts: ['a.test'], priority: 2, size: 1 }),
  itemOf('r3', { name: 'old', priority: 5, size: 2, status: 0 }),
];
const HOST: FilterDef = {
  id: 'host',
  label: 'Host',
  options: () => Array.from({ length: 12 }, (_, i) => ({ value: `h${i}`, label: `h${i}` })),
  matches: () => true,
};
const NOOP = { id: 'noop', label: 'Noop', run: async () => {} };

function renderList(props: Partial<DataTableProps> = {}, path = '/routes') {
  const user = userEvent.setup();
  const ui = <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf()} rowActions={() => [{ id: 'edit', label: 'Edit', onSelect: () => {} }]} items={ITEMS} {...props} />;
  return { user, ...renderWithProviders(ui, { path, counts: {} }) };
}
const store = (state: object) => localStorage.setItem(tableStorageKey('routes'), JSON.stringify(state));

const list = (name = t('kind.routes.plural')) => screen.getByRole('list', { name });
const cards = () => within(list()).getAllByRole('listitem');
const names = () => cards().map((card) => within(card).getAllByRole('link')[0]?.textContent);
const card = (name: string) => screen.getByRole('link', { name }).closest('li') as HTMLElement;
/** A card's labels, top to bottom. */
const labels = (of: HTMLElement) => [...of.querySelectorAll('dt')].map((el) => el.textContent);
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe('a card', () => {
  it('is headed by the name, a link to the object, then has the status and the other columns in their order, as label and value', () => {
    renderList();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(names()).toEqual(['web', 'api', 'old']);
    const web = card('web');
    expect(within(web).getByRole('link', { name: 'web' }).getAttribute('href')).toContain(pathFor('routes', 'r1'));
    expect(labels(web)).toEqual(['ID', 'Hosts', 'Priority']);
    expect([...web.querySelectorAll('dd')].map((el) => [...el.children].map((line) => line.textContent))).toEqual([['r1'], ['a.test', 'b.test'], ['10']]);
    // As it is read out: what it is, its state, its values.
    const order = [within(web).getByRole('link', { name: 'web' }), within(web).getByRole('switch'), web.querySelector('dl')];
    expect([...web.querySelectorAll('a, [role=switch], dl')]).toEqual(order);
  });

  it('keeps its head whatever the Columns menu hides or moves; the status goes with its column', () => {
    store({ visible: ['priority', 'hosts'], order: ['priority', 'hosts', 'status', 'name', 'id', 'vars', 'size'] });
    renderList();
    expect(names()).toEqual(['web', 'api', 'old']);
    expect(labels(card('web'))).toEqual(['Priority', 'Hosts']);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('of every kind is headed by a link to its editor', () => {
    for (const kind of Object.keys(registry) as Kind[]) {
      const { columns } = registry[kind];
      const item = itemOf('o1', { name: 'named', username: 'o1', snis: ['sni.test'] });
      const parent = kind === 'credentials' ? { consumer: 'alice' } : undefined;
      const { unmount } = renderList({ kind, columns, parent, items: [item] }, '/');
      const [head] = within(screen.getByRole('list', { name: registry[kind].plural })).getAllByRole('link');
      expect(head?.getAttribute('href'), kind).toContain(pathFor(kind, 'o1', parent));
      // The name where there is one, wherever its column stands.
      expect(titleColumn(columns).id, kind).toBe(columns.some((c) => c.id === 'name') ? 'name' : columns[0]?.id);
      unmount();
    }
  });

  it('stands under its group’s heading, which names the list; those without a group come last', () => {
    renderList({ groupBy: (item) => (item.value.hosts as string[] | undefined) ?? [], ungroupedLabel: '(any host)' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['a.test2', 'b.test1', '(any host)1']);
    const inGroup = (name: RegExp) => within(screen.getByRole('list', { name })).getAllByRole('link').map((a) => a.textContent);
    expect(inGroup(/^a\.test/)).toEqual(['web', 'api']);
    expect(inGroup(/^b\.test/)).toEqual(['web']);
    expect(inGroup(/^\(any host\)/)).toEqual(['old']);
  });

  it('is an outline while the list loads, which is said', () => {
    renderList({ items: [], loading: true });
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: t('table.loading', { plural: t('kind.routes.plural') }) })).toBeInTheDocument();
  });
});

describe('above the cards', () => {
  it('Sort: by one column, the same one again the other way round, and back to the default order; the button says which', async () => {
    const { user } = renderList();
    const choose = async (name: string) => {
      await user.click(button(/^Sort/));
      await user.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }));
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    };
    await user.click(button(t('table.sort')));
    // What the cards show, in their order; not what can't be sorted by, or is hidden.
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['Name', 'Status', 'ID', 'Hosts', 'Priority', t('table.sort.default')]);
    expect(screen.getByRole('menuitemradio', { name: t('table.sort.default') })).toBeChecked();
    await user.keyboard('{Escape}');

    await choose('Priority');
    expect(names()).toEqual(['api', 'old', 'web']);
    expect(button(t('table.sort.by', { column: 'Priority', direction: t('table.sort.ascending') }))).toHaveTextContent('Priority');
    await choose('Priority');
    expect(names()).toEqual(['web', 'old', 'api']);
    expect(button(t('table.sort.by', { column: 'Priority', direction: t('table.sort.descending') }))).toBeInTheDocument();
    await choose(t('table.sort.default'));
    expect(names()).toEqual(['web', 'api', 'old']);
    expect(button(t('table.sort'))).toBeInTheDocument();
  });

  it('Sort offers the column the list is sorted by even when it is hidden', async () => {
    store({ sort: [{ id: 'size', desc: false }] });
    const { user } = renderList();
    expect(names()).toEqual(['api', 'old', 'web']);
    await user.click(button(t('table.sort.by', { column: 'Size', direction: t('table.sort.ascending') })));
    expect(screen.getByRole('menuitemradio', { name: /^Size/ })).toBeChecked();
  });

  it('Columns: a column shown moves up and down past the hidden ones, its button keeping the focus', async () => {
    store({ order: ['status', 'id', 'name', 'hosts', 'vars', 'size', 'priority'] });
    const { user } = renderList();
    await user.click(button(t('table.columns')));
    const dialog = within(screen.getByRole('dialog'));
    // The head of the card has its place, and so has the status under it.
    expect(dialog.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual(['Status', 'ID', 'Hosts', 'Vars', 'Size', 'Priority']);
    expect(dialog.queryByRole('button', { name: t('table.columns.up', { column: 'Status' }) })).not.toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: t('table.columns.up', { column: 'Vars' }) })).not.toBeInTheDocument();

    const up = () => dialog.getByRole('button', { name: t('table.columns.up', { column: 'Priority' }) });
    await user.click(up());
    expect(labels(card('web'))).toEqual(['ID', 'Priority', 'Hosts']);
    expect(up()).toHaveFocus();
    expect(dialog.getByRole('status')).toHaveTextContent(t('table.columns.moved', { column: 'Priority', position: 2, count: 3 }));
    await user.click(up());
    expect(labels(card('web'))).toEqual(['Priority', 'ID', 'Hosts']);
    // At the top: no further, and the focus stays.
    expect(up()).toHaveAttribute('aria-disabled', 'true');
    await user.click(up());
    expect(labels(card('web'))).toEqual(['Priority', 'ID', 'Hosts']);
    expect(up()).toHaveFocus();
    await user.click(dialog.getByRole('button', { name: t('table.columns.down', { column: 'Priority' }) }));
    expect(labels(card('web'))).toEqual(['ID', 'Priority', 'Hosts']);
  });

  it('Columns: every one can be hidden, as the head of the card stays; Reset brings them back', async () => {
    const { user } = renderList();
    await user.click(button(t('table.columns')));
    const dialog = within(screen.getByRole('dialog'));
    for (const name of ['Status', 'ID', 'Hosts', 'Priority']) await user.click(dialog.getByRole('checkbox', { name }));
    expect(names()).toEqual(['web', 'api', 'old']);
    expect(labels(card('web'))).toEqual([]);
    await user.click(dialog.getByRole('checkbox', { name: 'Size' }));
    expect(labels(card('web'))).toEqual(['Size']);
    await user.click(dialog.getByRole('button', { name: t('table.columns.reset') }));
    expect(labels(card('web'))).toEqual(['ID', 'Hosts', 'Priority']);
  });

  it('the search has a button that clears it; Enter puts the keyboard away', async () => {
    const { user } = renderList();
    const box = screen.getByRole('searchbox');
    expect(screen.queryByRole('button', { name: t('table.search.clear') })).not.toBeInTheDocument();
    await user.type(box, 'api');
    expect(names()).toEqual(['api']);
    expect(screen.getByText(t('table.countFiltered', { shown: 1, total: 3 }))).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(box).not.toHaveFocus();
    expect(box).toHaveValue('api');
    await user.click(button(t('table.search.clear')));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    expect(names()).toEqual(['web', 'api', 'old']);
  });

  it('a filter opens without its field taking the focus: that would bring up the keyboard over the values', async () => {
    const { user } = renderList({ filters: [HOST] });
    await user.click(button(t('table.filter.label', { label: 'Host' })));
    const dialog = screen.getByRole('dialog', { name: 'Host' });
    expect(within(dialog).getByRole('searchbox', { name: t('table.filter.search') })).not.toHaveFocus();
    expect(dialog).toHaveFocus();
  });
});

// With little room below, the page scrolls as one of them opens (useRoomBelow.ts), and it comes up under the finger.
describe('a double tap', () => {
  const tap = (user: ReturnType<typeof userEvent.setup>, target: Element, clientX = 700) => user.pointer({ keys: '[TouchA]', target, coords: { clientX, clientY: 190 } });

  it('on Sort only opens it: the second tap of it, on what came up there, chooses nothing; the next one does', async () => {
    const { user } = renderList();
    await tap(user, button(t('table.sort')));
    await tap(user, screen.getByRole('menuitemradio', { name: 'Hosts' }), 704);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(names()).toEqual(['web', 'api', 'old']);
    await tap(user, screen.getByRole('menuitemradio', { name: 'Name' }), 704);
    expect(names()).toEqual(['api', 'old', 'web']);
  });

  it('on Columns or a filter only opens it; quick taps on what is in it all count', async () => {
    const { user } = renderList({ filters: [HOST] });
    await tap(user, button(t('table.columns')));
    await tap(user, screen.getByText('Priority', { selector: 'label *' }));
    expect(labels(card('web'))).toEqual(['ID', 'Hosts', 'Priority']);
    const down = button(t('table.columns.down', { column: 'ID' }));
    await tap(user, down);
    await tap(user, down);
    expect(labels(card('web'))).toEqual(['Hosts', 'Priority', 'ID']);
    await user.keyboard('{Escape}');

    await tap(user, button(t('table.filter.label', { label: 'Host' })), 300);
    await tap(user, screen.getByText('h0'), 300);
    expect(screen.getByRole('checkbox', { name: 'h0' })).not.toBeChecked();
    await tap(user, screen.getByText('h0'), 300);
    expect(screen.getByRole('checkbox', { name: 'h0' })).toBeChecked();
  });

  // An editor's back arrow: the list comes back at its place, and a card lies where the arrow was. So does one of the next page where its button was.
  it.each<[string, (web: HTMLElement) => Element]>([
    ['name', (web) => within(web).getByRole('link', { name: 'web' })],
    ['checkbox', (web) => within(web).getByRole('checkbox')],
    ['checkbox’s corner', (web) => within(web).getByRole('checkbox').closest('label')!],
    ['switch', (web) => within(web).getByRole('switch')],
    ['menu', (web) => within(web).getByRole('button', { name: t('table.actionsFor', { name: 'web' }) })],
  ])('on what was there before a card does not press the card’s %s; a tap on a card that was there does', async (_what, control) => {
    await tap(userEvent.setup(), document.body, 500);
    const { user, router, admin } = renderList({ bulkActions: [NOOP] });
    const web = card('web');
    const pressed = () => locationOf(router) !== '/routes' || web.querySelector('[role=checkbox][aria-checked=true]') !== null || screen.queryByRole('menu') !== null || admin.requests.some(({ method }) => method !== 'GET');
    await tap(user, control(web), 500);
    expect(pressed()).toBe(false);
    await tap(user, control(web), 500);
    expect(pressed()).toBe(true);
  });

  // The list moves as soon as the switch is pressed: here the row leaves, as with a filter on the status.
  it.each(['phone', 'desktop'])('on a switch whose row leaves changes that one only, however often it is pressed; %s', async (layout) => {
    root.dataset.layout = layout;
    let show: (items: Item[]) => void = () => {};
    function Live() {
      const [items, setItems] = useState(ITEMS);
      show = (next) => act(() => setItems(next));
      return <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf()} rowActions={() => []} items={items} bulkActions={[NOOP]} />;
    }
    const user = userEvent.setup();
    const { admin } = renderWithProviders(<Live />, { path: '/routes', objects: { routes: [] } });
    const toggle = (name: string) => screen.getByRole('switch', { name: t('table.status.toggle', { name }) });
    const written = () => admin.requests.filter(({ method }) => method === 'PATCH').map(({ url }) => url.pathname.split('/').pop());
    await tap(user, toggle('web'), 900);
    show(ITEMS.slice(1));
    await tap(user, toggle('api'), 900);
    await tap(user, toggle('api'), 900);
    expect(written()).toEqual(['r1']);
    // In another place it is for what is there.
    await tap(user, toggle('api'), 940);
    expect(written()).toEqual(['r1', 'r2']);
  });

  it('on a card that was built anew in between, as by going back to the list, is for it both times', async () => {
    const place = () => (card('web').getBoundingClientRect = () => new DOMRect(1000, 100, 400, 200));
    const box = () => within(card('web')).getByRole('checkbox');
    const { user, unmount } = renderList({ bulkActions: [NOOP] });
    place();
    await tap(user, box(), 1100);
    expect(box()).toBeChecked();
    unmount();
    renderList({ bulkActions: [NOOP] });
    await tap(user, box(), 1200);
    expect(box()).toBeChecked();
  });

  it('on a card’s own checkbox selects and deselects it: both were meant for it', async () => {
    const { user } = renderList({ bulkActions: [NOOP] });
    const box = within(card('web')).getByRole('checkbox');
    await tap(user, box, 300);
    expect(box).toBeChecked();
    await tap(user, box, 300);
    expect(box).not.toBeChecked();
  });
});

describe('a selection', () => {
  it('has a bar with the count, the actions and a way out; "Select all" takes what the search leaves', async () => {
    const run = vi.fn(async () => {});
    const { user } = renderList({ bulkActions: [{ ...NOOP, run }] });
    expect(screen.getByText(t('table.selectAll.short'))).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: t('table.selectRow', { name: 'web' }) }));
    const bar = (count: number) => within(screen.getByRole('group', { name: t('table.selected', { count }) }));
    expect(bar(1).getByRole('status')).toHaveTextContent(t('table.selected', { count: 1 }));
    expect(screen.getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) })).toHaveAttribute('aria-checked', 'mixed');
    await user.click(bar(1).getByRole('button', { name: t('table.clearSelection') }));
    expect(screen.queryByRole('group', { name: t('table.selected', { count: 1 }) })).not.toBeInTheDocument();

    await user.type(screen.getByRole('searchbox'), 'a.test');
    await user.click(screen.getByRole('checkbox', { name: t('table.selectAll', { count: 2 }) }));
    await user.click(bar(2).getByRole('button', { name: 'Noop' }));
    expect(run).toHaveBeenCalledExactlyOnceWith([ITEMS[0], ITEMS[1]], expect.any(Function));
  });

  it('says how far an action got while it runs, and can’t be dropped meanwhile', async () => {
    let finish = () => {};
    const { user } = renderList({
      bulkActions: [
        {
          ...NOOP,
          run: async (_items, progress) => {
            progress?.(1, 3);
            await new Promise<void>((resolve) => (finish = resolve));
          },
        },
      ],
    });
    await user.click(screen.getByRole('checkbox', { name: t('table.selectAll', { count: 3 }) }));
    await user.click(button('Noop'));
    expect(screen.getByText(t('table.bulk.progress', { done: 1, total: 3 }))).toBeInTheDocument();
    expect(button(t('table.clearSelection'))).toHaveAttribute('aria-disabled', 'true');
    finish();
    await waitFor(() => expect(screen.queryByText(t('table.bulk.progress', { done: 1, total: 3 }))).not.toBeInTheDocument());
  });
});

// useFocusKept.ts, as for the table: a screen reader's place on a phone is where the focus is.
describe('when what had the focus goes, it is', () => {
  const selectAll = (count: number) => screen.getByRole('checkbox', { name: count === 1 ? t('table.selectAllOne') : t('table.selectAll', { count }) });

  it('on "Select all" after the selection was cleared, and after the filters were', async () => {
    const { user } = renderList({ bulkActions: [NOOP] });
    await user.click(screen.getByRole('checkbox', { name: t('table.selectRow', { name: 'web' }) }));
    await user.click(button(t('table.clearSelection')));
    expect(selectAll(3)).toHaveFocus();
    await user.type(screen.getByRole('searchbox'), 'nothing like it');
    await user.click(button(t('table.clearFilters')));
    expect(selectAll(3)).toHaveFocus();
  });

  it('on the first card’s menu in a list without a selection', async () => {
    const { user } = renderList();
    await user.type(screen.getByRole('searchbox'), 'nothing like it');
    await user.click(button(t('table.clearFilters')));
    expect(button(t('table.actionsFor', { name: 'web' }))).toHaveFocus();
  });

  it('where it was while its card stays, whichever card comes first when the list reloads', () => {
    let reload: (items: Item[]) => void = () => {};
    function Live() {
      const [items, setItems] = useState(ITEMS.slice(1));
      reload = (next) => act(() => setItems(next));
      return <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf()} rowActions={() => []} items={items} bulkActions={[NOOP]} />;
    }
    renderWithProviders(<Live />, { path: '/routes', counts: {} });
    const box = screen.getByRole('checkbox', { name: t('table.selectRow', { name: 'old' }) });
    box.focus();
    reload(ITEMS);
    expect(names()).toEqual(['web', 'api', 'old']);
    expect(box).toHaveFocus();
    reload(ITEMS.slice(0, 1));
    expect(selectAll(1)).toHaveFocus();
  });
});

describe('the pager', () => {
  it('a new page of cards starts at its top, where the focus goes too', async () => {
    const scrolled = vi.fn<(this: Element) => void>();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const { user } = renderList({ items: Array.from({ length: 120 }, (_, i) => itemOf(`r${i + 1}`, { name: `route-${i + 1}` })) });
      await user.click(button(t('table.page.next')));
      expect(names()[0]).toBe('route-51');
      const top = list().closest('[tabindex="-1"]');
      expect(top).toHaveFocus();
      expect(scrolled.mock.contexts.at(-1)).toBe(top);
    } finally {
      // jsdom has none.
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});

describe('turning the phone', () => {
  it('swaps cards and table and loses nothing: what was typed and its focus, the page, the selection', async () => {
    const turn = onPhone();
    const { user } = renderList({ bulkActions: [NOOP], items: Array.from({ length: 120 }, (_, i) => itemOf(`r${i + 1}`, { name: `route-${i + 1}` })) });
    const box = screen.getByRole('searchbox');
    await user.type(box, 'route');
    await user.click(button(t('table.page.next')));
    await user.click(screen.getByRole('checkbox', { name: t('table.selectRow', { name: 'route-60' }) }));
    act(() => box.focus());

    turn(false);
    expect(within(screen.getByRole('table')).getAllByRole('link')[0]).toHaveTextContent('route-51');
    expect(screen.getByRole('checkbox', { name: t('table.selectRow', { name: 'route-60' }) })).toBeChecked();
    expect(screen.getByRole('searchbox')).toBe(box);
    expect(box).toHaveFocus();
    expect(box).toHaveValue('route');

    turn(true);
    expect(names()[0]).toBe('route-51');
    expect(screen.getByRole('group', { name: t('table.selected', { count: 1 }) })).toBeInTheDocument();
  });

  const inRow = (row: HTMLElement | undefined, role: string, name: string) => within(row as HTMLElement).getByRole(role, { name });
  const selectRow = (name: string) => t('table.selectRow', { name });

  it('leaves the focus on the same control of the same row, there and back', () => {
    const turn = onPhone();
    renderList({ bulkActions: [NOOP] });
    for (const [role, name] of [
      ['checkbox', selectRow('api')],
      ['link', 'api'],
      ['button', t('table.actionsFor', { name: 'api' })],
      ['switch', t('table.status.toggle', { name: 'api' })],
    ] as const) {
      for (const phone of [true, false, true]) {
        turn(phone);
        if (document.activeElement === document.body) screen.getByRole(role, { name }).focus();
        expect(screen.getByRole(role, { name }), `${role}, ${phone ? 'cards' : 'table'}`).toHaveFocus();
      }
      act(() => (document.activeElement as HTMLElement).blur());
    }
  });

  it('knows a row that is in two groups by its group', () => {
    const turn = onPhone();
    renderList({ bulkActions: [NOOP], groupBy: (item) => (item.value.hosts as string[] | undefined) ?? [] });
    inRow(screen.getByRole('region', { name: /^b\.test/ }), 'checkbox', selectRow('web')).focus();
    turn(false);
    const group = screen.getByRole('rowheader', { name: /^b\.test/ }).closest('tbody') ?? undefined;
    expect(inRow(group, 'checkbox', selectRow('web'))).toHaveFocus();
  });

  it('leaves the focus on the same button of the selection’s bar, and on "Select all" if it was there', async () => {
    const turn = onPhone();
    const { user } = renderList({ bulkActions: [NOOP] });
    const all = { name: t('table.selectAll', { count: 3 }) };
    screen.getByRole('checkbox', all).focus();
    turn(false);
    expect(screen.getByRole('checkbox', all)).toHaveFocus();
    await user.click(screen.getByRole('checkbox', { name: selectRow('api') }));
    button('Noop').focus();
    turn(true);
    expect(button('Noop')).toHaveFocus();
  });

  // Space there would select every row, where the key was meant for one of them.
  it('never brings the focus to "Select all" from elsewhere: not from a control, nor a row, that the other layout has not', () => {
    const turn = onPhone();
    let without: (items: Item[]) => void = () => {};
    function Live() {
      const [items, setItems] = useState(ITEMS);
      without = setItems;
      return <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf()} rowActions={() => []} items={items} bulkActions={[NOOP]} />;
    }
    renderWithProviders(
      <main tabIndex={-1}>
        <h1 tabIndex={-1}>Routes</h1>
        <Live />
      </main>,
      { path: '/routes', counts: {} },
    );
    const title = screen.getByRole('heading', { level: 1 });
    button(t('table.sort')).focus();
    turn(false);
    expect(title).toHaveFocus();
    screen.getByRole('checkbox', { name: selectRow('old') }).focus();
    act(() => {
      without(ITEMS.slice(0, 2));
      turn(true);
    });
    expect(screen.queryByRole('link', { name: 'old' })).not.toBeInTheDocument();
    expect(title).toHaveFocus();
  });
});
