import { act, createEvent, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '../api/types';
import { t } from '../i18n';
import type { ColumnDef } from '../resources/registry';
import { ctxOf, itemOf } from '../test/ctx';
import { renderWithProviders } from '../test/providers';
import { followTaps } from '../ui/doubleTap';
import { DataTable } from './DataTable';

// A press on a status switch whose row came up there only just before. Times and places are set here; that a
// browser has them so is proven in e2e/stray-press.spec.ts.

const ROW = 40;
const NOTE = 30;
let clock = 0;
/** Where the list begins: under the note, if there is one, a test's or the list's own. */
const listTop = () => 100 + (document.querySelector('.note, .tbl-searching') ? NOTE : 0);
let scrolled = 0;
/** How many rows there is room for. */
let room = 0;

const root = document.documentElement;
const rows = () => [...document.querySelectorAll('[data-row]')];
/** How far the page is scrolled on a phone, else the list's frame. As it lays out a list that got shorter, the browser scrolls back. */
const scroll = () => (scrolled = Math.min(scrolled, Math.max(0, rows().length - room) * ROW));
const onPhone = () => root.dataset.layout === 'phone';

beforeAll(followTaps);
beforeEach(() => {
  // Long after the presses of the test before.
  clock += 60_000;
  scrolled = 0;
  room = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  // Every row is as high, and one after the other from the list's top.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const row = this.closest('[data-row]');
    if (row) return new DOMRect(0, listTop() - scroll() + rows().indexOf(row) * ROW, 400, ROW);
    return this.matches('.tbl-scroll') ? new DOMRect(0, listTop() - (onPhone() ? scroll() : 0), 400, 400) : new DOMRect();
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
    return this.matches('.tbl-scroll') && !onPhone() ? scroll() : 0;
  });
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => (onPhone() ? scroll() : 0));
});
afterEach(() => {
  vi.useRealTimers();
  delete root.dataset.layout;
  vi.restoreAllMocks();
});

const COLUMNS: ColumnDef[] = [{ id: 'name', header: 'Name', accessor: (item) => item.value.name, defaultVisible: true }];
const route = (name: string, more = {}) => itemOf(name, { name, ...more });
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((name) => route(name)) as [Item, Item, Item, Item];

const switchOf = (name: string) => screen.getByRole('switch', { name: t('table.status.toggle', { name }) });
/** The middle of the row now at this place, counted from 0. */
const middle = (place: number) => listTop() - scrolled + (place + 0.5) * ROW;

function fire(what: 'pointerDown' | 'click', on: Element, clientY: number, detail = 1): void {
  const event = createEvent[what](on, { clientX: 300, clientY, detail, pointerType: 'touch' });
  Object.defineProperty(event, 'timeStamp', { value: clock });
  fireEvent(on, event);
}
/** A press on a row's switch, in the middle of the row. */
function press(name: string): void {
  const y = middle(rows().indexOf(switchOf(name).closest('[data-row]')!));
  fire('pointerDown', switchOf(name), y);
  fire('click', switchOf(name), y);
}

/** `note`: with one over the list, as while a search still waits for something. */
function renderRows(items: Item[], { loading = false, note = false } = {}) {
  let set: (items: Item[], note: boolean) => void = () => {};
  function Live() {
    const [{ note: noted, ...state }, setState] = useState({ items, loading, note });
    set = (items, note) => setState({ items, loading: false, note });
    return (
      <>
        {noted && <p className="note" />}
        <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf()} rowActions={() => []} {...state} />
      </>
    );
  }
  const { admin } = renderWithProviders(<Live />, { path: '/routes', objects: { routes: [] } });
  return {
    /** The list is loaded anew. */
    show: (items: Item[], note = false) => act(() => set(items, note)),
    /** Whose status was written. */
    written: () => admin.requests.filter(({ method }) => method === 'PATCH').map(({ url }) => url.pathname.split('/').pop()),
  };
}

describe.each(['phone', 'desktop'])('a press on a status switch; %s', (layout) => {
  beforeEach(() => void (root.dataset.layout = layout));

  // First: nothing has been pressed in this file by then.
  it.runIf(layout === 'phone')('counts at once as the list first appears, if nobody has pressed anything yet', () => {
    const { show, written } = renderRows([], { loading: true });
    show([A, B], true);
    // Nor does a note that goes as the list has come.
    show([A, B]);
    press('a');
    expect(written()).toEqual(['a']);
  });

  it('is ignored if the list appeared only just before, and the page was in use: it was not for what came up', () => {
    fire('pointerDown', document.body, 5);
    const { show, written } = renderRows([], { loading: true });
    clock += 5000;
    show([A, B]);
    clock += 299;
    press('a');
    expect(written()).toEqual([]);
    clock += 1;
    press('a');
    expect(written()).toEqual(['a']);
  });

  it.each<[string, Item[], string]>([
    ['a row before it left', [B, C], 'b'],
    ['a row came in before it', [route('0'), A, B, C], 'a'],
    ['it is new there', [D, B, C], 'd'],
    ['the order is another one', [C, B, A], 'a'],
  ])('is ignored for 300 ms if %s', (_how, next, name) => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    show(next);
    clock += 299;
    press(name);
    expect(written()).toEqual([]);
    clock += 1;
    press(name);
    expect(written()).toEqual([name]);
  });

  it('is ignored if the row came there with the change before the last one, still only just before', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    show([B, C]);
    clock += 200;
    show([B, C, D]);
    clock += 50;
    press('b');
    expect(written()).toEqual([]);
  });

  it('counts at once on a row that kept its place, whatever changed below it, and if it got new content', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    show([route('a', { priority: 7 }), B, D]);
    clock += 10;
    press('a');
    press('b');
    expect(written()).toEqual(['a', 'b']);
  });

  it('counts at once after scrolling, with or without a change that left the row where it was', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    scrolled = ROW;
    press('b');
    clock += 5000;
    show([A, B, C, D]);
    scrolled = 2 * ROW;
    clock += 10;
    press('c');
    expect(written()).toEqual(['b', 'c']);
  });

  it('counts at once if the browser scrolled along, so that the row stayed under the finger', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    show([D, A, B, C]);
    scrolled = ROW;
    press('a');
    expect(written()).toEqual(['a']);
  });

  it('is ignored if the list got shorter and was scrolled back by that, so that the row moved under the finger', () => {
    const { show, written } = renderRows([A, B, C, D]);
    clock += 5000;
    room = 2;
    scrolled = 2 * ROW;
    show([A, B, C]);
    clock += 10;
    press('c');
    expect(written()).toEqual([]);
  });

  it.each([
    ['went', true],
    ['came', false],
  ])('is ignored for 300 ms if a note over the list %s with the change, so that the row moved under the finger', (_how, note) => {
    const { show, written } = renderRows([A, B, C], { note });
    clock += 5000;
    show([A, B, C, D], !note);
    clock += 299;
    press('b');
    expect(written()).toEqual([]);
    clock += 1;
    press('b');
    expect(written()).toEqual(['b']);
  });

  it('is ignored for 300 ms after the list’s own note came, with no change of the rows', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const items = [A, B, C, route('d', { service_id: 's1' })];
    const ui = <DataTable kind="routes" columns={COLUMNS} ctx={ctxOf({ loaded: { services: false } })} rowActions={() => []} items={items} />;
    const { admin } = renderWithProviders(ui, { path: '/routes?q=-plugin%3Dgzip', objects: { routes: [] } });
    const writes = () => admin.requests.filter(({ method }) => method === 'PATCH').length;
    clock += 500;
    act(() => void vi.advanceTimersByTime(500));
    expect(document.querySelector('.tbl-searching')).toBeInTheDocument();
    clock += 299;
    press('a');
    expect(writes()).toBe(0);
    clock += 1;
    press('a');
    expect(writes()).toBe(1);
  });

  it('counts at once where the row was under the finger before the note went too', () => {
    const { show, written } = renderRows([A, B, C], { note: true });
    clock += 5000;
    show([A, B, C, D]);
    const low = middle(1) + ROW / 4;
    fire('pointerDown', switchOf('b'), low);
    fire('click', switchOf('b'), low);
    expect(written()).toEqual(['b']);
  });

  it('goes by the row that was there when it began', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    const at = middle(0);
    fire('pointerDown', switchOf('a'), at);
    show([B, C]);
    // Held for long: what is there has been seen by then, but the press was not for it.
    clock += 400;
    fire('click', switchOf('b'), at);
    expect(written()).toEqual([]);

    clock += 5000;
    fire('pointerDown', switchOf('b'), at);
    show([C, B]);
    fire('click', switchOf('b'), at);
    expect(written()).toEqual(['b']);
  });

  it('is ignored if it began where no row was', () => {
    const { written } = renderRows([A, B]);
    clock += 5000;
    fire('pointerDown', document.body, middle(0));
    fire('click', switchOf('a'), middle(0));
    expect(written()).toEqual([]);
  });

  it('is never stopped without a press of its own, as some assistive technology clicks, whatever was pressed before', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    // Two quick presses on a switch (the second finds it busy), and one that became no click, as of a finger that went on to scroll.
    press('a');
    press('a');
    fire('pointerDown', switchOf('a'), middle(0));
    clock += 1000;
    show([B, C]);
    fire('click', switchOf('b'), middle(0));
    fire('click', switchOf('c'), middle(1));
    expect(written()).toEqual(['a', 'b', 'c']);
  });

  it('nor is one that follows a real press at once', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    press('a');
    show([B, C]);
    clock += 150;
    fire('click', switchOf('b'), middle(0));
    fire('click', switchOf('c'), middle(1));
    expect(written()).toEqual(['a', 'b', 'c']);
  });

  it('is never stopped by the keyboard: a key acts on what has the focus', () => {
    const { show, written } = renderRows([A, B, C]);
    clock += 5000;
    show([B, C]);
    fire('click', switchOf('b'), 0, 0);
    expect(written()).toEqual(['b']);
  });
});
