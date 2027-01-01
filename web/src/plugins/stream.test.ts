// Which plugins can run on a stream route, by name, from the generated source lists.
import { describe, expect, it } from 'vitest';
import { pluginFixture } from '../test/pluginFixture';
import { runsOnStream } from './stream';
import { AUTH_PLUGINS, HTTP_PLUGINS, REWRITE_PLUGINS, STREAM_PLUGINS } from './subsystems';

describe('runsOnStream', () => {
  it('a stream plugin runs there, also one that is http too; an http-only one does not; an unknown one is kept', () => {
    expect(runsOnStream('limit-conn')).toBe(true);
    expect(runsOnStream('ip-restriction')).toBe(true);
    expect(runsOnStream('limit-count')).toBe(false);
    expect(runsOnStream('gzip')).toBe(false);
    expect(runsOnStream('my-custom-plugin')).toBe(true);
  });

  it('the generated lists hold every plugin the dev APISIX 3.20 reports, per subsystem', () => {
    const { http, stream } = pluginFixture();
    expect(Object.keys(stream).filter((name) => !STREAM_PLUGINS.includes(name))).toEqual([]);
    expect(Object.keys(http).filter((name) => !HTTP_PLUGINS.includes(name))).toEqual([]);
  });

  it('the generated list of plugins with a rewrite phase: those that declare one, and the serverless ones, whose module is built elsewhere', () => {
    for (const name of ['proxy-rewrite', 'redirect', 'cors', 'serverless-pre-function', ...AUTH_PLUGINS]) expect(REWRITE_PLUGINS, name).toContain(name);
    for (const name of ['response-rewrite', 'limit-count', 'ip-restriction', 'gzip']) expect(REWRITE_PLUGINS, name).not.toContain(name);
    expect(REWRITE_PLUGINS.filter((name) => !HTTP_PLUGINS.includes(name))).toEqual([]);
  });
});
