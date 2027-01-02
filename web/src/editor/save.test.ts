import { describe, expect, it } from 'vitest';
import { AdminClient } from '../api/client';
import { ApiError } from '../api/errors';
import { stripTimestamps } from '../api/sanitize';
import type { Kind, Obj } from '../api/types';
import { t } from '../i18n';
import { DEV_CONN } from '../test/app';
import { errorPage, fakeAdmin, json, type FakeAdminOptions } from '../test/fakeAdmin';
import { RSA_CA, RSA_LEAF } from '../test/certs';
import { RSA_PAIR } from '../test/pairs';
import { setPath } from './draft';
import { mergePatch, saveResource, type LostSave } from './save';

function setup(opts: FakeAdminOptions) {
  const admin = fakeAdmin({ counts: {}, ...opts });
  const client = new AdminClient(DEV_CONN, admin.fetch);
  const writes = () =>
    admin.requests
      .filter((r) => r.method !== 'GET')
      .map((r) => ({ method: r.method, path: r.url.pathname.replace(/^.*\/apisix\/admin\//, ''), body: r.body }));
  return { admin, client, writes };
}

const ROUTE: Obj = {
  id: 'r1',
  uri: '/a',
  x_future: { a: 1 },
  upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }], create_time: 1, update_time: 2 },
  plugins: { cors: { allow_origins: '*', update_time: 5 } },
  create_time: 1700000000,
  update_time: 1700000100,
};

/** Loads a stored object the way the editor does: the item, and its value without timestamps as the draft. */
async function load(client: AdminClient, kind: Kind, id: string) {
  const original = await client.get(kind, id);
  return { original, draft: stripTimestamps(original.value) };
}

describe('saveResource, edit', () => {
  it('Review Focus 1: the PUT body is the loaded object plus the one change, unknown fields included', async () => {
    const { client, writes } = setup({ objects: { routes: [ROUTE] } });
    const { original, draft } = await load(client, 'routes', 'r1');
    const changed = setPath(draft, ['uri'], '/b');
    const result = await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: changed, original });
    expect(result.ok).toBe(true);
    const put = writes();
    expect(put).toHaveLength(1);
    expect(put[0]?.method).toBe('PUT');
    expect(put[0]?.path).toBe('routes/r1');
    expect(put[0]?.body).toEqual({
      id: 'r1',
      uri: '/b',
      x_future: { a: 1 },
      upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] },
      plugins: { cors: { allow_origins: '*', update_time: 5 } },
    });
  });

  it("sends no create_time / update_time at the top level or in upstream, even if the draft has them; a plugin's own is sent as stored", async () => {
    const { client, writes } = setup({ objects: { routes: [ROUTE] } });
    const original = await client.get('routes', 'r1');
    await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: { ...original.value, desc: 'x' }, original });
    const { plugins, ...body } = writes()[0]?.body as Obj;
    expect(JSON.stringify(body)).not.toMatch(/create_time|update_time/);
    expect(plugins).toEqual(ROUTE.plugins);
  });

  it('returns the stored object re-read after the write, with its new modifiedIndex', async () => {
    const { client } = setup({ objects: { routes: [ROUTE] } });
    const { original, draft } = await load(client, 'routes', 'r1');
    const result = await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: { ...draft, uri: '/b' }, original });
    if (!result.ok || !('item' in result)) throw new Error('expected a saved item');
    expect(result.item.value.uri).toBe('/b');
    expect(result.item.modifiedIndex).toBeGreaterThan(original.modifiedIndex ?? Infinity);
  });

  it('conflict: a higher modifiedIndex on the server means no PUT, and the server item comes back', async () => {
    const { admin, client, writes } = setup({ objects: { routes: [ROUTE] } });
    const { original, draft } = await load(client, 'routes', 'r1');
    admin.touch('routes', 'r1', { uri: '/theirs' });
    const result = await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: { ...draft, uri: '/mine' }, original });
    expect(result).toMatchObject({ ok: false, conflict: { id: 'r1', value: { uri: '/theirs' } } });
    expect(writes()).toEqual([]);
  });

  it('the version the user agreed to overwrite is overwritten; once it changed again, it is a conflict again', async () => {
    const { admin, client, writes } = setup({ objects: { routes: [ROUTE] } });
    const { original, draft } = await load(client, 'routes', 'r1');
    const args = { kind: 'routes' as const, id: 'r1', isNew: false, draft: { ...draft, uri: '/mine' }, original };
    admin.touch('routes', 'r1', { uri: '/theirs' });
    const agreed = await client.get('routes', 'r1');
    admin.touch('routes', 'r1', { uri: '/theirs', desc: 'never shown' });
    expect(await saveResource(client, { ...args, agreed })).toMatchObject({ ok: false, conflict: { value: { desc: 'never shown' } } });
    expect(writes()).toEqual([]);

    const result = await saveResource(client, { ...args, agreed: await client.get('routes', 'r1') });
    expect(result.ok).toBe(true);
    expect(writes()).toMatchObject([{ method: 'PUT', path: 'routes/r1', body: { uri: '/mine' } }]);
    expect(admin.stored('routes')[0]).toMatchObject({ uri: '/mine' });
    expect(admin.stored('routes')[0]?.desc).toBeUndefined();
  });

  it('what would be sent is stored already (by an earlier save whose answer was lost): saved, with no write and no conflict', async () => {
    const { admin, client, writes } = setup({ objects: { routes: [ROUTE] } });
    const { original, draft } = await load(client, 'routes', 'r1');
    admin.touch('routes', 'r1', { uri: '/mine' });
    const args = { kind: 'routes' as const, id: 'r1', isNew: false, original };
    const result = await saveResource(client, { ...args, draft: { ...draft, uri: '/mine' } });
    expect(result).toMatchObject({ ok: true, item: { id: 'r1', value: { uri: '/mine' } } });
    if (result.ok) expect(result.item.modifiedIndex).toBe((await client.get('routes', 'r1')).modifiedIndex);
    expect(writes()).toEqual([]);
    // Anything else in it, on either side, is a conflict as before.
    expect(await saveResource(client, { ...args, draft: { ...draft, uri: '/mine', desc: 'x' } })).toMatchObject({ ok: false, conflict: { id: 'r1' } });
  });

  it("APISIX's refusal comes back as the ApiError, with error_msg verbatim", async () => {
    const msg = 'invalid configuration: property "uri" validation failed: wrong type: expected string, got number';
    const { client } = setup({
      objects: { routes: [ROUTE] },
      replies: { 'routes/r1': (req) => (req.method === 'PUT' ? json(400, { error_msg: msg }) : undefined) },
    });
    const { original, draft } = await load(client, 'routes', 'r1');
    const result = await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: { ...draft, uri: 5 }, original });
    if (result.ok || !('error' in result)) throw new Error('expected an error');
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.errorMsg).toBe(msg);
    expect(result.error.status).toBe(400);
  });
});

describe('saveResource, create', () => {
  it('without an id: POST to the collection; the result is the stored object', async () => {
    const { client, writes } = setup({ objects: { routes: [] } });
    const result = await saveResource(client, { kind: 'routes', isNew: true, draft: { uri: '/new', status: 1 } });
    expect(writes()).toMatchObject([{ method: 'POST', path: 'routes', body: { uri: '/new', status: 1 } }]);
    if (!result.ok || !('item' in result)) throw new Error('expected a created item');
    expect(result.item.id).toMatch(/^\d{20}$/);
    expect(result.item.modifiedIndex).toEqual(expect.any(Number));
  });

  it('with an id: PUT to that id, with the id left out of the body as the draft had it', async () => {
    const { client, writes } = setup({ objects: { global_rules: [] } });
    const result = await saveResource(client, { kind: 'global_rules', id: 'g 1', isNew: true, draft: { plugins: { cors: {} } } });
    expect(result.ok).toBe(true);
    expect(writes()).toEqual([{ method: 'PUT', path: 'global_rules/g%201', body: { plugins: { cors: {} } } }]);
  });
});

describe('saveResource, create never overwrites (APISIX takes a PUT to an id that exists as a replace)', () => {
  it.each([
    ['consumers', 'alice', { username: 'alice', plugins: { 'key-auth': { key: 'theirs' } } }, { username: 'alice' }, undefined],
    ['consumer_groups', 'g1', { id: 'g1', plugins: { 'limit-count': { count: 1, time_window: 1 } } }, { plugins: {} }, undefined],
    ['routes', 'r1', { id: 'r1', uri: '/theirs' }, { uri: '/mine' }, undefined],
    ['credentials', 'c1', { id: 'c1', plugins: { 'key-auth': { key: 'theirs' } } }, { plugins: { 'key-auth': { key: 'mine' } } }, { consumer: 'jo' }],
  ] as const)('%s: an id that is taken is refused without a write, with what holds it', async (kind, id, stored, draft, parent) => {
    const { client, admin, writes } = setup(kind === 'credentials' ? { credentials: { jo: [stored] } } : { objects: { [kind]: [stored] } });
    const result = await saveResource(client, { kind, id, isNew: true, draft, parent });
    expect(writes()).toEqual([]);
    if (result.ok || !('exists' in result)) throw new Error('expected an existing object');
    expect(result.exists.id).toBe(id);
    expect(admin.stored(kind, parent?.consumer)).toEqual([stored]);
  });

  it('a free id: created (the GET answered 404 first)', async () => {
    const { client, admin, writes } = setup({ objects: { consumers: [] } });
    const result = await saveResource(client, { kind: 'consumers', id: 'bob', isNew: true, draft: { username: 'bob' } });
    expect(result.ok).toBe(true);
    expect(admin.requests.map((r) => `${r.method} ${r.url.pathname.replace(/^.*\/apisix\/admin\//, '')}`).slice(0, 2)).toEqual(['GET consumers/bob', 'PUT consumers/bob']);
    expect(writes()).toHaveLength(1);
  });

  it('an id that holds exactly what would be created (an earlier Create whose answer was lost): created, with no second write', async () => {
    const { client, writes } = setup({ objects: { routes: [{ ...ROUTE, id: 'r1' }] } });
    const draft = { ...stripTimestamps(ROUTE) };
    delete draft.id;
    expect(await saveResource(client, { kind: 'routes', isNew: true, id: 'r1', draft })).toMatchObject({ ok: true, item: { id: 'r1' } });
    expect(await saveResource(client, { kind: 'routes', isNew: true, id: 'r1', draft: { ...draft, desc: 'x' } })).toMatchObject({ ok: false, exists: { id: 'r1' } });
    expect(writes()).toEqual([]);
  });

  it('an id that holds an earlier Create of this page whose answer was lost: written over with what was typed since; another id, or another object there, never is', async () => {
    const earlier = { uri: '/a' };
    const draft = { uri: '/a', desc: 'typed since' };
    const create = async (stored: Obj, lostId: string) => {
      const { admin, client } = setup({ objects: { routes: [stored] } });
      const result = await saveResource(client, { kind: 'routes', isNew: true, id: 'r1', draft, lost: [{ id: lostId, draft: earlier }] });
      return { result, stored: admin.stored('routes')[0] };
    };
    expect(await create({ id: 'r1', uri: '/a' }, 'r1')).toMatchObject({ result: { ok: true }, stored: { id: 'r1', ...draft } });
    for (const [stored, lostId] of [[{ id: 'r1', uri: '/a' }, 'r2'], [{ id: 'r1', uri: '/theirs' }, 'r1']] as const) {
      expect(await create(stored, lostId)).toMatchObject({ result: { ok: false, exists: { id: 'r1' } }, stored });
    }
  });

  it('an earlier Create is that only where it was found: the same content written there again is someone else’s', async () => {
    let down = true;
    const { admin, client, writes } = setup({ objects: { routes: [{ id: 'r1', uri: '/one' }] }, replies: { 'routes/r1': (req) => (req.method === 'PUT' && down ? 'network' : undefined) } });
    const create = (uri: string, lost: LostSave[]) => saveResource(client, { kind: 'routes', isNew: true, id: 'r1', draft: { uri }, lost });
    const second = await create('/two', [{ id: 'r1', draft: { uri: '/one' } }]);
    if (second.ok || !('error' in second)) throw new Error('expected a lost answer');
    expect(second.lost).toEqual([{ id: 'r1', draft: { uri: '/one' }, at: expect.any(Number) as number }, { id: 'r1', draft: { uri: '/two' } }]);
    down = false;
    const sent = writes().length;
    admin.touch('routes', 'r1', { uri: '/one' });
    expect(await create('/three', second.lost ?? [])).toMatchObject({ ok: false, exists: { id: 'r1' } });
    expect(writes()).toHaveLength(sent);
    admin.touch('routes', 'r1', { uri: '/two' });
    expect(await create('/three', second.lost ?? [])).toMatchObject({ ok: true, item: { value: { uri: '/three' } } });
  });

  it('a GET that fails for another reason refuses too, saying why; nothing is written', async () => {
    const { client, writes } = setup({ objects: { consumers: [] }, replies: { 'consumers/bob': (req) => (req.method === 'GET' ? json(503, { error_msg: 'etcd unavailable' }) : undefined) } });
    const result = await saveResource(client, { kind: 'consumers', id: 'bob', isNew: true, draft: { username: 'bob' } });
    expect(writes()).toEqual([]);
    if (result.ok || !('unchecked' in result)) throw new Error('expected the check to fail');
    expect(result.unchecked.errorMsg).toBe('etcd unavailable');
  });

  it("a 404 that is not APISIX's says nothing about the id: refused, and what is stored stays", async () => {
    let gets = 0;
    const { client, admin, writes } = setup({
      objects: { routes: [{ id: 'r1', uri: '/theirs' }] },
      replies: { 'routes/r1': (req) => (req.method === 'GET' && gets++ === 0 ? errorPage(404) : undefined) },
    });
    const result = await saveResource(client, { kind: 'routes', id: 'r1', isNew: true, draft: { uri: '/mine' } });
    expect(writes()).toEqual([]);
    expect(result.ok === false && 'unchecked' in result).toBe(true);
    expect(admin.stored('routes')).toEqual([{ id: 'r1', uri: '/theirs' }]);
  });

  it('an id the client refuses to put in a path (empty, ".", "..", a slash) could not be checked: never free, nothing sent (Task 16b, item 142)', async () => {
    for (const id of ['', '..', 'a/b']) {
      const { client, admin } = setup({ objects: { global_rules: [] } });
      const result = await saveResource(client, { kind: 'global_rules', id, isNew: true, draft: { id, plugins: {} } });
      expect(admin.requests, id).toEqual([]);
      if (result.ok || !('unchecked' in result)) throw new Error(`expected "${id}" to be unchecked`);
      expect(result.unchecked.kind).toBe('refused');
    }
  });

  it('a POST (no id chosen) needs no check: APISIX picks a new id', async () => {
    const { client, admin } = setup({ objects: { routes: [] } });
    await saveResource(client, { kind: 'routes', isNew: true, draft: { uri: '/new' } });
    expect(admin.requests[0]?.method).toBe('POST');
  });
});

describe('saveResource, SSL', () => {
  const SSL: Obj = {
    id: 's1',
    cert: 'CERT',
    key: 'ENCRYPTED',
    snis: ['a.test'],
    labels: { env: 'dev', team: 'web' },
    type: 'server',
    update_time: 2,
  };

  it('an edit changing only snis sends PATCH {snis:[…]}', async () => {
    const { client, writes } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    expect(draft.key).toBeUndefined();
    const result = await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, snis: ['a.test', 'b.test'] }, original });
    expect(result.ok).toBe(true);
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { snis: ['a.test', 'b.test'] } }]);
  });

  it('a top-level key the user removed goes as null; a removed label as a nested null (APISIX merges objects)', async () => {
    const { admin, client, writes } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const next = setPath(setPath(draft, ['type'], undefined), ['labels', 'team'], undefined);
    await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: next, original });
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { type: null, labels: { team: null } } }]);
    expect(admin.stored('ssls')[0]).toEqual({ id: 's1', cert: 'CERT', key: 'ENCRYPTED', snis: ['a.test'], labels: { env: 'dev' }, update_time: expect.any(Number) as number });
  });

  it('after a save whose answer was lost, goes on from what that stored: a certificate changed there and put back is put back', async () => {
    const { admin, client, writes } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const earlier = { ...draft, cert: 'RENEWED, SAME KEY' };
    admin.touch('ssls', 's1', { cert: earlier.cert });
    const save = { kind: 'ssls', id: 's1', isNew: false, draft, original } as const;
    expect(await saveResource(client, { ...save, lost: [{ id: 's1', draft: earlier }] })).toMatchObject({ ok: true });
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { cert: 'CERT' } }]);
  });

  // No GET shows whether the key stored now is the one that was sent.
  it('a lost save with a new key is not recognised: the conflict is asked about', async () => {
    const { admin, client, writes } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const earlier = { ...draft, cert: 'NEW CERT', key: 'NEW KEY' };
    admin.touch('ssls', 's1', { cert: earlier.cert, key: earlier.key });
    expect(await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft, original, lost: [{ id: 's1', draft: earlier }] })).toMatchObject({ ok: false, conflict: { id: 's1' } });
    expect(writes()).toEqual([]);
  });

  it('a draft containing key (certificate replaced) sends PATCH {cert, key}: APISIX encrypts the key and merges, so stored extra keys stay', async () => {
    const { admin, client, writes } = setup({ objects: { ssls: [{ ...SSL, certs: ['C1'], keys: ['K1'] }] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, cert: 'NEW CERT', key: 'NEW KEY' }, original });
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { cert: 'NEW CERT', key: 'NEW KEY' } }]);
    expect(admin.stored('ssls')[0]).toMatchObject({ cert: 'NEW CERT', key: 'NEW KEY', certs: ['C1'], keys: ['K1'] });
  });

  // Without it APISIX refuses a server certificate ("mismatched number of certs and keys"), and keeps
  // a client one's keys stored where no GET shows them (both checked live).
  it.each<[string, (draft: Obj) => Obj, Obj]>([
    ['deleted', (draft) => setPath(draft, ['certs'], undefined), { certs: null, keys: [] }],
    ['emptied', (draft) => ({ ...draft, certs: [] }), { certs: [], keys: [] }],
  ])('all additional certificates %s: their stored keys go too', async (_what, mine, body) => {
    const { admin, client, writes } = setup({ objects: { ssls: [{ ...SSL, certs: ['C1'], keys: ['K1'] }] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    expect(await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: mine(draft), original })).toMatchObject({ ok: true });
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body }]);
    expect(admin.stored('ssls')[0]).toMatchObject({ cert: 'CERT', keys: [] });
  });

  it('a key in the draft is always sent: a GET never returns one, so what is stored can’t be told to hold it', async () => {
    const { client, writes } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const result = await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, key: 'NEW KEY' }, original });
    expect(result.ok).toBe(true);
    expect(writes()).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { key: 'NEW KEY' } }]);
  });

  it('the saved item is re-read, so it never carries the key a write response echoes', async () => {
    const { client } = setup({ objects: { ssls: [SSL] } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const result = await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, snis: ['c.test'] }, original });
    if (!result.ok || !('item' in result)) throw new Error('expected a saved item');
    expect(result.item.value.key).toBeUndefined();
    expect(result.item.value.snis).toEqual(['c.test']);
  });

  // APISIX never returns a private key and never compares one with its certificate (ssl.lua 131): a
  // certificate of mine beside a key of theirs is stored without a word, and TLS fails for its SNIs.
  describe('Overwrite after someone else saved it too', () => {
    /** I load the SSL and change it, they change it meanwhile, and I overwrite. */
    async function overwrite(stored: Obj, mine: (draft: Obj) => Obj, theirs: Obj) {
      const { admin, client, writes } = setup({ objects: { ssls: [stored] } });
      const { original, draft } = await load(client, 'ssls', 's1');
      admin.touch('ssls', 's1', theirs);
      const args = { kind: 'ssls' as const, id: 's1', isNew: false, draft: mine(draft), original };
      expect(await saveResource(client, args)).toMatchObject({ ok: false, conflict: { id: 's1' } });
      const result = await saveResource(client, { ...args, agreed: await client.get('ssls', 's1') });
      return { result, sent: writes(), now: admin.stored('ssls')[0] as Obj };
    }
    const noted = (draft: Obj): Obj => ({ ...draft, desc: 'mine' });

    it('a certificate renewed meanwhile stays with its key: I changed neither', async () => {
      const { sent, now } = await overwrite(SSL, noted, { cert: 'RENEWED', key: 'RENEWED KEY' });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { desc: 'mine' } }]);
      expect(now).toMatchObject({ cert: 'RENEWED', key: 'RENEWED KEY', desc: 'mine' });
    });

    it.each<[string, Obj, Obj]>([
      ['renewed', { certs: ['C1'], keys: ['K1'] }, { certs: ['C2'], keys: ['K2'] }],
      ['added', {}, { certs: ['C2'], keys: ['K2'] }],
      ['added beside mine', { certs: ['C1'], keys: ['K1'] }, { certs: ['C1', 'C2'], keys: ['K1', 'K2'] }],
      ['removed', { certs: ['C1', 'C2'], keys: ['K1', 'K2'] }, { certs: ['C2'], keys: ['K2'] }],
    ])('additional certificates %s meanwhile stay with their keys', async (_what, before, theirs) => {
      const { sent, now } = await overwrite({ ...SSL, ...before }, noted, theirs);
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { desc: 'mine' } }]);
      expect(now).toMatchObject(theirs);
    });

    it('with my keys in the draft, my certificates go with them, main and additional', async () => {
      const mine = (draft: Obj): Obj => ({ ...draft, key: 'MY KEY', keys: ['MY K1'] });
      const { sent } = await overwrite({ ...SSL, certs: ['C1'], keys: ['K1'] }, mine, { cert: 'RENEWED', key: 'RENEWED KEY', certs: ['C2', 'C3'], keys: ['K2', 'K3'] });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { cert: 'CERT', key: 'MY KEY', certs: ['C1'], keys: ['MY K1'] } }]);
    });

    it.each<[string, 'key' | 'keys', Obj, Obj]>([
      ['the certificate', 'key', { cert: 'MINE' }, { cert: 'RENEWED', key: 'RENEWED KEY' }],
      ['an additional certificate', 'keys', { certs: ['MINE'] }, { certs: ['C2'], keys: ['K2'] }],
    ])('%s changed on both sides, mine without its key: nothing is written, and the key is asked for', async (_what, field, mine, theirs) => {
      const before = { ...SSL, certs: ['C1'], keys: ['K1'] };
      const { result, sent, now } = await overwrite(before, (draft) => ({ ...noted(draft), ...mine }), theirs);
      expect(result).toMatchObject({ ok: false, path: field, error: { kind: 'refused', message: t(field === 'key' ? 'editor.conflict.needKey' : 'editor.conflict.needKeys') } });
      expect(sent).toEqual([]);
      expect(now).toMatchObject({ ...before, ...theirs, update_time: expect.any(Number) as number });
    });

    it('additional certificates I deleted go with their keys, whatever they have become; none is sent for when they are gone already', async () => {
      const before = { ...SSL, certs: ['C1'], keys: ['K1'] };
      const mine = (draft: Obj): Obj => setPath(noted(draft), ['certs'], undefined);
      const renewed = await overwrite(before, mine, { certs: ['C2', 'C3'], keys: ['K2', 'K3'] });
      expect(renewed.sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { certs: null, keys: [], desc: 'mine' } }]);
      expect(renewed.now.keys).toEqual([]);
      const gone = await overwrite(before, mine, { certs: undefined, keys: undefined });
      expect(gone.sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { desc: 'mine' } }]);
    });

    it('a certificate only I changed is sent without its key, as in a save without a conflict', async () => {
      const { sent } = await overwrite(SSL, (draft) => ({ ...draft, cert: 'MINE' }), { snis: ['b.test'] });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { cert: 'MINE', snis: ['a.test'] } }]);
    });

    // A certificate text holding a private key (another client stored it), which APISIX returns to every
    // reader: once they took the key out, no save of mine stores it again.
    const KEY = '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n';
    const LAST_LINES = 'AAAA\n-----END PRIVATE KEY-----\n';
    const withSni = (draft: Obj): Obj => ({ ...draft, snis: ['a.test', 'b.test'] });

    it.each([KEY, LAST_LINES])('a client CA they took a private key out of stays clean: I did not change mine (%j)', async (key) => {
      const { sent, now } = await overwrite({ ...SSL, client: { ca: `CA\n${key}`, depth: 1 } }, withSni, { client: { ca: 'CA\n', depth: 1 } });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { snis: ['a.test', 'b.test'] } }]);
      expect(now.client).toEqual({ ca: 'CA\n', depth: 1 });
    });

    it('a client CA renewed meanwhile stays, and what I changed beside it is saved; one I changed is mine', async () => {
      const before = { ...SSL, client: { ca: 'CA', depth: 1 } };
      const theirs = { client: { ca: 'RENEWED CA', depth: 1 } };
      const deeper = await overwrite(before, (draft) => ({ ...draft, client: { ca: 'CA', depth: 3 } }), theirs);
      expect(deeper.sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { client: { depth: 3 } } }]);
      const changed = await overwrite(before, (draft) => ({ ...draft, client: { ca: 'MY CA', depth: 1 } }), theirs);
      expect(changed.sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { client: { ca: 'MY CA' } } }]);
      const off = await overwrite(before, (draft) => setPath(noted(draft), ['client'], undefined), theirs);
      expect(off.sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { client: null, desc: 'mine' } }]);
    });

    it('client certificates they stopped asking for are asked for again, as in any other field of mine', async () => {
      const { sent } = await overwrite({ ...SSL, client: { ca: 'CA', depth: 1 } }, noted, { client: undefined });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { client: { ca: 'CA', depth: 1 }, desc: 'mine' } }]);
    });

    it.each<[string, string, Obj, (draft: Obj) => Obj, Obj]>([
      ['the certificate, with its key entered', 'cert', { cert: `CERT\n${KEY}` }, (draft) => ({ ...draft, key: 'MY KEY' }), { cert: 'CERT\n', key: 'K' }],
      ['an additional certificate, beside a pair I added', 'certs.0', { certs: [`C1\n${KEY}`], keys: ['K1'] }, (draft) => ({ ...draft, certs: [...(draft.certs as string[]), 'C2'], keys: ['K1', 'K2'] }), { certs: ['C1\n'] }],
      ['one with the last lines of a key', 'certs.1', { certs: ['C1', `C2\n${LAST_LINES}`], keys: ['K1', 'K2'] }, (draft) => ({ ...draft, keys: ['K1', 'K2'] }), { certs: ['C1', 'C2\n'] }],
      ['the client CA, when they stopped asking for client certificates', 'client.ca', { client: { ca: `CA\n${KEY}` } }, noted, { client: undefined }],
    ])('a private key they took out of %s is not stored again: nothing is written, and the field is named', async (_what, path, before, mine, theirs) => {
      const { result, sent } = await overwrite({ ...SSL, ...before }, mine, theirs);
      expect(result).toMatchObject({ ok: false, path, error: { kind: 'refused', message: t('editor.conflict.keyBack') } });
      expect(sent).toEqual([]);
    });

    it('a text that still holds its private key in APISIX stops nothing, wherever I put it', async () => {
      const before = { ...SSL, cert: `CERT\n${KEY}`, certs: [`C1\n${KEY}`], keys: ['K1'], client: { ca: `CA\n${KEY}` } };
      const swapped = (draft: Obj): Obj => ({ ...draft, cert: `C1\n${KEY}`, key: 'K1', certs: [`CERT\n${KEY}`], keys: ['K'] });
      const { result, sent } = await overwrite(before, swapped, { desc: 'theirs' });
      expect(result).toMatchObject({ ok: true });
      expect(sent[0]?.body).toMatchObject({ cert: `C1\n${KEY}`, certs: [`CERT\n${KEY}`] });
    });

    it('the same certificate on both sides: theirs is there already, with its key', async () => {
      const { sent } = await overwrite(SSL, (draft) => ({ ...noted(draft), cert: 'RENEWED' }), { cert: 'RENEWED', key: 'RENEWED KEY' });
      expect(sent).toEqual([{ method: 'PATCH', path: 'ssls/s1', body: { desc: 'mine' } }]);
    });
  });
});

describe('a write APISIX answers with its secrets encrypted (consumers, credentials)', () => {
  const JO: Obj = { username: 'jo', plugins: { 'key-auth': { key: 'jo-key' } } };

  it('the saved item is the re-read one: the key in clear, never the ciphertext the PUT echoed', async () => {
    const { client } = setup({ objects: { consumers: [JO] } });
    const { original, draft } = await load(client, 'consumers', 'jo');
    const result = await saveResource(client, { kind: 'consumers', id: 'jo', isNew: false, draft: { ...draft, desc: 'Jo' }, original });
    if (!result.ok || !('item' in result)) throw new Error('expected a saved item');
    expect(result.item.value.plugins).toEqual({ 'key-auth': { key: 'jo-key' } });
  });

  it('when the re-read fails, the plugins stand in as sent, not as echoed (encrypted again on a later save, the key would be lost)', async () => {
    let reads = 0;
    const { client } = setup({
      credentials: { jo: [{ id: 'c1', plugins: { 'key-auth': { key: 'c1-key' } } }] },
      // The editor's conflict check reads first; the read after the PUT fails.
      replies: { 'consumers/jo/credentials/c1': (req) => (req.method === 'GET' && ++reads > 2 ? json(503, { error_msg: 'etcd busy' }) : undefined) },
    });
    const original = await client.get('credentials', 'c1', { consumer: 'jo' });
    const draft = { ...stripTimestamps(original.value), desc: 'CI' };
    const result = await saveResource(client, { kind: 'credentials', id: 'c1', isNew: false, draft, original, parent: { consumer: 'jo' } });
    if (!result.ok || !('item' in result)) throw new Error('expected a saved item');
    expect(result.item.value.plugins).toEqual({ 'key-auth': { key: 'c1-key' } });
    expect(result.item.value.desc).toBe('CI');
    expect(result.item.modifiedIndex).toBeUndefined();
  });
});

describe('when the read after a write fails, what was sent stands in: never a value the write response echoed', () => {
  /** A reply that fails the first GET after each write to `path` (the frame's re-read). */
  function failReadAfterWrite() {
    let wrote = false;
    return (req: { method: string }) => {
      if (req.method !== 'GET') {
        wrote = true;
        return undefined;
      }
      if (!wrote) return undefined;
      wrote = false;
      return json(503, { error_msg: 'etcd busy' });
    };
  }
  /** The item a save gave back; fails on any other outcome. */
  function saved(result: Awaited<ReturnType<typeof saveResource>>) {
    if (!result.ok || !('item' in result)) throw new Error('expected a saved item');
    return result.item;
  }
  const SECRET = 'Bearer plain-secret';
  const logger = { 'http-logger': { uri: 'http://127.0.0.1:1/log', auth_header: SECRET } };
  const PEM = '-----BEGIN PRIVATE KEY-----\nMIGHAgEA\n-----END PRIVATE KEY-----';

  it.each(['routes', 'services', 'global_rules', 'plugin_configs', 'consumer_groups'] as const)(
    "%s: a plugin's encrypt_fields (http-logger auth_header) stand in as sent; the next Save sends the original secret",
    async (kind) => {
      const { client, writes } = setup({ objects: { [kind]: [{ id: 'x1', uri: '/x', plugins: logger, x_future: 1 }] }, replies: { [`${kind}/x1`]: failReadAfterWrite() } });
      const { original, draft } = await load(client, kind, 'x1');
      const item = saved(await saveResource(client, { kind, id: 'x1', isNew: false, draft: { ...draft, desc: 'one' }, original }));
      // The PUT's response echoed the secret encrypted; the stand-in has it as sent.
      expect(item.value.plugins).toEqual(logger);
      expect(item.modifiedIndex).toBeUndefined();
      await saveResource(client, { kind, id: 'x1', isNew: false, draft: { ...stripTimestamps(item.value), desc: 'two' }, original: item, agreed: await client.get(kind, 'x1') });
      expect(writes().map((w) => (w.body as Obj).plugins)).toEqual([logger, logger]);
      expect(JSON.stringify(writes())).not.toContain('$ENC$');
    },
  );

  it("an upstream's tls.client_key: a new PEM key stands in as sent (APISIX echoes its AES ciphertext); the next Save sends it again", async () => {
    const { client, admin, writes } = setup({ objects: { upstreams: [{ id: 'u1', nodes: [{ host: 'a', port: 443, weight: 1 }], tls: { client_cert: 'CERT', client_key: 'AES:stored' } }] }, replies: { 'upstreams/u1': failReadAfterWrite() } });
    const { original, draft } = await load(client, 'upstreams', 'u1');
    const item = saved(await saveResource(client, { kind: 'upstreams', id: 'u1', isNew: false, draft: { ...draft, tls: { client_cert: 'CERT', client_key: PEM } }, original }));
    expect((item.value.tls as Obj).client_key).toBe(PEM);
    await saveResource(client, { kind: 'upstreams', id: 'u1', isNew: false, draft: { ...stripTimestamps(item.value), desc: 'again' }, original: item, agreed: await client.get('upstreams', 'u1') });
    expect(writes().map((w) => ((w.body as Obj).tls as Obj).client_key)).toEqual([PEM, PEM]);
    // Stored encrypted once, as APISIX does with a PEM key.
    expect((admin.stored('upstreams')[0]?.tls as Obj).client_key).toBe(`AES:${btoa(encodeURIComponent(PEM))}`);
  });

  it("an upstream's stored client_key (GET returns APISIX's ciphertext): an unrelated save sends it back as loaded", async () => {
    const { client, admin, writes } = setup({ objects: { upstreams: [{ id: 'u1', nodes: [{ host: 'a', port: 443, weight: 1 }], tls: { client_cert: 'CERT', client_key: 'AES:stored' } }] } });
    const { original, draft } = await load(client, 'upstreams', 'u1');
    await saveResource(client, { kind: 'upstreams', id: 'u1', isNew: false, draft: { ...draft, desc: 'x' }, original });
    expect(((writes()[0]?.body as Obj).tls as Obj).client_key).toBe('AES:stored');
    expect((admin.stored('upstreams')[0]?.tls as Obj).client_key).toBe('AES:stored');
  });

  it("a route's inline upstream client_key: the same", async () => {
    const { client, writes } = setup({ objects: { routes: [{ id: 'r1', uri: '/a', upstream: { nodes: [{ host: 'a', port: 443, weight: 1 }], scheme: 'https' } }] }, replies: { 'routes/r1': failReadAfterWrite() } });
    const { original, draft } = await load(client, 'routes', 'r1');
    const upstream = { ...(draft.upstream as Obj), tls: { client_cert: 'CERT', client_key: PEM } };
    const item = saved(await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: { ...draft, upstream }, original }));
    expect(((item.value.upstream as Obj).tls as Obj).client_key).toBe(PEM);
    await saveResource(client, { kind: 'routes', id: 'r1', isNew: false, draft: stripTimestamps(item.value), original: item, agreed: await client.get('routes', 'r1') });
    expect(writes().map((w) => (((w.body as Obj).upstream as Obj).tls as Obj).client_key)).toEqual([PEM, PEM]);
  });

  it("an SSL's key: left out of the stand-in, as a GET leaves it out; the next Save is a PATCH without it, the stored key untouched", async () => {
    const { client, admin, writes } = setup({ objects: { ssls: [{ id: 's1', cert: 'CERT', key: 'AES:old', snis: ['a.test'] }] }, replies: { 'ssls/s1': failReadAfterWrite() } });
    const { original, draft } = await load(client, 'ssls', 's1');
    const item = saved(await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, cert: 'NEW CERT', key: PEM }, original }));
    expect(item.value.key).toBeUndefined();
    expect(item.value.cert).toBe('NEW CERT');
    await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...stripTimestamps(item.value), snis: ['b.test'] }, original: item, agreed: await client.get('ssls', 's1') });
    expect(writes().map((w) => w.method)).toEqual(['PATCH', 'PATCH']);
    expect(writes()[1]?.body).toEqual({ snis: ['b.test'] });
    expect(admin.stored('ssls')[0]?.key).toBe(`AES:${btoa(encodeURIComponent(PEM))}`);
  });

  it('an SSL overwritten after its certificate was renewed elsewhere: the certificate that stayed stands in, not the loaded one', async () => {
    const { client, admin } = setup({ objects: { ssls: [{ id: 's1', cert: 'CERT', key: 'AES:old', snis: ['a.test'] }] }, replies: { 'ssls/s1': failReadAfterWrite() } });
    const { original, draft } = await load(client, 'ssls', 's1');
    admin.touch('ssls', 's1', { cert: 'RENEWED', key: 'AES:renewed', certs: ['C2'], keys: ['AES:k2'] });
    const item = saved(await saveResource(client, { kind: 'ssls', id: 's1', isNew: false, draft: { ...draft, desc: 'mine' }, original, agreed: await client.get('ssls', 's1') }));
    expect(item.value).toMatchObject({ cert: 'RENEWED', certs: ['C2'], desc: 'mine' });
  });

  it('a POST: the id APISIX generated comes from the response (nothing else does); the secret stands in as sent', async () => {
    let wrote = false;
    const { client } = setup({
      objects: { routes: [] },
      replies: {
        routes: (req) => {
          wrote ||= req.method === 'POST';
          return undefined;
        },
      },
    });
    // Fail every read of the new route (its id is not known in advance).
    const fetchImpl = (client as unknown as { fetchImpl: typeof fetch }).fetchImpl;
    (client as unknown as { fetchImpl: typeof fetch }).fetchImpl = (input, init) =>
      wrote && (init?.method ?? 'GET') === 'GET' ? Promise.resolve(json(503, { error_msg: 'etcd busy' })) : fetchImpl(input, init);
    const item = saved(await saveResource(client, { kind: 'routes', isNew: true, draft: { uri: '/new', plugins: logger } }));
    expect(item.id).toMatch(/^\d{20}$/);
    // The response's timestamps are APISIX's own (SERVER_ONLY), as a GET would show them.
    expect(item.value).toEqual({ uri: '/new', plugins: logger, id: item.id, create_time: expect.any(Number) as number, update_time: expect.any(Number) as number });
  });
});

describe('mergePatch', () => {
  it('holds only the changed top-level keys, removed ones as null', () => {
    expect(mergePatch({ a: 1, b: [1], c: 'x' }, { a: 1, b: [1, 2], d: true })).toEqual({ b: [1, 2], c: null, d: true });
    expect(mergePatch({ a: 1 }, { a: 1 })).toEqual({});
  });

  it('diffs nested objects that are non-empty on both sides; anything else is sent whole', () => {
    expect(mergePatch({ o: { x: 1, y: { z: 1, w: 2 } } }, { o: { x: 1, y: { z: 2, w: 2 } } })).toEqual({ o: { y: { z: 2 } } });
    // APISIX replaces an empty table and anything that is an array instead of merging.
    expect(mergePatch({ o: {} }, { o: { x: 1 } })).toEqual({ o: { x: 1 } });
    expect(mergePatch({ o: { x: 1 } }, { o: {} })).toEqual({ o: {} });
    expect(mergePatch({ o: [1] }, { o: { x: 1 } })).toEqual({ o: { x: 1 } });
  });

  it.each(['__proto__', 'constructor'])('a key named %s is added, changed and removed as any other', (key) => {
    // Compared as JSON: toEqual takes an object's prototype for a key of that name.
    const patch = (before: string, after: string) => JSON.stringify(mergePatch(JSON.parse(before) as Obj, JSON.parse(after) as Obj));
    expect(patch('{"o":{"a":1}}', `{"o":{"a":1,"${key}":{"x":1}}}`)).toBe(`{"o":{"${key}":{"x":1}}}`);
    expect(patch(`{"o":{"a":1,"${key}":{"x":1,"y":1}}}`, `{"o":{"a":1,"${key}":{"x":2,"y":1}}}`)).toBe(`{"o":{"${key}":{"x":2}}}`);
    expect(patch(`{"o":{"a":1,"${key}":"x"}}`, '{"o":{"a":1}}')).toBe(`{"o":{"${key}":null}}`);
  });
});

// An upstream is saved with a full PUT, so Overwrite sends its certificates too. One loaded with a private key in its
// text may stay as it is (upstream/validate.ts checkTls), but only while it is stored: APISIX returns it to every reader.
describe.each<[Kind, Obj]>([
  ['upstreams', {}],
  ['routes', { uri: '/a' }],
  ['services', { name: 'a' }],
  ['stream_routes', { server_port: 9100 }],
])('Overwrite of %s whose certificate text was loaded with a private key', (kind, rest) => {
  const KEYED = RSA_PAIR.cert + RSA_PAIR.key;
  const NODES = { nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] };
  const holding = (up: Obj): Obj => (kind === 'upstreams' ? { id: 'o1', ...up } : { id: 'o1', ...rest, upstream: up });
  const withTls = (tls: Obj, more: Obj = {}): Obj => holding({ ...NODES, ...more, tls });
  const prefix = kind === 'upstreams' ? '' : 'upstream.';

  /** Loaded as `loaded`, changed by me to `mine`, saved meanwhile as `theirs`, and overwritten: what was sent, if anything. */
  async function overwrite(loaded: Obj, mine: Obj, theirs: Obj) {
    const { client, writes } = setup({ objects: { [kind]: [loaded] } });
    const { original } = await load(client, kind, 'o1');
    await client.replace(kind, 'o1', theirs);
    const result = await saveResource(client, { kind, id: 'o1', isNew: false, draft: mine, original, agreed: await client.get(kind, 'o1') });
    return { result, sent: writes().slice(1).map((w) => w.body) };
  }
  const LOADED = { client_cert: KEYED, client_key: 'ENCRYPTED', ca_certs: [KEYED], verify: true };

  it('cleaned by someone else meanwhile, and not changed by me: their certificates stay, the client one with its key', async () => {
    const theirs = { client_cert: RSA_LEAF, client_key: 'THEIRS', ca_certs: [RSA_CA] };
    const { result, sent } = await overwrite(withTls(LOADED), withTls(LOADED, { retries: 2 }), withTls(theirs, { retries: 7 }));
    expect(result.ok).toBe(true);
    expect(sent).toEqual([withTls({ ...theirs, verify: true }, { retries: 2 })]);
    // Another source of it, or none at all, is theirs too.
    expect((await overwrite(withTls(LOADED), withTls(LOADED), withTls({ client_cert_id: 'c1' }))).sent).toEqual([withTls({ client_cert_id: 'c1', verify: true })]);
    expect((await overwrite(withTls(LOADED), withTls(LOADED), holding(NODES))).sent).toEqual([withTls({ verify: true })]);
  });

  it('still stored: mine is sent as it is, like the rest of my version', async () => {
    const { sent } = await overwrite(withTls(LOADED), withTls(LOADED, { retries: 2 }), withTls(LOADED, { retries: 7 }));
    expect(sent).toEqual([withTls(LOADED, { retries: 2 })]);
  });

  it.each<[string, Obj, string]>([
    ['a CA certificate added beside it', { ...LOADED, client_cert: RSA_LEAF, ca_certs: [RSA_CA, KEYED] }, 'tls.ca_certs.1'],
    ['a new key entered for it', { ...LOADED, client_key: RSA_PAIR.key }, 'tls.client_cert'],
  ])('no longer stored, and changed by me (%s): refused at its field, and nothing is written', async (_what, mine, path) => {
    const { result, sent } = await overwrite(withTls(LOADED), withTls(mine), withTls({ client_cert: RSA_LEAF, client_key: 'THEIRS', ca_certs: [RSA_CA] }));
    expect(result).toMatchObject({ ok: false, path: `${prefix}${path}`, error: { message: t('editor.conflict.keyBack') } });
    expect(sent).toEqual([]);
  });

  if (kind !== 'upstreams') {
    it('their version has no upstream of its own any more: refused, as there is no certificate of theirs to keep', async () => {
      const { result, sent } = await overwrite(withTls(LOADED), withTls(LOADED), { id: 'o1', ...rest, upstream_id: 'u1' });
      expect(result).toMatchObject({ ok: false, path: 'upstream.tls.client_cert' });
      expect(sent).toEqual([]);
    });
  }
});
