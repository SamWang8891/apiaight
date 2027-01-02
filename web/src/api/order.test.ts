import { describe, expect, it } from 'vitest';
import { inOrder } from './order';
import type { Obj } from './types';

/** The keys of the object at `path`, in the order it holds them (toEqual ignores it). */
const keys = (value: unknown, ...path: (string | number)[]) => Object.keys(path.reduce<unknown>((v, key) => (v as Obj)[key as string], value) as Obj);

describe('inOrder', () => {
  const nodes = { 'web-10.test:80': 1, '10.0.0.10:80': 1, 'web-2.test:80': 1, '10.0.0.2:80': 1 };
  const sorted = ['10.0.0.2:80', '10.0.0.10:80', 'web-2.test:80', 'web-10.test:80'];

  it('puts map-form nodes and labels in natural order: at the top, in an inline upstream, in a plugin’s', () => {
    const value: Obj = {
      uri: '/a',
      nodes,
      labels: { team: 'b', env: 'a' },
      upstream: { type: 'roundrobin', nodes, labels: { b: '1', a: '2' } },
      plugins: { 'traffic-split': { rules: [{ weighted_upstreams: [{ weight: 1 }, { upstream: { nodes } }] }] } },
    };
    const before = structuredClone(value);
    const out = inOrder(value);
    expect(out).toEqual(before);
    expect(keys(out, 'nodes')).toEqual(sorted);
    expect(keys(out, 'labels')).toEqual(['env', 'team']);
    expect(keys(out, 'upstream', 'nodes')).toEqual(sorted);
    expect(keys(out, 'upstream', 'labels')).toEqual(['a', 'b']);
    expect(keys(out, 'plugins', 'traffic-split', 'rules', 0, 'weighted_upstreams', 1, 'upstream', 'nodes')).toEqual(sorted);
    // The input is not modified.
    expect(keys(value, 'nodes')).toEqual(Object.keys(nodes));
  });

  it('leaves every other key, and a list of nodes, as APISIX gave them', () => {
    const list = [{ weight: 1, host: 'b' }, { weight: 1, host: 'a' }];
    const out = inOrder({ uri: '/a', name: 'x', nodes: list, plugins: { b: { z: 1, a: null }, a: {} } });
    expect(keys(out)).toEqual(['uri', 'name', 'nodes', 'plugins']);
    expect(out.nodes).toEqual(list);
    expect(keys(out, 'nodes', 0)).toEqual(['weight', 'host']);
    expect(keys(out, 'plugins')).toEqual(['b', 'a']);
    expect(keys(out, 'plugins', 'b')).toEqual(['z', 'a']);
  });

  it('gives one order for any order received, also for keys that read as the same number', () => {
    const order = (names: string[]) => keys(inOrder({ labels: Object.fromEntries(names.map((name) => [name, 'x'])) }), 'labels');
    expect(order(['v01', 'v1', 'V1'])).toEqual(order(['V1', 'v1', 'v01']));
  });
});
