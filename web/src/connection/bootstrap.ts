import { isObj } from '../api/sanitize';

/**
 * What apiaight's own server (Docker mode) says at ./config.json: where it proxies the Admin API,
 * and whether the user must paste a key (false when the server injects APISIX_ADMIN_KEY itself).
 */
export type ServerConfig = { adminBase: string; keyRequired: boolean };

/** Milliseconds ./config.json may take. Nothing shows until it is settled, and only apiaight's own server has one. */
const CONFIG_WITHIN = 5_000;

/** `path` next to the page, without the credentials its address may hold (http://user:pass@host/): fetch refuses a URL with any. */
function besidePage(path: string): URL {
  const url = new URL(path, document.baseURI);
  url.username = '';
  url.password = '';
  return url;
}

/**
 * Reads ./config.json, next to the page. Undefined means static mode: a 404, a failed request, no
 * answer in time, a body that isn't JSON (a dev server's SPA fallback answers index.html), or the
 * wrong shape.
 */
export async function loadServerConfig(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<ServerConfig | undefined> {
  try {
    const res = await fetchImpl(besidePage('config.json').href, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(CONFIG_WITHIN),
    });
    if (!res.ok) return undefined;
    const body = JSON.parse(await res.text()) as unknown;
    if (isObj(body) && typeof body.adminBase === 'string' && typeof body.keyRequired === 'boolean') {
      return { adminBase: body.adminBase, keyRequired: body.keyRequired };
    }
  } catch {
    // Static mode.
  }
  return undefined;
}

/** The connection base URL for a server config: adminBase resolved against the page, minus /apisix/admin. */
export function serverBaseUrl(config: ServerConfig): string {
  return besidePage(config.adminBase).href.replace(/\/+$/, '').replace(/\/apisix\/admin$/, '');
}
