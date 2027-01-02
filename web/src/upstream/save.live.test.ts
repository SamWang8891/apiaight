// @vitest-environment node
// An upstream as the form writes it, saved to a real APISIX (dev/compose.yaml); skipped otherwise:
//   APISIX_LIVE=1 npx vitest run src/upstream/save.live.test.ts
// Env: APISIX_ADMIN_URL (default http://127.0.0.1:19180), APISIX_ADMIN_KEY (default dev admin key).
// It creates objects named after `tag` and removes them.
import { afterAll, describe, expect, it } from 'vitest';
import { AdminClient } from '../api/client';
import { stripTimestamps } from '../api/sanitize';
import type { Item, Kind, Obj } from '../api/types';
import { saveResource, type SaveResult } from '../editor/save';
import { RSA_CA, RSA_LEAF } from '../test/certs';
import { RSA_PAIR } from '../test/pairs';
import { upstreamIssues } from './validate';

const env = import.meta.env as Record<string, string | undefined>;
const api = new AdminClient({
  id: 'live',
  name: 'live',
  baseUrl: env.APISIX_ADMIN_URL ?? 'http://127.0.0.1:19180',
  key: env.APISIX_ADMIN_KEY ?? 'apiaight-dev-admin-key',
});
const tag = `apiaight-live-${Date.now().toString(36)}`;
const undo: (() => Promise<unknown>)[] = [];

function saved(result: SaveResult): Item {
  if (!result.ok) throw new Error(`expected a save, got ${'conflict' in result ? 'a conflict' : 'exists' in result ? 'an existing object' : 'unchecked' in result ? result.unchecked.message : result.error.message}`);
  return result.item;
}

describe.skipIf(env.APISIX_LIVE !== '1')('an upstream from the form, against a live APISIX', () => {
  afterAll(async () => {
    for (const step of undo.reverse()) await step().catch(() => undefined);
  });

  it('chash + active and passive health checks + timeouts: created, read back as written, removed', async () => {
    const draft: Obj = {
      name: tag,
      type: 'chash',
      hash_on: 'header',
      key: 'X-User-Id',
      nodes: [
        { host: '127.0.0.1', port: 1980, weight: 3 },
        { host: '127.0.0.2', port: 1980, weight: 1, priority: -1 },
      ],
      checks: {
        active: { type: 'http', http_path: '/status', healthy: { interval: 2, successes: 2, http_statuses: [200] }, unhealthy: { interval: 1, http_failures: 3 } },
        passive: { unhealthy: { http_statuses: [500, 503], http_failures: 3 } },
      },
      timeout: { connect: 3, send: 60, read: 60 },
      keepalive_pool: { size: 64 },
      pass_host: 'node',
      retries: 1,
    };
    expect(upstreamIssues(draft)).toEqual([]);
    const created = saved(await saveResource(api, { kind: 'upstreams', isNew: true, draft }));
    undo.push(() => api.remove('upstreams', created.id));
    // APISIX stores what was sent (plus the id and timestamps); it fills no defaults into the stored object.
    expect(stripTimestamps(created.value)).toEqual({ ...draft, id: created.id });

    await api.remove('upstreams', created.id);
    await expect(api.get('upstreams', created.id)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps the map shape of nodes', async () => {
    const draft: Obj = { name: `${tag}-map`, type: 'roundrobin', nodes: { '127.0.0.1:1980': 1, 'localhost:1981': 2 } };
    const created = saved(await saveResource(api, { kind: 'upstreams', isNew: true, draft }));
    undo.push(() => api.remove('upstreams', created.id));
    expect(created.value.nodes).toEqual(draft.nodes);
  });

  // upstream/toStore.ts: someone takes a private key out of the certificate texts while I edit, and I overwrite.
  it.each<[Kind, Obj]>([
    ['upstreams', {}],
    ['services', {}],
    ['routes', { uri: `/${tag}` }],
    ['stream_routes', { server_port: 9199 }],
  ])('Overwrite in %s stores no private key again that was taken out of a certificate text', async (kind, rest) => {
    const id = `${tag}-key`;
    const holding = (tls: Obj, more: Obj = {}): Obj => {
      const up = { nodes: [{ host: '127.0.0.1', port: 1980, weight: 1 }], scheme: kind === 'stream_routes' ? 'tls' : 'https', tls };
      return kind === 'upstreams' ? { ...up, ...more } : { ...rest, upstream: up, ...more };
    };
    const tlsOf = ({ value }: Item): Obj => ((kind === 'upstreams' ? value : (value.upstream as Obj)).tls ?? {}) as Obj;
    const KEYED = RSA_PAIR.cert + RSA_PAIR.key;
    undo.push(() => api.remove(kind, id));
    await api.replace(kind, id, holding({ client_cert: KEYED, client_key: RSA_PAIR.key, ca_certs: [KEYED] }));
    const original = await api.get(kind, id);
    await api.replace(kind, id, holding({ client_cert: RSA_PAIR.cert, client_key: RSA_PAIR.key, ca_certs: [RSA_CA] }));
    const theirs = await api.get(kind, id);

    const draft = { ...stripTimestamps(original.value), desc: 'mine' };
    const args = { kind, id, isNew: false, original, agreed: theirs };
    const mine = saved(await saveResource(api, { ...args, draft }));
    expect(mine.value.desc).toBe('mine');
    // The client key too, as APISIX gave it back: encrypted, and not encrypted once more.
    expect(tlsOf(mine)).toEqual(tlsOf(theirs));

    const changed = holding({ ...tlsOf(original), client_cert: RSA_LEAF, ca_certs: [RSA_CA, KEYED] }, { desc: 'mine' });
    expect(await saveResource(api, { ...args, agreed: mine, draft: changed })).toMatchObject({ ok: false, path: `${kind === 'upstreams' ? '' : 'upstream.'}tls.ca_certs.1` });
    expect(tlsOf(await api.get(kind, id))).toEqual(tlsOf(theirs));
  });
});
