import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { ctxOf, itemOf } from '../test/ctx';
import { servedBy } from './servedBy';

const up: Obj = { nodes: { 'a:80': 1 } };
const split = (id: string): Obj => ({ plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ upstream_id: id, weight: 1 }] }] } } });

describe('which routes send requests to an upstream', () => {
  const of = (lists: Parameters<typeof ctxOf>[0], owner: Parameters<typeof servedBy>[0] = { kind: 'upstreams', id: 'u1' }) => {
    const use = servedBy(owner, ctxOf({ upstreams: [itemOf('u1', up), itemOf('u2', up)], ...lists }));
    if (!use) return 'unknown';
    const { http, stream } = use;
    return http && stream ? 'both' : http ? 'http' : stream ? 'stream' : 'none';
  };

  it('an upstream object: those that name it, and those whose service does', () => {
    const service = itemOf('s1', { upstream_id: 'u1' });
    expect(of({})).toBe('none');
    expect(of({ routes: [itemOf('r', { upstream_id: 'u1' })] })).toBe('http');
    expect(of({ streamRoutes: [itemOf('sr', { upstream_id: 'u1' })] })).toBe('stream');
    expect(of({ streamRoutes: [itemOf('sr', { upstream_id: 'u2' })], routes: [itemOf('r', { upstream_id: 'u2' })] })).toBe('none');
    expect(of({ services: [service] })).toBe('none');
    expect(of({ services: [service], routes: [itemOf('r', { service_id: 's1' })] })).toBe('http');
    expect(of({ services: [service], streamRoutes: [itemOf('sr', { service_id: 's1' })], routes: [itemOf('r', { service_id: 's1' })] })).toBe('both');
    // Each with an upstream of its own.
    expect(of({ services: [service], streamRoutes: [itemOf('sr', { service_id: 's1', upstream: up })], routes: [itemOf('r', { service_id: 's1', upstream: up })] })).toBe('none');
  });

  it('a traffic-split rule that names it', () => {
    expect(of({ routes: [itemOf('r', { upstream: up, ...split('u1') })] })).toBe('http');
    expect(of({ globalRules: [itemOf('g', split('u1'))], streamRoutes: [itemOf('sr', { upstream: up, ...split('u1') })] })).toBe('both');
  });

  it("a service's traffic-split rule that names it: the service's routes run it", () => {
    const streamRoutes = [itemOf('sr', { upstream_id: 'u1' })];
    expect(of({ streamRoutes, services: [itemOf('s1', { upstream: up, ...split('u1') })], routes: [itemOf('r', { service_id: 's1' })] })).toBe('both');
  });

  it("a service with both: its routes take the upstream it names, its stream routes its own", () => {
    const lists = { services: [itemOf('s1', { upstream_id: 'u1', upstream: up })], routes: [itemOf('r', { service_id: 's1' })], streamRoutes: [itemOf('sr', { service_id: 's1' })] };
    expect(of(lists)).toBe('http');
    expect(of(lists, { kind: 'services', id: 's1' })).toBe('stream');
  });

  it("a service's own: the routes and stream routes that take it", () => {
    const services = [itemOf('s1', { upstream: up }), itemOf('s2', { upstream: up })];
    const owner = { kind: 'services', id: 's1' } as const;
    expect(of({ services, routes: [itemOf('r', { service_id: 's1' })] }, owner)).toBe('http');
    expect(of({ services, streamRoutes: [itemOf('sr', { service_id: 's1' })] }, owner)).toBe('stream');
    expect(of({ services, streamRoutes: [itemOf('sr', { service_id: 's2' }), itemOf('sr2', { service_id: 's1', upstream_id: 'u1' })] }, owner)).toBe('none');
  });

  it('can not be told while a list that may name it has not loaded, or failed to', () => {
    const streamRoutes = [itemOf('sr', { upstream_id: 'u1' }), itemOf('sr2', { service_id: 's1' })];
    const services = [itemOf('s1', { upstream: up })];
    for (const list of ['routes', 'services', 'streamRoutes', 'upstreams', 'pluginConfigs', 'globalRules'] as const) expect(of({ streamRoutes, services, loaded: { [list]: false } }), list).toBe('unknown');
    for (const list of ['routes', 'services', 'streamRoutes'] as const) expect(of({ streamRoutes, services, loaded: { [list]: false }, failed: { [list]: true } }, { kind: 'services', id: 's1' }), list).toBe('unknown');
    // A list that can't name it is not waited for.
    expect(of({ streamRoutes, services, loaded: { upstreams: false, consumers: false } }, { kind: 'services', id: 's1' })).toBe('stream');
  });
});
