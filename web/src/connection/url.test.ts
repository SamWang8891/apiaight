import { describe, expect, it } from 'vitest';
import { isMixedContent, normalizeAdminUrl, openedFromDisk } from './url';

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

describe('isMixedContent', () => {
  it('is true only for an http URL from an https page', () => {
    expect(isMixedContent('http://h:9180', 'https:')).toBe(true);
    expect(isMixedContent('https://h:9180', 'https:')).toBe(false);
    expect(isMixedContent('http://h:9180', 'http:')).toBe(false);
    expect(isMixedContent('http://h:9180', 'file:')).toBe(false);
  });
});
