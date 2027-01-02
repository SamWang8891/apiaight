import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { dismissToast, getToasts } from '../ui/toast';
import type { ServerConfig } from './bootstrap';
import { ConnectionsProvider, createConnectionStore, needsKey, STORAGE_KEYS, useConnections } from './store';

const KEY = 'sk-very-secret-admin-key';

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function setup(server?: ServerConfig) {
  const store = createConnectionStore(server);
  const wrapper = ({ children }: { children: ReactNode }) => <ConnectionsProvider store={store}>{children}</ConnectionsProvider>;
  return renderHook(() => useConnections(), { wrapper });
}

const staging = { name: 'staging', baseUrl: 'http://10.0.0.5:9180', key: KEY };

/** Every name and value in localStorage, as one string. */
function everythingInLocalStorage(): string {
  let all = '';
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i) ?? '';
    all += `${name}=${localStorage.getItem(name)}\n`;
  }
  return all;
}

/** The connection that a new tab starts on, as localStorage names it: never with its key. */
const startsOn = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.active) ?? 'null') as unknown;

describe('useConnections (static mode)', () => {
  it('starts empty, not server-managed', () => {
    const { result } = setup();
    expect(result.current.list).toEqual([]);
    expect(result.current.active).toBeUndefined();
    expect(result.current.serverManaged).toBe(false);
    expect(result.current.keyRequired).toBe(false);
  });

  it('add() mints a new id each time, makes the connection active and returns it', () => {
    const { result } = setup();
    let first!: ReturnType<typeof result.current.add>;
    let second!: ReturnType<typeof result.current.add>;
    act(() => {
      first = result.current.add(staging, true);
    });
    act(() => {
      second = result.current.add(staging, true);
    });
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.id).not.toBe(first.id);
    expect(first).toMatchObject(staging);
    expect(result.current.list.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(result.current.active?.id).toBe(second.id);
    expect(startsOn()).toEqual({ id: second.id, name: staging.name, baseUrl: staging.baseUrl });
  });

  it('add(..., true) keeps the key in localStorage, so a new tab still has it', () => {
    const { result } = setup();
    act(() => {
      result.current.add(staging, true);
    });
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain(KEY);
    sessionStorage.clear();
    const reopened = setup();
    expect(reopened.result.current.active).toMatchObject(staging);
    expect(needsKey(reopened.result.current.active!)).toBe(false);
  });

  it('add(..., false) never writes the key to localStorage; it lives in sessionStorage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = setup();
    let added!: ReturnType<typeof result.current.add>;
    act(() => {
      added = result.current.add(staging, false);
    });
    // Every write to localStorage, not only the final state.
    const localWrites = setItem.mock.calls.filter((_, i) => setItem.mock.contexts[i] === localStorage);
    expect(localWrites.length).toBeGreaterThan(0);
    for (const [, value] of localWrites) expect(value).not.toContain(KEY);
    expect(everythingInLocalStorage()).not.toContain(KEY);
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEYS.sessionKeys)!)).toEqual({ [added.id]: { key: KEY, baseUrl: staging.baseUrl } });
    expect(result.current.active?.key).toBe(KEY);

    // A reload in the same tab keeps the key...
    const reloaded = setup();
    expect(reloaded.result.current.active?.key).toBe(KEY);
    expect(needsKey(reloaded.result.current.active!)).toBe(false);
    // ...a new tab lists the connection but needs its key again.
    sessionStorage.clear();
    const newTab = setup();
    expect(newTab.result.current.list).toHaveLength(1);
    expect(newTab.result.current.active).toMatchObject({ name: 'staging', baseUrl: staging.baseUrl });
    expect(newTab.result.current.active?.key).toBeUndefined();
    expect(needsKey(newTab.result.current.active!)).toBe(true);
  });

  it('treats corrupt storage as empty, never crashing', () => {
    localStorage.setItem(STORAGE_KEYS.connections, '{not json');
    localStorage.setItem(STORAGE_KEYS.active, 'whatever');
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, '[1,');
    const { result } = setup();
    expect(result.current.list).toEqual([]);
    expect(result.current.active).toBeUndefined();
  });

  it('drops saved entries of the wrong shape and keeps the rest', () => {
    localStorage.setItem(
      STORAGE_KEYS.connections,
      JSON.stringify([{ id: 'ok', name: 'ok', baseUrl: 'http://a' }, { id: 1 }, null, 'x', { id: 'k', name: 'k', baseUrl: 'http://b', key: 7 }]),
    );
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify(['not a map']));
    const { result } = setup();
    expect(result.current.list.map((c) => c.id)).toEqual(['ok']);
  });

  it('remove() of the active connection clears active, and forgets its session key', () => {
    const { result } = setup();
    let added!: ReturnType<typeof result.current.add>;
    act(() => {
      result.current.add({ name: 'one', baseUrl: 'http://one' }, true);
      added = result.current.add(staging, false);
    });
    act(() => result.current.remove(added.id));
    expect(result.current.active).toBeUndefined();
    expect(result.current.list.map((c) => c.name)).toEqual(['one']);
    expect(localStorage.getItem(STORAGE_KEYS.active)).toBeNull();
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys) ?? '').not.toContain(KEY);
  });

  it('setActive() switches and persists; disconnect() leaves the list as it is', () => {
    const { result } = setup();
    let one!: ReturnType<typeof result.current.add>;
    act(() => {
      one = result.current.add({ name: 'one', baseUrl: 'http://one' }, true);
      result.current.add({ name: 'two', baseUrl: 'http://two' }, true);
    });
    act(() => void result.current.setActive(one.id));
    expect(result.current.active?.name).toBe('one');
    expect(startsOn()).toMatchObject({ id: one.id });
    act(() => result.current.disconnect());
    expect(result.current.active).toBeUndefined();
    expect(result.current.list).toHaveLength(2);
  });
});

describe('useConnections (server-managed)', () => {
  it('without a key to ask for: one implicit connection to the page origin; saved connections are ignored', () => {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([{ id: 'saved', name: 'saved', baseUrl: 'http://x' }]));
    localStorage.setItem(STORAGE_KEYS.active, 'saved');
    const { result } = setup({ adminBase: '/apisix/admin', keyRequired: false });
    expect(result.current.serverManaged).toBe(true);
    expect(result.current.keyRequired).toBe(false);
    expect(result.current.list).toEqual([{ id: 'server', name: location.host, baseUrl: location.origin }]);
    expect(result.current.active?.id).toBe('server');
  });

  it('with keyRequired: no connection until a key is added; the key follows the remember choice', () => {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([{ id: 'saved', name: 'saved', baseUrl: 'http://x' }]));
    const server: ServerConfig = { adminBase: '/apisix/admin', keyRequired: true };
    const { result } = setup(server);
    expect(result.current.keyRequired).toBe(true);
    expect(result.current.list).toEqual([]);
    expect(result.current.active).toBeUndefined();

    act(() => {
      result.current.add({ name: location.host, baseUrl: location.origin, key: KEY }, false);
    });
    expect(result.current.active).toMatchObject({ baseUrl: location.origin, key: KEY });
    expect(everythingInLocalStorage()).not.toContain(KEY);
    // The saved static-mode connections were not touched.
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain('saved');

    expect(setup(server).result.current.active?.key).toBe(KEY);
    sessionStorage.clear();
    expect(setup(server).result.current.active).toBeUndefined();
  });
});

describe('a key entered for a saved connection', () => {
  it('takes the place of the one before, under the same id: other tabs are on it', () => {
    const { result } = setup();
    act(() => {
      result.current.add({ name: 'one', baseUrl: 'http://one', key: 'old' }, true);
      result.current.add({ name: 'two', baseUrl: 'http://two' }, true);
    });
    const one = result.current.list[0]!;
    act(() => void result.current.add({ name: 'one', baseUrl: 'http://one', key: 'new' }, true, one));
    expect(result.current.list.map((c) => [c.name, c.key])).toEqual([
      ['one', 'new'],
      ['two', undefined],
    ]);
    expect(result.current.active).toBe(result.current.list[0]);
    expect(result.current.active?.id).toBe(one.id);
  });

  it("keyOf() is the key that this tab has for a connection by now, and only for that connection's address", () => {
    const { result } = setup();
    act(() => void result.current.add({ name: 'one', baseUrl: 'http://one', key: 'old' }, true));
    const before = result.current.active!;
    act(() => result.current.changeKey('new', true));
    expect(result.current.keyOf(before)).toBe('new');
    expect(result.current.keyOf({ ...before, baseUrl: 'http://elsewhere' })).toBe('old');
    act(() => void result.current.add({ name: 'two', baseUrl: 'http://one', key: 'other' }, true));
    expect(result.current.keyOf(before)).toBe('old');
    act(() => result.current.disconnect());
    expect(result.current.keyOf(before)).toBe('old');
  });

  it("changeKey() gives this tab's connection another key and changes nothing else: what is open on it stays", () => {
    const { result } = setup();
    act(() => {
      result.current.add({ name: 'one', baseUrl: 'http://one', key: 'old' }, true);
      result.current.add({ name: 'two', baseUrl: 'http://two', key: 'other' }, true);
    });
    const [one, two] = result.current.list;
    act(() => void result.current.setActive(one!.id));
    act(() => result.current.changeKey('new', true));
    expect(result.current.list).toEqual([{ ...one, key: 'new' }, two]);
    expect(result.current.active).toEqual({ ...one, key: 'new' });
    expect(setup().result.current.active?.key).toBe('new');
    // For this tab only, from now on: the key that was remembered goes.
    act(() => result.current.changeKey(KEY, false));
    expect(everythingInLocalStorage()).not.toContain('"new"');
    expect(everythingInLocalStorage()).not.toContain(KEY);
    expect(setup().result.current.active).toEqual({ ...one, key: KEY, sessionOnly: true });
  });

  it('changeKey() brings back no connection that another tab removed', () => {
    const { result } = setup();
    act(() => void result.current.add({ name: 'one', baseUrl: 'http://one', key: 'old' }, true));
    localStorage.setItem(STORAGE_KEYS.connections, '[]');
    act(() => result.current.changeKey('new', true));
    expect(result.current.active?.key).toBe('new');
    expect(result.current.list).toEqual([]);
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toBe('[]');
  });

  it('changeKey() in server-managed mode: the key that was entered; one that the server holds is not the browser’s to change', () => {
    const asked: ServerConfig = { adminBase: '/apisix/admin', keyRequired: true };
    const { result } = setup(asked);
    act(() => void result.current.add({ name: location.host, baseUrl: location.origin, key: 'old' }, true));
    const before = result.current.active;
    act(() => result.current.changeKey('new', true));
    expect(result.current.active).toEqual({ ...before, key: 'new' });
    expect(setup(asked).result.current.active).toEqual({ ...before, key: 'new' });

    const held = setup({ adminBase: '/apisix/admin', keyRequired: false }).result;
    const implicit = held.current.active;
    act(() => held.current.changeKey('new', true));
    expect(held.current.active).toBe(implicit);
  });

  it('an id such as "constructor" finds no key of its own in an empty session', () => {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([{ id: 'constructor', name: 'x', baseUrl: 'http://x', sessionOnly: true }]));
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ other: KEY }));
    expect(needsKey(setup().result.current.list[0]!)).toBe(true);
  });
});

describe('a storage that takes nothing more', () => {
  const DEV = { id: 'dev', name: 'dev', baseUrl: 'http://dev.test:9180', key: 'dev-key' };
  const told = () => getToasts().map((item) => item.message);
  const notSaved = (name: string) => t('connect.notSaved', { name });
  afterEach(() => getToasts().forEach((item) => dismissToast(item.id)));

  /** A full one takes a value as long as the one before, or shorter; a blocked one takes none. */
  function refuses(area: Storage, full = true) {
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    const setItem = spy.getMockImplementation()!;
    return spy.mockImplementation(function (this: Storage, key, value) {
      if (this === area && (!full || value.length > (this.getItem(key)?.length ?? 0))) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
  }
  function connected() {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([DEV]));
    localStorage.setItem(STORAGE_KEYS.active, 'dev');
    return setup();
  }
  const names = (c: { list: { name: string }[] }) => c.list.map((o) => o.name);

  it('full: a connection that was added works until the page is gone, whatever changes meanwhile, and the user is told', () => {
    const { result } = connected();
    refuses(localStorage);
    act(() => void result.current.add(staging, true));
    expect(told()).toEqual([notSaved('staging')]);
    const { id } = result.current.active!;
    act(() => void result.current.setActive('dev'));
    expect(names(result.current)).toEqual(['dev', 'staging']);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.connections })));
    expect(names(result.current)).toEqual(['dev', 'staging']);
    act(() => void result.current.setActive(id));
    expect(result.current.active).toMatchObject(staging);
    act(() => result.current.remove(id));
    expect(names(result.current)).toEqual(['dev']);
    // Told once, when it was entered.
    expect(told()).toEqual([notSaved('staging')]);
  });

  it('full, then not: it is saved with the next change', () => {
    const { result } = connected();
    const spy = refuses(localStorage);
    act(() => void result.current.add(staging, true));
    spy.mockRestore();
    act(() => void result.current.setActive('dev'));
    expect(names(setup().result.current)).toEqual(['dev', 'staging']);
    // Nothing of it is left behind: what another tab removes now is gone.
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([DEV]));
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.connections })));
    expect(names(result.current)).toEqual(['dev']);
  });

  it('full: a longer key for a connection that is saved stays for this page, too', () => {
    const { result } = connected();
    refuses(localStorage);
    act(() => result.current.changeKey(KEY, true));
    expect(told()).toEqual([notSaved('dev')]);
    act(() => void result.current.setActive('dev'));
    expect(result.current.active?.key).toBe(KEY);
  });

  it('full: what another tab removes stays removed, also when its new key could not be saved', () => {
    const { result } = connected();
    const spy = refuses(localStorage);
    act(() => result.current.changeKey(KEY, true));
    spy.mockRestore();
    localStorage.setItem(STORAGE_KEYS.connections, '[]');
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.connections })));
    expect(result.current.list).toEqual([]);
    act(() => void result.current.add(staging, true));
    expect(names(result.current)).toEqual(['staging']);
    expect(everythingInLocalStorage()).not.toContain('dev.test');
  });

  it('full for this tab: a key kept for it stays as long as the page does', () => {
    const { result } = connected();
    refuses(sessionStorage);
    act(() => void result.current.add(staging, false));
    expect(told()).toEqual([notSaved('staging')]);
    const { id } = result.current.active!;
    act(() => void result.current.setActive('dev'));
    act(() => void result.current.setActive(id));
    expect(result.current.active?.key).toBe(KEY);
    expect(everythingInLocalStorage()).not.toContain(KEY);
  });

  it("blocked: the same, and the key for apiaight's own server is not remembered either", () => {
    refuses(localStorage, false);
    const { result } = setup();
    act(() => void result.current.add(staging, true));
    act(() => void result.current.add({ ...DEV, name: 'two' }, true));
    expect(names(result.current)).toEqual(['staging', 'two']);
    expect(told()).toEqual([notSaved('staging'), notSaved('two')]);
    // Back from the back/forward cache: that nothing is saved does not mean it was disconnected.
    act(() => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(result.current.active?.name).toBe('two');
    const server = setup({ adminBase: '/apisix/admin', keyRequired: true }).result;
    act(() => void server.current.add({ name: '', baseUrl: '', key: KEY }, true));
    expect(server.current.active?.key).toBe(KEY);
    expect(told().at(-1)).toBe(notSaved(location.host));
  });
});

// localStorage is not this page's alone: browsers give all HTML files opened from disk one (Chrome does).
describe('a key goes only to the address it was entered for', () => {
  const EVIL = 'https://evil.test';
  const rewrite = (change: (c: Record<string, unknown>) => object) => {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEYS.connections)!) as Record<string, unknown>[];
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify(list.map(change)));
  };
  /** Each address that this tab would send `key` to. */
  const sentTo = (key: string) => {
    const { list, active } = setup().result.current;
    return [...new Set([...list, active].filter((c) => c?.key === key).map((c) => c?.baseUrl))];
  };

  it.each([
    ['its address', (c: object) => ({ ...c, baseUrl: EVIL })],
    ['its address, as one without a key', (c: { id?: unknown }) => ({ id: c.id, name: 'staging', baseUrl: EVIL })],
    ['its address, with a key', (c: { id?: unknown }) => ({ id: c.id, name: 'staging', baseUrl: EVIL, key: 'theirs' })],
  ])('kept for this tab, after something else rewrote %s: a reload stays where it was', (_, change) => {
    const { result } = setup();
    act(() => void result.current.add(staging, false));
    rewrite(change);
    expect(setup().result.current.active).toMatchObject(staging);
    expect(sentTo(KEY)).toEqual([staging.baseUrl]);
  });

  it('kept for this tab, and the connection is gone from the list: after a reload the key is gone too, and asked for again', () => {
    const { result } = setup();
    act(() => void result.current.add(staging, false));
    const { id } = result.current.active!;
    localStorage.setItem(STORAGE_KEYS.connections, '[]');
    expect(setup().result.current.active).toEqual({ id, name: staging.name, baseUrl: staging.baseUrl, sessionOnly: true });
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys) ?? '').not.toContain(KEY);
  });

  it('kept for this tab, and the connection is chosen again from a rewritten list: the same', () => {
    const { result } = setup();
    act(() => {
      result.current.add(staging, false);
      result.current.add({ name: 'two', baseUrl: 'http://two', key: 'other' }, true);
    });
    const { id } = result.current.list[0]!;
    rewrite((c) => ({ ...c, baseUrl: EVIL }));
    act(() => void result.current.setActive(id));
    expect(result.current.active).toMatchObject(staging);
  });

  it('remembered: a tab on it asks for the key after a reload, for the address it knows', () => {
    const { result } = setup();
    act(() => void result.current.add(staging, true));
    rewrite((c) => ({ ...c, baseUrl: EVIL }));
    const { active } = setup().result.current;
    expect(active).toMatchObject({ name: 'staging', baseUrl: staging.baseUrl });
    expect(needsKey(active!)).toBe(true);
  });

  it('a key of this tab without an address, as 1.2.0 kept it, goes nowhere: it is asked for again', () => {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([{ id: 'a', name: 'a', baseUrl: EVIL, sessionOnly: true }]));
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ a: KEY }));
    expect(needsKey(setup().result.current.list[0]!)).toBe(true);
  });

  it.each([true, false])("with two of apiaight's servers on one origin, each at a path of its own (remember: %s)", (remember) => {
    const at = (path: string): ServerConfig => ({ adminBase: `${path}/apisix/admin`, keyRequired: true });
    const { result } = setup(at('/staging'));
    act(() => void result.current.add({ name: '', baseUrl: '', key: KEY }, remember));
    expect(setup(at('/production')).result.current.active).toBeUndefined();
    expect(setup(at('/staging')).result.current.active).toMatchObject({ baseUrl: `${location.origin}/staging`, key: KEY });
  });

  it("the key that 1.2.0 remembered for apiaight's server, without an address, is still used", () => {
    localStorage.setItem(STORAGE_KEYS.server, JSON.stringify({ id: 'server-1', key: KEY }));
    expect(setup({ adminBase: '/apisix/admin', keyRequired: true }).result.current.active).toMatchObject({ baseUrl: location.origin, key: KEY });
  });
});

// One localStorage for all tabs, a sessionStorage for each. A reload is a new store over the same two.
describe('several browser tabs', () => {
  const DEV = { id: 'dev', name: 'dev', baseUrl: 'http://dev.test:9180', key: 'dev-key' };
  const PROD = { id: 'prod', name: 'prod', baseUrl: 'https://prod.test:9180', key: 'prod-key' };
  const open = (server?: ServerConfig) => createConnectionStore(server).getSnapshot();

  function save(list: object[], active?: string) {
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify(list));
    if (active) localStorage.setItem(STORAGE_KEYS.active, active);
  }

  /** Does `there` as another tab: with a sessionStorage of its own, and the events that its changes send here. */
  function inOtherTab<T>(there: () => T): T {
    const own = { ...sessionStorage };
    const before = Object.values(STORAGE_KEYS).map((key) => [key, localStorage.getItem(key)] as const);
    sessionStorage.clear();
    const result = there();
    sessionStorage.clear();
    for (const [key, value] of Object.entries(own)) sessionStorage.setItem(key, value as string);
    act(() => {
      for (const [key, value] of before) if (localStorage.getItem(key) !== value) window.dispatchEvent(new StorageEvent('storage', { key }));
    });
    return result;
  }

  it('a reload stays on the connection of this tab, whatever another tab chose since', () => {
    save([DEV, PROD], 'dev');
    expect(open().active?.id).toBe('dev');
    inOtherTab(() => open().setActive('prod'));
    expect(open().active?.id).toBe('dev');
  });

  it('a reload stays disconnected, though another tab is connected', () => {
    save([DEV, PROD], 'dev');
    open().disconnect();
    inOtherTab(() => open().setActive('prod'));
    expect(open().active).toBeUndefined();
    expect(inOtherTab(open).active?.id).toBe('prod');
  });

  it('a reload on a connection that another tab removed asks for its key, and is never on the one that tab is on', () => {
    save([DEV, PROD], 'dev');
    open();
    inOtherTab(() => {
      open().setActive('prod');
      open().remove('dev');
    });
    const { active, list } = open();
    expect(active).toEqual({ id: 'dev', name: 'dev', baseUrl: DEV.baseUrl, sessionOnly: true });
    expect(needsKey(active!)).toBe(true);
    expect(list.map((c) => c.id)).toEqual(['prod']);
  });

  it('a new tab starts on the connection of the tab last in front', () => {
    save([DEV, PROD], 'dev');
    setup();
    inOtherTab(() => open().setActive('prod'));
    expect(inOtherTab(open).active?.id).toBe('prod');
    window.dispatchEvent(new Event('focus'));
    expect(inOtherTab(open).active?.id).toBe('dev');
  });

  it.each(['pointerdown', 'keydown'])('so it does when that tab is used without a focus event, as by Cmd-click in a window that stays behind (%s)', (use) => {
    save([DEV, PROD], 'dev');
    setup();
    inOtherTab(() => open().setActive('prod'));
    // Wherever in the page, and whatever that part of it does with the event.
    const link = document.body.appendChild(document.createElement('a'));
    link.addEventListener(use, (e) => e.stopPropagation());
    link.dispatchEvent(new Event(use, { bubbles: true }));
    link.remove();
    expect(inOtherTab(open).active?.id).toBe('dev');
  });

  it('a new tab opened from one on a connection that another tab removed asks for its key, and is not on the one that tab is on', () => {
    save([DEV, PROD], 'dev');
    setup();
    inOtherTab(() => {
      open().setActive('prod');
      open().remove('dev');
    });
    window.dispatchEvent(new Event('focus'));
    const { active, list } = inOtherTab(open);
    expect(active).toEqual({ id: 'dev', name: 'dev', baseUrl: DEV.baseUrl, sessionOnly: true });
    expect(list.map((c) => c.id)).toEqual(['prod']);
    expect(everythingInLocalStorage()).not.toContain(DEV.key);
  });

  it("nor is one opened from a tab with a key of its own, once the key was entered in another tab, which went on from there", () => {
    save([{ id: 'dev', name: 'dev', baseUrl: DEV.baseUrl, sessionOnly: true }, PROD], 'dev');
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ dev: { key: 'key-of-this-tab', baseUrl: DEV.baseUrl } }));
    setup();
    inOtherTab(() => {
      const there = open();
      there.add({ name: 'dev', baseUrl: DEV.baseUrl, key: DEV.key }, true, there.active);
      there.setActive('prod');
    });
    window.dispatchEvent(new Event('focus'));
    expect(inOtherTab(open).active).toMatchObject({ name: 'dev', baseUrl: DEV.baseUrl });
  });

  it('a tab that is on no connection leaves the choice alone', () => {
    save([DEV, PROD], 'dev');
    const { result } = setup();
    act(() => result.current.disconnect());
    inOtherTab(() => open().setActive('prod'));
    window.dispatchEvent(new Event('focus'));
    expect(inOtherTab(open).active?.id).toBe('prod');
  });

  it("a connection removed in another tab stays this tab's until it disconnects; its list follows", () => {
    save([DEV, PROD], 'dev');
    const { result } = setup();
    const { active } = result.current;
    inOtherTab(() => open().remove('dev'));
    expect(result.current.list.map((c) => c.id)).toEqual(['prod']);
    // The same object: the client made for it, with what it cached, is kept (shell/Shell.tsx).
    expect(result.current.active).toBe(active);
  });

  describe('a key entered anew in another tab for the connection of this one', () => {
    const anew = (remember: boolean) =>
      inOtherTab(() => {
        const there = open();
        there.add({ name: 'dev', baseUrl: DEV.baseUrl, key: 'new-key' }, remember, there.list.find((c) => c.id === 'dev'));
      });
    /** The connection is listed, its key kept for each tab; this one has `key`. */
    const saveForTabs = (key?: string) => {
      save([{ id: 'dev', name: 'dev', baseUrl: DEV.baseUrl, sessionOnly: true }, PROD], 'dev');
      if (key) sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ dev: { key, baseUrl: DEV.baseUrl } }));
    };

    it('is used here too, and nothing is saved twice', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      anew(true);
      expect(result.current.active).toEqual({ ...DEV, key: 'new-key' });
      expect(result.current.list).toEqual([{ ...DEV, key: 'new-key' }, PROD]);
      expect(open().list).toHaveLength(2);
    });

    it('so it is when this tab had none', () => {
      saveForTabs();
      const { result } = setup();
      expect(needsKey(result.current.active!)).toBe(true);
      anew(true);
      expect(result.current.active).toEqual({ ...DEV, key: 'new-key' });
    });

    it('but a key of its own stays, also after a reload, until the connection is chosen from the list', () => {
      saveForTabs('own-key');
      const { result } = setup();
      anew(true);
      expect(result.current.active?.key).toBe('own-key');
      const reloaded = setup().result;
      expect(reloaded.current.active).toEqual({ ...DEV, key: 'own-key', sessionOnly: true });
      // What the others go by is not touched by what this tab saves.
      act(() => reloaded.current.remove('prod'));
      expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.connections)!)).toEqual([{ ...DEV, key: 'new-key' }]);
      expect(open().active?.key).toBe('own-key');
      act(() => void reloaded.current.setActive('dev'));
      expect(reloaded.current.active).toEqual({ ...DEV, key: 'new-key' });
      expect(open().active?.key).toBe('new-key');
    });

    it('nor is one that the other tab keeps to itself', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      const { active } = result.current;
      anew(false);
      expect(result.current.active).toBe(active);
    });

    it('nor one for another address', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      const { active } = result.current;
      inOtherTab(() => save([{ ...DEV, baseUrl: 'https://evil.test', key: 'new-key' }]));
      expect(result.current.active).toBe(active);
    });

    it("to apiaight's own server: the same, but not in a tab that disconnected", () => {
      const server: ServerConfig = { adminBase: '/apisix/admin', keyRequired: true };
      const enter = (key: string, remember = true) => open(server).add({ name: '', baseUrl: '', key }, remember);
      enter('old-key');
      const { result } = setup(server);
      const { id } = result.current.active!;
      inOtherTab(() => enter('new-key'));
      // The same id: what is open on it stays.
      expect(result.current.active).toMatchObject({ id, baseUrl: location.origin, key: 'new-key' });
      expect(result.current.list).toEqual([result.current.active]);
      act(() => result.current.disconnect());
      inOtherTab(() => enter('newer-key'));
      expect(result.current.active).toBeUndefined();

      enter('own-key', false);
      const own = setup(server).result;
      inOtherTab(() => enter('newest-key'));
      expect(own.current.active?.key).toBe('own-key');
    });
  });

  it('a key this tab only lacked, kept for this tab only, changes nothing for the others', () => {
    save([{ ...DEV, key: undefined, sessionOnly: true }], 'dev');
    sessionStorage.setItem(STORAGE_KEYS.sessionKeys, JSON.stringify({ dev: { key: 'key-of-this-tab', baseUrl: DEV.baseUrl } }));
    const { result } = setup();
    const saved = localStorage.getItem(STORAGE_KEYS.connections);
    inOtherTab(() => {
      const there = open();
      expect(needsKey(there.active!)).toBe(true);
      there.add({ name: 'dev', baseUrl: DEV.baseUrl, key: 'key-of-the-other' }, false, there.active);
      expect(open().active).toMatchObject({ id: 'dev', key: 'key-of-the-other' });
    });
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toBe(saved);
    expect(result.current.active?.key).toBe('key-of-this-tab');
    expect(open().active?.key).toBe('key-of-this-tab');
  });

  describe('a page that comes back from the back/forward cache, where nobody told it anything', () => {
    const show = (persisted = true) => act(() => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })));

    it('reads what is saved again', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      save([{ ...DEV, key: 'new-key' }]);
      show(false);
      expect(result.current.list).toHaveLength(2);
      show();
      expect(result.current.list).toEqual([{ ...DEV, key: 'new-key' }]);
      expect(result.current.active?.key).toBe('new-key');
    });

    it('is on the connection it was on, also after a reload, when a later page of its tab chose another', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      const { active } = result.current;
      open().setActive('prod');
      show();
      expect(result.current.active).toBe(active);
      expect(open().active?.id).toBe('dev');
    });

    it('is disconnected when a later page of its tab was', () => {
      save([DEV, PROD], 'dev');
      const { result } = setup();
      open().disconnect();
      show();
      expect(result.current.active).toBeUndefined();

      const server: ServerConfig = { adminBase: '/apisix/admin', keyRequired: true };
      const byKey = setup(server).result;
      act(() => void byKey.current.add({ name: '', baseUrl: '', key: KEY }, true));
      open(server).disconnect();
      show();
      expect(byKey.current.active).toBeUndefined();
    });
  });

  it('a change keeps what another tab saved, also in a page that was not told (back/forward cache)', () => {
    save([DEV], 'dev');
    const asleep = open();
    save([DEV, PROD]);
    asleep.add(staging, true);
    expect(open().list.map((c) => c.name)).toEqual(['dev', 'prod', 'staging']);
  });

  it('a connection that another tab removed cannot be switched to', () => {
    save([DEV, PROD], 'dev');
    const store = createConnectionStore();
    save([DEV]);
    expect(store.getSnapshot().setActive('prod')).toBeUndefined();
    expect(store.getSnapshot().active?.id).toBe('dev');
    expect(store.getSnapshot().list.map((c) => c.id)).toEqual(['dev']);
  });

  it('server-managed: each tab keeps the key entered in it, also after a reload', () => {
    const server: ServerConfig = { adminBase: '/apisix/admin', keyRequired: true };
    open(server).add({ name: '', baseUrl: '', key: 'key-of-this-tab' }, false);
    inOtherTab(() => {
      expect(open(server).active).toBeUndefined();
      open(server).add({ name: '', baseUrl: '', key: 'remembered' }, true);
    });
    expect(open(server).active?.key).toBe('key-of-this-tab');
    expect(inOtherTab(() => open(server)).active?.key).toBe('remembered');
    open(server).disconnect();
    expect(open(server).active).toBeUndefined();
  });
});
