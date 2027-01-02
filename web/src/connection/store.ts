import { createContext, createElement, useContext, useSyncExternalStore, type FC, type ReactNode } from 'react';
import { isObj } from '../api/sanitize';
import type { Connection } from '../api/types';
import { t } from '../i18n';
import { toast } from '../ui/toast';
import { serverBaseUrl, type ServerConfig } from './bootstrap';
import { hostOf } from './url';

/** Where connections live in the browser. Corrupt JSON in any of them reads as empty. */
export const STORAGE_KEYS = {
  /** localStorage: JSON array of saved connections; a session-only one is stored without its key. */
  connections: 'apiaight.connections',
  /** localStorage: the connection where a new tab starts, that of the tab last in front, as `{ id, name, baseUrl }`. 1.2.0 wrote its id alone. */
  active: 'apiaight.activeConnection',
  /** sessionStorage: this tab's connection, the same way; '' once disconnected. A reload goes by it, not by `active`, which every tab writes. */
  tab: 'apiaight.tabConnection',
  /** sessionStorage: JSON map id → `{ key, baseUrl }`, for connections added without "remember": the key goes to that address only. */
  sessionKeys: 'apiaight.sessionKeys',
  /** localStorage, server-managed mode with keyRequired only: its connection as it is saved in `connections`. */
  server: 'apiaight.serverConnection',
} as const;

/** A saved connection. `sessionOnly`: its key is kept for this tab only (sessionStorage), never in localStorage. */
export interface SavedConnection extends Connection {
  sessionOnly?: boolean;
}

/** True for a saved connection whose key stayed in another tab: it is listed, but needs its key again. */
export function needsKey(c: SavedConnection): boolean {
  return c.sessionOnly === true && c.key === undefined;
}

export interface Connections {
  list: SavedConnection[];
  active?: SavedConnection;
  /**
   * Saves a connection and makes it active. `remember: false` keeps its key in this tab only. `replaces`
   * is the saved connection that the key was asked for: it stays the same one, with this key.
   */
  add: (c: Omit<Connection, 'id'>, remember: boolean, replaces?: SavedConnection) => Connection;
  /** Another key for this tab's connection, which stays the same in all else. */
  changeKey: (key: string, remember: boolean) => void;
  /** The key this tab has for a connection by now: not always that of `conn`, as read earlier. For another address never. */
  keyOf: (conn: Connection) => string | undefined;
  remove: (id: string) => void;
  /**
   * Makes a saved connection active, as it is saved (with the key that was remembered for it, if any), and
   * returns it. Undefined when it is not saved any more: then the active one stays.
   */
  setActive: (id: string) => SavedConnection | undefined;
  /** Leaves the active connection; saved connections stay (server-managed: forgets the key). */
  disconnect: () => void;
  /** True when ./config.json was found (Docker mode). */
  serverManaged: boolean;
  /** Server-managed only: the user must still paste a key. */
  keyRequired: boolean;
  /** Server-managed only: the base URL of the server's Admin API proxy (what a key is checked against). */
  serverBaseUrl?: string;
  /** Static mode only because ./config.json could not be read: why. apiaight's own server may be there all the same. */
  configError?: string;
}

export interface ConnectionStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Connections;
}

interface State {
  list: SavedConnection[];
  /** This tab's connection. Another tab can give it a new key, nothing else; it may have removed it from the list since. */
  active?: SavedConnection;
}

/** The single connection of server-managed mode without a key to ask for; with one, its id starts like this. */
export const SERVER_CONNECTION_ID = 'server';

/** What tells that a tab is in use. */
const USES = ['focus', 'pointerdown', 'keydown'] as const;

/**
 * Creates the connection store for one app. Static mode (no `server`, or a `configError`): any number of saved
 * connections. Server-managed: saved connections are ignored; there is one connection to the
 * server's proxy, implicit when the server holds the key, otherwise made by entering a key.
 */
export function createConnectionStore(server?: ServerConfig, configError?: string): ConnectionStore {
  const listeners = new Set<() => void>();
  const mode = !server ? 'static' : server.keyRequired ? 'serverKey' : 'serverAuto';
  const serverBase = server ? serverBaseUrl(server) : '';

  const load = (): State => {
    if (mode === 'static') return loadStatic();
    const conn = mode === 'serverAuto' ? { id: SERVER_CONNECTION_ID, name: location.host, baseUrl: serverBase } : loadServerKey(serverBase);
    return conn ? { list: [conn], active: conn } : { list: [] };
  };

  const save = (state: State): boolean => (mode === 'static' ? saveStatic(state) : mode === 'serverAuto' || saveServerKey(state.active));

  /** Connections that could not be saved (the storage is full, or blocked): this page has them all the same. */
  let unsaved: { conn: SavedConnection; isNew: boolean }[] = [];
  /** The saved list with those. One that was saved before, and that another tab removed since, stays removed. */
  const withUnsaved = (list: SavedConnection[]) =>
    unsaved.reduce((all, { conn, isNew }) => (isNew || all.some((c) => c.id === conn.id) ? put(all, conn) : all), list);

  /** Returns whether all of it was saved. */
  const commit = (next: State): boolean => {
    state = next;
    const saved = save(state);
    if (saved) unsaved = [];
    snapshot = build();
    for (const listener of listeners) listener();
    return saved;
  };

  /** Makes a connection whose key was just entered active, in `list`. When it can't be saved, the user is told. */
  const enter = (conn: SavedConnection, list: SavedConnection[]) => {
    if (commit({ list, active: conn })) return;
    const isNew = !readList()?.some((c) => c.id === conn.id);
    if (list.includes(conn)) unsaved = [...unsaved.filter((o) => o.conn.id !== conn.id), { conn, isNew }];
    toast.error(t('connect.notSaved', { name: conn.name }));
  };

  /**
   * The list a change starts from: what localStorage holds now, so that no change drops what another tab
   * saved. This page may not have been told of it: one in the back/forward cache gets no storage event.
   */
  const current = (): SavedConnection[] => (mode === 'static' ? withUnsaved(readList() ?? state.list) : state.list);

  const add: Connections['add'] = (c, remember, replaces) => {
    const conn: SavedConnection =
      mode === 'static'
        ? { id: replaces?.id ?? newId(), name: c.name, baseUrl: c.baseUrl }
        : { id: `${SERVER_CONNECTION_ID}-${newId()}`, name: location.host, baseUrl: serverBase };
    if (c.key !== undefined) {
      conn.key = c.key;
      if (!remember) conn.sessionOnly = true;
    }
    if (mode !== 'serverAuto') enter(conn, mode === 'static' ? put(current(), conn) : [conn]);
    return { id: conn.id, name: conn.name, baseUrl: conn.baseUrl, ...(conn.key !== undefined && { key: conn.key }) };
  };

  const changeKey: Connections['changeKey'] = (key, remember) => {
    if (!state.active || mode === 'serverAuto') return;
    const { id, name, baseUrl } = state.active;
    const conn: SavedConnection = { id, name, baseUrl, key, ...(!remember && { sessionOnly: true }) };
    // Not in the list any more when another tab removed it: then it stays this tab's alone.
    enter(conn, current().map((c) => (c.id === id ? conn : c)));
  };

  const keyOf = (conn: Connection) => (state.active?.id === conn.id && state.active.baseUrl === conn.baseUrl ? state.active.key : conn.key);

  const remove = (id: string) => {
    if (mode === 'serverAuto') return;
    unsaved = unsaved.filter((o) => o.conn.id !== id);
    commit({ list: current().filter((c) => c.id !== id), active: state.active?.id === id ? undefined : state.active });
  };

  const setActive = (id: string) => {
    if (mode !== 'static') return state.active;
    const list = current();
    const saved = list.find((c) => c.id === id);
    commit({ list, active: !saved || sameKey(saved, state.active) ? state.active : saved });
    return saved;
  };

  const disconnect = () => {
    if (mode === 'static') commit({ list: current() });
    else if (mode === 'serverKey') commit({ list: [] });
  };

  const build = (): Connections => ({
    list: state.list,
    active: state.active,
    add,
    changeKey,
    keyOf,
    remove,
    setActive,
    disconnect,
    serverManaged: mode !== 'static',
    keyRequired: mode === 'serverKey',
    serverBaseUrl: server ? serverBase : undefined,
    configError,
  });

  // Another tab may have saved, removed or changed a connection: take its list. This tab stays on its connection,
  // even when that is gone: it may hold an editor with unsaved changes, which nobody was asked about.
  const catchUp = () => {
    if (mode === 'serverAuto') return;
    if (mode === 'static') {
      const list = withUnsaved(readList() ?? []);
      state = { list, active: withNewKey(state.active, list.find((c) => c.id === state.active?.id)) };
    } else {
      const active = withNewKey(state.active, loadServerKey(serverBase));
      state = { list: active ? [active] : [], active };
    }
    snapshot = build();
    for (const listener of listeners) listener();
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === (mode === 'static' ? STORAGE_KEYS.connections : STORAGE_KEYS.server)) catchUp();
  };
  // Back from the back/forward cache, where a page gets no storage events. A later page of this tab may have
  // disconnected it meanwhile: then no connection is saved as the tab's (when nothing can be saved, that says
  // nothing). If that one was on another connection, the tab is on this page's again.
  const onShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    if (unsaved.length === 0 && !load().active) state = { ...state, active: undefined };
    catchUp();
    keepPlace();
  };

  // This tab is in front: a link opened from it in a new tab (Cmd-click) has no sessionStorage to go by,
  // and must open on this tab's connection, not on the one chosen last in some other tab. A press counts as
  // well: on macOS, Cmd-click works in a window that stays behind, which gets no focus.
  const onUse = () => {
    if (mode !== 'static' || !state.active) return;
    const place = JSON.stringify(placeOf(state.active));
    if (read('localStorage', STORAGE_KEYS.active) !== place) write('localStorage', STORAGE_KEYS.active, place);
  };

  let state = load();
  let snapshot = build();
  /** A reload stays on the connection this tab is on, whatever the others choose. */
  const keepPlace = () => {
    if (mode === 'static' && state.active) saveTab(state);
  };
  keepPlace();

  return {
    subscribe: (listener) => {
      if (listeners.size === 0) {
        window.addEventListener('storage', onStorage);
        window.addEventListener('pageshow', onShow);
        for (const use of USES) window.addEventListener(use, onUse, true);
        if (document.hasFocus()) onUse();
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('pageshow', onShow);
        for (const use of USES) window.removeEventListener(use, onUse, true);
      };
    },
    getSnapshot: () => snapshot,
  };
}

const StoreContext = createContext<ConnectionStore | null>(null);

export const ConnectionsProvider: FC<{ store: ConnectionStore; children: ReactNode }> = ({ store, children }) =>
  createElement(StoreContext, { value: store }, children);

function missingProvider(): never {
  throw new Error('useConnections() needs a <ConnectionsProvider> above it');
}

export function useConnections(): Connections {
  const store = useContext(StoreContext) ?? missingProvider();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

// --- storage --------------------------------------------------------------------------------

function storage(name: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    return window[name];
  } catch {
    return undefined; // Access denied (blocked site data): behave as if nothing is saved.
  }
}

function read(area: 'localStorage' | 'sessionStorage', key: string): string | undefined {
  try {
    return storage(area)?.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function readJson(area: 'localStorage' | 'sessionStorage', key: string): unknown {
  return parse(read(area, key));
}

function parse(raw: string | undefined): unknown {
  try {
    return raw === undefined ? undefined : (JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

/** Returns whether it was stored: a storage may be full, or blocked. */
function write(area: 'localStorage' | 'sessionStorage', key: string, value: string | undefined): boolean {
  const to = storage(area);
  if (!to) return false;
  try {
    if (value === undefined) to.removeItem(key);
    else to.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** The list with `conn` in the place of the one of its id, or at the end. */
const put = (list: SavedConnection[], conn: SavedConnection): SavedConnection[] =>
  list.some((c) => c.id === conn.id) ? list.map((c) => (c.id === conn.id ? conn : c)) : [...list, conn];

/**
 * This tab's connection, with the key that another tab entered anew for it (`saved`): not for another address,
 * and not over a key that this tab keeps for itself.
 */
function withNewKey(active: SavedConnection | undefined, saved: SavedConnection | undefined): SavedConnection | undefined {
  if (!active || saved?.key === undefined || saved.key === active.key || saved.baseUrl !== active.baseUrl) return active;
  return active.sessionOnly && !needsKey(active) ? active : { ...saved, id: active.id };
}

/** The same connection with the same key: then the same object is kept, and with it the client that was made for it. */
const sameKey = (a: SavedConnection | undefined, b: SavedConnection | undefined): boolean => a?.id === b?.id && a?.baseUrl === b?.baseUrl && a?.key === b?.key;

/** A key kept for this tab only, and the address it was entered for. */
type OwnKey = Required<Pick<Connection, 'key' | 'baseUrl'>>;

/**
 * This tab's keys by connection id. A Map: an id such as `constructor` must find nothing of Object's. Without
 * its address, as 1.2.0 kept it, a key is not used: what the connection says now may be another one.
 */
function readSessionKeys(): Map<string, OwnKey> {
  const raw = readJson('sessionStorage', STORAGE_KEYS.sessionKeys);
  const keys = new Map<string, OwnKey>();
  for (const [id, own] of Object.entries(isObj(raw) ? raw : {})) {
    if (isObj(own) && typeof own.key === 'string' && typeof own.baseUrl === 'string') keys.set(id, { key: own.key, baseUrl: own.baseUrl });
  }
  return keys;
}

function writeSessionKeys(conns: SavedConnection[]): boolean {
  const own = conns.flatMap(({ id, key, baseUrl, sessionOnly }) => (sessionOnly && key !== undefined ? [[id, { key, baseUrl }]] : []));
  return write('sessionStorage', STORAGE_KEYS.sessionKeys, own.length > 0 ? JSON.stringify(Object.fromEntries(own)) : undefined);
}

/**
 * A saved connection with the key that this tab keeps for it. That goes where it was entered for, whatever
 * address is saved by now: localStorage may not be this page's alone (openedFromDisk, url.ts).
 */
const withOwnKey = (c: SavedConnection, own: OwnKey | undefined): SavedConnection => (own ? { ...c, ...own, sessionOnly: true } : c);

/** A stored connection, or undefined when its shape is wrong. The key is left out of session-only ones. */
function parseSaved(value: unknown): SavedConnection | undefined {
  if (!isObj(value) || typeof value.id !== 'string' || typeof value.name !== 'string' || typeof value.baseUrl !== 'string') {
    return undefined;
  }
  if (value.key !== undefined && typeof value.key !== 'string') return undefined;
  // Without a name given, 1.2.0 called it after its host alone, as it did every other one behind that host.
  const host = hostOf(value.baseUrl);
  const conn: SavedConnection = { id: value.id, name: host.startsWith(`${value.name}/`) ? host : value.name, baseUrl: value.baseUrl };
  if (value.sessionOnly === true) conn.sessionOnly = true;
  else if (typeof value.key === 'string') conn.key = value.key;
  return conn;
}

/** Which connection, and where: what names it without its key. */
const placeOf = ({ id, name, baseUrl }: Connection): Connection => ({ id, name, baseUrl });

/** What goes to localStorage: never the key of a session-only connection. */
function stored(c: SavedConnection): SavedConnection {
  if (c.sessionOnly) return { ...placeOf(c), sessionOnly: true };
  return c.key === undefined ? placeOf(c) : { ...placeOf(c), key: c.key };
}

/** The saved connections, with the keys this tab has; undefined when none were ever saved, or storage is blocked. */
function readList(): SavedConnection[] | undefined {
  const raw = readJson('localStorage', STORAGE_KEYS.connections);
  if (!Array.isArray(raw)) return undefined;
  const sessionKeys = readSessionKeys();
  const seen = new Set<string>();
  const list: SavedConnection[] = [];
  for (const entry of raw) {
    const conn = parseSaved(entry);
    if (!conn || seen.has(conn.id)) continue;
    seen.add(conn.id);
    const own = sessionKeys.get(conn.id);
    // A remembered one stays as it is saved, for the other tabs: this tab's own key is its `active`'s alone.
    list.push(conn.sessionOnly || conn.baseUrl !== own?.baseUrl ? withOwnKey(conn, own) : conn);
  }
  return list;
}

function loadStatic(): State {
  const list = readList() ?? [];
  const raw = read('sessionStorage', STORAGE_KEYS.tab) ?? read('localStorage', STORAGE_KEYS.active);
  const place = parseSaved(parse(raw));
  const saved = list.find((c) => c.id === (place?.id ?? raw));
  if (!place) return { list, active: saved };
  const conn = saved && withOwnKey(saved, readSessionKeys().get(place.id));
  // Removed by another tab, or not at that address (any more): its key is asked for.
  return { list, active: conn?.baseUrl === place.baseUrl ? conn : { ...placeOf(place), sessionOnly: true } };
}

function saveStatic(state: State): boolean {
  const list = write('localStorage', STORAGE_KEYS.connections, JSON.stringify(state.list.map(stored)));
  const active = write('localStorage', STORAGE_KEYS.active, state.active && JSON.stringify(placeOf(state.active)));
  return saveTab(state) && list && active;
}

/** What only this tab knows: the connection it is on, and its own keys, but none for a connection that another tab removed. */
function saveTab({ list, active }: State): boolean {
  const tab = write('sessionStorage', STORAGE_KEYS.tab, active ? JSON.stringify(placeOf(active)) : '');
  const current = active && list.some((c) => c.id === active.id) ? [active] : [];
  return writeSessionKeys([...list, ...current]) && tab;
}

/** The key for apiaight's own server at `baseUrl`. Another one may be at another path of this origin, with the same storage. */
function loadServerKey(baseUrl: string): SavedConnection | undefined {
  const name = location.host;
  // A key kept for this tab only comes first: localStorage names the last one entered in any tab.
  for (const [id, own] of readSessionKeys()) {
    if (id.startsWith(`${SERVER_CONNECTION_ID}-`) && own.baseUrl === baseUrl) return { id, name, ...own, sessionOnly: true };
  }
  const raw = readJson('localStorage', STORAGE_KEYS.server);
  // 1.2.0 saved the id and the key alone.
  const saved = isObj(raw) ? parseSaved({ name, baseUrl, ...raw }) : undefined;
  return saved?.key !== undefined && saved.baseUrl === baseUrl ? { ...saved, name } : undefined;
}

function saveServerKey(conn: SavedConnection | undefined): boolean {
  const saved = write('localStorage', STORAGE_KEYS.server, conn && JSON.stringify(stored(conn)));
  return writeSessionKeys(conn ? [conn] : []) && saved;
}

/** crypto.randomUUID needs a secure context; a plain-http LAN deployment only has getRandomValues. */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
