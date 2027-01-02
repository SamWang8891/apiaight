import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import {
  addMapNode,
  addNodes,
  addrOf,
  canDuplicate,
  duplicateNode,
  keepBoth,
  setMapAddress,
  type AddressEdit,
  parseAddr,
  readNodeList,
  removeNode,
  rowsOf,
  setNodeField,
  sharesOf,
  usesDiscovery,
} from './nodes';

describe('parseAddr / addrOf (as core.utils.parse_addr reads a map key)', () => {
  it.each([
    ['10.0.0.1:80', { host: '10.0.0.1', port: 80 }],
    ['backend.internal', { host: 'backend.internal' }],
    ['backend.internal:8443', { host: 'backend.internal', port: 8443 }],
    ['[::1]:8080', { host: '[::1]', port: 8080 }],
    ['[::1]', { host: '[::1]' }],
    ['::1', { host: '::1' }],
    ['2001:db8::68', { host: '2001:db8::68' }],
    ['host:http', { host: 'host:http' }],
  ])('%s', (addr, row) => {
    expect(parseAddr(addr)).toEqual(row);
  });

  // Live: the key "::1" gets every request a 502 (set_current_peer "::1:80": invalid port), "[::1]" connects to port 80.
  it('writes an IPv6 address in brackets, with a port and without one', () => {
    expect(addrOf('::1', undefined)).toBe('[::1]');
    expect(addrOf('[::1]', undefined)).toBe('[::1]');
    expect(addrOf('::1', 80)).toBe('[::1]:80');
    expect(addrOf('[::1]', 80)).toBe('[::1]:80');
    expect(addrOf('a.example', undefined)).toBe('a.example');
  });
});

describe('rowsOf', () => {
  it('reads both shapes', () => {
    expect(rowsOf([{ host: 'a', port: 1, weight: 2, priority: 3, metadata: { x: 1 } }, 'junk'])).toEqual([
      { host: 'a', port: 1, weight: 2, priority: 3 },
      {},
    ]);
    expect(rowsOf({ 'a:1': 2, b: 0 })).toEqual([
      { host: 'a', port: 1, weight: 2, addr: 'a:1' },
      { host: 'b', weight: 0, addr: 'b' },
    ]);
    expect(rowsOf(undefined)).toEqual([]);
  });
});

describe('editing nodes', () => {
  const MAP = { type: 'roundrobin', nodes: { '10.0.0.1:80': 3, 'b.example': 1 } };
  const ARRAY = { nodes: [{ host: '10.0.0.1', port: 80, weight: 3, metadata: { zone: 'a' } }] };
  const ok = (edit: AddressEdit) => {
    if (!edit.ok) throw new Error(`expected the edit to go through, got ${edit.reason}`);
    return edit.up.nodes;
  };

  it('a map keeps its shape and order through address, weight and port edits', () => {
    expect(ok(setMapAddress(MAP, 1, { host: 'b.example', port: 8080 }))).toEqual({ '10.0.0.1:80': 3, 'b.example:8080': 1 });
    expect(Object.keys(ok(setMapAddress(MAP, 0, { host: 'a', port: 1 })) as Obj)).toEqual(['a:1', 'b.example']);
    expect(setNodeField(MAP, 0, 'weight', 5).nodes).toEqual({ '10.0.0.1:80': 5, 'b.example': 1 });
    // An emptied host or weight stays in its row, for upstreamIssues to flag.
    expect(ok(setMapAddress(MAP, 0, { host: '', port: 80 }))).toEqual({ ':80': 3, 'b.example': 1 });
    expect(setNodeField(MAP, 1, 'weight', undefined).nodes).toEqual({ '10.0.0.1:80': 3, 'b.example': null });
    // A priority of 0 is what the map means anyway.
    expect(setNodeField(MAP, 0, 'priority', 0)).toBe(MAP);
  });

  it('a map turns into the array shape only for a priority other than 0, weights kept', () => {
    expect(setNodeField(MAP, 0, 'priority', 1).nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 3, priority: 1 },
      { host: 'b.example', weight: 1 },
    ]);
  });

  it('refuses an address another map entry has, naming that entry, and an all-digit host without a port until told to commit', () => {
    expect(setMapAddress(MAP, 1, { host: '10.0.0.1', port: 80 })).toEqual({ ok: false, reason: 'duplicate', other: 0 });
    expect(setMapAddress(MAP, 1, { host: '10', port: undefined })).toEqual({ ok: false, reason: 'digits' });
    expect(ok(setMapAddress(MAP, 1, { host: '10', port: undefined }, { commitDigits: true }))).toEqual({ '10.0.0.1:80': 3, 10: 1 });
    expect(ok(setMapAddress(MAP, 1, { host: '10', port: 80 }))).toEqual({ '10.0.0.1:80': 3, '10:80': 1 });
    expect(addMapNode(MAP, { host: 'b.example', port: undefined })).toEqual({ ok: false, reason: 'duplicate', other: 1 });
    expect(ok(addMapNode(MAP, { host: 'c', port: 1 }))).toEqual({ '10.0.0.1:80': 3, 'b.example': 1, 'c:1': 1 });
  });

  it('keeps both entries at one address as the array shape when told to', () => {
    expect(keepBoth(MAP, 1, { host: '10.0.0.1', port: 80 }).nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 3 },
      { host: '10.0.0.1', port: 80, weight: 1 },
    ]);
    expect(keepBoth(MAP, 2, { host: 'b.example', port: undefined }).nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 3 },
      { host: 'b.example', weight: 1 },
      { host: 'b.example', weight: 1 },
    ]);
  });

  it('duplicates a map entry as a row with an empty host, once', () => {
    const copied = duplicateNode(MAP, 0);
    expect(copied.nodes).toEqual({ '10.0.0.1:80': 3, ':80': 3, 'b.example': 1 });
    expect(canDuplicate(copied, 0)).toBe(false);
    expect(duplicateNode(copied, 0)).toBe(copied);
    expect(canDuplicate(MAP, 1)).toBe(true);
  });

  it('edits an array row in place, keeping keys the form does not show', () => {
    expect(setNodeField(ARRAY, 0, 'weight', 7).nodes).toEqual([{ host: '10.0.0.1', port: 80, weight: 7, metadata: { zone: 'a' } }]);
    expect(setNodeField(ARRAY, 0, 'port', undefined).nodes).toEqual([{ host: '10.0.0.1', weight: 3, metadata: { zone: 'a' } }]);
    expect(setNodeField(ARRAY, 0, 'host', '').nodes).toEqual([{ port: 80, weight: 3, metadata: { zone: 'a' } }]);
    expect(duplicateNode(ARRAY, 0).nodes).toEqual([ARRAY.nodes[0], ARRAY.nodes[0]]);
  });

  it('adds an entry to a map with the weight it is given, else the default', () => {
    expect(ok(addMapNode(MAP, { host: 'c', port: 1 }, { weight: 0 }))).toEqual({ ...MAP.nodes, 'c:1': 0 });
    expect(ok(addMapNode(MAP, { host: 'c', port: 1 }))).toEqual({ ...MAP.nodes, 'c:1': 1 });
  });

  it('adds nodes: to the array shape (also with no nodes yet), and to a map leaving out addresses it has', () => {
    expect(addNodes({}, [{ host: 'a', weight: 1 }])).toEqual({ up: { nodes: [{ host: 'a', weight: 1 }] }, skipped: [] });
    expect(addNodes(ARRAY, [{ host: 'a', weight: 1 }]).up.nodes).toEqual([...ARRAY.nodes, { host: 'a', weight: 1 }]);
    expect(addNodes(MAP, [{ host: 'b.example' }, { host: 'c', port: 1 }, { host: 'c', port: 1 }])).toEqual({
      up: { ...MAP, nodes: { '10.0.0.1:80': 3, 'b.example': 1, 'c:1': 1 } },
      skipped: ['b.example', 'c:1'],
    });
  });

  it('keeps an emptied list as an empty list of its shape', () => {
    expect(removeNode(ARRAY, 0).nodes).toEqual([]);
    expect(removeNode({ nodes: { a: 1 } }, 0).nodes).toEqual({});
    expect(removeNode(MAP, 0).nodes).toEqual({ 'b.example': 1 });
  });
});

// Final wave F8: one reader for pasted text; each address is read as Enter reads "Add a node".
describe('pasted text', () => {
  const addresses = (text: string) => readNodeList(text).nodes.map(({ host, port, weight }) => [host, port, weight]);

  it('reads the addresses on its lines, separated by commas or spaces too', () => {
    expect(readNodeList('10.0.0.1:80\n10.0.0.2:8080, 10.0.0.3\n b.example\r\n\r\n[::1]:81 fe80::1')).toEqual({
      nodes: [
        { host: '10.0.0.1', port: 80, text: '10.0.0.1:80' },
        { host: '10.0.0.2', port: 8080, text: '10.0.0.2:8080' },
        { host: '10.0.0.3', port: undefined, text: '10.0.0.3' },
        { host: 'b.example', port: undefined, text: 'b.example' },
        { host: '[::1]', port: 81, text: '[::1]:81' },
        { host: 'fe80::1', port: undefined, text: 'fe80::1' },
      ],
      bad: [],
    });
    expect(readNodeList('  \n ')).toEqual({ nodes: [], bad: [] });
  });

  it('a number after an address and its port is its weight', () => {
    expect(addresses('10.1.0.2:81 5')).toEqual([['10.1.0.2', 81, 5]]);
    expect(addresses('10.1.0.2:81\t0\n10.1.0.3:81, 7 10.1.0.4:81')).toEqual([['10.1.0.2', 81, 0], ['10.1.0.3', 81, 7], ['10.1.0.4', 81, undefined]]);
  });

  it('a number after a host without a port is its port, and the next its weight: columns, as a table or a CSV has them', () => {
    expect(addresses('10.0.0.5 8080\nweb-1.internal\t81')).toEqual([['10.0.0.5', 8080, undefined], ['web-1.internal', 81, undefined]]);
    expect(addresses('10.0.0.5 8080 2\nfe80::1,8080,0')).toEqual([['10.0.0.5', 8080, 2], ['fe80::1', 8080, 0]]);
    expect(addresses('10.0.0.5 8080 2 10.0.0.6 8080 1')).toEqual([['10.0.0.5', 8080, 2], ['10.0.0.6', 8080, 1]]);
    expect(readNodeList('10.0.0.5  8080 2').nodes).toEqual([{ host: '10.0.0.5', port: 8080, weight: 2, text: '10.0.0.5 8080' }]);
  });

  it('commas and lines list names without a port too; an all-digit name is one', () => {
    expect(addresses('web1,web2, my_svc\nweb3\n7')).toEqual(['web1', 'web2', 'my_svc', 'web3', '7'].map((host) => [host, undefined, undefined]));
    expect(addresses('web1:80, web2 81 3, 10.0.0.5')).toEqual([['web1', 80, undefined], ['web2', 81, 3], ['10.0.0.5', undefined, undefined]]);
  });

  it.each([
    ['a word that is no host', 'server 10.0.0.1:80 weight=5;'],
    ['a URL', 'https://api.rv.test 2'],
    ['a stray colon', '10.0.0.9:'],
    ['a number that is no port after a host without one', '10.0.0.9 70000'],
    ['a weight of 0 after a host without a port', '10.0.0.9 0'],
    ['two numbers after an address', '10.0.0.9:80 5 6'],
    ['three numbers after a host', '10.0.0.9 80 5 6'],
    ['a YAML or Markdown list', '- 10.0.0.9:80'],
    ['a list with *', '* 10.0.0.9:80'],
    ['a numbered list', '1. 10.0.0.9:80'],
    ['a count before an address', '1 10.0.0.9:80'],
    ['numbers only', '8080 9090'],
    ['a HAProxy line', 'server web1 10.0.0.9:80 check'],
    ['the header of a table', 'NAME ENDPOINTS AGE'],
    ['a row of kubectl get endpoints', 'web    10.0.0.9:80,10.0.0.8:80       5d'],
    ['a line of /etc/hosts', '10.0.0.9 web-1.internal web-1'],
    ['a line of /etc/hosts with one name', '10.0.0.9 web-1.internal'],
    ['a sentence', 'use 10.0.0.9:80 and 10.0.0.8:80'],
    ['a negative weight', '10.0.0.9:80 -1'],
    ['a negative weight after a comma', '10.0.0.9:80,-1'],
    ['a fraction as weight', '10.0.0.9:80 1.5'],
    ['a fraction after a comma', '10.0.0.9:80, 1.5'],
    ['a rule', '---'],
    ['a * alone', '10.0.0.9:80, *'],
    // A line is a list of one kind: of addresses that say where they lead, or of names.
    ['a CSV row with a name first', 'web1,10.0.0.9,80'],
    ['a CSV row with a number first', '1,10.0.0.9,80'],
    ['a CSV row with a state last', '10.0.0.9:8080,up'],
    ['a CSV row of a name, an address, a port and a weight', 'web-1, 10.0.0.9, 8080, 5'],
    ['a name without a port beside one with a port', 'web1, web2:80'],
    ['a name without a port beside an address', 'web-1.internal, 10.0.0.9'],
  ])('%s: nothing of that line is taken, and the line is named', (_, line) => {
    expect(readNodeList(`10.0.0.1:80\n ${line} \n10.0.0.2:80`)).toEqual({
      nodes: [
        { host: '10.0.0.1', port: 80, text: '10.0.0.1:80' },
        { host: '10.0.0.2', port: 80, text: '10.0.0.2:80' },
      ],
      bad: [line],
    });
  });
});

describe('sharesOf', () => {
  const a = { host: 'a', port: 80 };
  const b = { host: 'b', port: 80 };
  const c = { host: 'c', port: 80 };

  it('splits the top priority by weight; lower priorities stand by', () => {
    expect(sharesOf([{ ...a, weight: 2 }, { ...b, weight: 1, priority: 0 }, { ...c, weight: 5, priority: -1 }], 'roundrobin')).toEqual([2 / 3, 1 / 3, 'standby']);
    expect(sharesOf([{ ...a, weight: 0 }, { ...b, weight: 2 }], undefined)).toEqual([0, 1]);
  });

  // Each of these counted live at the nodes (UPSTREAM-5).
  it('a single node gets every request, whatever its weight (balancer.lua 289)', () => {
    for (const type of [undefined, 'roundrobin', 'chash']) expect(sharesOf([{ ...a, weight: 0 }], type), type).toEqual([1]);
    expect(sharesOf([a], 'roundrobin')).toEqual([undefined]);
  });

  it('with every weight 0, round robin takes the nodes in turn; a consistent hash finds none, and goes on to the next priority', () => {
    const zeros = [{ ...a, weight: 0 }, { ...b, weight: 0 }];
    expect(sharesOf(zeros, 'roundrobin')).toEqual([0.5, 0.5]);
    expect(sharesOf(zeros, 'chash')).toEqual([0, 0]);
    expect(sharesOf([...zeros, { ...c, weight: 1, priority: -1 }], 'roundrobin')).toEqual([0.5, 0.5, 'standby']);
    expect(sharesOf([...zeros, { ...c, weight: 1, priority: -1 }], 'chash')).toEqual([0, 0, 1]);
  });

  it('an address listed again counts once per priority, with the weight of its last entry (transform_node, balancer.lua 54–66)', () => {
    expect(sharesOf([{ ...a, weight: 9 }, { ...a, weight: 1 }, { ...b, weight: 1 }], 'roundrobin')).toEqual(['repeated', 0.5, 0.5]);
    expect(sharesOf([{ ...a, weight: 9 }, { ...b, weight: 1 }, { ...a, weight: 0 }], 'chash')).toEqual(['repeated', 1, 0]);
    expect(sharesOf([{ ...a, weight: 1, priority: 1 }, { ...a, weight: 1 }], 'roundrobin')).toEqual([1, 'standby']);
    // An empty port is the one it stands for, where there is one.
    expect(sharesOf([{ host: 'a', weight: 9 }, { ...a, weight: 1 }], 'roundrobin', 80)).toEqual(['repeated', 1]);
    expect(sharesOf([{ host: 'a', weight: 3 }, { ...a, weight: 1 }], 'roundrobin')).toEqual([0.75, 0.25]);
  });

  it('a node without a host is left out: one beside it is a single node, two split the requests (counted live)', () => {
    const none = { host: '', port: 80, weight: 9 };
    expect(sharesOf([none], 'roundrobin')).toEqual([undefined]);
    expect(sharesOf([none, { port: 80, weight: 1 }], 'roundrobin')).toEqual([undefined, undefined]);
    for (const type of ['roundrobin', 'chash']) {
      expect(sharesOf([none, { ...a, weight: 0 }], type), type).toEqual([undefined, 1]);
      expect(sharesOf([{ ...a, weight: 1 }, none, { ...b, weight: 3 }], type), type).toEqual([0.25, undefined, 0.75]);
    }
  });

  it('is undefined for algorithms that do not split by weight', () => {
    expect(sharesOf([{ weight: 1 }], 'least_conn')).toBeUndefined();
    expect(sharesOf([{ weight: 1 }], 'ewma')).toBeUndefined();
  });
});

describe('usesDiscovery', () => {
  it('is true without nodes and with any discovery field', () => {
    expect(usesDiscovery({ service_name: 'a' })).toBe(true);
    expect(usesDiscovery({ nodes: [], service_name: 'a' })).toBe(false);
    expect(usesDiscovery({})).toBe(false);
  });
});
