import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { EC_PAIR } from '../test/pairs';
import { AdminClient } from './client';
import { ApiError } from './errors';
import { resetReachability, unreachableError } from './reachability';
import type { Connection, Obj } from './types';

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body?: string;
  credentials?: RequestCredentials;
}

type Responder = (call: Call) => Response | Promise<Response>;

const CONN: Connection = { id: 'c1', name: 'dev', baseUrl: 'http://apisix:9180', key: 'secret' };
const ADMIN = 'http://apisix:9180/apisix/admin';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function entry(kind: string, id: string, value: Record<string, unknown> = { id }) {
  return { key: `/apisix/${kind}/${id}`, value, createdIndex: 7, modifiedIndex: 9 };
}

/** An AdminClient over a fake fetch that records every request. */
function setup(respond: Responder, conn: Connection = CONN) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
      credentials: init?.credentials,
    };
    calls.push(call);
    return Promise.resolve(respond(call));
  };
  return { api: new AdminClient(conn, fetchImpl), calls };
}

async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error('expected the promise to reject');
}

describe('list', () => {
  it('requests page=1&page_size=500 and stops when the first page holds everything', async () => {
    const { api, calls } = setup(() => json({ total: 2, list: [entry('routes', 'a'), entry('routes', 'b')] }));
    const items = await api.list('routes');
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/routes?page=1&page_size=500`]);
    expect(items).toEqual([
      { id: 'a', value: { id: 'a' }, createdIndex: 7, modifiedIndex: 9 },
      { id: 'b', value: { id: 'b' }, createdIndex: 7, modifiedIndex: 9 },
    ]);
  });

  it('requests pages 2 and 3 when total is 1200 and returns all 1200 items', async () => {
    const { api, calls } = setup((call) => {
      const page = Number(new URL(call.url).searchParams.get('page'));
      const count = page < 3 ? 500 : 200;
      const list = Array.from({ length: count }, (_, i) => entry('routes', `r${(page - 1) * 500 + i}`));
      return json({ total: 1200, list });
    });
    const items = await api.list('routes');
    expect(calls.map((c) => c.url).sort()).toEqual([
      `${ADMIN}/routes?page=1&page_size=500`,
      `${ADMIN}/routes?page=2&page_size=500`,
      `${ADMIN}/routes?page=3&page_size=500`,
    ]);
    expect(items).toHaveLength(1200);
    expect(new Set(items.map((i) => i.id)).size).toBe(1200);
  });

  it('returns [] for an empty list that APISIX encodes as an object', async () => {
    const { api } = setup(() => json({ total: 0, list: {} }));
    expect(await api.list('secrets')).toEqual([]);
  });

  it('lists credentials under the parent consumer, encoded', async () => {
    const { api, calls } = setup(() => json({ total: 0, list: [] }));
    await api.list('credentials', { consumer: 'jo e' });
    expect(calls[0]?.url).toBe(`${ADMIN}/consumers/jo%20e/credentials?page=1&page_size=500`);
  });

  it('returns [] for credentials when APISIX answers 404 (a consumer with none)', async () => {
    const { api } = setup(() => json({ message: 'Key not found' }, 404));
    expect(await api.list('credentials', { consumer: 'bob' })).toEqual([]);
  });

  it("a proxy's 404 page for a consumer's credentials is a failed read, not \"none\"", async () => {
    const { api } = setup(() => new Response('404 page not found', { status: 404, headers: { 'Content-Type': 'text/plain' } }));
    expect((await apiError(api.list('credentials', { consumer: 'jo' }))).status).toBe(404);
  });

  it('fails with kind parse when the body has no list', async () => {
    const { api } = setup(() => json({ hello: 'world' }));
    expect((await apiError(api.list('routes'))).kind).toBe('parse');
  });

  // What APISIX 3.20 lists after `etcdctl put /apisix/routes/bad 'not json'`. The gateway skips it and serves the rest.
  it('leaves out an entry without an object as its value, not the whole list with it', async () => {
    const { api } = setup(() => json({ total: 2, list: [{ key: '/apisix/routes/bad', createdIndex: 15, modifiedIndex: 15 }, entry('routes', 'good')] }));
    expect((await api.list('routes')).map((i) => i.id)).toEqual(['good']);
  });

  it('fails with kind parse when the entries are not those of an Admin API', async () => {
    const { api } = setup(() => json({ total: 1, list: [{ name: 'x' }] }));
    expect((await apiError(api.list('routes'))).kind).toBe('parse');
  });

  /** Answers page by page from what `now` says is stored when each request arrives; `total: false` leaves it out. */
  function paged(now: (request: number) => string[], { total = true } = {}) {
    let request = 0;
    return setup((call) => {
      const page = Number(new URL(call.url).searchParams.get('page'));
      const ids = now(++request);
      const list = ids.slice((page - 1) * 500, page * 500).map((id) => entry('routes', id));
      return json({ ...(total && { total: ids.length }), list: list.length ? list : {} });
    });
  }
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`);

  it('reads again when an object went between two pages: the rest moved up, and one was on no page', async () => {
    const before = ids(1001);
    const after = before.slice(1);
    const { api, calls } = paged((request) => (request === 1 ? before : after));
    expect((await api.list('routes')).map((i) => i.id)).toEqual(after);
    expect(calls).toHaveLength(3 + 2);
  });

  it('reads a list that keeps changing three times at most, and holds no object twice', async () => {
    // One goes before every request, and is created again, so the total never tells by itself.
    const { api, calls } = paged((request) => [...ids(1001).slice(request), ...ids(request)]);
    const listed = (await api.list('routes')).map((i) => i.id);
    expect(calls).toHaveLength(3 * 3);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('without a total, reads on until a page comes back short', async () => {
    const { api, calls } = paged(() => ids(1200), { total: false });
    expect(await api.list('routes')).toHaveLength(1200);
    expect(calls).toHaveLength(3);
  });

  it('without a total, an answer that is the same for every page ends it', async () => {
    const { api, calls } = setup(() => json({ list: ids(500).map((id) => entry('routes', id)) }));
    expect(await api.list('routes')).toHaveLength(500);
    expect(calls).toHaveLength(2);
  });
});

describe('item ids', () => {
  // The key under which an object is stored is its id for the gateway (core/config_etcd.lua 662) and in the Admin
  // API's paths, whatever the value says: one copied in etcd keeps the id of the original.
  it.each([
    ['routes', '/apisix/routes/copy', { id: 'original' }, 'copy'],
    ['consumers', '/apisix/consumers/bob', { username: 'alice' }, 'bob'],
    ['credentials', '/apisix/consumers/jo/credentials/c1', { id: 'c9' }, 'c1'],
    ['secrets', '/apisix/secrets/vault/my id', { id: 'aws/other', uri: 'http://v' }, 'vault/my id'],
    ['plugin_metadata', '/apisix/plugin_metadata/http-logger', { id: 'syslog', log_format: {} }, 'http-logger'],
  ] as const)('%s: by the key it is stored under (%s), not by its value', async (kind, key, value, id) => {
    const { api } = setup((call) => json(call.url.includes('page=') ? { total: 1, list: [{ key, value }] } : { key, value }));
    const parent = kind === 'credentials' ? { consumer: 'jo' } : undefined;
    expect((await api.list(kind, parent))[0]).toEqual({ id, value });
    expect(await api.get(kind, id, parent)).toEqual({ id, value });
  });

  it('a delete goes to the object listed, not to the one its value names', async () => {
    const { api, calls } = setup((call) => (call.method === 'DELETE' ? json({ deleted: '1' }) : json({ total: 1, list: [{ key: '/apisix/routes/copy', value: { id: 'original' } }] })));
    const [copy] = await api.list('routes');
    await api.remove('routes', copy?.id ?? '');
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: `${ADMIN}/routes/copy` });
  });

  it('coerces a numeric id to a string', async () => {
    const { api } = setup(() => json({ key: '/apisix/routes/12', value: { id: 12, uri: '/' } }));
    const item = await api.get('routes', '12');
    expect(item.id).toBe('12');
    expect(item.value).toEqual({ id: 12, uri: '/' });
  });
});

describe('requests', () => {
  async function exercise(api: AdminClient) {
    await api.list('routes');
    await api.get('routes', 'r1');
    await api.create('routes', { uri: '/' });
    await api.replace('routes', 'r1', { uri: '/' });
    await api.patch('routes', 'r1', { status: 0 });
    await api.remove('routes', 'r1');
  }

  function respondForAll(call: Call): Response {
    if (call.method === 'DELETE') return json({ deleted: '1', key: '/apisix/routes/r1' });
    if (call.url.includes('page=')) return json({ total: 0, list: [] });
    return json({ key: '/apisix/routes/r1', value: { id: 'r1' } });
  }

  it('sends X-API-KEY on every request when the connection has a key', async () => {
    const { api, calls } = setup(respondForAll);
    await exercise(api);
    expect(calls).toHaveLength(6);
    for (const call of calls) expect(call.headers.get('X-API-KEY')).toBe('secret');
  });

  it.each([
    ['a read', (api: AdminClient) => api.get('routes', 'r1')],
    ['a write', (api: AdminClient) => api.replace('routes', 'r1', { uri: '/b' })],
  ])('%s that was refused goes out again when the key was changed since, with the new one', async (_, ask) => {
    let key = 'old';
    const sent: string[] = [];
    const answer: typeof fetch = (_input, init) => {
      const used = new Headers(init?.headers).get('X-API-KEY') ?? '';
      sent.push(used);
      // Entered while the answer was on its way.
      key = 'new';
      return Promise.resolve(used === 'new' ? json(entry('routes', 'r1')) : json({ error_msg: 'failed to check token' }, 401));
    };
    await ask(new AdminClient(CONN, answer, () => key));
    expect(sent).toEqual(['old', 'new']);
  });

  it('a refusal of the key that the connection still has is one', async () => {
    const { api, calls } = setup(() => json({ error_msg: 'failed to check token' }, 401));
    expect((await apiError(api.get('routes', 'r1'))).kind).toBe('auth');
    expect(calls).toHaveLength(1);
  });

  it('omits X-API-KEY when the connection has no key', async () => {
    const { api, calls } = setup(respondForAll, { ...CONN, key: undefined });
    await exercise(api);
    expect(calls).toHaveLength(6);
    for (const call of calls) expect(call.headers.has('X-API-KEY')).toBe(false);
  });

  it('never sends cookies and sets Content-Type only when there is a body', async () => {
    const { api, calls } = setup(respondForAll);
    await exercise(api);
    for (const call of calls) {
      expect(call.credentials).toBe('omit');
      expect(call.headers.get('Content-Type')).toBe(call.body === undefined ? null : 'application/json');
    }
    expect(calls.filter((c) => c.body !== undefined).map((c) => c.method)).toEqual(['POST', 'PUT', 'PATCH']);
  });

  it("through apiaight's server (same origin as the page): X-Apiaight-Request and same-origin credentials on every request", async () => {
    // A relative base URL, and the absolute one config.json's adminBase resolves to.
    for (const baseUrl of ['', location.origin]) {
      const { api, calls } = setup(respondForAll, { ...CONN, baseUrl });
      await exercise(api);
      await api.ping().catch(() => undefined);
      expect(calls).toHaveLength(7);
      for (const call of calls) {
        expect(call.headers.get('X-Apiaight-Request')).toBe('1');
        expect(call.credentials).toBe('same-origin');
      }
    }
  });

  it('straight to APISIX (another origin): neither the header nor credentials', async () => {
    const { api, calls } = setup(respondForAll);
    await exercise(api);
    expect(calls).toHaveLength(6);
    for (const call of calls) {
      expect(call.headers.has('X-Apiaight-Request')).toBe(false);
      expect(call.credentials).toBe('omit');
    }
  });

  it('encodes ids and parents in the path', async () => {
    const { api, calls } = setup((call) =>
      call.url.includes('page=') ? json({ total: 0, list: [] }) : json({ key: '/apisix/x/y', value: { id: 'y' } }),
    );
    // An id with a slash is never sent (R4, below); everything else is encoded.
    await api.get('consumers', 'a b%c?');
    await api.get('secrets', 'vault/my id');
    await api.list('credentials', { consumer: 'jo e' });
    expect(calls.map((c) => c.url)).toEqual([
      `${ADMIN}/consumers/a%20b%25c%3F`,
      `${ADMIN}/secrets/vault/my%20id`,
      `${ADMIN}/consumers/jo%20e/credentials?page=1&page_size=500`,
    ]);
  });

  it('trims trailing slashes from baseUrl and accepts an empty or relative one', async () => {
    const urls: string[] = [];
    for (const baseUrl of ['http://apisix:9180//', '', '/proxy/']) {
      const { api, calls } = setup(() => json({ total: 0, list: [] }), { ...CONN, baseUrl });
      await api.list('routes');
      urls.push(calls[0]?.url ?? '');
    }
    expect(urls).toEqual([
      'http://apisix:9180/apisix/admin/routes?page=1&page_size=500',
      '/apisix/admin/routes?page=1&page_size=500',
      '/proxy/apisix/admin/routes?page=1&page_size=500',
    ]);
  });
});

describe('errors', () => {
  it('maps 401 to kind auth, keeping APISIX error_msg and description', async () => {
    const { api } = setup(() =>
      json({ error_msg: 'failed to check token', description: 'wrong apikey' }, 401),
    );
    const err = await apiError(api.list('routes'));
    expect(err.kind).toBe('auth');
    expect(err.status).toBe(401);
    expect(err.errorMsg).toBe('failed to check token: wrong apikey');
  });

  it.each([
    ["allow_admin's page (APISIX's nginx, before the key is looked at)", () => new Response('<html><h1>403 Forbidden</h1></html>', { status: 403, headers: { 'Content-Type': 'text/html' } }), 'HTTP 403. '],
    ["a gateway's JSON", () => json({ message: 'Missing API key in request.' }, 401), 'HTTP 401: Missing API key in request. '],
    ['a 403 in JSON, which the Admin API never answers', () => json({ error_msg: 'access is not allowed' }, 403), 'HTTP 403: access is not allowed. '],
    ['an empty body', () => new Response(null, { status: 403 }), 'HTTP 403. '],
  ])("maps a 401 or 403 that is not the Admin API's own to kind blocked, naming allow_admin: %s", async (_, answer, start) => {
    const err = await apiError(setup(answer).api.list('routes'));
    expect(err.kind).toBe('blocked');
    expect(err.message).toBe(`${start}${t('api.blocked')}`);
    expect(err.message).toContain('allow_admin');
    // Not APISIX's words: what shows `errorMsg` verbatim shows the whole sentence instead.
    expect(err.errorMsg).toBeUndefined();
  });

  it('maps a rejected fetch to kind network', async () => {
    const { api } = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    const err = await apiError(api.list('routes'));
    expect(err.kind).toBe('network');
    expect(err.status).toBeUndefined();
  });

  it('maps 400 with error_msg to kind http with errorMsg', async () => {
    const { api } = setup(() => json({ error_msg: 'x' }, 400));
    const err = await apiError(api.create('routes', {}));
    expect(err.kind).toBe('http');
    expect(err.status).toBe(400);
    expect(err.errorMsg).toBe('x');
    expect(err.message).toBe('HTTP 400: x');
  });

  // APISIX quotes the value it refuses, whole (its messages, recorded live): a private key pasted where
  // an SNI, a host, a label, a username or a plugin's name belongs came back with it, to be shown.
  it.each<[string, (key: string) => string]>([
    ['as a value, its line ends escaped', (key) => `invalid configuration: property "snis" validation failed: failed to validate item 1: failed to match pattern "^\\S+$" with "${key.replace(/\n/g, '\\\n')}"`],
    ['as a property', (key) => `invalid configuration: additional properties forbidden, found ${key}`],
    ['as a name', (key) => `unknown plugin [${key}]`],
  ])('takes a private key APISIX quotes back out of its message: %s', async (_what, refusal) => {
    const { api } = setup(() => json({ error_msg: refusal(EC_PAIR.key) }, 400));
    const err = await apiError(api.replace('ssls', 's1', {}));
    const masked = refusal(`${t('api.quotedKey')}\n`);
    expect(err.errorMsg).toBe(masked);
    expect(err.message).toBe(`HTTP 400: ${masked}`);
  });

  it('maps 502 with an HTML body to kind parse with status 502', async () => {
    const { api } = setup(
      () => new Response('<html><body>Bad Gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    );
    const err = await apiError(api.list('routes'));
    expect(err.kind).toBe('parse');
    expect(err.status).toBe(502);
  });

  it('uses etcd\'s message when there is no error_msg', async () => {
    const { api } = setup(() => json({ message: 'Key not found' }, 404));
    const err = await apiError(api.get('routes', 'nope'));
    expect(err.kind).toBe('http');
    expect(err.errorMsg).toBe('Key not found');
  });

  it('maps a 200 with a non-JSON body to kind parse', async () => {
    const { api } = setup(() => new Response('<!doctype html><title>app</title>', { status: 200 }));
    expect((await apiError(api.list('routes'))).kind).toBe('parse');
  });
});

describe('a request that gets no answer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    resetReachability();
  });

  /** A fetch on a stalled connection: like a browser's, silent until it is aborted. */
  const stalled: typeof fetch = (_, init) =>
    new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('signal is aborted without reason', 'AbortError'))));

  it('a read fails after 60 seconds, as a network error that says so', async () => {
    const api = new AdminClient(CONN, stalled);
    let err: ApiError | undefined;
    void apiError(api.list('routes')).then((e) => (err = e));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(err).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(err?.kind).toBe('network');
    expect(err?.timedOut).toBe(true);
    expect(err?.message).toBe(t('api.noAnswer', { seconds: 60 }));
    expect(unreachableError(CONN.id)).toBe(err);
  });

  it.each([
    ['a save', (api: AdminClient) => api.replace('routes', 'r1', {})],
    ['a create', (api: AdminClient) => api.create('routes', {})],
    ['a switch', (api: AdminClient) => api.patch('routes', 'r1', {})],
    ['a delete', (api: AdminClient) => api.remove('routes', 'r1')],
  ])('%s does too, and does not claim that nothing was changed', async (_, write) => {
    let err: ApiError | undefined;
    void apiError(write(new AdminClient(CONN, stalled))).then((e) => (err = e));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(err?.kind).toBe('network');
    expect(err?.message).toBe(t('api.noAnswerToWrite', { seconds: 60 }));
  });

  /**
   * An answer that comes in parts, one `every` so many ms; with `stalls` it never ends. Like a browser's, its
   * body fails once the request is given up.
   */
  const inParts =
    (body: unknown, parts: number, every: number, stalls = false): typeof fetch =>
    (_, init) => {
      const text = JSON.stringify(body);
      const size = Math.ceil(text.length / parts);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('signal is aborted without reason', 'AbortError')));
          for (let i = 0; i < parts; i++) {
            setTimeout(() => {
              if (init?.signal?.aborted) return;
              controller.enqueue(new TextEncoder().encode(text.slice(i * size, (i + 1) * size)));
              if (i === parts - 1 && !stalls) controller.close();
            }, (i + 1) * every);
          }
        },
      });
      return Promise.resolve(new Response(stream, { status: 200 }));
    };

  it('an answer that began in time may take as long as it needs, while more of it comes', async () => {
    let item: unknown;
    void new AdminClient(CONN, inParts(entry('routes', 'r1', { id: 'r1', desc: 'größer' }), 5, 50_000)).get('routes', 'r1').then((i) => (item = i.value));
    await vi.advanceTimersByTimeAsync(249_999);
    expect(item).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(item).toEqual({ id: 'r1', desc: 'größer' });
  });

  it('one that stops half-way is given up 60 seconds later', async () => {
    let err: ApiError | undefined;
    void apiError(new AdminClient(CONN, inParts(entry('routes', 'r1'), 3, 10_000, true)).get('routes', 'r1')).then((e) => (err = e));
    await vi.advanceTimersByTimeAsync(89_999);
    expect(err).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(err?.timedOut).toBe(true);
  });
});

// A browser opens six connections to a host (HTTP/1.1) and holds back what goes beyond, without a word.
describe('many reads at once', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    resetReachability();
  });

  /** Answers each request `after` ms (undefined: never), and notes which were sent and how many were out at once. */
  function slowly(after: (path: string) => number | undefined, answer: (init?: RequestInit) => Response = () => json(entry('routes', 'r'))) {
    const seen = { sent: [] as string[], most: 0 };
    let out = 0;
    const api = (key?: () => string) =>
      new AdminClient(
        CONN,
        (input, init) => {
          const path = `${init?.method} ${(input as string).replace(`${ADMIN}/`, '')}`;
          seen.sent.push(path);
          seen.most = Math.max(seen.most, ++out);
          return new Promise((resolve, reject) => {
            const wait = after(path);
            if (wait !== undefined) setTimeout(() => (out--, resolve(answer(init))), wait);
            init?.signal?.addEventListener('abort', () => (out--, reject(new DOMException('signal is aborted without reason', 'AbortError'))));
          });
        },
        key,
      );
    return { api, seen };
  }
  const reads = (api: AdminClient, count: number) => Array.from({ length: count }, (_, i) => api.get('routes', `r${i}`));

  it('go out five at a time, and the 60 seconds of each begin when it goes', async () => {
    const { api, seen } = slowly(() => 50_000);
    let done = 0;
    for (const read of reads(api(), 12)) void read.then(() => done++);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(done).toBe(10);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(done).toBe(12);
    expect(seen.most).toBe(5);
    expect(seen.sent).toEqual(Array.from({ length: 12 }, (_, i) => `GET routes/r${i}`));
  });

  it('a write goes out at once all the same', async () => {
    const { api, seen } = slowly(() => 50_000);
    const client = api();
    void Promise.all(reads(client, 12));
    await vi.advanceTimersByTimeAsync(0);
    void client.replace('routes', 'mine', {});
    expect(seen.sent.slice(5)).toEqual(['PUT routes/mine']);
  });

  it('when nothing is answered at all, those that wait fail with those that are out, not after them', async () => {
    const { api, seen } = slowly(() => undefined);
    const failed: ApiError[] = [];
    for (const read of reads(api(), 12)) void apiError(read).then((e) => failed.push(e));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(failed.map((e) => e.timedOut)).toEqual(Array(12).fill(true));
    expect(seen.sent).toHaveLength(5);
  });

  it('when others are answered meanwhile, only the one that is not fails', async () => {
    const { api } = slowly((path) => (path === 'GET routes/r0' ? undefined : 20_000));
    const all = Promise.allSettled(reads(api(), 20));
    await vi.advanceTimersByTimeAsync(100_000);
    expect((await all).map((r) => r.status)).toEqual(['rejected', ...Array<string>(19).fill('fulfilled')]);
  });

  it('reads that fail make room for those that wait', async () => {
    const stuck = ['r0', 'r1', 'r2', 'r3', 'r4'].map((id) => `GET routes/${id}`);
    const { api, seen } = slowly((path) => (stuck.includes(path) ? undefined : 1000));
    const client = api();
    const all = Promise.allSettled(reads(client, 12));
    // Something else is answered meanwhile, so those that wait are not given up.
    void client.replace('routes', 'mine', {});
    await vi.advanceTimersByTimeAsync(65_000);
    expect(seen.sent).toHaveLength(13);
    expect((await all).map((r) => r.status)).toEqual([...Array<string>(5).fill('rejected'), ...Array<string>(7).fill('fulfilled')]);
  });

  it.each(['GET', 'PUT'])('a %s without an answer takes no reads with it that have waited for a moment only', async (method) => {
    const { api } = slowly((path) => (path.endsWith('stuck') ? undefined : 3000));
    const client = api();
    const stuck = apiError(method === 'GET' ? client.get('routes', 'stuck') : client.replace('routes', 'stuck', {}));
    await vi.advanceTimersByTimeAsync(58_000);
    const all = Promise.allSettled(reads(client, 12));
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await stuck)?.timedOut).toBe(true);
    expect((await all).map((r) => r.status)).toEqual(Array(12).fill('fulfilled'));
  });

  it('those refused with a key that was changed since take their turn again with the new one', async () => {
    let key = 'old';
    const { api, seen } = slowly(
      () => 100,
      (init) => (new Headers(init?.headers).get('X-API-KEY') === 'new' ? json(entry('routes', 'r')) : json({ error_msg: 'failed to check token' }, 401)),
    );
    const all = Promise.all(reads(api(() => key), 12));
    await vi.advanceTimersByTimeAsync(50);
    key = 'new';
    await vi.advanceTimersByTimeAsync(1000);
    expect(await all).toHaveLength(12);
    // The five that were out with the old key; those that waited went with the new one.
    expect(seen.sent).toHaveLength(17);
    expect(seen.most).toBe(5);
  });
});

// APISIX answers the keys of a map in Lua table order: another worker, another order (api/order.ts).
describe('the order of map-form nodes and labels', () => {
  const sent = { id: 'u', nodes: { 'b:80': 1, 'a:80': 1 }, labels: { y: '1', x: '1' } };
  const order = (value: Obj | undefined) => [Object.keys(value?.nodes as Obj), Object.keys(value?.labels as Obj)];
  const sorted = [['a:80', 'b:80'], ['x', 'y']];

  it('is the same in a list, in one object read and in what a write answers', async () => {
    const { api } = setup((call) => json(call.url.includes('page=') ? { total: 1, list: [entry('upstreams', 'u', sent)] } : entry('upstreams', 'u', sent)));
    expect(order((await api.list('upstreams'))[0]?.value)).toEqual(sorted);
    expect(order((await api.get('upstreams', 'u')).value)).toEqual(sorted);
    expect(order((await api.replace('upstreams', 'u', sent)).value)).toEqual(sorted);
  });
});

describe('create, replace, patch, remove', () => {
  function echo(call: Call): Response {
    return json({ key: '/apisix/x/new', value: { id: 'new', ...(JSON.parse(call.body ?? '{}') as object) } });
  }

  it('uses PUT to /consumers for a consumer (no POST)', async () => {
    const { api, calls } = setup(() => json({ key: '/apisix/consumers/u', value: { username: 'u' } }));
    const item = await api.create('consumers', { username: 'u' });
    expect(calls.map((c) => [c.method, c.url])).toEqual([['PUT', `${ADMIN}/consumers`]]);
    expect(calls[0]?.body).toBe('{"username":"u"}');
    expect(item.id).toBe('u');
  });

  it('uses POST for a route without an id', async () => {
    const { api, calls } = setup(echo);
    const item = await api.create('routes', { uri: '/a' });
    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', `${ADMIN}/routes`]]);
    expect(item).toEqual({ id: 'new', value: { id: 'new', uri: '/a' } });
  });

  it('uses PUT /routes/r1 for a route with an id', async () => {
    const { api, calls } = setup(echo);
    await api.create('routes', { uri: '/a' }, 'r1');
    expect(calls.map((c) => [c.method, c.url])).toEqual([['PUT', `${ADMIN}/routes/r1`]]);
  });

  it('uses PUT to the collection for kinds without POST', async () => {
    const { api, calls } = setup(echo);
    await api.create('global_rules', { id: 'g', plugins: {} });
    await api.create('credentials', { id: 'k', plugins: {} }, undefined, { consumer: 'jo' });
    await api.create('credentials', { plugins: {} }, 'k', { consumer: 'jo' });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['PUT', `${ADMIN}/global_rules`],
      ['PUT', `${ADMIN}/consumers/jo/credentials`],
      ['PUT', `${ADMIN}/consumers/jo/credentials/k`],
    ]);
  });

  it('replace uses PUT and patch uses PATCH on the item', async () => {
    const { api, calls } = setup(echo);
    await api.replace('ssls', 's1', { snis: ['a.test'] });
    await api.patch('ssls', 's1', { status: 0 });
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['PUT', `${ADMIN}/ssls/s1`, '{"snis":["a.test"]}'],
      ['PATCH', `${ADMIN}/ssls/s1`, '{"status":0}'],
    ]);
  });

  it('refuses PATCH for kinds APISIX does not allow it on, without a request', async () => {
    const { api, calls } = setup(echo);
    for (const kind of ['consumers', 'protos', 'stream_routes', 'plugin_metadata'] as const) {
      await expect(api.patch(kind, 'x', {})).rejects.toThrow(/PATCH/);
    }
    expect(calls).toHaveLength(0);
  });

  it('remove sends DELETE and resolves to undefined', async () => {
    const { api, calls } = setup(() => json({ deleted: '1', key: '/apisix/routes/r1' }));
    expect(await api.remove('routes', 'r1')).toBeUndefined();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', `${ADMIN}/routes/r1`]]);
  });
});

describe('remove', () => {
  it('is done when the object is gone already: someone else deleted it', async () => {
    const { api } = setup(() => json({ message: 'Key not found' }, 404));
    await expect(api.remove('routes', 'r1')).resolves.toBeUndefined();
  });

  it("is not done when something else answered 404, or APISIX refused", async () => {
    expect((await apiError(setup(() => new Response('404 page not found', { status: 404 })).api.remove('routes', 'r1'))).status).toBe(404);
    expect((await apiError(setup(() => json({ error_msg: 'in use' }, 400)).api.remove('routes', 'r1'))).errorMsg).toBe('in use');
    expect((await apiError(setup(() => json({})).api.remove('routes', 'a/b'))).kind).toBe('refused');
  });
});

describe('ping', () => {
  it('requests one small page of routes and reads the version from the Server header', async () => {
    const { api, calls } = setup(() => json({ total: 0, list: {} }, 200, { Server: 'APISIX/3.20.0' }));
    expect(await api.ping()).toEqual({ version: '3.20.0' });
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/routes?page=1&page_size=10`]);
  });

  it('returns {} when the Server header is not readable', async () => {
    const { api } = setup(() => json({ total: 0, list: [] }));
    expect(await api.ping()).toEqual({});
  });

  it('fails with kind parse when the URL does not answer like the Admin API', async () => {
    const { api } = setup(() => json({ status: 'ok' }));
    expect((await apiError(api.ping())).kind).toBe('parse');
  });
});

describe('plugins', () => {
  it('pluginNames lists http plugins, or stream ones on request', async () => {
    const { api, calls } = setup((call) =>
      json(call.url.includes('stream') ? ['limit-conn'] : ['cors', 'key-auth']),
    );
    expect(await api.pluginNames()).toEqual(['cors', 'key-auth']);
    expect(await api.pluginNames('stream')).toEqual(['limit-conn']);
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/plugins/list`, `${ADMIN}/plugins/list?subsystem=stream`]);
  });

  it('pluginSchema asks for the stream or consumer schema when told to', async () => {
    const { api, calls } = setup(() => json({ type: 'object' }));
    expect(await api.pluginSchema('key-auth')).toEqual({ type: 'object' });
    await api.pluginSchema('key-auth', { consumer: true });
    await api.pluginSchema('limit-conn', { subsystem: 'stream' });
    expect(calls.map((c) => c.url)).toEqual([
      `${ADMIN}/plugins/key-auth`,
      `${ADMIN}/plugins/key-auth?schema_type=consumer`,
      `${ADMIN}/plugins/limit-conn?subsystem=stream`,
    ]);
  });

  it('allPlugins fetches plugins?all=true once per client', async () => {
    const all = { 'limit-count': { schema: { type: 'object' }, priority: 1002 } };
    const { api, calls } = setup(() => json(all));
    expect(await api.allPlugins()).toEqual(all);
    expect(await api.allPlugins()).toEqual(all);
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/plugins?all=true`]);
  });

  it('allPlugins("stream") fetches the stream set, cached apart from the http one', async () => {
    const httpSet = { 'limit-count': { schema: { type: 'object' } } };
    const streamSet = { 'limit-conn': { schema: { type: 'object' } } };
    const { api, calls } = setup((call) => json(call.url.includes('subsystem=stream') ? streamSet : httpSet));
    expect(await api.allPlugins('stream')).toEqual(streamSet);
    expect(await api.allPlugins()).toEqual(httpSet);
    expect(await api.allPlugins('stream')).toEqual(streamSet);
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/plugins?all=true&subsystem=stream`, `${ADMIN}/plugins?all=true`]);
  });

  it('allPlugins tries again after a failure', async () => {
    let fail = true;
    const { api, calls } = setup(() => (fail ? json({ error_msg: 'down' }, 503) : json({})));
    await expect(api.allPlugins()).rejects.toBeInstanceOf(ApiError);
    fail = false;
    expect(await api.allPlugins()).toEqual({});
    expect(calls).toHaveLength(2);
  });
});

describe('resourceSchema', () => {
  it('fetches schema/<name> once per client and name', async () => {
    const { api, calls } = setup((call) => json({ type: 'object', title: call.url.split('/').pop() }));
    expect(await api.resourceSchema('upstream')).toEqual({ type: 'object', title: 'upstream' });
    expect(await api.resourceSchema('upstream')).toEqual({ type: 'object', title: 'upstream' });
    await api.resourceSchema('route');
    expect(calls.map((c) => c.url)).toEqual([`${ADMIN}/schema/upstream`, `${ADMIN}/schema/route`]);
  });

  it('tries again after a failure, and refuses an answer that is not an object', async () => {
    let answer: Response = json({ error_msg: 'down' }, 503);
    const { api, calls } = setup(() => answer);
    await expect(api.resourceSchema('upstream')).rejects.toBeInstanceOf(ApiError);
    answer = json(['not', 'a', 'schema']);
    expect((await apiError(api.resourceSchema('upstream'))).kind).toBe('parse');
    answer = json({ type: 'object' });
    expect(await api.resourceSchema('upstream')).toEqual({ type: 'object' });
    expect(calls).toHaveLength(3);
  });
});

describe('supports', () => {
  it('is false for credentials on a 404', async () => {
    const { api } = setup(() => json({ error_msg: 'Unsupported resource type: credentials' }, 404));
    expect(await api.supports('credentials')).toBe(false);
  });

  it('is true when the list endpoint answers', async () => {
    const { api, calls } = setup(() => json({ total: 0, list: {} }));
    expect(await api.supports('credentials')).toBe(true);
    expect(await api.supports('routes')).toBe(true);
    expect(calls.map((c) => c.url)).toEqual([
      `${ADMIN}/credentials?page=1&page_size=10`,
      `${ADMIN}/routes?page=1&page_size=10`,
    ]);
  });

  it('is false when APISIX refuses the list (stream mode disabled)', async () => {
    const { api } = setup(() => json({ error_msg: 'stream mode is disabled, can not add stream routes' }, 400));
    expect(await api.supports('stream_routes')).toBe(false);
  });

  it('rethrows auth and network failures', async () => {
    const { api } = setup(() => json({ error_msg: 'failed to check token' }, 401));
    expect((await apiError(api.supports('routes'))).kind).toBe('auth');
  });

  // Task 16b item 66: only APISIX's own answer for a missing resource or a disabled subsystem
  // (admin/init.lua 191-199, 215-218) says "not supported"; any other refusal is not known, and asked again.
  it.each([
    ["a 404 of another kind, such as the gateway's", () => json({ error_msg: '404 Route Not Found' }, 404)],
    ['a 408', () => json({ error_msg: 'timeout' }, 408)],
    ['a 429', () => json({ error_msg: 'too many requests' }, 429)],
    ['a proxy page', () => new Response('<html>404 Not Found</html>', { status: 404, headers: { 'Content-Type': 'text/html' } })],
    ['another 400', () => json({ error_msg: 'invalid request' }, 400)],
  ])('%s is not an answer: it rethrows', async (_, respond) => {
    const { api } = setup(respond);
    await expect(api.supports('stream_routes')).rejects.toBeInstanceOf(ApiError);
  });

  it("is false only for APISIX's own answers: Unsupported resource type (any kind), stream mode disabled (stream routes)", async () => {
    expect(await setup(() => json({ error_msg: 'Unsupported resource type: protos' }, 404)).api.supports('protos')).toBe(false);
    // APISIX 3.0 to 3.3.
    expect(await setup(() => json({ error_msg: 'not found' }, 404)).api.supports('secrets')).toBe(false);
    expect(await setup(() => json({ error_msg: 'stream mode is disabled, can not add stream routes' }, 400)).api.supports('stream_routes')).toBe(false);
    await expect(setup(() => json({ error_msg: 'stream mode is disabled, can not add stream routes' }, 400)).api.supports('routes')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('an id that is not one path segment is never sent (fix round 2, R4)', () => {
  const ok = () => json({ key: '/apisix/routes/r1', value: { id: 'r1' } });

  it.each([
    ['routes', 'r1/x'],
    ['routes', '..'],
    ['routes', '.'],
    ['upstreams', ''],
    ['consumers', 'a/credentials/k0'],
    ['plugin_metadata', '..'],
    ['ssls', 'a%2Fb/c'],
    ['secrets', 'vault/..'],
    ['secrets', 'vault'],
    ['secrets', 'vault/a/b'],
    ['secrets', '../a'],
  ] as const)('%s %s: reads and writes fail before any request, as not found, naming the id', async (kind, id) => {
    const { api, calls } = setup(ok);
    // create(kind, body, '') is a create with an empty id, not one without (Task 16b, item 142): refused too.
    const calls_ = [() => api.get(kind, id), () => api.replace(kind, id, {}), () => api.remove(kind, id), () => api.create(kind, {}, id)];
    for (const call of calls_) {
      const error = await apiError(call());
      expect(error.kind).toBe('refused');
      expect(error.status).toBe(404);
      expect(error.errorMsg).toContain(id);
    }
    if (kind !== 'consumers' && kind !== 'plugin_metadata') await apiError(api.patch(kind, id, {}));
    expect(calls).toEqual([]);
  });

  it.each([
    ['a/credentials/k0', 'k1'],
    ['..', 'k1'],
    ['', 'k1'],
    ['alice', '..'],
    ['alice', 'a/b'],
  ])('credentials of consumer "%s", id "%s": refused before any request (the consumer is judged too)', async (consumer, id) => {
    const { api, calls } = setup(ok);
    const parent = { consumer };
    await apiError(api.get('credentials', id, parent));
    await apiError(api.replace('credentials', id, {}, parent));
    await apiError(api.remove('credentials', id, parent));
    if (consumer !== 'alice') await apiError(api.list('credentials', parent));
    expect(calls).toEqual([]);
  });

  it('what is one segment goes as before: a secret is two, encoded each', async () => {
    const { api, calls } = setup((call) => json({ key: `/apisix/${call.url.split('/apisix/admin/')[1] ?? ''}`, value: {} }));
    await api.get('secrets', 'vault/my id');
    await api.get('credentials', 'k.1', { consumer: 'alice' });
    await api.get('routes', 'a..b');
    expect(calls.map((c) => c.url.replace(ADMIN, ''))).toEqual(['/secrets/vault/my%20id', '/consumers/alice/credentials/k.1', '/routes/a..b']);
  });
});
