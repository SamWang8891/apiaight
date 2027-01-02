import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import type { Subsystem } from '../resources/resolve';
import { schemaErrors } from '../schema/ajv';
import { upstreamSchema } from '../test/upstreamSchema';
import { gapOf, hasPart, withParts, type CheckBlock } from './checkParts';

const gap = (which: CheckBlock, block: Obj, subsystem?: Subsystem) => gapOf({ checks: { [which]: block } }, which, subsystem);

describe('the parts of a health check block', () => {
  it('a new block has both, as {}, and APISIX takes it', () => {
    expect(withParts({})).toEqual({ healthy: {}, unhealthy: {} });
    expect(schemaErrors(upstreamSchema(), { nodes: [], checks: { active: withParts({}), passive: withParts({}) } })).toEqual([]);
  });

  // Live (APISIX 3.20): a part stored as [] is filled in and probed like {}; some clients write empty objects so.
  it('a part is there as soon as it is stored, empty or not', () => {
    for (const part of [{}, [], { interval: 5 }]) expect(hasPart({ healthy: part }, 'healthy'), JSON.stringify(part)).toBe(true);
    for (const block of [{}, { healthy: undefined }, { healthy: null }, { unhealthy: {} }]) expect(hasPart(block, 'healthy'), JSON.stringify(block)).toBe(false);
  });

  it('adds only what is missing, and changes nothing else', () => {
    expect(withParts({ http_path: '/h' })).toEqual({ http_path: '/h', healthy: {}, unhealthy: {} });
    expect(withParts({ x_future: 1, unhealthy: { http_failures: 3 } })).toEqual({ x_future: 1, unhealthy: { http_failures: 3 }, healthy: {} });
    const whole = { healthy: { interval: 2 }, unhealthy: {} };
    expect(withParts(whole)).toEqual(whole);
  });

  it('says what a block that lacks a part does not do', () => {
    expect(gap('active', { http_path: '/h' })).toBe('no node is probed');
    expect(gap('active', { unhealthy: {} })).toBe('healthy nodes are not probed');
    expect(gap('active', { healthy: {} })).toBe('nodes that are down are not probed');
    expect(gap('passive', {})).toBe('responses are not counted');
    expect(gap('passive', { unhealthy: {} })).toBe('good responses are not counted');
    expect(gap('passive', { healthy: {} })).toBe('error responses are not counted');
    for (const which of ['active', 'passive'] as const) expect(gap(which, withParts({}))).toBeUndefined();
  });

  // apisix/init.lua 1496–1503: a stream route's passive check counts failed connections only, whatever is stored in it.
  it("a stream route's passive check lacks nothing", () => {
    expect(gap('passive', {}, 'stream')).toBeUndefined();
    expect(gap('active', {}, 'stream')).toBe('no node is probed');
  });
});
