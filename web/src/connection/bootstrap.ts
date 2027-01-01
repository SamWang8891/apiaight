import { isObj } from '../api/sanitize';
import { t } from '../i18n';
import { openedFromDisk } from './url';

/**
 * What apiaight's own server (Docker mode) says at ./config.json: where it proxies the Admin API,
 * and whether the user must paste a key (false when the server injects APISIX_ADMIN_KEY itself).
 */
export type ServerConfig = { adminBase: string; keyRequired: boolean };

/** Seconds ./config.json may take. Nothing shows until it is settled, and only apiaight's own server has one. */
const CONFIG_WITHIN_S = 5;

/** `path` next to the page, without the credentials its address may hold (http://user:pass@host/): fetch refuses a URL with any. */
function besidePage(path: string): URL {
  const url = new URL(path, document.baseURI);
  url.username = '';
  url.password = '';
  return url;
}

/**
 * Reads ./config.json, next to the page. Undefined means static mode: a 404, a body that isn't JSON (a
 * dev server's SPA fallback answers index.html), the wrong shape, or a page opened from disk, which can't
 * fetch it. Throws when that is not known: a 5xx, a failed request, or no answer in time may hide
 * apiaight's own server, though some static hosts answer 5xx for a file they lack.
 */
export async function loadServerConfig(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): Promise<ServerConfig | undefined> {
  const signal = AbortSignal.timeout(CONFIG_WITHIN_S * 1000);
  let res: Response;
  let text: string;
  try {
    res = await fetchImpl(besidePage('config.json').href, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal });
    text = await res.text();
  } catch (err) {
    if (openedFromDisk()) return undefined;
    throw signal.aborted ? new Error(t('api.noAnswer', { seconds: CONFIG_WITHIN_S })) : err;
  }
  if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  return res.ok ? parseConfig(text) : undefined;
}

function parseConfig(text: string): ServerConfig | undefined {
  try {
    const body = JSON.parse(text) as unknown;
    if (isObj(body) && typeof body.adminBase === 'string' && typeof body.keyRequired === 'boolean') {
      return { adminBase: body.adminBase, keyRequired: body.keyRequired };
    }
  } catch {
    // Not JSON.
  }
  return undefined;
}

/** The connection base URL for a server config: adminBase resolved against the page, minus /apisix/admin. */
export function serverBaseUrl(config: ServerConfig): string {
  return besidePage(config.adminBase).href.replace(/\/+$/, '').replace(/\/apisix\/admin$/, '');
}
