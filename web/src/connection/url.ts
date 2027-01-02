import type { Connection } from '../api/types';

/**
 * Cleans an Admin API URL typed on the Connect page: trims it and drops trailing slashes and a
 * trailing /apisix/admin (the client adds that itself) or /ui (APISIX's own dashboard, on the same
 * port), so `http://h:9180/apisix/admin/` becomes `http://h:9180`. Only http(s) URLs with a host are
 * accepted, and none that a request can't be built on: paths are added to its end, so it can't have a
 * query or a fragment, and fetch refuses a URL that holds a user name or password.
 */
export function normalizeAdminUrl(input: string): { url: string } | { error: 'required' | 'invalid' | 'query' | 'credentials' } {
  const trimmed = input.trim();
  if (trimmed === '') return { error: 'required' };
  const url = trimmed.replace(/\/+$/, '').replace(/\/(apisix\/admin|ui)$/, '').replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: 'invalid' };
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.host === '') return { error: 'invalid' };
  if (parsed.username !== '' || parsed.password !== '') return { error: 'credentials' };
  if (/[?#]/.test(url)) return { error: 'query' };
  return { url };
}

/**
 * Whether an https page would call an http URL, which browsers block as mixed content. 'maybe' for one on
 * this very machine: the standard lets loopback addresses through, and Chrome does, but not every browser.
 */
export function mixedContent(url: string, pageProtocol: string = window.location.protocol): 'blocked' | 'maybe' | undefined {
  if (pageProtocol !== 'https:' || !/^http:/i.test(url)) return undefined;
  const { hostname } = new URL(url);
  return hostname === '[::1]' || /^127(\.\d+){3}$|^(.+\.)?localhost$/.test(hostname) ? 'maybe' : 'blocked';
}

/**
 * True for a page opened from disk. A key remembered there is not this page's alone: browsers give local
 * HTML files one localStorage (Chrome, for one), so any other such file the user opens can read it.
 */
export function openedFromDisk(pageProtocol: string = window.location.protocol): boolean {
  return pageProtocol === 'file:';
}

/**
 * The host:port of a connection's base URL, for labels, with its path: several Admin APIs can be behind one
 * host. The URL itself if it doesn't parse.
 */
export function hostOf(baseUrl: string): string {
  try {
    const { host, pathname } = new URL(baseUrl);
    return host + pathname.replace(/\/+$/, '');
  } catch {
    return baseUrl;
  }
}

/** What tells a connection from the others where there is one line for it: its name, and its host when that differs. */
export function connectionLabel({ name, baseUrl }: Connection): string {
  const host = hostOf(baseUrl);
  return name === host ? name : `${name} (${host})`;
}
