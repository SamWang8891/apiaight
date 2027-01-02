import { t } from '../i18n';
import { withoutPrivateKeys } from '../ui/privateKeys';
import { ApiError, isAbsent, refusalTitle } from './errors';
import { isPageOrigin } from './origin';
import { inOrder } from './order';
import { isObj } from './sanitize';
import { idSegments, isSegment } from './segments';
import type { Connection, Item, Kind, Obj, Parent, PluginInfo } from './types';
import { noteAnswered, noteUnreached } from './reachability';

/**
 * Methods each kind accepts besides GET / PUT / DELETE, from `unsupported_methods` in
 * apisix/admin/*.lua (APISIX 3.20). Without POST, a create without an ID is a PUT to the
 * collection with the ID (or `username`) in the body.
 */
const METHODS: Record<Kind, { post: boolean; patch: boolean }> = {
  routes: { post: true, patch: true },
  services: { post: true, patch: true },
  upstreams: { post: true, patch: true },
  consumers: { post: false, patch: false },
  credentials: { post: false, patch: false },
  consumer_groups: { post: false, patch: true },
  ssls: { post: true, patch: true },
  global_rules: { post: false, patch: true },
  plugin_configs: { post: false, patch: true },
  plugin_metadata: { post: false, patch: false },
  protos: { post: true, patch: false },
  secrets: { post: false, patch: true },
  stream_routes: { post: true, patch: false },
};

/** APISIX accepts page_size 10..500. */
const PAGE_SIZE = 500;
const SMALL_PAGE = { page: '1', page_size: '10' };
/**
 * Seconds without a sign of an answer after which a request is given up: before the answer begins, or before
 * its next part. How long all of it takes is not limited: a long list on a slow line. Without it a page on a
 * stalled connection reads "loading" or "Saving…" until the browser gives up, minutes later. apiaight's
 * server waits as long for APISIX (server/proxy.go ResponseHeaderTimeout).
 */
const ANSWER_WITHIN_S = 60;
/**
 * How many reads a client has out at once. A browser opens six connections to a host (HTTP/1.1) and holds
 * further requests back, where their time would run before they are sent. One connection is left for a write.
 */
const READS_AT_ONCE = 5;

type Query = Record<string, string>;

interface Page {
  /** How many entries all pages hold; APISIX always says. */
  total?: number;
  /** By etcd key; undefined for an entry that has no usable value. */
  entries: Map<string, Item | undefined>;
}

const NOT_JSON = Symbol('not JSON');

export class AdminClient {
  readonly conn: Connection;
  /** The connection's key by now: another one may have been entered for it since `conn` was read. */
  readonly key: () => string | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly adminUrl: string;
  /** apiaight's own server (same origin as the page): its proxy wants X-Apiaight-Request and the Basic-auth credentials. */
  private readonly viaServer: boolean;
  /** Every plugin with its schemas, per subsystem ('http' | 'stream'), fetched once per client. */
  private readonly plugins = new Map<string, Promise<Record<string, PluginInfo>>>();
  /** Resource schemas by name ('upstream', 'route', …), fetched once per client. */
  private readonly schemas = new Map<string, Promise<Obj>>();
  /** How many reads are out, and those that wait for one of them to end (READS_AT_ONCE). */
  private reading = 0;
  private waiting: { go: () => void; giveUp: (error: ApiError) => void; since: number }[] = [];
  /** Signs of an answer so far, to any request: the beginning of one, or a part of it. */
  private signs = 0;

  constructor(conn: Connection, fetchImpl?: typeof fetch, key: () => string | undefined = () => conn.key) {
    this.conn = conn;
    this.key = key;
    // Look the global up per call: an unbound reference to window.fetch throws "Illegal invocation".
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
    this.adminUrl = `${conn.baseUrl.replace(/\/+$/, '')}/apisix/admin`;
    this.viaServer = isPageOrigin(conn.baseUrl);
  }

  /** Every object of a kind, fetched page by page (page_size 500). */
  async list(kind: Kind, parent?: Parent): Promise<Item[]> {
    const path = collectionPath(kind, parent);
    try {
      let read = await this.everyPage(kind, path);
      // A list that changes all the time is taken as it was last read.
      for (let again = 0; again < 2 && read.torn; again++) read = await this.everyPage(kind, path);
      return read.items;
    } catch (err) {
      // A consumer without credentials has no credentials directory in etcd, so APISIX answers 404.
      if (kind === 'credentials' && err instanceof ApiError && isAbsent(err)) return [];
      throw err;
    }
  }

  /**
   * One read of all pages. Each page is a read of etcd of its own: when an object is deleted between two of
   * them, the rest move up by one and one of them is on no page read. Then the totals don't agree with each
   * other, or with what the pages hold (`torn`).
   */
  private async everyPage(kind: Kind, path: string): Promise<{ items: Item[]; torn: boolean }> {
    const entries: Page['entries'] = new Map();
    const take = (page: Page) => page.entries.forEach((item, key) => entries.set(key, item));
    const first = await this.page(kind, path, 1);
    take(first);
    let torn = false;
    if (first.total === undefined) {
      // Nothing says how many there are: on until a page comes back short, or brings nothing new.
      for (let page = first, n = 2, known = 0; page.entries.size >= PAGE_SIZE && entries.size > known; n++) {
        known = entries.size;
        page = await this.page(kind, path, n);
        take(page);
      }
    } else if (first.total > PAGE_SIZE) {
      const more = Math.ceil(first.total / PAGE_SIZE) - 1;
      const rest = await Promise.all(Array.from({ length: more }, (_, i) => this.page(kind, path, i + 2)));
      rest.forEach(take);
      torn = entries.size !== first.total || rest.some((page) => page.total !== first.total);
    }
    return { items: [...entries.values()].filter((item) => item !== undefined), torn };
  }

  async get(kind: Kind, id: string, parent?: Parent): Promise<Item> {
    const { body } = await this.request('GET', itemPath(kind, id, parent));
    return toItem(kind, body);
  }

  /** POST when there is no ID and the kind allows POST; otherwise PUT (to the item when an ID is given, even an empty one, which the path refuses). */
  async create(kind: Kind, body: Obj, id?: string, parent?: Parent): Promise<Item> {
    if (id !== undefined) return this.replace(kind, id, body, parent);
    const method = METHODS[kind].post ? 'POST' : 'PUT';
    const res = await this.request(method, collectionPath(kind, parent), undefined, body);
    return toItem(kind, res.body);
  }

  async replace(kind: Kind, id: string, body: Obj, parent?: Parent): Promise<Item> {
    const res = await this.request('PUT', itemPath(kind, id, parent), undefined, body);
    return toItem(kind, res.body);
  }

  /** Merges `body` into the stored object. Rejects without a request for kinds that have no PATCH. */
  async patch(kind: Kind, id: string, body: Obj): Promise<Item> {
    if (!METHODS[kind].patch) throw new Error(`APISIX has no PATCH for ${kind}`);
    const res = await this.request('PATCH', itemPath(kind, id), undefined, body);
    return toItem(kind, res.body);
  }

  /** Done as well when the object is gone already (someone else deleted it): that is what was asked for. */
  async remove(kind: Kind, id: string, parent?: Parent): Promise<void> {
    try {
      await this.request('DELETE', itemPath(kind, id, parent));
    } catch (err) {
      if (!(err instanceof ApiError && isAbsent(err))) throw err;
    }
  }

  /** Checks the URL and key with one small page of routes; the version comes from the Server header. */
  async ping(): Promise<{ version?: string }> {
    // page_size alone does not paginate; APISIX needs page too.
    const { body, headers } = await this.request('GET', 'routes', SMALL_PAGE);
    parseList('routes', body);
    const version = /^APISIX\/(\S+)/i.exec(headers.get('Server') ?? '')?.[1];
    return version ? { version } : {};
  }

  /** Enabled plugin names, highest priority first. */
  async pluginNames(subsystem?: 'http' | 'stream'): Promise<string[]> {
    const { body } = await this.request('GET', 'plugins/list', subsystem ? { subsystem } : undefined);
    if (!isStringArray(body)) throw notAdminApi();
    return body;
  }

  /** A plugin's config schema; `consumer: true` gives the consumer-side schema (e.g. key-auth's `key`). */
  async pluginSchema(name: string, opts?: { subsystem?: 'stream'; consumer?: boolean }): Promise<Obj> {
    const query: Query = {};
    if (opts?.subsystem) query.subsystem = opts.subsystem;
    if (opts?.consumer) query.schema_type = 'consumer';
    const { body } = await this.request('GET', `plugins/${encodeURIComponent(name)}`, query);
    if (!isObj(body)) throw notAdminApi();
    return body;
  }

  /**
   * Every http plugin with its schemas (the only source of metadata_schema); with 'stream', every
   * stream plugin instead. Fetched once per client and subsystem; a failure is not kept.
   */
  allPlugins(subsystem?: 'stream'): Promise<Record<string, PluginInfo>> {
    const key = subsystem ?? 'http';
    let all = this.plugins.get(key);
    if (!all) {
      all = this.fetchAllPlugins(subsystem).catch((err: unknown) => {
        this.plugins.delete(key);
        throw err;
      });
      this.plugins.set(key, all);
    }
    return all;
  }

  /**
   * A resource's JSON schema as this APISIX checks it (GET /apisix/admin/schema/<name>, where name is
   * `route`, `service`, `upstream`, `consumer`, `ssl`, `stream_route`, `global_rule`,
   * `plugin_config`, `proto`, `consumer_group` or `credential`). Fetched once per client and name;
   * a failure is not kept.
   */
  resourceSchema(name: string): Promise<Obj> {
    let schema = this.schemas.get(name);
    if (!schema) {
      schema = this.request('GET', `schema/${encodeURIComponent(name)}`).then(({ body }) => {
        if (!isObj(body)) throw notAdminApi();
        return body;
      });
      schema.catch(() => this.schemas.delete(name));
      this.schemas.set(name, schema);
    }
    return schema;
  }

  /**
   * Whether this APISIX has the kind: false only on APISIX's own answer that it hasn't (admin/init.lua
   * 191–199, 215–218): 404 "Unsupported resource type: …" on a version without the kind ("not found" up to
   * 3.3; later ones say that of a method a kind lacks, never of its list), 400 "stream mode is disabled…"
   * for stream_routes when stream mode is off. Any other failure (another 4xx, a proxy's page, auth,
   * network, 5xx) rejects: not known, and asked again.
   */
  async supports(kind: Kind): Promise<boolean> {
    // Credentials have no list of their own, but APISIX 3.11+ routes the bare /credentials path to
    // that resource (answering with a listing) while older versions answer 404 "Unsupported resource type".
    try {
      await this.request('GET', kind, SMALL_PAGE);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'http') {
        const message = err.errorMsg ?? '';
        if (err.status === 404 && (message === 'not found' || message.startsWith('Unsupported resource type'))) return false;
        if (err.status === 400 && kind === 'stream_routes' && message.startsWith('stream mode is disabled')) return false;
      }
      throw err;
    }
  }

  private async fetchAllPlugins(subsystem?: 'stream'): Promise<Record<string, PluginInfo>> {
    const { body } = await this.request('GET', 'plugins', subsystem ? { all: 'true', subsystem } : { all: 'true' });
    if (!isObj(body)) throw notAdminApi();
    return body as Record<string, PluginInfo>;
  }

  /** Settles when a read may go out: at once, or when one that is out has ended. */
  private async turn(): Promise<void> {
    if (this.reading < READS_AT_ONCE) this.reading++;
    else await new Promise<void>((go, giveUp) => this.waiting.push({ go, giveUp, since: Date.now() }));
  }

  /** A read has ended: the next one takes its place. */
  private endTurn(): void {
    const next = this.waiting.shift();
    if (next) next.go();
    else this.reading--;
  }

  private async page(kind: Kind, path: string, page: number): Promise<Page> {
    const { body } = await this.request('GET', path, { page: String(page), page_size: String(PAGE_SIZE) });
    return parseList(kind, body);
  }

  private async request(
    method: string,
    path: string,
    query?: Query,
    body?: Obj,
  ): Promise<{ body: unknown; headers: Headers }> {
    const search = query && Object.keys(query).length > 0 ? `?${new URLSearchParams(query).toString()}` : '';
    if (method === 'GET') await this.turn();
    const headers: Record<string, string> = {};
    const key = this.key();
    if (key) headers['X-API-KEY'] = key;
    if (this.viaServer) headers['X-Apiaight-Request'] = '1';
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    let text: string;
    const wait = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let signs = this.signs;
    const startClock = () => {
      clearTimeout(timer);
      signs = this.signs;
      timer = setTimeout(() => wait.abort(), ANSWER_WITHIN_S * 1000);
    };
    const onSign = () => {
      this.signs++;
      startClock();
    };
    try {
      startClock();
      res = await this.fetchImpl(`${this.adminUrl}/${path}${search}`, {
        method,
        headers,
        // See isPageOrigin: credentials only for apiaight's server, never for APISIX's `*` CORS.
        credentials: this.viaServer ? 'same-origin' : 'omit',
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: wait.signal,
      });
      onSign();
      text = await readText(res, onSign);
    } catch (err) {
      const timedOut = wait.signal.aborted;
      // A write may have been carried out although its answer never came.
      const message = timedOut
        ? t(method === 'GET' ? 'api.noAnswer' : 'api.noAnswerToWrite', { seconds: ANSWER_WITHIN_S })
        : `Network error: ${err instanceof Error ? err.message : 'request failed'}`;
      const error = new ApiError('network', message, { cause: err, timedOut });
      noteUnreached(this.conn.id, error);
      // No other request was answered meanwhile either: reads that wait as long as this one did would only
      // take as long again, in turn. One that came later gets its chance.
      if (timedOut && signs === this.signs) {
        const long = this.waiting.filter(({ since }) => Date.now() - since > (ANSWER_WITHIN_S - 1) * 1000);
        this.waiting = this.waiting.filter((w) => !long.includes(w));
        for (const { giveUp } of long) giveUp(new ApiError('network', t('api.noAnswer', { seconds: ANSWER_WITHIN_S }), { cause: err, timedOut }));
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (method === 'GET') this.endTurn();
    }
    const status = res.status;
    const parsed = parseJson(text);
    // An answer apiaight's own server made is not the Admin API's: it proves nothing about APISIX, and
    // "cannot reach APISIX" (kind network) is a request APISIX did not answer (api/reachability.ts).
    const refusal = this.viaServer ? res.headers.get('X-Apiaight-Refusal') : null;
    if (refusal) {
      const error = serverRefusal(refusal, status, parsed);
      if (error.kind === 'network') noteUnreached(this.conn.id, error);
      throw error;
    }
    // An answer, whatever it says: the Admin API is reachable (api/reachability.ts).
    noteAnswered(this.conn.id);

    if (status === 401 || status === 403) {
      const errorMsg = apisixMessage(parsed);
      const message = httpMessage(status, errorMsg);
      // The Admin API refuses a key with a 401 in JSON, with an error_msg; anything else was answered before it.
      if (status === 401 && isObj(parsed) && typeof parsed.error_msg === 'string') {
        // Another key was entered meanwhile, here or in another tab: nothing was done yet, so it is asked again with that.
        if (this.key() !== key) return this.request(method, path, query, body);
        throw new ApiError('auth', message, { status, errorMsg });
      }
      throw new ApiError('blocked', `${message.replace(/\.$/, '')}. ${t('api.blocked')}`, { status });
    }
    if (parsed === NOT_JSON) throw notAdminApi(status);
    if (!res.ok) {
      const errorMsg = apisixMessage(parsed);
      throw new ApiError('http', httpMessage(status, errorMsg), { status, errorMsg });
    }
    return { body: parsed, headers: res.headers };
  }
}

/** The body of an answer, as `text()` gives it. `onPart` is called for each part as it arrives. */
async function readText(res: Response, onPart: () => void): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    onPart();
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * An answer apiaight's own server made (it marks them X-Apiaight-Refusal; it drops the header from
 * APISIX's answers): its own kind, not a key problem; `network` when it could not reach APISIX.
 */
function serverRefusal(reason: string, status: number, body: unknown): ApiError {
  const refusal = { reason, message: apisixMessage(body) ?? `HTTP ${status}` };
  if (reason === 'upstream') return new ApiError('network', `${t('api.server.upstream')}: ${refusal.message}`, { status, refusal });
  return new ApiError('server', `${refusalTitle(refusal)}: ${refusal.message}`, { status, refusal });
}

/**
 * An id the path can't hold (api/segments.ts): the call fails before any request, as "not found" for
 * a read (status 404), and as a refusal naming the id for a write (kind 'refused').
 */
function unaddressable(id: string): ApiError {
  const message = t('api.notAddressable', { id });
  return new ApiError('refused', message, { status: 404, errorMsg: message });
}

function collectionPath(kind: Kind, parent?: Parent): string {
  if (kind !== 'credentials') return kind;
  if (!parent) throw new Error('credentials need a parent consumer');
  if (!isSegment(parent.consumer)) throw unaddressable(parent.consumer);
  return `consumers/${encodeURIComponent(parent.consumer)}/credentials`;
}

/** The one place a resource's path is built: every id part must stay one segment (a secret's id is <manager>/<id>: two). */
function itemPath(kind: Kind, id: string, parent?: Parent): string {
  const parts = idSegments(kind, id);
  if (!parts) throw unaddressable(id);
  return `${collectionPath(kind, parent)}/${parts.map(encodeURIComponent).join('/')}`;
}

/** Reads `{total, list}`. An empty list arrives as `{}`: an empty Lua table encodes as a JSON object. */
function parseList(kind: Kind, body: unknown): Page {
  const list = isObj(body) ? body.list : undefined;
  const entries: unknown[] | undefined = Array.isArray(list) ? list : isObj(list) ? Object.values(list) : undefined;
  if (!isObj(body) || !entries) throw notAdminApi(undefined, body);
  return {
    total: typeof body.total === 'number' ? body.total : undefined,
    entries: new Map(entries.map((entry) => toEntry(kind, entry))),
  };
}

/**
 * A list's entry by its etcd key. Written to etcd by hand, its value may be no object: the gateway skips
 * such an entry and serves the others (core/config_etcd.lua 631-637), so it must not take the list with it.
 */
function toEntry(kind: Kind, entry: unknown): [string, Item | undefined] {
  if (!isObj(entry) || typeof entry.key !== 'string') throw notAdminApi(undefined, entry);
  return [entry.key, isObj(entry.value) ? toItem(kind, entry) : undefined];
}

/** Reads `{key, value, createdIndex?, modifiedIndex?}`, the shape of list entries and single-object bodies. */
function toItem(kind: Kind, body: unknown): Item {
  if (!isObj(body) || typeof body.key !== 'string' || !isObj(body.value)) throw notAdminApi(undefined, body);
  const item: Item = { id: itemId(kind, body.key), value: body.value };
  if (typeof body.createdIndex === 'number') item.createdIndex = body.createdIndex;
  if (typeof body.modifiedIndex === 'number') item.modifiedIndex = body.modifiedIndex;
  return { ...item, value: inOrder(item.value) };
}

/**
 * The ID used in URLs: the end of the etcd key (/apisix/routes/r1, /apisix/secrets/vault/my-id), as for the
 * gateway (core/config_etcd.lua 662), and never the value's own `id`: an object copied in etcd keeps the
 * original's, and a write to it would go there.
 */
function itemId(kind: Kind, key: string): string {
  return key
    .split('/')
    .slice(kind === 'secrets' ? -2 : -1)
    .join('/');
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function parseJson(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return NOT_JSON;
  }
}

/**
 * APISIX's error_msg (with its description, e.g. "invalid method for role viewer"), or etcd's message.
 * It can quote the value it is about, whole; a private key in it is left out, as every message is shown.
 */
function apisixMessage(body: unknown): string | undefined {
  if (!isObj(body)) return undefined;
  const { error_msg: errorMsg, description, message } = body;
  const said = typeof errorMsg !== 'string' ? message : typeof description === 'string' && description ? `${errorMsg}: ${description}` : errorMsg;
  return typeof said === 'string' ? withoutPrivateKeys(said, t('api.quotedKey')) : undefined;
}

function httpMessage(status: number, errorMsg?: string): string {
  return errorMsg ? `HTTP ${status}: ${errorMsg}` : `HTTP ${status}`;
}

function notAdminApi(status?: number, body?: unknown): ApiError {
  if (isV2Format(body)) return new ApiError('parse', t('api.adminApiV2'), { status, v2Format: true });
  const message = 'not an APISIX Admin API response';
  return new ApiError('parse', status === undefined ? message : `HTTP ${status}: ${message}`, { status });
}

/**
 * An answer in the Admin API's v2 format, which APISIX 3.x sends when `deployment.admin.admin_api_version`
 * is not `v3` (apisix/admin/v3_adapter.lua, enable_v3 and filter): the object, or etcd's directory node
 * with the list in `node.nodes`, stays wrapped in `node` (apisix/core/etcd.lua, get_format), where v3
 * answers `{key, value}` or `{total, list}` and never has a top-level `node`.
 */
function isV2Format(body: unknown): boolean {
  return isObj(body) && isObj(body.node) && typeof body.node.key === 'string';
}
