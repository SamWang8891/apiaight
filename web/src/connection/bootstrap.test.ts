import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { loadServerConfig, serverBaseUrl } from './bootstrap';

function fetchReturning(make: () => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    calls.push({ url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init });
    return Promise.resolve(make());
  };
  return { fetchImpl, calls };
}

describe('loadServerConfig', () => {
  it('reads config.json next to the page, sending same-origin credentials', async () => {
    const { fetchImpl, calls } = fetchReturning(
      () => new Response('{"adminBase":"/apisix/admin","keyRequired":true}', { headers: { 'Content-Type': 'application/json' } }),
    );
    await expect(loadServerConfig(fetchImpl)).resolves.toEqual({ adminBase: '/apisix/admin', keyRequired: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(new URL('config.json', document.baseURI).href);
    expect(calls[0]?.init?.credentials).toBe('same-origin');
  });

  it('is undefined on 404', async () => {
    const { fetchImpl } = fetchReturning(() => new Response('Not Found', { status: 404 }));
    await expect(loadServerConfig(fetchImpl)).resolves.toBeUndefined();
  });

  it("is undefined for an HTML 200 (a dev server's SPA fallback)", async () => {
    const { fetchImpl } = fetchReturning(
      () => new Response('<!doctype html><html><body><div id="root"></div></body></html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    await expect(loadServerConfig(fetchImpl)).resolves.toBeUndefined();
  });

  it('is undefined for JSON of the wrong shape', async () => {
    for (const body of ['{"adminBase":"/apisix/admin"}', '{"adminBase":1,"keyRequired":false}', '[]', 'null', '"x"']) {
      const { fetchImpl } = fetchReturning(() => new Response(body));
      await expect(loadServerConfig(fetchImpl), body).resolves.toBeUndefined();
    }
  });

  // Any of these may hide apiaight's own server, which always answers 200.
  it('fails with the reason on a 5xx or a failed request', async () => {
    const { fetchImpl } = fetchReturning(() => new Response('<html>502 Bad Gateway</html>', { status: 502 }));
    await expect(loadServerConfig(fetchImpl)).rejects.toThrow('HTTP 502');
    await expect(loadServerConfig(() => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow('Failed to fetch');
  });

  it('is undefined when the request fails on a page opened from disk, which can fetch nothing beside it', async () => {
    vi.stubGlobal('location', new Proxy(window.location, { get: (target, name) => (name === 'protocol' ? 'file:' : (Reflect.get(target, name) as unknown)) }));
    await expect(loadServerConfig(() => Promise.reject(new TypeError('Failed to fetch')))).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('fails when no answer comes, after 5 seconds', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const stalled: typeof fetch = (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('signal timed out', 'TimeoutError'))));
    const config = loadServerConfig(stalled);
    expect(timeout).toHaveBeenCalledExactlyOnceWith(5_000);
    limit.abort();
    await expect(config).rejects.toThrow(t('api.noAnswer', { seconds: 5 }));
    timeout.mockRestore();
  });
});

// http://user:pass@host/, from a bookmark or a password manager: fetch refuses a URL that holds credentials, and
// the browser sends the ones it has by itself.
describe('a page whose address holds its Basic auth credentials', () => {
  const base = document.createElement('base');
  beforeEach(() => {
    base.href = 'http://user:pass@apiaight.test:8080/ui/';
    document.head.append(base);
  });
  afterEach(() => base.remove());

  it('asks for config.json without them', async () => {
    const { fetchImpl, calls } = fetchReturning(() => new Response('{"adminBase":"apisix/admin","keyRequired":false}'));
    await expect(loadServerConfig(fetchImpl)).resolves.toEqual({ adminBase: 'apisix/admin', keyRequired: false });
    expect(calls[0]?.url).toBe('http://apiaight.test:8080/ui/config.json');
  });

  it('reaches the Admin API without them', () => {
    expect(serverBaseUrl({ adminBase: 'apisix/admin', keyRequired: false })).toBe('http://apiaight.test:8080/ui');
  });
});

describe('serverBaseUrl', () => {
  it('resolves adminBase against the page and drops the trailing /apisix/admin', () => {
    const origin = new URL(document.baseURI).origin;
    expect(serverBaseUrl({ adminBase: '/apisix/admin', keyRequired: false })).toBe(origin);
    expect(serverBaseUrl({ adminBase: '/apisix/admin/', keyRequired: false })).toBe(origin);
    expect(serverBaseUrl({ adminBase: '/proxy/apisix/admin', keyRequired: false })).toBe(`${origin}/proxy`);
    expect(serverBaseUrl({ adminBase: 'http://other:9180/apisix/admin', keyRequired: false })).toBe('http://other:9180');
  });
});
