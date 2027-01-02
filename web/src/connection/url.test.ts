import { describe, expect, it } from 'vitest';
import { hostOf, mixedContent, normalizeAdminUrl, openedFromDisk } from './url';

describe('normalizeAdminUrl', () => {
  it.each([
    ['http://h:9180', 'http://h:9180'],
    ['  http://h:9180  ', 'http://h:9180'],
    ['http://h:9180/', 'http://h:9180'],
    ['http://h:9180///', 'http://h:9180'],
    ['http://h:9180/apisix/admin', 'http://h:9180'],
    ['http://h:9180/apisix/admin/', 'http://h:9180'],
    ['https://gw.example.com/proxy/apisix/admin/', 'https://gw.example.com/proxy'],
    ['HTTP://h:9180', 'HTTP://h:9180'],
    ['http://[::1]:9180/', 'http://[::1]:9180'],
    // APISIX's own dashboard, as copied from its address bar; only as the whole end, so a path that is a proxy's stays.
    ['http://h:9180/ui/', 'http://h:9180'],
    ['https://gw.example.com/ui/apisix/admin', 'https://gw.example.com/ui'],
  ])('%j becomes %j', (input, url) => {
    expect(normalizeAdminUrl(input)).toEqual({ url });
  });

  it('asks for a URL when there is none', () => {
    expect(normalizeAdminUrl('')).toEqual({ error: 'required' });
    expect(normalizeAdminUrl('   ')).toEqual({ error: 'required' });
  });

  it.each(['ftp://h:21', 'localhost:9180', 'h:9180', 'not a url', 'javascript:alert(1)', 'file:///etc/passwd', 'http://'])(
    'rejects %j',
    (input) => {
      expect(normalizeAdminUrl(input)).toEqual({ error: 'invalid' });
    },
  );
});

it('openedFromDisk is true only for a file: page', () => {
  expect(openedFromDisk('file:')).toBe(true);
  expect(openedFromDisk('http:')).toBe(false);
  expect(openedFromDisk('https:')).toBe(false);
});

it.each([
  ['http://h:9180/?x=1', 'query'],
  ['http://h:9180#top', 'query'],
  ['http://h:9180/#', 'query'],
  ['http://h:9180/ui/#/routes', 'query'],
  ['http://user:pass@h:9180', 'credentials'],
  ['https://user@h:9180/apisix/admin', 'credentials'],
])('refuses %j, which no request could be built on (%s)', (input, error) => {
  expect(normalizeAdminUrl(input)).toEqual({ error });
});

describe('mixedContent', () => {
  it('only an http URL from an https page is, and is blocked', () => {
    expect(mixedContent('http://h:9180', 'https:')).toBe('blocked');
    expect(mixedContent('https://h:9180', 'https:')).toBeUndefined();
    expect(mixedContent('http://h:9180', 'http:')).toBeUndefined();
    expect(mixedContent('http://h:9180', 'file:')).toBeUndefined();
  });

  it.each(['http://127.0.0.1:9180', 'http://127.8.0.1', 'http://localhost:9180', 'http://apisix.localhost', 'http://[::1]:9180'])(
    '%s is this very machine: some browsers let it through',
    (url) => {
      expect(mixedContent(url, 'https:')).toBe('maybe');
      expect(mixedContent(url, 'http:')).toBeUndefined();
    },
  );

  it('a name that only looks local is not', () => {
    expect(mixedContent('http://localhost.example.com', 'https:')).toBe('blocked');
    expect(mixedContent('http://127.0.0.1.example.com', 'https:')).toBe('blocked');
  });
});

describe('hostOf', () => {
  it.each([
    ['http://10.0.0.5:9180', '10.0.0.5:9180'],
    ['https://gw.example.com/staging', 'gw.example.com/staging'],
    ['https://gw.example.com/a/b/', 'gw.example.com/a/b'],
    ['', ''],
  ])('%s is shown as %s', (baseUrl, shown) => {
    expect(hostOf(baseUrl)).toBe(shown);
  });
});
