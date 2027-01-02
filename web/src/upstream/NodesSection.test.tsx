import { fireEvent, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isObj } from '../api/sanitize';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { editableControls } from '../test/schemaForm';
import { renderUpstream } from '../test/upstream';
import { rowsOf } from './nodes';
import { upstreamIssues } from './validate';

const newHost = () => screen.getByRole('textbox', { name: t('up.nodes.new') });
const port = (n: number) => screen.getByRole('spinbutton', { name: t('up.nodes.portN', { n }) });
const host = (n: number) => screen.getByRole('textbox', { name: t('up.nodes.hostN', { n }) });
const weight = (n: number) => screen.getByRole('spinbutton', { name: t('up.nodes.weightN', { n }) });
/** Every value the form emitted had its nodes as a map. */
const allMaps = (changes: { mock: { calls: [Obj][] } }) => changes.mock.calls.every(([v]) => isObj(v.nodes));

describe('an empty node list (Ruling 1: APISIX stores it, so it is a note, not an issue)', () => {
  const note = () => screen.queryByText(t('up.nodes.emptyNote'));

  it.each([
    ['an empty list', { type: 'roundrobin', nodes: [] }],
    ['an empty map', { nodes: {} }],
  ])('%s: a warning note, editing and locked', (_, up) => {
    const h = renderUpstream(up, { section: 'nodes' });
    expect(note()).toBeInTheDocument();
    expect(note()).toHaveClass('up-warn');
    h.update({ locked: true });
    expect(note()).toBeInTheDocument();
  });

  it('no note once a node is there, with service discovery, or with no node list at all', async () => {
    const h = renderUpstream({ nodes: [] }, { section: 'nodes' });
    await h.user.type(newHost(), 'web.internal');
    expect(note()).not.toBeInTheDocument();
    h.unmount();
    renderUpstream({ discovery_type: 'consul', service_name: 'web' }, { section: 'nodes' }).unmount();
    expect(note()).not.toBeInTheDocument();
    renderUpstream({}, { section: 'nodes' });
    expect(note()).not.toBeInTheDocument();
  });
});

describe('the node list', () => {
  it('keeps a loaded map shape when a node is added', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 2 } }, { section: 'nodes' });
    await h.user.type(newHost(), '10.0.0.3');
    await h.user.type(port(3), '8080');
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': 2, '10.0.0.3:8080': 1 });
  });

  it('keeps a loaded array shape when a node is added', async () => {
    const h = renderUpstream({ nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] }, { section: 'nodes' });
    await h.user.type(newHost(), '10.0.0.3');
    await h.user.type(port(2), '8080');
    expect(h.value().nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 1 },
      { host: '10.0.0.3', port: 8080, weight: 1 },
    ]);
  });

  it('writes the array shape for a new upstream; the typed host keeps focus as its row appears', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: [] }, { section: 'nodes' });
    const input = newHost();
    await h.user.type(input, 'web.internal');
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleName(t('up.nodes.hostN', { n: 1 }));
    expect(h.value().nodes).toEqual([{ host: 'web.internal', weight: 1 }]);
    // A fresh new-node row waits below.
    expect(newHost()).toHaveValue('');
  });

  it('turns map-shaped nodes into the array shape when a priority is set, keeping the weights', async () => {
    const h = renderUpstream({ nodes: { '10.0.0.1:80': 3, '10.0.0.2:80': 1 } }, { section: 'nodes' });
    await h.user.type(screen.getByRole('spinbutton', { name: t('up.nodes.priorityN', { n: 2 }) }), '-1');
    expect(h.value().nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 3 },
      { host: '10.0.0.2', port: 80, weight: 1, priority: -1 },
    ]);
  });

  it('adds a row per line when host:port lines are pasted', async () => {
    const h = renderUpstream({ nodes: [] }, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('10.0.0.1:80\n10.0.0.2:8080');
    expect(h.value().nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 1 },
      { host: '10.0.0.2', port: 8080, weight: 1 },
    ]);
    expect(screen.getByRole('textbox', { name: t('up.nodes.hostN', { n: 2 }) })).toHaveValue('10.0.0.2');
  });

  it('duplicates and removes rows', async () => {
    const h = renderUpstream({ nodes: [{ host: 'a', port: 1, weight: 1 }, { host: 'b', port: 2, weight: 1 }] }, { section: 'nodes' });
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.duplicateN', { n: 1 }) }));
    expect(h.value().nodes).toEqual([
      { host: 'a', port: 1, weight: 1 },
      { host: 'a', port: 1, weight: 1 },
      { host: 'b', port: 2, weight: 1 },
    ]);
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.removeN', { n: 1 }) }));
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.removeN', { n: 1 }) }));
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.removeN', { n: 1 }) }));
    // The list stays, empty: APISIX stores it, and a note says what it does.
    expect(h.value().nodes).toEqual([]);
  });

  it('shows the issues of a row on its fields', () => {
    renderUpstream({ nodes: [{ port: 80, weight: 1 }] }, { section: 'nodes', issues: [{ path: 'nodes.0.host', message: 'Enter a host' }] });
    expect(screen.getByRole('textbox', { name: t('up.nodes.hostN', { n: 1 }) })).toHaveAccessibleDescription('Enter a host');
  });

  it('reads as a plain table when locked, with each node’s share of requests', () => {
    const h = renderUpstream(
      { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 3 }, { host: '10.0.0.2', port: 80, weight: 1 }, { host: 'dr.example', port: 80, weight: 1, priority: -1 }] },
      { section: 'nodes', locked: true },
    );
    expect(editableControls(h.container)).toEqual([]);
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      `${t('up.nodes.host')}${t('up.nodes.port')}${t('up.nodes.weight')}${t('up.nodes.priority')}${t('up.nodes.share')}`,
      '10.0.0.1803075%',
      '10.0.0.2801025%',
      `dr.example801-1${t('up.nodes.standby')}`,
    ]);
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('an address listed again: its earlier entry says it does not count, editing and locked', () => {
    const up = { type: 'roundrobin', scheme: 'https', nodes: [{ host: 'a', weight: 9 }, { host: 'a', port: 443, weight: 1 }, { host: 'b', weight: 1 }] };
    const shares = () => screen.getAllByTitle(/./).filter((el) => el.classList.contains('up-share'));
    const h = renderUpstream(up, { section: 'nodes' });
    expect(shares().map((el) => el.textContent)).toEqual([t('up.nodes.repeated'), '50%', '50%']);
    expect(shares()[0]).toHaveAttribute('title', t('up.nodes.repeatedTitle'));
    h.update({ locked: true });
    expect(shares().map((el) => el.textContent)).toEqual([t('up.nodes.repeated'), '50%', '50%']);
  });

  it('a single node drained to weight 0 still reads as getting everything: APISIX looks at no weight then', () => {
    renderUpstream({ type: 'roundrobin', nodes: { '10.0.0.1:80': 0 } }, { section: 'nodes', locked: true });
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('leaves the priority column out of a locked table when no node sets one', () => {
    renderUpstream({ type: 'least_conn', nodes: { 'a.example:80': 1 } }, { section: 'nodes', locked: true });
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    // least_conn does not split requests by weight: no share column either.
    expect(rows.map((r) => r.textContent)).toEqual([`${t('up.nodes.host')}${t('up.nodes.port')}${t('up.nodes.weight')}`, 'a.example801']);
  });
});

// Task 16b item 45, as ruled in fix round 1 (F3/F4): leaving a node's host field changes nothing; a host
// holding a port says so and offers to move it; a map can't hold a stray colon, so it is held until changed
// or its port moved; a bare IPv6 address is taken, shown as typed. "Add a node" takes host:port however it is
// committed (EXPLORE-6).
describe.each([
  ['a list', [{ host: '10.0.0.1', port: 80, weight: 1 }, { host: '10.0.0.2', port: 80, weight: 1 }, { host: '10.0.0.3', port: 80, weight: 1 }]],
  ['a map', { '10.0.0.1:80': 1, '10.0.0.2:80': 1, '10.0.0.3:80': 1 }],
])('the focus after Remove, %s', (_, nodes) => {
  const removeN = (n: number) => screen.getByRole('button', { name: t('up.nodes.removeN', { n }) });

  describe.each(['desktop', 'phone'])('%s', (layout) => {
    beforeEach(() => {
      document.documentElement.dataset.layout = layout;
    });
    afterEach(() => {
      delete document.documentElement.dataset.layout;
    });

    it('by key: on the next node’s Remove, after the last one on the one before, and with none left on the field that adds one', async () => {
      const h = renderUpstream({ nodes }, { section: 'nodes' });
      removeN(2).focus();
      await h.user.keyboard('{Enter}');
      expect(host(2)).toHaveValue('10.0.0.3');
      expect(removeN(2)).toHaveFocus();
      await h.user.keyboard(' ');
      expect(removeN(1)).toHaveFocus();
      await h.user.keyboard('{Enter}');
      expect(screen.queryByRole('textbox', { name: t('up.nodes.hostN', { n: 1 }) })).toBeNull();
      expect(newHost()).toHaveFocus();
    });

    it('by mouse or finger: on a Remove as well, but never in the field, which would bring up the keyboard of a phone', async () => {
      const h = renderUpstream({ nodes }, { section: 'nodes' });
      await h.user.click(removeN(3));
      expect(removeN(2)).toHaveFocus();
      await h.user.pointer({ keys: '[TouchA]', target: removeN(1) });
      expect(removeN(1)).toHaveFocus();
      await h.user.pointer({ keys: '[TouchA]', target: removeN(1) });
      expect(document.body).toHaveFocus();
    });
  });
});

it('"Move <port> to Port" and "Keep both", which go with what they did: by key the focus goes on to the node’s host', async () => {
  const h = renderUpstream({ nodes: [{ host: 'web:8080', weight: 1 }] }, { section: 'nodes' });
  screen.getByRole('button', { name: t('up.nodes.movePortN', { port: 8080, n: 1 }) }).focus();
  await h.user.keyboard('{Enter}');
  expect(host(1)).toHaveValue('web');
  expect(host(1)).toHaveFocus();
  h.unmount();
  const map = renderUpstream({ nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 1 } }, { section: 'nodes' });
  await map.user.clear(host(2));
  await map.user.type(host(2), '10.0.0.1');
  screen.getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) }).focus();
  await map.user.keyboard('{Enter}');
  expect(map.value().nodes).toHaveLength(2);
  expect(host(2)).toHaveFocus();
});

it('Duplicate, which a map takes once: by key the focus goes on to the copy’s host, which is to be filled in; a list’s stays', async () => {
  const duplicate = () => screen.getByRole('button', { name: t('up.nodes.duplicateN', { n: 1 }) });
  const h = renderUpstream({ nodes: { '10.0.0.1:80': 1 } }, { section: 'nodes' });
  duplicate().focus();
  await h.user.keyboard('{Enter}');
  expect(duplicate()).toBeDisabled();
  expect(host(2)).toHaveValue('');
  expect(host(2)).toHaveFocus();
  h.unmount();
  const list = renderUpstream({ nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] }, { section: 'nodes' });
  duplicate().focus();
  await list.user.keyboard('{Enter}');
  expect(duplicate()).toHaveFocus();
});

describe('host:port typed by hand', () => {
  const move = (n: number, port: number) => screen.getByRole('button', { name: t('up.nodes.movePortN', { port, n }) });

  it('a host cell (an array): the text is the host as typed; leaving changes nothing; a hint, and Move <port> to Port sets both', async () => {
    const h = renderUpstream({ nodes: [{ host: 'a', port: 80, weight: 3, metadata: { m: 1 } }] }, { section: 'nodes' });
    await h.user.clear(host(1));
    await h.user.type(host(1), '10.0.0.5:8080');
    await h.user.tab();
    expect(h.value().nodes).toEqual([{ host: '10.0.0.5:8080', port: 80, weight: 3, metadata: { m: 1 } }]);
    expect(host(1)).toHaveValue('10.0.0.5:8080');
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.hostHasPort', { port: 8080 }));
    expect(host(1)).not.toHaveAttribute('aria-invalid');
    expect(h.held()).toEqual([]);
    await h.user.click(move(1, 8080));
    expect(h.value().nodes).toEqual([{ host: '10.0.0.5', port: 8080, weight: 3, metadata: { m: 1 } }]);
    expect(port(1)).toHaveValue('8080');
  });

  it('a host cell (an array): another stray colon gets its own hint; an IPv6 address, bare or bracketed, none', async () => {
    const h = renderUpstream({ nodes: [{ host: 'a', port: 80, weight: 1 }] }, { section: 'nodes' });
    for (const [text, hint] of [
      ['10.0.0.5:', t('up.nodes.hostColon')],
      ['10.0.0.5:abc', t('up.nodes.hostColon')],
      ['fe80::1', undefined],
      ['[[fe80::1]', undefined],
    ] as const) {
      await h.user.clear(host(1));
      await h.user.type(host(1), text);
      await h.user.tab();
      if (hint) expect(host(1), text).toHaveAccessibleDescription(hint);
      else expect(host(1), text).not.toHaveAccessibleDescription();
    }
    expect(h.value().nodes).toEqual([{ host: '[fe80::1]', port: 80, weight: 1 }]);
  });

  it('a stored array host holding a port: focus in and out changes nothing; the hint and Move are there', async () => {
    const h = renderUpstream({ nodes: [{ host: '10.0.0.5:8080', port: 80, weight: 1 }, { host: 'fe80::1', weight: 1 }] }, { section: 'nodes' });
    await h.user.click(host(1));
    await h.user.tab();
    expect(h.changes).not.toHaveBeenCalled();
    expect(host(1)).toHaveValue('10.0.0.5:8080');
    expect(port(1)).toHaveValue('80');
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.hostHasPort', { port: 8080 }));
    expect(move(1, 8080)).toBeInTheDocument();
    expect(host(2)).not.toHaveAccessibleDescription();
  });

  it('a map host cell: a stray colon is held, through leaving the field, until changed or its port moved', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: { 'a:80': 2, 'b:80': 1 } }, { section: 'nodes' });
    await h.user.clear(host(1));
    await h.user.type(host(1), '10.0.0.5:');
    await h.user.tab();
    expect(host(1)).toHaveValue('10.0.0.5:');
    expect(host(1)).toHaveAttribute('aria-invalid', 'true');
    expect(h.held()).toEqual([t('up.pending.unsaved', { node: t('up.pending.node', { n: 1 }), addr: '10.0.0.5:' })]);
    expect(Object.keys(h.value().nodes as Obj).some((key) => key.includes('['))).toBe(false);
    await h.user.type(host(1), '8080');
    await h.user.tab();
    expect(host(1)).toHaveValue('10.0.0.5:8080');
    expect(h.held()).toHaveLength(1);
    await h.user.click(move(1, 8080));
    expect(h.value().nodes).toEqual({ '10.0.0.5:8080': 2, 'b:80': 1 });
    expect(h.held()).toEqual([]);
    expect(host(1)).toHaveValue('10.0.0.5');
    expect(port(1)).toHaveValue('8080');
  });

  it('a map host cell: a bare IPv6 address is taken (bracketed in the key) and keeps showing as typed', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: { 'a:80': 2, 'b:80': 1 } }, { section: 'nodes' });
    await h.user.clear(host(1));
    await h.user.type(host(1), 'fe80::1');
    await h.user.tab();
    expect(h.value().nodes).toEqual({ '[fe80::1]:80': 2, 'b:80': 1 });
    expect(host(1)).toHaveValue('fe80::1');
    expect(h.held()).toEqual([]);
    // Fix round 2, R1.2: a port edit keeps the host as typed.
    await h.user.clear(port(1));
    await h.user.type(port(1), '81');
    await h.user.tab();
    expect(h.value().nodes).toEqual({ '[fe80::1]:81': 2, 'b:80': 1 });
    expect(host(1)).toHaveValue('fe80::1');
  });

  // What no row of a map could hold while it was typed (digits, then a stray colon) stays in "Add a node" until then.
  it.each([
    ['leaving it', (u: UserEvent) => u.tab()],
    ['Enter', (u: UserEvent) => u.keyboard('{Enter}')],
  ])('"Add a node" of a map with 10:9090: %s adds host:port as a paste reads it', async (_, commit) => {
    const h = renderUpstream({ type: 'roundrobin', nodes: { 'a:80': 2 } }, { section: 'nodes' });
    await h.user.type(newHost(), '10:9090');
    expect(newHost()).toHaveValue('10:9090');
    expect(h.held()).toEqual([t('up.pending.unsaved', { node: t('up.pending.newNode'), addr: '10:9090' })]);
    await commit(h.user);
    expect(h.value().nodes).toEqual({ 'a:80': 2, '10:9090': 1 });
    expect(h.held()).toEqual([]);
  });

  describe.each([
    ['an array', { nodes: [{ host: 'a', port: 80, weight: 1 }] }, (node: Obj) => [{ host: 'a', port: 80, weight: 1 }, node]],
    ['a map', { nodes: { 'a:80': 1 } }, ({ host, port }: Obj) => ({ 'a:80': 1, [`${String(host)}:${String(port)}`]: 1 })],
  ])('host:port typed into "Add a node" (%s)', (_, up, withNode) => {
    it('reads as being typed until the field is left: no hint, no flag, no button; then the port is in Port, in one change', async () => {
      const h = renderUpstream(up, { section: 'nodes' });
      await h.user.type(newHost(), 'web:8080');
      expect(host(2)).toHaveValue('web:8080');
      expect(host(2)).not.toHaveAccessibleDescription();
      expect(host(2)).not.toHaveAttribute('aria-invalid');
      expect(screen.queryByRole('button', { name: t('up.nodes.movePortN', { port: 8080, n: 2 }) })).not.toBeInTheDocument();
      const writes = h.changes.mock.calls.length;
      await h.user.tab();
      expect(h.changes.mock.calls.length).toBe(writes + 1);
      expect(h.value().nodes).toEqual(withNode({ host: 'web', port: 8080, weight: 1 }));
      expect(h.held()).toEqual([]);
      expect(host(2)).toHaveValue('web');
      expect(port(2)).toHaveValue('8080');
      expect(port(2)).toHaveFocus();
    });

    it('a window that loses focus does not leave the field: the port may be half typed', async () => {
      const h = renderUpstream(up, { section: 'nodes' });
      await h.user.type(newHost(), 'web:80');
      const writes = h.changes.mock.calls.length;
      fireEvent.blur(host(2));
      expect(host(2)).toHaveValue('web:80');
      expect(h.changes.mock.calls.length).toBe(writes);
      await h.user.keyboard('80');
      await h.user.tab();
      expect(h.value().nodes).toEqual(withNode({ host: 'web', port: 8080, weight: 1 }));
    });

    it('once left, it is a node like the others: a port typed into its host again gets the hint, and leaving changes nothing', async () => {
      const h = renderUpstream(up, { section: 'nodes' });
      await h.user.type(newHost(), 'web:8080');
      await h.user.tab();
      await h.user.type(host(2), ':90');
      await h.user.tab();
      expect(host(2)).toHaveValue('web:90');
      expect(port(2)).toHaveValue('8080');
      expect(host(2)).toHaveAccessibleDescription();
      await h.user.click(move(2, 90));
      expect(h.value().nodes).toEqual(withNode({ host: 'web', port: 90, weight: 1 }));
    });

    it('one host:port pasted there is read at once, the field keeping focus', async () => {
      const h = renderUpstream(up, { section: 'nodes' });
      await h.user.click(newHost());
      await h.user.paste(' web:8080\n');
      expect(h.changes).toHaveBeenCalledTimes(1);
      expect(h.value().nodes).toEqual(withNode({ host: 'web', port: 8080, weight: 1 }));
      expect(host(2)).toHaveValue('web');
      expect(host(2)).toHaveFocus();
      expect(newHost()).toHaveValue('');
    });
  });

  it('"Add a node": a bare IPv6 address is no host with a port, a bracketed one may be', async () => {
    const h = renderUpstream({ nodes: { 'a:80': 1 } }, { section: 'nodes' });
    await h.user.type(newHost(), 'fe80::1:8080');
    await h.user.tab();
    await h.user.type(newHost(), '[[::1]:9000');
    await h.user.tab();
    expect(h.value().nodes).toEqual({ 'a:80': 1, '[fe80::1:8080]': 1, '[::1]:9000': 1 });
    expect(host(2)).toHaveValue('fe80::1:8080');
    expect(h.held()).toEqual([]);
  });

  it('"Add a node" of an array: a stray colon that is no port gets its hint once the field is left', async () => {
    const h = renderUpstream({ nodes: [] }, { section: 'nodes' });
    await h.user.type(newHost(), 'web:');
    expect(host(1)).not.toHaveAccessibleDescription();
    await h.user.type(host(1), 'http');
    await h.user.tab();
    expect(h.value().nodes).toEqual([{ host: 'web:http', weight: 1 }]);
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.hostColon'));
  });

  // Fix round 2, ruling point 2: Enter in a host field holding `host:port` does what "Move <port> to Port" does.
  it('"Add a node" with 10.0.0.5:8080, then Enter (an array): a node at host 10.0.0.5, port 8080', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: [{ host: 'a', port: 80, weight: 1 }] }, { section: 'nodes' });
    await h.user.type(newHost(), '10.0.0.5:8080');
    expect(h.value().nodes).toEqual([{ host: 'a', port: 80, weight: 1 }, { host: '10.0.0.5:8080', weight: 1 }]);
    const writes = h.changes.mock.calls.length;
    await h.user.keyboard('{Enter}');
    expect(h.value().nodes).toEqual([{ host: 'a', port: 80, weight: 1 }, { host: '10.0.0.5', port: 8080, weight: 1 }]);
    expect(h.changes.mock.calls.length).toBe(writes + 1);
  });

  it('"Add a node" with 10.0.0.5:8080, then Enter (a map): the entry 10.0.0.5:8080', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: { 'a:80': 2 } }, { section: 'nodes' });
    await h.user.type(newHost(), '10.0.0.5:8080');
    expect(h.held()).toHaveLength(1);
    await h.user.keyboard('{Enter}');
    expect(h.value().nodes).toEqual({ 'a:80': 2, '10.0.0.5:8080': 1 });
    expect(h.held()).toEqual([]);
  });

  it("Enter in a stored row's host holding a port moves it; Enter in a host without one changes nothing", async () => {
    const h = renderUpstream({ nodes: [{ host: '10.0.0.5:8080', port: 80, weight: 1 }, { host: 'b', port: 80, weight: 1 }] }, { section: 'nodes' });
    await h.user.click(host(1));
    await h.user.keyboard('{Enter}');
    expect(h.value().nodes).toEqual([{ host: '10.0.0.5', port: 8080, weight: 1 }, { host: 'b', port: 80, weight: 1 }]);
    const writes = h.changes.mock.calls.length;
    await h.user.click(host(2));
    await h.user.keyboard('{Enter}');
    expect(h.changes.mock.calls.length).toBe(writes);
  });

  it('Enter that belongs to an input method (it accepts the text as typed) commits nothing', async () => {
    const map = renderUpstream({ type: 'roundrobin', nodes: { 'a:80': 2 } }, { section: 'nodes' });
    await map.user.type(newHost(), '10:9090');
    fireEvent.keyDown(newHost(), { key: 'Enter', isComposing: true });
    expect(newHost()).toHaveValue('10:9090');
    expect(map.value().nodes).toEqual({ 'a:80': 2 });
    map.unmount();
    const list = renderUpstream({ nodes: [{ host: '10.0.0.5:8080', port: 80, weight: 1 }] }, { section: 'nodes' });
    fireEvent.keyDown(host(1), { key: 'Enter', isComposing: true });
    expect(list.changes).not.toHaveBeenCalled();
  });

  // Final wave F7 (this test's expectation changed): one pasted address goes in as typed, then Enter commits it.
  it('a paste of host:port into a host cell goes in as typed text, flagged as holding a port; Enter moves it to Port', async () => {
    const h = renderUpstream({ nodes: [{ host: 'a', port: 80, weight: 1 }] }, { section: 'nodes' });
    await h.user.clear(host(1));
    await h.user.click(host(1));
    await h.user.paste('10.0.0.7:7070');
    expect(h.value().nodes).toEqual([{ host: '10.0.0.7:7070', port: 80, weight: 1 }]);
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.hostHasPort', { port: 7070 }));
    await h.user.keyboard('{Enter}');
    expect(h.value().nodes).toEqual([{ host: '10.0.0.7', port: 7070, weight: 1 }]);
  });

  it('a paste goes in where the cursor is, not over the whole host', async () => {
    const h = renderUpstream({ nodes: [{ host: 'a', port: 80, weight: 1 }] }, { section: 'nodes' });
    await h.user.click(host(1));
    await h.user.keyboard('{End}');
    await h.user.paste('.example');
    expect(h.value().nodes).toEqual([{ host: 'a.example', port: 80, weight: 1 }]);
  });
});

describe('map-shaped nodes stay a map through edits', () => {
  const MAP = { type: 'roundrobin', nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 2 } };

  it('clearing and retyping a host', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(host(1));
    // An empty host stays in its row.
    expect(h.value().nodes).toEqual({ ':80': 1, '10.0.0.2:80': 2 });
    await h.user.type(host(1), '10.0.0.9');
    expect(h.value().nodes).toEqual({ '10.0.0.9:80': 1, '10.0.0.2:80': 2 });
    expect(Object.keys(h.value().nodes as Obj)).toEqual(['10.0.0.9:80', '10.0.0.2:80']);
    expect(allMaps(h.changes)).toBe(true);
  });

  // A map takes any key, so APISIX stores such a node, and leaves it out: its share is the others' (counted live).
  it('a node without a host: said on its row and below, editing and locked; no share, and no issue', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    const note = () => screen.queryByText(t('up.nodes.noHost'));
    const shares = () => [...h.container.querySelectorAll('.up-share')].map((el) => el.textContent);
    expect(note()).not.toBeInTheDocument();
    await h.user.clear(host(1));
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.needsHost'));
    expect(host(1)).toBeValid();
    expect(note()).toBeInTheDocument();
    expect(shares()).toEqual([t('ui.empty'), '100%']);
    expect(upstreamIssues(h.value())).toEqual([]);
    expect(h.held()).toEqual([]);
    h.update({ locked: true });
    expect(note()).toBeInTheDocument();
    expect(screen.getAllByRole('row').map((row) => row.textContent).slice(1)).toEqual([`${t('ui.empty')}801${t('ui.empty')}`, '10.0.0.2802100%']);
  });

  it('a second host cleared at the same port waits for its own: it is no second node at one address', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(host(1));
    await h.user.clear(host(2));
    expect(h.value().nodes).toEqual({ ':80': 1, '10.0.0.2:80': 2 });
    expect(host(2)).toHaveValue('');
    expect(host(2)).toHaveAccessibleDescription(t('up.nodes.needsHostToo', { n: 1 }));
    expect(screen.queryByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) })).not.toBeInTheDocument();
    expect(h.held()).toEqual([t('up.pending.noHost', { node: t('up.pending.node', { n: 2 }) })]);
    await h.user.type(host(2), '10.0.0.9');
    expect(h.value().nodes).toEqual({ ':80': 1, '10.0.0.9:80': 2 });
    expect(h.held()).toEqual([]);
  });

  it('clearing and retyping a weight', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(weight(2));
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': null });
    expect(weight(2)).toHaveValue('');
    await h.user.type(weight(2), '7');
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': 7 });
    expect(allMaps(h.changes)).toBe(true);
  });

  it('clearing a port, and a priority of 0, keep the map', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(port(1));
    await h.user.type(screen.getByRole('spinbutton', { name: t('up.nodes.priorityN', { n: 2 }) }), '0');
    expect(h.value().nodes).toEqual({ '10.0.0.1': 1, '10.0.0.2:80': 2 });
    expect(allMaps(h.changes)).toBe(true);
  });

  // Fix round 3: leaving a field writes nothing; an all-digit host stays held, as typed and flagged, until Enter takes it.
  it('holds an all-digit host as typed and flagged; Tab writes nothing; Enter takes it as the host name, in one change', async () => {
    const h = renderUpstream({ nodes: { 'a.example': 1, 'b.example': 2 } }, { section: 'nodes' });
    await h.user.clear(host(2));
    await h.user.type(host(2), '10');
    expect(host(2)).toHaveValue('10');
    expect(host(2)).toHaveAccessibleDescription(t('up.nodes.digitsHeld'));
    expect(h.value().nodes).toEqual({ 'a.example': 1, '': 2 });
    await h.user.tab();
    expect(host(2)).toHaveValue('10');
    expect(host(2)).toHaveAttribute('aria-invalid', 'true');
    expect(h.value().nodes).toEqual({ 'a.example': 1, '': 2 });
    await h.user.click(host(2));
    const before = h.changes.mock.calls.length;
    await h.user.keyboard('{Enter}');
    expect(h.changes.mock.calls.length).toBe(before + 1);
    // Taken, not dropped (JavaScript lists the all-digit key first).
    expect(h.value().nodes).toEqual({ 'a.example': 1, 10: 2 });
    expect(host(1)).toHaveValue('10');
    expect(allMaps(h.changes)).toBe(true);
  });

  it('an all-digit host typed as a new node is held and flagged; Tab adds nothing; Enter adds it', async () => {
    const h = renderUpstream({ nodes: { 'a.example': 1 } }, { section: 'nodes' });
    await h.user.type(newHost(), '42');
    expect(newHost()).toHaveAccessibleDescription(t('up.nodes.digitsHeld'));
    await h.user.tab();
    expect(h.value().nodes).toEqual({ 'a.example': 1 });
    expect(newHost()).toHaveValue('42');
    expect(newHost()).toHaveAttribute('aria-invalid', 'true');
    await h.user.click(newHost());
    await h.user.keyboard('{Enter}');
    expect(h.value().nodes).toEqual({ 'a.example': 1, 42: 1 });
  });

  it('flags an address already in the list and keeps both entries as they were until told to keep both', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(host(2));
    await h.user.type(host(2), '10.0.0.1');
    // Held in the field: node 2 keeps its address from before the edit; node 1 is untouched.
    expect(h.value().nodes).toEqual(MAP.nodes);
    expect(host(2)).toHaveValue('10.0.0.1');
    expect(host(2)).toHaveAccessibleDescription(t('up.nodes.dupOf', { n: 1 }));
    await h.user.tab();
    expect(host(2)).toHaveValue('10.0.0.1');
    expect(h.value().nodes).toEqual(MAP.nodes);

    await h.user.click(screen.getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) }));
    expect(h.value().nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 1 },
      { host: '10.0.0.1', port: 80, weight: 2 },
    ]);
  });

  it('commits a held duplicate once it is changed to a free address', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.clear(host(2));
    await h.user.type(host(2), '10.0.0.1');
    await h.user.type(host(2), '1');
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.11:80': 2 });
    expect(host(2)).not.toHaveAccessibleDescription(t('up.nodes.dupOf', { n: 1 }));
    expect(allMaps(h.changes)).toBe(true);
  });

  it('flags a new node at an address already in the list, adding nothing', async () => {
    const h = renderUpstream({ nodes: { 'a.example': 1 } }, { section: 'nodes' });
    await h.user.type(newHost(), 'a.example');
    expect(h.value().nodes).toEqual({ 'a.example': 1 });
    expect(newHost()).toHaveAccessibleDescription(t('up.nodes.dupOf', { n: 1 }));
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.keepBothNew') }));
    expect(h.value().nodes).toEqual([{ host: 'a.example', weight: 1 }, { host: 'a.example', weight: 1 }]);
  });

  it('Duplicate copies the port and weight into a row with an empty host', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.click(screen.getByRole('button', { name: t('up.nodes.duplicateN', { n: 1 }) }));
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, ':80': 1, '10.0.0.2:80': 2 });
    expect(Object.keys(h.value().nodes as Obj)).toEqual(['10.0.0.1:80', ':80', '10.0.0.2:80']);
    // A second copy would need the same empty address.
    expect(screen.getByRole('button', { name: t('up.nodes.duplicateN', { n: 1 }) })).toBeDisabled();
  });

  // Final wave F7 (this test's expectation changed): several pasted addresses each become a node as "Add a
  // node" with Enter would; the field pasted into stays as it was.
  it('a paste of several addresses into "Add a node": one change adding each the list can hold; those it has, and those that are no address, named', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.click(newHost());
    const before = h.changes.mock.calls.length;
    await h.user.paste('10.0.0.1:80\n10.0.0.3:80\n10.0.0.9:\n10.0.0.2:80');
    expect(h.changes.mock.calls.length).toBe(before + 1);
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': 2, '10.0.0.3:80': 1 });
    expect(newHost()).toHaveValue('');
    expect(newHost()).not.toHaveAttribute('aria-invalid');
    expect(screen.getByText(t('up.nodes.skipped', { list: '"10.0.0.1:80", "10.0.0.2:80"' }))).toBeInTheDocument();
    expect(screen.getByText(t('up.nodes.skippedBad', { list: '"10.0.0.9:"' }))).toBeInTheDocument();
  });

  it('a paste of several addresses into a row leaves that row as it was', async () => {
    const h = renderUpstream(MAP, { section: 'nodes' });
    await h.user.click(host(1));
    await h.user.paste('10.0.0.4:80 10.0.0.5:81');
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': 2, '10.0.0.4:80': 1, '10.0.0.5:81': 1 });
    expect(host(1)).toHaveValue('10.0.0.1');
  });
});

// Half of an address is often one already (`::`, `2001:db8::a`), and a map writes each as it is typed, with brackets in its key.
describe('a map: an IPv6 address typed key by key', () => {
  /** Types into the field that has the focus, which shows after each key what was typed so far. */
  async function typeKeys(user: UserEvent, text: string) {
    for (let n = 1; n <= text.length; n++) {
      const key = text.charAt(n - 1);
      await user.keyboard(key === '[' ? '[[' : key);
      expect(document.activeElement, `after ${text.slice(0, n)}`).toHaveValue(text.slice(0, n));
    }
  }
  const bracketed = (text: string) => (text.startsWith('[') ? text : `[${text}]`);

  describe.each([
    '::1',
    '::',
    '1::',
    'fe80::1',
    '::ffff:10.0.0.1',
    '64:ff9b::192.0.2.33',
    '2001:db8::a:1',
    '2001:db8:0:0:0:0:0:1',
    '[::1]',
    '[::ffff:10.0.0.1]',
  ])('%s', (text) => {
    it('in "Add a node", without a port and with one typed after it', async () => {
      const h = renderUpstream({ nodes: { 'a.test:80': 2 } }, { section: 'nodes' });
      await h.user.click(newHost());
      await typeKeys(h.user, text);
      expect(h.value().nodes).toEqual({ 'a.test:80': 2, [bracketed(text)]: 1 });
      await h.user.tab();
      expect(port(2)).toHaveFocus();
      await typeKeys(h.user, '9080');
      await h.user.tab();
      expect(h.value().nodes).toEqual({ 'a.test:80': 2, [`${bracketed(text)}:9080`]: 1 });
      expect(host(2)).toHaveValue(text);
      expect(host(2)).not.toHaveAccessibleDescription();
      expect(h.held()).toEqual([]);
    });

    it.each([
      ['with a port', 'old.test:80', ':80'],
      ['without one', 'old.test', ''],
    ])('over the host of a node %s', async (_, old, rest) => {
      for (const clears of [false, true]) {
        const h = renderUpstream({ nodes: { [old]: 2, 'b.test:81': 1 } }, { section: 'nodes' });
        if (clears) await h.user.clear(host(1));
        else await h.user.tripleClick(host(1));
        await typeKeys(h.user, text);
        await h.user.tab();
        expect(h.value().nodes).toEqual({ [`${bracketed(text)}${rest}`]: 2, 'b.test:81': 1 });
        expect(host(1)).toHaveValue(text);
        expect(port(1)).toHaveValue(rest.slice(1));
        expect(h.held()).toEqual([]);
        h.unmount();
      }
    });
  });

  it('past an address another node has: the one typed in the end is added', async () => {
    const h = renderUpstream({ nodes: { '[::1]': 2 } }, { section: 'nodes' });
    await h.user.click(newHost());
    await typeKeys(h.user, '::12');
    expect(h.value().nodes).toEqual({ '[::1]': 2, '[::12]': 1 });
    expect(h.held()).toEqual([]);
  });

  it('a bracket left open over the host of a node with a port is held and says why: the key would be read as another host', async () => {
    const h = renderUpstream({ nodes: { 'a.test:80': 2 } }, { section: 'nodes' });
    await h.user.tripleClick(host(1));
    await h.user.keyboard('[[');
    await h.user.tab();
    expect(h.value().nodes).toEqual({ 'a.test:80': 2 });
    expect(host(1)).toHaveValue('[');
    expect(port(1)).toHaveValue('80');
    expect(host(1)).toHaveAccessibleDescription(t('up.nodes.colonHeld'));
    expect(h.held()).toHaveLength(1);
  });
});

describe('a map: hosts that cannot work', () => {
  it('a newly typed IPv6 address without a port is stored in brackets and shown as typed; one stored without them stays', async () => {
    const h = renderUpstream({ nodes: { '::1': 2 } }, { section: 'nodes' });
    await h.user.type(newHost(), 'fe80::1{Enter}');
    expect(h.value().nodes).toEqual({ '::1': 2, '[fe80::1]': 1 });
    expect(host(2)).toHaveValue('fe80::1');
    await h.user.tab();
    expect(host(2)).not.toHaveAccessibleDescription();
    await h.user.type(newHost(), '[[fe80::2]{Enter}');
    await h.user.click(newHost());
    await h.user.paste('fe80::3, fe80::4');
    expect(Object.keys(h.value().nodes as Obj)).toEqual(['::1', '[fe80::1]', '[fe80::2]', '[fe80::3]', '[fe80::4]']);
  });

  it.each([
    ['a space after it', '172.27.0.4 :24600', '172.27.0.4 ', 'up.nodes.hostNoName'],
    ['a port after a space', '10.0.0.5 80', '10.0.0.5 80', 'up.nodes.hostNoName'],
    ['a path', 'web/a:80', 'web/a', 'up.nodes.hostNoName'],
    ['a service name as port', 'web:http', 'web:http', 'up.nodes.hostColon'],
    ['an IPv6 address without brackets', '::1', '::1', 'up.issue.ipv6Brackets'],
  ])('%s: said at the host, and nothing is blocked', (_, key, shown, why) => {
    const up = { nodes: { 'a:80': 1, [key]: 1 } };
    renderUpstream(up, { section: 'nodes' });
    expect(host(2)).toHaveValue(shown);
    expect(host(2)).toHaveAccessibleDescription(t(why, { host: key }));
    expect(host(1)).not.toHaveAccessibleDescription();
    expect(upstreamIssues(up)).toEqual([]);
  });

  it('not while a new node is being typed; once it is left', async () => {
    const h = renderUpstream({ nodes: { 'a:80': 1 } }, { section: 'nodes' });
    await h.user.type(newHost(), 'b c');
    expect(host(2)).not.toHaveAccessibleDescription();
    await h.user.tab();
    expect(host(2)).toHaveAccessibleDescription(t('up.nodes.hostNoName'));
  });
});

describe('pasted lines that hold more than an address', () => {
  const ARRAY = { nodes: [{ host: 'a', port: 80, weight: 1 }] };
  const notAdded = (list: string) => screen.queryByText(t('up.nodes.skippedBad', { list }));

  it.each([
    ['"Add a node"', newHost],
    ["a row's host", () => host(1)],
  ])('%s: a number after an address is its weight, not one more node', async (_, field) => {
    const h = renderUpstream(ARRAY, { section: 'nodes' });
    await h.user.click(field());
    await h.user.paste('10.1.0.2:81 5');
    expect(h.value().nodes).toEqual([...ARRAY.nodes, { host: '10.1.0.2', port: 81, weight: 5 }]);
    await h.user.click(field());
    await h.user.paste('10.1.0.3:81 0\n10.1.0.4:81');
    expect(h.value().nodes).toEqual([...ARRAY.nodes, { host: '10.1.0.2', port: 81, weight: 5 }, { host: '10.1.0.3', port: 81, weight: 0 }, { host: '10.1.0.4', port: 81, weight: 1 }]);
    expect(host(1)).toHaveValue('a');
  });

  it('in a map too', async () => {
    const h = renderUpstream({ nodes: { 'a:80': 1 } }, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('10.1.0.2:81 5');
    expect(h.value().nodes).toEqual({ 'a:80': 1, '10.1.0.2:81': 5 });
  });

  it.each([
    ['an array', ARRAY],
    ['a map', { nodes: { 'a:80': 1 } }],
  ])('%s: lines of an nginx upstream block add no node by the words in them: each line is named', async (_, up) => {
    const h = renderUpstream(up, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('server 10.0.0.1:80 weight=5;\n  server 10.0.0.2:80;');
    expect(h.changes).not.toHaveBeenCalled();
    expect(notAdded('"server 10.0.0.1:80 weight=5;", "server 10.0.0.2:80;"')).toBeInTheDocument();
    // The next change ends the message.
    await h.user.click(newHost());
    await h.user.paste('10.0.0.1:80 5');
    expect(screen.queryByText(/weight=5;/)).not.toBeInTheDocument();
  });

  it.each([
    ['an array', ARRAY],
    ['a map', { nodes: { 'a:80': 1 } }],
  ])('%s: a list with other words beside the addresses adds none of them, and columns are read', async (_, up) => {
    const h = renderUpstream(up, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('NAME ENDPOINTS AGE\n- 10.0.0.1:80\n10.0.0.2 8080 3');
    const rows = rowsOf(h.value().nodes).map(({ host: at, port, weight }) => [at, port, weight]);
    expect(rows).toEqual([['a', 80, 1], ['10.0.0.2', 8080, 3]]);
    expect(notAdded('"NAME ENDPOINTS AGE", "- 10.0.0.1:80"')).toBeInTheDocument();
  });

  // Counted live: one of 7/1/1 listed again with weight 1 takes the requests from 477/62/61 to 200/199/201.
  it('an array: an address it has, or that came earlier in the paste, is left out and named, as in a map', async () => {
    const up = { scheme: 'https', nodes: [{ host: '10.0.0.1', port: 80, weight: 7 }, { host: '::1', port: 81, weight: 1 }, { host: 'b.example', weight: 1 }] };
    const h = renderUpstream(up, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('10.0.0.1:80 2\n[::1]:81\n10.0.0.3:80\n10.0.0.3:80 4\nb.example:443\nb.example:80');
    expect(h.value().nodes).toEqual([...up.nodes, { host: '10.0.0.3', port: 80, weight: 1 }, { host: 'b.example', port: 80, weight: 1 }]);
    expect(screen.getByText(t('up.nodes.skipped', { list: '"10.0.0.1:80", "[::1]:81", "10.0.0.3:80", "b.example:443"' }))).toBeInTheDocument();
  });

  it('an array: the same address at another priority is another node', async () => {
    const up = { nodes: [{ host: '10.0.0.1', port: 80, weight: 1, priority: -1 }] };
    const h = renderUpstream(up, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('10.0.0.1:80\n10.0.0.1:80');
    expect(h.value().nodes).toEqual([...up.nodes, { host: '10.0.0.1', port: 80, weight: 1 }]);
    expect(screen.getByText(t('up.nodes.skipped', { list: '"10.0.0.1:80"' }))).toBeInTheDocument();
  });

  it('an array: one address with its port, pasted into "Add a node", too; typed there, it is added as before', async () => {
    const h = renderUpstream(ARRAY, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste('a:80');
    expect(h.changes).not.toHaveBeenCalled();
    expect(newHost()).toHaveValue('');
    expect(screen.getByText(t('up.nodes.skipped', { list: '"a:80"' }))).toBeInTheDocument();
    await h.user.type(newHost(), 'a:80{Enter}');
    expect(h.value().nodes).toEqual([...ARRAY.nodes, ...ARRAY.nodes]);
  });

  it('names the first lines, then says how many more there are', async () => {
    const h = renderUpstream(ARRAY, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste(Array.from({ length: 8 }, (_, i) => `n${i}: x`).join('\n'));
    expect(notAdded(`"n0: x", "n1: x", "n2: x", "n3: x", "n4: x", ${t('up.nodes.skippedMore', { count: 3 })}`)).toBeInTheDocument();
  });

  it.each([
    ['a space after it', '10.0.0.5 '],
    ['a line break and spaces around it', '\n  10.0.0.5\t\n'],
  ])('one address with %s goes in at the cursor without them', async (_, text) => {
    const h = renderUpstream(ARRAY, { section: 'nodes' });
    await h.user.click(newHost());
    await h.user.paste(text);
    expect(h.value().nodes).toEqual([...ARRAY.nodes, { host: '10.0.0.5', weight: 1 }]);
    expect(host(2)).toHaveFocus();
    await h.user.tripleClick(host(1));
    await h.user.paste(' b.example ');
    expect(host(1)).toHaveValue('b.example');
    await h.user.keyboard('{End}');
    await h.user.paste(' .org ');
    await h.user.keyboard('x');
    expect(h.value().nodes).toEqual([{ host: 'b.example.orgx', port: 80, weight: 1 }, { host: '10.0.0.5', weight: 1 }]);
  });
});

describe('service discovery', () => {
  // UPSTREAM-12 (the last expectation changed): what a switch removed comes back with it.
  it('switching to discovery removes the nodes, and switching back removes the discovery fields and puts the nodes back', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: [{ host: 'a', port: 1, weight: 1 }], x_future: 1 }, { section: 'nodes' });
    await h.user.click(screen.getByRole('radio', { name: t('up.target.discovery') }));
    expect(h.value()).toEqual({ type: 'roundrobin', x_future: 1 });
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await h.user.type(screen.getByRole('combobox', { name: t('up.discovery.type') }), 'consul');
    await h.user.type(screen.getByRole('textbox', { name: t('up.discovery.service') }), 'web');
    expect(h.value()).toEqual({ type: 'roundrobin', x_future: 1, discovery_type: 'consul', service_name: 'web' });

    await h.user.click(screen.getByRole('radio', { name: t('up.target.nodes') }));
    expect(h.value()).toEqual({ type: 'roundrobin', x_future: 1, nodes: [{ host: 'a', port: 1, weight: 1 }] });
    await h.user.click(screen.getByRole('radio', { name: t('up.target.discovery') }));
    expect(h.value()).toEqual({ type: 'roundrobin', x_future: 1, discovery_type: 'consul', service_name: 'web' });
  });

  it('what was removed by hand before a switch does not come back with it; an upstream that had no nodes gets an empty list', async () => {
    const h = renderUpstream({ discovery_type: 'dns', service_name: 'web', discovery_args: { a: 'b' } }, { section: 'nodes' });
    await h.user.clear(screen.getByRole('textbox', { name: t('up.discovery.service') }));
    await h.user.click(screen.getByRole('radio', { name: t('up.target.nodes') }));
    expect(h.value()).toEqual({ nodes: [] });
    await h.user.click(screen.getByRole('radio', { name: t('up.target.discovery') }));
    expect(h.value()).toEqual({ discovery_type: 'dns', discovery_args: { a: 'b' } });
  });

  // UPSTREAM-13: the upstream holds neither for a moment, as when discovery was chosen and nothing typed yet.
  it('clearing both fields to enter others leaves them there; locked, what is stored decides again', async () => {
    const h = renderUpstream({ discovery_type: 'consul', service_name: 'web' }, { section: 'nodes' });
    const type = () => screen.getByRole('combobox', { name: t('up.discovery.type') });
    await h.user.clear(screen.getByRole('textbox', { name: t('up.discovery.service') }));
    await h.user.clear(type());
    expect(h.value()).toEqual({});
    expect(type()).toHaveFocus();
    await h.user.keyboard('dns');
    expect(h.value()).toEqual({ discovery_type: 'dns' });
    await h.user.clear(type());
    h.update({ locked: true });
    h.update({ locked: false });
    expect(screen.getByRole('radio', { name: t('up.target.nodes') })).toBeChecked();
  });

  // UPSTREAM-14: APISIX reads service_name before the nodes, and without a type has no registry to ask (upstream.lua 402–408).
  it('nodes beside a service name without a type: said, editing and locked, with a button that removes the name alone', async () => {
    const nodes = [{ host: '10.0.0.1', port: 80, weight: 1 }];
    const h = renderUpstream({ nodes, service_name: 'web', x_future: 1 }, { section: 'nodes', locked: true });
    const note = () => screen.queryByText(t('up.nodes.strayService', { name: 'web' }));
    const remove = () => screen.queryByRole('button', { name: t('up.nodes.strayServiceRemove') });
    expect(note()).toBeInTheDocument();
    expect(remove()).not.toBeInTheDocument();
    expect(upstreamIssues(h.value())).toEqual([]);
    h.update({ locked: false });
    expect(note()).toBeInTheDocument();
    await h.user.click(remove() as HTMLElement);
    expect(h.value()).toEqual({ nodes, x_future: 1 });
    expect(note()).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: t('up.target.nodes') })).toHaveFocus();
  });

  it('no such note for a discovery type alone, which changes nothing, nor for both, which are refused', () => {
    const nodes = [{ host: '10.0.0.1', port: 80, weight: 1 }];
    for (const more of [{ discovery_type: 'dns' }, { discovery_type: 'dns', service_name: 'web' }]) {
      const h = renderUpstream({ nodes, ...more }, { section: 'nodes' });
      expect(screen.queryByText(t('up.nodes.strayService', { name: 'web' })), JSON.stringify(more)).not.toBeInTheDocument();
      h.unmount();
    }
  });

  // An argument with a field of its own, or one only the JSON tab edits, is not the rows' to write. A key that read its
  // name on the way took the row and the focus away, and the argument's value with it (found by the kit's review).
  describe('a key typed in the other arguments', () => {
    const key = () => screen.getByRole('textbox', { name: t('ui.kv.keyN', { n: 1 }) });
    const text = () => screen.getByRole('textbox', { name: t('ui.kv.valueN', { n: 1 }) });
    const discovery = (discovery_type: string, args: Obj): Obj => ({ discovery_type, service_name: 'web', ...(Object.keys(args).length > 0 ? { discovery_args: args } : {}) });

    it.each<[name: string, type: string, args: Obj]>([
      ['namespace_id', 'consul', {}],
      ['namespace_id', 'nacos', { namespace_id: 'dev', group_name: 'G' }],
      ['group_name', 'nacos', { namespace_id: 'dev' }],
      ['cluster_ids', 'consul', {}],
      ['cluster_ids', 'kubernetes', { cluster_ids: ['c1'] }],
      ['nested', 'consul', { nested: { a: 1 } }],
    ])('on its way past %s, type %s: the row and the focus stay, and no argument changes but its own', async (name, type, args) => {
      const h = renderUpstream(discovery(type, args), { section: 'nodes' });
      await h.user.click(key());
      await h.user.keyboard(`${name}_x`);
      expect(key()).toHaveFocus();
      expect(key()).toHaveValue(`${name}_x`);
      await h.user.type(text(), 'v1');
      expect(h.value()).toEqual(discovery(type, { ...args, [`${name}_x`]: 'v1' }));
      expect(h.held()).toEqual([]);
    });

    it.each<[name: string, type: string, args: Obj, why: string]>([
      ['namespace_id', 'nacos', { namespace_id: 'dev' }, t('up.discovery.ownField', { key: 'namespace_id', field: t('up.discovery.namespace') })],
      ['namespace_id', 'consul', {}, t('up.discovery.ofModule', { key: 'namespace_id', module: 'nacos' })],
      ['cluster_ids', 'kubernetes', {}, t('up.discovery.ownField', { key: 'cluster_ids', field: t('up.discovery.clusters') })],
      ['cluster_ids', 'consul', {}, t('up.discovery.ofModule', { key: 'cluster_ids', module: 'kubernetes' })],
      ['nested', 'consul', { nested: { a: 1 } }, t('up.discovery.inJson', { key: 'nested' })],
    ])('that is %s itself, type %s: the row stays, says why it is not taken, and holds Save', async (name, type, args, why) => {
      const stored = discovery(type, args);
      const h = renderUpstream(stored, { section: 'nodes' });
      await h.user.type(text(), 'v1');
      await h.user.type(key(), name);
      expect([key(), text()].map((box) => (box as HTMLInputElement).value)).toEqual([name, 'v1']);
      expect(key()).toHaveAccessibleDescription(why);
      expect(h.value()).toEqual(stored);
      expect(h.held()).toEqual([t('ui.pending.problem', { field: t('up.discovery.other'), problem: why })]);
    });
  });

  // Like UPSTREAM-13: with another type these fields are there for their values alone, and nothing else brings one back.
  it('an own field there for its value, not for the type, stays while it is emptied to be filled again, until editing ends', async () => {
    const h = renderUpstream(
      { discovery_type: 'custom', service_name: 'web', discovery_args: { namespace_id: 'dev', cluster_ids: ['c1'] } },
      { section: 'nodes' },
    );
    const box = (label: string) => screen.queryByRole('textbox', { name: t(label) }) as HTMLElement;
    await h.user.clear(box('up.discovery.namespace'));
    expect(box('up.discovery.namespace')).toHaveFocus();
    await h.user.click(box('up.discovery.clusters'));
    await h.user.keyboard('{Backspace}');
    expect(box('up.discovery.clusters')).toHaveFocus();
    expect(h.value()).toEqual({ discovery_type: 'custom', service_name: 'web' });
    await h.user.keyboard('c2{Enter}');
    await h.user.type(box('up.discovery.namespace'), 'qa');
    expect(h.value().discovery_args).toEqual({ namespace_id: 'qa', cluster_ids: ['c2'] });

    await h.user.clear(box('up.discovery.namespace'));
    h.update({ locked: true });
    expect(screen.queryByText(t('up.discovery.namespace'))).not.toBeInTheDocument();
    expect(screen.getByText(t('up.discovery.clusters'))).toBeInTheDocument();
    h.update({ locked: false });
    expect(box('up.discovery.namespace')).not.toBeInTheDocument();
  });

  it('the fields of a type go with it when they are empty, also after one was filled and emptied', async () => {
    const h = renderUpstream({ discovery_type: 'nacos', service_name: 'web' }, { section: 'nodes' });
    const namespace = () => screen.queryByRole('textbox', { name: t('up.discovery.namespace') }) as HTMLElement;
    await h.user.type(namespace(), 'dev');
    await h.user.clear(namespace());
    await h.user.type(screen.getByRole('combobox', { name: t('up.discovery.type') }), '2');
    expect(namespace()).not.toBeInTheDocument();
  });

  it('an argument with a value its own field cannot show is named, locked and editing', () => {
    for (const args of [{ cluster_ids: 'c1' }, { cluster_ids: ['c1', 2] }, { namespace_id: 5 }, { group_name: { a: 1 } }]) {
      const h = renderUpstream({ discovery_type: 'kubernetes', service_name: 'web', discovery_args: { ...args, zone: 'a' } }, { section: 'nodes', locked: true });
      const note = () => screen.queryByText(t('up.discovery.unshown', { keys: Object.keys(args).join() }));
      expect(note(), JSON.stringify(args)).toBeInTheDocument();
      h.update({ locked: false });
      expect(note(), JSON.stringify(args)).toBeInTheDocument();
      h.unmount();
    }
  });

  it('shows the nacos arguments for nacos and keeps other arguments as key-value pairs', async () => {
    const h = renderUpstream(
      { discovery_type: 'nacos', service_name: 'users', discovery_args: { namespace_id: 'dev', weird: 'x', nested: { a: 1 } } },
      { section: 'nodes' },
    );
    expect(screen.getByRole('radio', { name: t('up.target.discovery') })).toBeChecked();
    expect(screen.getByRole('textbox', { name: t('up.discovery.namespace') })).toHaveValue('dev');
    await h.user.type(screen.getByRole('textbox', { name: t('up.discovery.group') }), 'G');
    expect(h.value().discovery_args).toEqual({ namespace_id: 'dev', group_name: 'G', weird: 'x', nested: { a: 1 } });
    expect(screen.getByText(t('up.discovery.unshown', { keys: 'nested' }))).toBeInTheDocument();
  });
});

describe('held node text and the lock', () => {
  it('drops held text when the editor locks, so it cannot come back on the next Edit', async () => {
    const h = renderUpstream({ nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 2 } }, { section: 'nodes' });
    await h.user.clear(host(2));
    await h.user.type(host(2), '10.0.0.1');
    expect(host(2)).toHaveValue('10.0.0.1');
    h.update({ locked: true });
    h.update({ locked: false });
    expect(host(2)).toHaveValue('10.0.0.2');
    expect(h.value().nodes).toEqual({ '10.0.0.1:80': 1, '10.0.0.2:80': 2 });
  });
});
