// The upstream form for a stream route's upstream (subsystem 'stream'): what applies to L4 only, and
// settings that don't apply shown only when stored, with a note, and kept as they are.
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { registry, type TabProps } from '../resources/registry';
import { ctxOf, itemOf } from '../test/ctx';
import { renderTab } from '../test/tab';
import { renderUpstream } from '../test/upstream';
import { LockProvider } from '../ui';
import { ConnectionSection } from './ConnectionSection';

const NODES = { nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] };
const notes = () => screen.queryAllByText(t('up.stream.noEffect'));

async function options(user: ReturnType<typeof renderUpstream>['user'], name: string) {
  await user.click(screen.getByRole('combobox', { name }));
  const list = await screen.findByRole('listbox');
  const shown = within(list).getAllByRole('option').map((o) => o.textContent);
  await user.keyboard('{Escape}');
  return shown;
}

describe('Connection, stream', () => {
  it('offers only the L4 schemes, tcp by default (filter_upstream, apisix/upstream.lua 763–766)', async () => {
    const h = renderUpstream(NODES, { section: 'connection', subsystem: 'stream' });
    expect(await options(h.user, t('up.conn.scheme'))).toEqual([t('up.default', { value: 'tcp' }), 'tcp', 'tls', 'udp']);
  });

  it('http (the default) is unchanged: every scheme, http by default', async () => {
    const h = renderUpstream(NODES, { section: 'connection' });
    const shown = await options(h.user, t('up.conn.scheme'));
    expect(shown[0]).toBe(t('up.default', { value: 'http' }));
    expect(shown).toContain('https');
    expect(screen.getByRole('combobox', { name: t('up.conn.passHost') })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: t('up.conn.pool') })).toBeInTheDocument();
  });

  it('does not offer pass host or the keepalive pool, which have no effect there', () => {
    renderUpstream(NODES, { section: 'connection', subsystem: 'stream' });
    expect(screen.queryByRole('combobox', { name: t('up.conn.passHost') })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: t('up.conn.pool') })).not.toBeInTheDocument();
    expect(notes()).toEqual([]);
  });

  it('a stored http setting is shown with a note, editing and locked, and stays editable and removable', async () => {
    const stored: Obj = { ...NODES, scheme: 'https', pass_host: 'node', keepalive_pool: { size: 8 } };
    const h = renderUpstream(stored, { section: 'connection', subsystem: 'stream' });
    expect(notes()).toHaveLength(3);
    expect(screen.getByRole('combobox', { name: t('up.conn.passHost') })).toBeInTheDocument();
    await h.user.clear(screen.getByRole('spinbutton', { name: t('up.conn.poolSize') }));
    expect(h.value()).toEqual({ ...NODES, scheme: 'https', pass_host: 'node' });
    h.update({ locked: true });
    expect(notes()).toHaveLength(2);
  });
});

describe('an upstream object with an L4 scheme, which only stream routes can use', () => {
  it.each(['tcp', 'tls', 'udp'])('%s: what APISIX does not read there is not offered, and has a note where it is stored; every scheme still is', async (scheme) => {
    const h = renderUpstream({ ...NODES, scheme }, { section: 'connection' });
    expect(screen.queryByRole('combobox', { name: t('up.conn.passHost') })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: t('up.conn.pool') })).not.toBeInTheDocument();
    expect(notes()).toEqual([]);
    expect(await options(h.user, t('up.conn.scheme'))).toEqual(expect.arrayContaining([t('up.default', { value: 'http' }), 'https', 'tcp']));
    h.unmount();
    for (const [section, stored, count] of [
      ['connection', { pass_host: 'node', keepalive_pool: { size: 8 } }, 2],
      ['tls', { tls: { verify: true, ca_certs: ['CA'] } }, 2],
      ['balancing', { type: 'chash', hash_on: 'header', key: 'x-a' }, 1],
    ] as const) {
      const at = renderUpstream({ ...NODES, scheme, ...stored }, { section, locked: true });
      expect(notes(), section).toHaveLength(count);
      at.unmount();
    }
  });
});

// init.lua 775–780 hands the request to pubsub/kafka.lua before an upstream is set up (counted: 0 probes in 5 s).
describe('a Kafka upstream', () => {
  const KAFKA = { ...NODES, scheme: 'kafka' };
  const note = (key = 'up.kafka.noEffect') => screen.queryByText(t(key));

  it.each(['balancing', 'health', 'connection'] as const)('%s: says that APISIX reads none of it, locked too; not for another scheme', (section) => {
    const h = renderUpstream(KAFKA, { section });
    expect(note()).toBeInTheDocument();
    h.update({ locked: true });
    expect(note()).toBeInTheDocument();
    h.unmount();
    renderUpstream(NODES, { section });
    expect(note()).not.toBeInTheDocument();
  });

  it('TLS: says what of it APISIX reads', () => {
    renderUpstream({ ...KAFKA, tls: { verify: false } }, { section: 'tls' });
    expect(note('up.kafka.tls')).toBeInTheDocument();
  });

  it('stored checks without their parts: nothing offers to turn the probes on, as none would be sent', () => {
    renderUpstream({ ...KAFKA, checks: { active: {} } }, { section: 'health' });
    expect(screen.queryByRole('button', { name: t('up.hc.turnOn.active') })).not.toBeInTheDocument();
  });
});

// init.lua 1169–1176: "upstream.timeout.send is silently ignored for ws/wss".
describe('Connection, ws and wss', () => {
  it('the send timeout says that it is not read; for another scheme it does not', () => {
    const send = () => screen.getByRole('spinbutton', { name: t('up.conn.send') });
    for (const scheme of ['ws', 'wss']) {
      const h = renderUpstream({ ...NODES, scheme }, { section: 'connection' });
      expect(send()).toHaveAccessibleDescription(t('up.conn.sendWs'));
      h.unmount();
    }
    renderUpstream({ ...NODES, scheme: 'https' }, { section: 'connection' });
    expect(send()).not.toHaveAccessibleDescription(t('up.conn.sendWs'));
  });
});

// nginx's stream module has one idle timeout for both ways, 10 minutes by default (proxy_timeout), and APISIX's template sets
// none; ngx.balancer takes the longer of send and read for it. Live: 75 s without traffic, the connection still answers; with
// 60 in both, APISIX closes it.
describe('Connection, stream: the timeouts', () => {
  const field = (key: string) => screen.getByRole('spinbutton', { name: t(`up.conn.${key}`) });

  it.each([
    ["a stream route's upstream", NODES, 'stream'],
    ['an upstream of its own with an L4 scheme, which only stream routes can use', { ...NODES, scheme: 'udp' }, undefined],
  ] as const)('%s: filling one never shortens the others to 60 seconds', async (_, up, subsystem) => {
    const h = renderUpstream(up, { section: 'connection', subsystem });
    expect(['connect', 'send', 'read'].map((key) => field(key).getAttribute('placeholder'))).toEqual(['60', '600', '600']);
    await h.user.type(field('connect'), '5');
    expect(h.value()).toEqual({ ...up, timeout: { connect: 5, send: 600, read: 600 } });
    expect(screen.getByText(t('up.conn.timeoutsHelpStream'))).toBeInTheDocument();
    expect(screen.queryByText(t('up.conn.timeoutsHelp'))).not.toBeInTheDocument();
  });

  // Live: an upstream without a scheme, its timeouts filled up with 60: an idle stream connection ends after 60 s, not 600.
  describe.each([
    ['an upstream object', 'upstreams', 'connection', NODES],
    ["a service's own", 'services', 'upstream', { upstream: { ...NODES, timeout: { connect: 9 } } }],
  ] as const)('%s, by the routes that use it', (_, kind, tabId, value) => {
    const original = itemOf('o1', value);
    const lists = { [kind]: [original] };
    const users = kind === 'upstreams' ? { upstream_id: 'o1' } : { service_id: 'o1' };
    const open = (use: Parameters<typeof ctxOf>[0]) => {
      const tab = registry[kind].tabs.find(({ id }) => id === tabId);
      return renderTab(kind, (p: TabProps) => <>{tab?.render(p)}</>, original.value, () => [], { original, ctx: ctxOf({ ...lists, ...use }) });
    };
    const defaults = async () => {
      await screen.findByRole('spinbutton', { name: t('up.conn.send') });
      return ['send', 'read'].map((key) => field(key).getAttribute('placeholder'));
    };
    const stream = { streamRoutes: [itemOf('sr', { server_port: 9100, ...users })] };
    const http = { routes: [itemOf('r', { uri: '/', ...users })] };

    it('stream routes alone: the defaults of a stream', async () => {
      const h = open(stream);
      expect(await defaults()).toEqual(['600', '600']);
      expect(screen.getByText(t('up.conn.timeoutsHelpStream'))).toBeInTheDocument();
      await h.user.clear(field('connect'));
      await h.user.type(field('connect'), '5');
      const up = kind === 'upstreams' ? h.value() : (h.value().upstream as Obj);
      expect(up.timeout).toEqual({ connect: 5, send: 600, read: 600 });
    });

    it('both: those of HTTP, and what the longer of the two does on a stream route', async () => {
      open({ ...stream, ...http });
      expect(await defaults()).toEqual(['60', '60']);
      expect(screen.getByText(t('up.conn.timeoutsHelpBoth'))).toBeInTheDocument();
    });

    it('while the routes have not loaded, or failed to: those of HTTP, as a route may use it', async () => {
      for (const failed of [false, true]) {
        const h = open({ ...stream, loaded: { routes: false }, failed: { routes: failed } });
        expect(await defaults()).toEqual(['60', '60']);
        expect(screen.getByText(t('up.conn.timeoutsHelp'))).toBeInTheDocument();
        h.unmount();
      }
    });

    it('routes alone, and nothing at all: as before', async () => {
      for (const use of [http, {}]) {
        const h = open(use);
        expect(await defaults()).toEqual(['60', '60']);
        expect(screen.getByText(t('up.conn.timeoutsHelp'))).toBeInTheDocument();
        h.unmount();
      }
    });
  });

  it('locked, an unset one reads as the default there', () => {
    renderUpstream({ ...NODES, timeout: { connect: 5 } }, { section: 'connection', subsystem: 'stream', locked: true });
    expect(screen.getAllByText(t('up.default', { value: 600 }))).toHaveLength(2);
  });
});

// APISIX fills in a node's port for the schemes scheme_to_port knows (apisix/upstream.lua 188–195), on the http path only
// (fill_node_info, 232). Live: a stream route to a node without one connects to port 0, or fails in the balancer with two nodes.
describe('Nodes without a port, where APISIX fills none in', () => {
  const port = (n: number) => screen.getByRole('spinbutton', { name: t('up.nodes.portN', { n }) });
  const warning = () => screen.queryByText(t('up.nodes.noPort'));
  const NO_PORT: Obj = { nodes: [{ host: '10.0.0.1', port: 9000, weight: 1 }, { host: '10.0.0.2', weight: 1 }] };

  it.each([
    ["a stream route's upstream", NO_PORT, 'stream'],
    ["a stream route's upstream, its nodes a map", { nodes: { '10.0.0.1:9000': 1, '10.0.0.2': 1 } }, 'stream'],
    ['scheme tcp', { ...NO_PORT, scheme: 'tcp' }, undefined],
    ['scheme tls', { ...NO_PORT, scheme: 'tls' }, undefined],
    ['scheme udp', { ...NO_PORT, scheme: 'udp' }, undefined],
    ['scheme kafka', { ...NO_PORT, scheme: 'kafka' }, undefined],
  ] as const)('%s: the help asks for one; the node without it is marked, with what happens to it, and nothing waits for it', async (_, up, subsystem) => {
    const h = renderUpstream(up, { section: 'nodes', subsystem });
    expect(screen.getByText(t('up.nodes.portNeeded'), { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(t('up.nodes.portByScheme'), { exact: false })).not.toBeInTheDocument();
    expect(port(1)).not.toHaveAccessibleDescription();
    expect(port(2)).toHaveAccessibleDescription(t('up.nodes.needsPort'));
    expect(port(2)).not.toHaveAttribute('aria-invalid');
    expect(warning()).toHaveClass('up-warn');
    expect(h.held()).toEqual([]);
    h.update({ locked: true });
    expect(warning()).toBeInTheDocument();
    h.update({ locked: false });
    await h.user.type(port(2), '9001');
    expect(port(2)).not.toHaveAccessibleDescription();
    expect(warning()).not.toBeInTheDocument();
  });

  it('a new node is marked once its host is left, not while it is typed: its port may come with it', async () => {
    const h = renderUpstream({ nodes: [] }, { section: 'nodes', subsystem: 'stream' });
    await h.user.type(screen.getByRole('textbox', { name: t('up.nodes.new') }), '10.0.0.1');
    expect(port(1)).not.toHaveAccessibleDescription();
    expect(warning()).not.toBeInTheDocument();
    await h.user.tab();
    expect(port(1)).toHaveFocus();
    expect(port(1)).toHaveAccessibleDescription(t('up.nodes.needsPort'));
    expect(warning()).toBeInTheDocument();
  });

  it.each([undefined, 'http', 'https', 'grpc', 'grpcs', 'ws', 'wss'])('scheme %s: the help says what an empty one means; no mark, no warning', (scheme) => {
    renderUpstream({ ...NO_PORT, scheme }, { section: 'nodes' });
    expect(screen.getByText(t('up.nodes.portByScheme'), { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(t('up.nodes.portNeeded'), { exact: false })).not.toBeInTheDocument();
    expect(port(2)).not.toHaveAccessibleDescription();
    expect(warning()).not.toBeInTheDocument();
  });
});

describe('a stored keepalive pool stays for the editing session (fix round 1, B2)', () => {
  const pool = (name: string) => screen.getByRole('spinbutton', { name: t(name) });

  it('input held in one field stays when another field of the group is cleared', async () => {
    const h = renderUpstream({ ...NODES, keepalive_pool: { size: 8 } }, { section: 'connection', subsystem: 'stream' });
    await h.user.type(pool('up.conn.poolIdle'), 'abc');
    expect(h.held()).toEqual([t('ui.pending.notNumber', { field: t('up.conn.poolIdle'), text: 'abc' })]);
    await h.user.clear(pool('up.conn.poolSize'));
    expect(h.value()).toEqual(NODES);
    expect(screen.getByRole('group', { name: t('up.conn.pool') })).toBeInTheDocument();
    expect(pool('up.conn.poolIdle')).toHaveValue('abc');
    expect(h.held()).toEqual([t('ui.pending.notNumber', { field: t('up.conn.poolIdle'), text: 'abc' })]);
  });

  it('the size can be backspaced and retyped', async () => {
    const h = renderUpstream({ ...NODES, keepalive_pool: { size: 8 } }, { section: 'connection', subsystem: 'stream' });
    await h.user.type(pool('up.conn.poolSize'), '{Backspace}16');
    expect(h.value()).toEqual({ ...NODES, keepalive_pool: { size: 16 } });
  });

  it('locked, it is there only while stored: gone once another client has removed it', () => {
    const at = (value: Obj) => (
      <LockProvider locked>
        <ConnectionSection value={value} onChange={() => undefined} issues={[]} ctx={ctxOf()} subsystem="stream" />
      </LockProvider>
    );
    const { rerender } = render(at({ ...NODES, keepalive_pool: { size: 8 } }));
    expect(screen.getByText(t('up.conn.pool'))).toBeInTheDocument();
    rerender(at(NODES));
    expect(screen.queryByText(t('up.conn.pool'))).not.toBeInTheDocument();
  });

  it('once the session ends with the pool removed, it is no longer offered', async () => {
    const h = renderUpstream({ ...NODES, keepalive_pool: { size: 8 } }, { section: 'connection', subsystem: 'stream' });
    await h.user.clear(pool('up.conn.poolSize'));
    h.update({ locked: true });
    h.update({ locked: false });
    expect(screen.queryByRole('group', { name: t('up.conn.pool') })).not.toBeInTheDocument();
  });
});

describe('Load balancing, stream', () => {
  it('hash on: vars and vars_combinations only; slow start is not offered', async () => {
    const h = renderUpstream({ ...NODES, type: 'chash', key: 'remote_addr' }, { section: 'balancing', subsystem: 'stream' });
    expect(await options(h.user, t('up.balance.hashOn'))).toEqual([t('up.default', { value: 'vars' }), 'vars', 'vars_combinations']);
    expect(screen.queryByRole('switch', { name: t('up.warm.title') })).not.toBeInTheDocument();
  });

  it('a stored hash_on header and slow start are shown with a note; slow start can be switched off', async () => {
    const warm = { slow_start_time_seconds: 10, min_weight_percent: 1 };
    const h = renderUpstream({ ...NODES, type: 'chash', hash_on: 'header', key: 'X-User', warm_up_conf: warm }, { section: 'balancing', subsystem: 'stream' });
    expect(notes()).toHaveLength(2);
    await h.user.click(screen.getByRole('switch', { name: t('up.warm.title') }));
    expect(h.value()).toEqual({ ...NODES, type: 'chash', hash_on: 'header', key: 'X-User' });
  });
});

describe('TLS, stream', () => {
  it('certificate verification and CA certificates are not offered; the client certificate is', () => {
    renderUpstream(NODES, { section: 'tls', subsystem: 'stream' });
    expect(screen.queryByRole('combobox', { name: t('up.tls.verify') })).not.toBeInTheDocument();
    expect(screen.queryByText(t('up.tls.ca'))).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: t('up.tls.mode') })).toBeInTheDocument();
  });

  it('a stored verify is shown with a note and can be set back to the default (removed)', async () => {
    const h = renderUpstream({ ...NODES, tls: { verify: true } }, { section: 'tls', subsystem: 'stream' });
    expect(notes()).toHaveLength(1);
    await h.user.click(screen.getByRole('combobox', { name: t('up.tls.verify') }));
    await h.user.click(await screen.findByRole('option', { name: t('up.tls.verifyDefault') }));
    expect(h.value()).toEqual(NODES);
  });
});
