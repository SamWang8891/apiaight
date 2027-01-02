// The balancing, health, connection and TLS sections, each rendered as its standalone tab renders it.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { ctxOf, itemOf } from '../test/ctx';
import { renderUpstream } from '../test/upstream';
import { upstreamIssues } from './validate';

/** The accessible name of a field marked required. */
const req = (label: string) => `${label} (${t('ui.required')})`;

async function choose(user: ReturnType<typeof renderUpstream>['user'], combobox: string, option: string | RegExp) {
  await user.click(screen.getByRole('combobox', { name: combobox }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('load balancing', () => {
  it('shows hash_on and key only for chash; switching away removes both', async () => {
    const h = renderUpstream({ type: 'roundrobin', nodes: [] }, { section: 'balancing' });
    expect(screen.queryByRole('combobox', { name: t('up.balance.hashOn') })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: req(t('up.balance.key')) })).not.toBeInTheDocument();

    await choose(h.user, t('up.balance.type'), t('up.balance.chash'));
    await choose(h.user, t('up.balance.hashOn'), 'header');
    await h.user.type(screen.getByRole('textbox', { name: req(t('up.balance.key')) }), 'X-User-Id');
    expect(h.value()).toEqual({ type: 'chash', hash_on: 'header', key: 'X-User-Id', nodes: [] });
    expect(screen.getByRole('textbox', { name: req(t('up.balance.key')) })).toHaveAccessibleDescription(t('up.balance.keyHelp.header'));

    await choose(h.user, t('up.balance.type'), t('up.balance.roundrobin'));
    expect(h.value()).toEqual({ type: 'roundrobin', nodes: [] });
    // What it removed comes back with it (UPSTREAM-12).
    await choose(h.user, t('up.balance.type'), t('up.balance.least_conn'));
    await choose(h.user, t('up.balance.type'), t('up.balance.chash'));
    expect(h.value()).toEqual({ type: 'chash', hash_on: 'header', key: 'X-User-Id', nodes: [] });
  });

  it('turns slow start on and off for round robin', async () => {
    const h = renderUpstream({ type: 'roundrobin' }, { section: 'balancing' });
    await h.user.click(screen.getByRole('switch', { name: t('up.warm.title') }));
    await h.user.type(screen.getByRole('spinbutton', { name: req(t('up.warm.slowStart')) }), '30');
    await h.user.type(screen.getByRole('spinbutton', { name: req(t('up.warm.minWeight')) }), '10');
    expect(h.value()).toEqual({ type: 'roundrobin', warm_up_conf: { slow_start_time_seconds: 30, min_weight_percent: 10 } });
    await h.user.click(screen.getByRole('switch', { name: t('up.warm.title') }));
    expect(h.value()).toEqual({ type: 'roundrobin' });
    await h.user.click(screen.getByRole('switch', { name: t('up.warm.title') }));
    expect(h.value()).toEqual({ type: 'roundrobin', warm_up_conf: { slow_start_time_seconds: 30, min_weight_percent: 10 } });
  });
});

describe('health checks', () => {
  /** What a check switched on is stored with: APISIX runs a part only where it is there (checkParts.ts). */
  const BOTH = { healthy: {}, unhealthy: {} };

  // Task 16b item 45: what an active probe's type hides is not kept behind it (schema_def.lua 150-234: none is required,
  // each has a default). Fix round 1, F5: the passive block keeps its HTTP values, which APISIX reads on HTTP routes whatever the type.
  it('switching the active probe to tcp removes what only http(s) reads; to http, the https certificate check; passive keeps its values', async () => {
    const h = renderUpstream(
      {
        checks: {
          active: {
            type: 'https', http_path: '/h', http_method: 'POST', http_req_body: 'x', req_headers: ['A: b'], https_verify_certificate: false, host: 'h.test',
            healthy: { interval: 2, http_statuses: [200] }, unhealthy: { http_failures: 3, tcp_failures: 2, http_statuses: [500] },
          },
          passive: { healthy: { http_statuses: [200], successes: 3 }, unhealthy: { http_failures: 2, timeouts: 4, http_statuses: [503] } },
        },
      },
      { section: 'health' },
    );
    const types = () => screen.getAllByRole('combobox', { name: new RegExp(`^${t('up.hc.type')}`) });
    await h.user.click(types()[0] as HTMLElement);
    await h.user.click(await screen.findByRole('option', { name: 'http' }));
    expect((h.value().checks as Obj).active).toEqual({
      type: 'http', http_path: '/h', http_method: 'POST', http_req_body: 'x', req_headers: ['A: b'], host: 'h.test',
      healthy: { interval: 2, http_statuses: [200] }, unhealthy: { http_failures: 3, tcp_failures: 2, http_statuses: [500] },
    });
    await h.user.click(types()[0] as HTMLElement);
    await h.user.click(await screen.findByRole('option', { name: 'tcp' }));
    expect((h.value().checks as Obj).active).toEqual({ type: 'tcp', host: 'h.test', healthy: { interval: 2 }, unhealthy: { tcp_failures: 2 } });
    await h.user.click(types()[1] as HTMLElement);
    await h.user.click(await screen.findByRole('option', { name: 'tcp' }));
    expect((h.value().checks as Obj).passive).toEqual({
      type: 'tcp',
      healthy: { http_statuses: [200], successes: 3 },
      unhealthy: { http_failures: 2, timeouts: 4, http_statuses: [503] },
    });
    // The open sections show them, with the line that says they still count.
    const passive = screen.getByRole('group', { name: t('up.hc.passive') });
    expect(within(passive).getByText(t('up.hc.passiveTcpHttp'))).toBeInTheDocument();
  });

  it('turning active checks off removes checks.active, and checks once empty', async () => {
    const h = renderUpstream({ checks: { active: { http_path: '/health' } } }, { section: 'health' });
    expect(screen.getByRole('textbox', { name: t('up.hc.path') })).toHaveValue('/health');
    await h.user.click(screen.getByRole('switch', { name: t('up.hc.active') }));
    expect(h.value()).toEqual({});
  });

  it('offers passive checks only with active ones; turning active off removes checks entirely', async () => {
    const h = renderUpstream({ x_future: 1 }, { section: 'health' });
    expect(screen.getByRole('switch', { name: t('up.hc.passive') })).toBeDisabled();

    await h.user.click(screen.getByRole('switch', { name: t('up.hc.active') }));
    expect(h.value()).toEqual({ x_future: 1, checks: { active: BOTH } });
    await h.user.click(screen.getByRole('switch', { name: t('up.hc.passive') }));
    expect(h.value()).toEqual({ x_future: 1, checks: { active: BOTH, passive: BOTH } });

    const passive = screen.getByRole('group', { name: t('up.hc.passive') });
    // "Count as unhealthy" is a closed section at first: opened as a user would.
    await h.user.click(within(passive).getByRole('button', { name: t('up.hc.passiveUnhealthy') }));
    await h.user.type(within(passive).getByRole('spinbutton', { name: t('up.hc.httpFailures') }), '3');
    expect(h.value().checks).toEqual({ active: BOTH, passive: { healthy: {}, unhealthy: { http_failures: 3 } } });

    await h.user.click(screen.getByRole('switch', { name: t('up.hc.active') }));
    expect(h.value()).toEqual({ x_future: 1 });
  });

  // UPSTREAM-12: a switch turned off and on again gives back what it removed, and what runs when it is on is run.
  it('a probe type chosen by mistake costs nothing: back at the type that reads them, its values are back', async () => {
    const shared = { http_method: 'POST', req_headers: ['A: b'], host: 'h.test', healthy: { http_statuses: [200] }, unhealthy: { http_failures: 3, tcp_failures: 2 } };
    const active = { ...shared, type: 'https', http_path: '/h', https_verify_certificate: false };
    const h = renderUpstream({ checks: { active } }, { section: 'health' });
    const now = () => (h.value().checks as Obj).active;
    const type = (next: string) => choose(h.user, t('up.hc.type'), next);
    await type('tcp');
    expect(now()).toEqual({ type: 'tcp', host: 'h.test', healthy: {}, unhealthy: { tcp_failures: 2 } });
    await type('http');
    expect(now()).toEqual({ ...shared, type: 'http', http_path: '/h' });
    await type('https');
    expect(now()).toEqual(active);
    // Cleared by hand, a value is not brought back by a later round.
    await h.user.clear(screen.getByRole('textbox', { name: t('up.hc.path') }));
    await type('tcp');
    await type('https');
    expect(now()).toEqual({ ...shared, type: 'https', https_verify_certificate: false });
  });

  it('active checks turned off and on again come back, the passive ones with them; passive ones alone too', async () => {
    const checks = { active: { http_path: '/h', healthy: { interval: 9 }, unhealthy: {} }, passive: { healthy: {}, unhealthy: { http_failures: 3 } } };
    const h = renderUpstream({ x_future: 1, checks }, { section: 'health' });
    const toggle = (name: string) => h.user.click(screen.getByRole('switch', { name: t(name) }));
    await toggle('up.hc.active');
    expect(h.value()).toEqual({ x_future: 1 });
    await toggle('up.hc.active');
    expect(h.value()).toEqual({ x_future: 1, checks });
    await toggle('up.hc.passive');
    expect(h.value()).toEqual({ x_future: 1, checks: { active: checks.active } });
    await toggle('up.hc.active');
    await toggle('up.hc.active');
    expect(h.value()).toEqual({ x_future: 1, checks: { active: checks.active } });
    await toggle('up.hc.passive');
    expect(h.value()).toEqual({ x_future: 1, checks });
  });

  it('a check stored without its parts gets them when it is turned on again', async () => {
    const h = renderUpstream({ checks: { active: { http_path: '/h' } } }, { section: 'health' });
    await h.user.click(screen.getByRole('switch', { name: t('up.hc.active') }));
    await h.user.click(screen.getByRole('switch', { name: t('up.hc.active') }));
    expect(h.value()).toEqual({ checks: { active: { http_path: '/h', ...BOTH } } });
  });

  it('clearing a probe field keeps active checks on', async () => {
    const h = renderUpstream({ checks: { active: { http_path: '/h' } } }, { section: 'health' });
    await h.user.clear(screen.getByRole('textbox', { name: t('up.hc.path') }));
    expect(h.value()).toEqual({ checks: { active: {} } });
  });

  it('edits status lists as numbers', async () => {
    const h = renderUpstream({ checks: { active: {} } }, { section: 'health' });
    await h.user.click(screen.getByRole('button', { name: t('up.hc.healthy') }));
    const healthy = screen.getByRole('region', { name: t('up.hc.healthy') });
    await h.user.type(within(healthy).getByRole('textbox', { name: t('up.hc.statuses') }), '200,204,');
    expect(h.value().checks).toEqual({ active: { healthy: { http_statuses: [200, 204] } } });
  });

  // A probe's Host is the upstream host of pass_host "rewrite", else the name its node is given by, and only then
  // checks.active.host (compute_targets, apisix/healthcheck_manager.lua 52–86). Counted live at the nodes (UPSTREAM-11).
  describe("the probe's Host header", () => {
    const at = (...hosts: string[]) => hosts.map((host) => ({ host, port: 80, weight: 1 }));
    const checks = (active: Obj) => ({ checks: { active: { ...active, ...BOTH } } });
    const field = () => screen.getByRole('textbox', { name: t('up.hc.host') });
    const note = (reason: string) => screen.queryByText(t(`up.hc.hostUnused.${reason}`, { host: 'sent.test' }));
    const notes = () => ['tcp', 'rewrite', 'names'].filter((reason) => note(reason));
    const REWRITE = { pass_host: 'rewrite', upstream_host: 'sent.test' };

    it.each([
      ['a node given as an IP address', { nodes: at('10.0.0.1') }, undefined],
      ['one given as an IPv6 address', { nodes: at('[fe80::1]') }, undefined],
      ['one given as an address, one by name', { nodes: at('10.0.0.1', 'web.test') }, undefined],
      ['service discovery, whose nodes may be either', { discovery_type: 'dns', service_name: 'web' }, undefined],
      ['pass host "rewrite" still without its host', { nodes: at('10.0.0.1'), pass_host: 'rewrite' }, undefined],
      ['an upstream host stored, pass host "node"', { nodes: at('10.0.0.1'), ...REWRITE, pass_host: 'node' }, undefined],
      ['nodes given by name only', { nodes: { 'web.test:80': 1, 'web2.test:80': 1 } }, 'names'],
      ['pass host "rewrite"', { nodes: at('10.0.0.1'), ...REWRITE }, 'rewrite'],
      ['a tcp probe', { nodes: at('10.0.0.1'), ...checks({ type: 'tcp', host: 'probe.test' }) }, 'tcp'],
    ] as [string, Obj, string | undefined][])('%s: the value is kept, and a note says when it does nothing', async (_, up, reason) => {
      const value = { ...checks({ host: 'probe.test' }), ...up };
      const h = renderUpstream(value, { section: 'health' });
      expect(field()).toHaveValue('probe.test');
      expect(notes()).toEqual(reason ? [reason] : []);
      h.update({ locked: true });
      expect(notes()).toEqual(reason ? [reason] : []);
      // Closed, the section's summary says it too.
      const probe = screen.getByRole('button', { name: t('up.hc.probe') });
      await h.user.click(probe);
      expect(probe.textContent).toContain(t(reason ? 'up.hc.sum.hostUnused' : 'up.hc.sum.host', { host: 'probe.test' }));
      expect(h.changes).not.toHaveBeenCalled();
    });

    it('left empty: no note, and what is sent instead', () => {
      const h = renderUpstream({ nodes: at('web.test'), ...checks({}) }, { section: 'health' });
      expect(notes()).toEqual([]);
      expect(field()).toHaveAttribute('placeholder', t('up.hc.hostDefault'));
      expect(field()).toHaveAccessibleDescription(t('up.hc.hostHelp'));
      h.unmount();
      const r = renderUpstream({ nodes: at('web.test'), ...REWRITE, ...checks({}) }, { section: 'health' });
      expect(notes()).toEqual([]);
      expect(field()).toHaveAttribute('placeholder', 'sent.test');
      r.update({ locked: true });
      expect(screen.getByText(t('up.default', { value: 'sent.test' }))).toBeInTheDocument();
    });
  });

  // APISIX fills in an interval, and counts a response, only in a part that is stored: no edit takes one out.
  describe('the healthy and unhealthy parts', () => {
    const open = async (h: ReturnType<typeof renderUpstream>, block: string, part: string) => {
      const group = screen.getByRole('group', { name: t(block) });
      await h.user.click(within(group).getByRole('button', { name: t(part) }));
      return within(within(group).getByRole('region', { name: t(part) }));
    };

    it('stay when their last value is cleared', async () => {
      const h = renderUpstream(
        { checks: { active: { healthy: { interval: 1 }, unhealthy: { http_statuses: [500] } }, passive: { healthy: { successes: 2 }, unhealthy: { http_failures: 3 } } } },
        { section: 'health' },
      );
      await h.user.clear((await open(h, 'up.hc.active', 'up.hc.healthy')).getByRole('spinbutton', { name: t('up.hc.interval') }));
      await h.user.click((await open(h, 'up.hc.active', 'up.hc.unhealthy')).getByRole('button', { name: t('ui.tags.remove', { tag: '500' }) }));
      await h.user.clear((await open(h, 'up.hc.passive', 'up.hc.passiveHealthy')).getByRole('spinbutton', { name: t('up.hc.successes') }));
      await h.user.clear((await open(h, 'up.hc.passive', 'up.hc.passiveUnhealthy')).getByRole('spinbutton', { name: t('up.hc.httpFailures') }));
      expect(h.value()).toEqual({ checks: { active: BOTH, passive: BOTH } });
    });

    it('stay when a tcp probe no longer reads the only value in them', async () => {
      const h = renderUpstream({ checks: { active: { healthy: { http_statuses: [200] }, unhealthy: { http_failures: 3 } } } }, { section: 'health' });
      await choose(h.user, t('up.hc.type'), 'tcp');
      expect(h.value()).toEqual({ checks: { active: { type: 'tcp', ...BOTH } } });
    });

    it('a part stored as [] takes a value', async () => {
      const h = renderUpstream({ checks: { active: { healthy: [], unhealthy: [] } } }, { section: 'health' });
      await h.user.type((await open(h, 'up.hc.active', 'up.hc.healthy')).getByRole('spinbutton', { name: t('up.hc.interval') }), '7');
      expect(h.value()).toEqual({ checks: { active: { healthy: { interval: 7 }, unhealthy: [] } } });
      expect(screen.queryByText(t('up.hc.warn.active.both'))).not.toBeInTheDocument();
    });

    it('active checks stored without them: said on the tab, locked too; another edit adds nothing, the button adds both', async () => {
      const h = renderUpstream({ checks: { active: { http_path: '/h' } } }, { section: 'health', locked: true });
      const active = () => within(screen.getByRole('group', { name: t('up.hc.active') }));
      expect(active().getByText(t('up.hc.warn.active.both'))).toBeInTheDocument();
      expect(active().queryByRole('button', { name: t('up.hc.turnOn.active') })).not.toBeInTheDocument();
      expect(active().getByRole('button', { name: t('up.hc.healthy') })).toHaveAccessibleDescription('off: healthy nodes are not probed');
      expect(active().getByRole('button', { name: t('up.hc.unhealthy') })).toHaveAccessibleDescription('off: nodes that are down are not probed');
      // The interval has no default without its part.
      const healthy = await open(h, 'up.hc.active', 'up.hc.healthy');
      expect(healthy.getByText(t('up.hc.off.interval'))).toBeInTheDocument();
      expect(healthy.queryByText(t('up.default', { value: 1 }))).not.toBeInTheDocument();

      h.update({ locked: false });
      expect(within(screen.getByRole('region', { name: t('up.hc.healthy') })).getByRole('spinbutton', { name: t('up.hc.interval') })).toHaveAttribute('placeholder', t('up.hc.off.interval'));
      await h.user.type(screen.getByRole('textbox', { name: t('up.hc.path') }), 'z');
      expect(h.value()).toEqual({ checks: { active: { http_path: '/hz' } } });
      expect(active().getByText(t('up.hc.warn.active.both'))).toBeInTheDocument();

      await h.user.click(active().getByRole('button', { name: t('up.hc.turnOn.active') }));
      expect(h.value()).toEqual({ checks: { active: { http_path: '/hz', ...BOTH } } });
      expect(active().queryByText(t('up.hc.warn.active.both'))).not.toBeInTheDocument();
      expect(within(screen.getByRole('region', { name: t('up.hc.healthy') })).getByRole('spinbutton', { name: t('up.hc.interval') })).toHaveAttribute('placeholder', '1');
      // The button is gone: focus is on the switch it stood under, not lost.
      expect(screen.getByRole('switch', { name: t('up.hc.active') })).toHaveFocus();
    });

    it('active checks with one of them: says which nodes are not probed, and the button adds the other one', async () => {
      const h = renderUpstream({ checks: { active: { healthy: { interval: 5 } } } }, { section: 'health' });
      expect(screen.getByText(t('up.hc.warn.active.unhealthy'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('up.hc.healthy') })).toHaveAccessibleDescription('every 5 s');
      await h.user.click(screen.getByRole('button', { name: t('up.hc.turnOn.active') }));
      expect(h.value()).toEqual({ checks: { active: { healthy: { interval: 5 }, unhealthy: {} } } });
      expect(screen.queryByText(t('up.hc.warn.active.unhealthy'))).not.toBeInTheDocument();
      cleanup();
      renderUpstream({ checks: { active: { unhealthy: { http_failures: 3 } } } }, { section: 'health' });
      expect(screen.getByText(t('up.hc.warn.active.healthy'))).toBeInTheDocument();
    });

    // APISIX stores them and throws when it creates the checker (resty/healthcheck.lua fill_in_settings: 0 to 2^31 - 1).
    it.each<[name: string, active: Obj, fields: string[]]>([
      ['a concurrency below 0', { concurrency: -1, ...BOTH }, ['up.hc.concurrency']],
      ['a timeout below 0', { timeout: -0.5, ...BOTH }, ['up.hc.timeout']],
      ['an interval above 2147483647, and a timeout', { timeout: -1, healthy: {}, unhealthy: { interval: 2147483648 } }, ['up.hc.timeout', 'up.hc.interval']],
    ])('%s: the checks never start, said on the tab, locked too, with the fields; it blocks nothing', (_, active, fields) => {
      const h = renderUpstream({ checks: { active } }, { section: 'health', locked: true });
      const warning = t('up.hc.warn.active.range', { fields: fields.map((f) => t(f)).join(', ') });
      expect(screen.getByText(warning)).toBeInTheDocument();
      h.update({ locked: false });
      expect(screen.getByText(warning)).toBeInTheDocument();
      expect(upstreamIssues({ nodes: [], ...h.value() })).toEqual([]);
      expect(h.held()).toEqual([]);
    });

    it('a concurrency or an interval out of range is said at its field; 0 is not', async () => {
      const h = renderUpstream({ checks: { active: { timeout: 0, concurrency: 0, healthy: {}, unhealthy: { interval: 2147483648 } } } }, { section: 'health' });
      expect(screen.queryByText(t('up.hc.warn.active.range', { fields: t('up.hc.interval') }))).toBeInTheDocument();
      const concurrency = screen.getByRole('spinbutton', { name: t('up.hc.concurrency') });
      expect(concurrency).not.toHaveAttribute('aria-invalid');
      await h.user.clear(concurrency);
      await h.user.type(concurrency, '-1');
      expect(concurrency).toHaveAccessibleDescription(t('ui.number.min', { min: 0 }));
      const unhealthy = await open(h, 'up.hc.active', 'up.hc.unhealthy');
      expect(unhealthy.getByRole('spinbutton', { name: t('up.hc.interval') })).toHaveAccessibleDescription(t('ui.number.max', { max: 2147483647 }));
    });

    it('passive checks without them: the statuses count as none, and the button adds what is missing', async () => {
      const h = renderUpstream({ checks: { active: BOTH, passive: { unhealthy: { http_failures: 3 } } } }, { section: 'health' });
      const passive = () => within(screen.getByRole('group', { name: t('up.hc.passive') }));
      expect(screen.queryByRole('button', { name: t('up.hc.turnOn.active') })).not.toBeInTheDocument();
      expect(passive().getByText(t('up.hc.warn.passive.healthy'))).toBeInTheDocument();
      expect(passive().getByRole('button', { name: t('up.hc.passiveHealthy') })).toHaveAccessibleDescription('off: good responses are not counted');
      const healthy = await open(h, 'up.hc.passive', 'up.hc.passiveHealthy');
      expect(healthy.getByRole('textbox', { name: t('up.hc.statuses') })).toHaveAccessibleDescription(t('up.hc.off.statuses'));
      await h.user.click(passive().getByRole('button', { name: t('up.hc.turnOn.passive') }));
      expect(h.value()).toEqual({ checks: { active: BOTH, passive: { unhealthy: { http_failures: 3 }, healthy: {} } } });
      expect(healthy.getByRole('textbox', { name: t('up.hc.statuses') })).toHaveAccessibleDescription(t('up.hc.statusesDefault', { value: '200–208, 226, 300–308' }));
      expect(screen.getByRole('switch', { name: t('up.hc.passive') })).toHaveFocus();
    });

    // apisix/init.lua 1496–1503: on a stream route the passive check counts failed connections, whatever is stored in it.
    it("a stream route's passive checks are not said to lack anything; its active ones are", () => {
      renderUpstream({ checks: { active: {}, passive: {} } }, { section: 'health', subsystem: 'stream' });
      expect(screen.getByText(t('up.hc.warn.active.both'))).toBeInTheDocument();
      expect(screen.queryByText(t('up.hc.warn.passive.both'))).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('up.hc.passiveHealthy') })).toHaveAccessibleDescription(t('up.hc.sum.defaults'));
      cleanup();
      // Nor are those of an upstream object with an L4 scheme, which only stream routes can use.
      renderUpstream({ scheme: 'tcp', checks: { active: BOTH, passive: {} } }, { section: 'health' });
      expect(screen.queryByText(t('up.hc.warn.passive.both'))).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: t('up.hc.passiveHealthy') })).toHaveAccessibleDescription(t('up.hc.sum.defaults'));
    });
  });

  // Fix round 1, R1: the groups are collapsible sections with a one-line summary.
  describe('collapsible sections', () => {
    const toggle = (name: string) => screen.getByRole('button', { name });
    const CHECKS = {
      active: { type: 'http', http_path: '/healthz', timeout: 2, healthy: { interval: 2, successes: 2 }, unhealthy: { interval: 1, http_failures: 3, timeouts: 3 } },
      passive: { healthy: { successes: 4 }, unhealthy: { http_statuses: [500, 503] } },
    };

    it('the probe opens, the "Mark … after" and passive sections start closed with what is set in one line', () => {
      renderUpstream({ checks: CHECKS }, { section: 'health' });
      expect(toggle(t('up.hc.probe'))).toHaveAttribute('aria-expanded', 'true');
      for (const name of ['up.hc.healthy', 'up.hc.unhealthy', 'up.hc.passiveHealthy', 'up.hc.passiveUnhealthy']) {
        expect(toggle(t(name)), name).toHaveAttribute('aria-expanded', 'false');
      }
      expect(toggle(t('up.hc.healthy'))).toHaveAccessibleDescription('every 2 s · 2 successes');
      expect(toggle(t('up.hc.unhealthy'))).toHaveAccessibleDescription('every 1 s · 3 HTTP failures · 3 timeouts');
      expect(toggle(t('up.hc.passiveHealthy'))).toHaveAccessibleDescription('4 successes');
      expect(toggle(t('up.hc.passiveUnhealthy'))).toHaveAccessibleDescription('statuses 500, 503');
      expect(screen.queryByRole('spinbutton', { name: t('up.hc.successes') })).not.toBeInTheDocument();
    });

    it('a section that sets nothing says "defaults"; the locked view shows the same sections and summaries', async () => {
      const h = renderUpstream({ checks: { active: { http_path: '/h', ...BOTH } } }, { section: 'health', locked: true });
      // Both parts stored, if only as {} (typed into the JSON tab, say): nothing is missing.
      expect(h.container.querySelector('.up-warn')).toBeNull();
      expect(toggle(t('up.hc.healthy'))).toHaveAccessibleDescription(t('up.hc.sum.defaults'));
      expect(toggle(t('up.hc.unhealthy'))).toHaveAccessibleDescription(t('up.hc.sum.defaults'));
      await h.user.click(toggle(t('up.hc.probe')));
      expect(toggle(t('up.hc.probe'))).toHaveAccessibleDescription('/h');
    });

    it('a problem inside a closed section opens it and counts beside its title', () => {
      const h = renderUpstream({ checks: { active: {} } }, { section: 'health' });
      expect(toggle(t('up.hc.unhealthy'))).toHaveAttribute('aria-expanded', 'false');
      h.update({ issues: [{ path: 'checks.active.unhealthy.timeouts', message: 'too many' }] });
      expect(toggle(t('up.hc.unhealthy'))).toHaveAttribute('aria-expanded', 'true');
      expect(within(toggle(t('up.hc.unhealthy'))).getByText(t('ui.tabs.errors', { count: 1 }))).toBeInTheDocument();
      expect(toggle(t('up.hc.healthy'))).toHaveAttribute('aria-expanded', 'false');
    });

    it('a section whose field holds unfinished input does not close', async () => {
      const h = renderUpstream({ checks: { active: {} } }, { section: 'health' });
      await h.user.click(toggle(t('up.hc.healthy')));
      await h.user.type(screen.getByRole('spinbutton', { name: t('up.hc.interval') }), '1x');
      await h.user.click(toggle(t('up.hc.healthy')));
      expect(toggle(t('up.hc.healthy'))).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('spinbutton', { name: t('up.hc.interval') })).toHaveValue('1x');
    });
  });
});

describe('connection', () => {
  it('changing one timeout writes all three; clearing all three removes timeout', async () => {
    const h = renderUpstream({ x_future: 1 }, { section: 'connection' });
    const connect = screen.getByRole('spinbutton', { name: t('up.conn.connect') });
    await h.user.type(connect, '5');
    expect(h.value()).toEqual({ x_future: 1, timeout: { connect: 5, send: 60, read: 60 } });

    await h.user.clear(connect);
    await h.user.clear(screen.getByRole('spinbutton', { name: t('up.conn.send') }));
    expect(h.value().timeout).toEqual({ read: 60 });
    await h.user.clear(screen.getByRole('spinbutton', { name: t('up.conn.read') }));
    expect(h.value()).toEqual({ x_future: 1 });
  });

  it('shows upstream_host only for pass_host rewrite, and removes it when switching away', async () => {
    const h = renderUpstream({ pass_host: 'rewrite', upstream_host: 'api.example.com' }, { section: 'connection' });
    expect(screen.getByRole('textbox', { name: req(t('up.conn.upstreamHost')) })).toHaveValue('api.example.com');
    await choose(h.user, t('up.conn.passHost'), /^node/);
    expect(h.value()).toEqual({ pass_host: 'node' });
    expect(screen.queryByRole('textbox', { name: req(t('up.conn.upstreamHost')) })).not.toBeInTheDocument();
    // Back at "rewrite", so is its host (UPSTREAM-12).
    await choose(h.user, t('up.conn.passHost'), /^rewrite/);
    expect(h.value()).toEqual({ pass_host: 'rewrite', upstream_host: 'api.example.com' });
  });

  it('writes the keepalive pool and retries', async () => {
    const h = renderUpstream({}, { section: 'connection' });
    await h.user.type(screen.getByRole('spinbutton', { name: t('up.conn.poolSize') }), '64');
    await h.user.type(screen.getByRole('spinbutton', { name: t('up.conn.retries') }), '2');
    await choose(h.user, t('up.conn.scheme'), 'https');
    expect(h.value()).toEqual({ keepalive_pool: { size: 64 }, retries: 2, scheme: 'https' });
  });
});

describe('TLS', () => {
  const ctx = ctxOf({
    ssls: [
      itemOf('c1', { type: 'client', cert: 'x', name: 'mtls-client' }),
      itemOf('s1', { type: 'server', cert: 'x', snis: ['a.example'] }),
      itemOf('s2', { cert: 'x', sni: 'b.example' }),
    ],
  });

  it('choosing an SSL object writes client_cert_id and removes the inline pair; only client certificates are offered', async () => {
    const h = renderUpstream({ tls: { client_cert: 'CERT', client_key: 'KEY', verify: true } }, { section: 'tls', ctx });
    expect(screen.getByRole('radio', { name: t('up.tls.mode.inline') })).toBeChecked();
    await h.user.click(screen.getByRole('radio', { name: t('up.tls.mode.ssl') }));
    expect(h.value()).toEqual({ tls: { verify: true } });

    await h.user.click(screen.getByRole('combobox', { name: t('up.tls.ssl') }));
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['mtls-clientc1']);
    await h.user.click(options[0] as HTMLElement);
    expect(h.value()).toEqual({ tls: { verify: true, client_cert_id: 'c1' } });
  });

  it('writes an inline pair and masks a stored key', async () => {
    const h = renderUpstream({ tls: { client_cert: 'CERT', client_key: 'ENCRYPTED' } }, { section: 'tls' });
    expect(screen.queryByText('ENCRYPTED')).not.toBeInTheDocument();
    expect(screen.getByText(t('up.tls.keyStored'))).toBeInTheDocument();
    await h.user.click(screen.getByRole('button', { name: t('up.tls.replaceKey') }));
    await h.user.type(screen.getByRole('textbox', { name: t('up.tls.key') }), 'NEW');
    expect(h.value()).toEqual({ tls: { client_cert: 'CERT', client_key: 'NEW' } });
  });

  it('sets verify, and None removes the client certificate', async () => {
    const h = renderUpstream({ tls: { client_cert_id: 'c1' } }, { section: 'tls', ctx });
    await choose(h.user, t('up.tls.verify'), t('up.tls.verifyOn'));
    expect(h.value()).toEqual({ tls: { client_cert_id: 'c1', verify: true } });
    await h.user.click(screen.getByRole('radio', { name: t('up.tls.mode.none') }));
    expect(h.value()).toEqual({ tls: { verify: true } });
    await choose(h.user, t('up.tls.verify'), t('up.tls.verifyDefault'));
    await waitFor(() => expect(h.value()).toEqual({}));
  });

  // UPSTREAM-16: counted live, with a node whose certificate none of them signed: unset, every request passes; `true`, none does.
  it.each([
    [undefined, 'default'],
    [false, 'off'],
    [true, undefined],
  ])('CA certificates while verify is %s: whether they have an effect is said, editing and locked', (verify, why) => {
    const notes = () => ['default', 'off'].filter((reason) => screen.queryByText(t(`up.tls.caUnused.${reason}`)));
    const h = renderUpstream({ tls: { ca_certs: ['CA'], ...(verify === undefined ? {} : { verify }) } }, { section: 'tls' });
    expect(notes()).toEqual(why ? [why] : []);
    h.update({ locked: true });
    expect(notes()).toEqual(why ? [why] : []);
    h.unmount();
    renderUpstream({ tls: { client_cert_id: 'c1', ...(verify === undefined ? {} : { verify }) } }, { section: 'tls', ctx });
    expect(notes()).toEqual([]);
  });

  it('a certificate without a key, cleared to enter another: its box stays', async () => {
    const h = renderUpstream({ tls: { client_cert: 'CERT' } }, { section: 'tls' });
    const box = () => screen.getByRole('textbox', { name: t('up.tls.cert') });
    await h.user.clear(box());
    expect(h.value()).toEqual({});
    expect(box()).toHaveFocus();
    await h.user.keyboard('NEW');
    expect(h.value()).toEqual({ tls: { client_cert: 'NEW' } });
  });

  it('None removes both sources where the draft holds both', async () => {
    const h = renderUpstream({ tls: { client_cert_id: 'c1', client_cert: 'CERT', client_key: 'KEY' } }, { section: 'tls', ctx });
    await h.user.click(screen.getByRole('radio', { name: t('up.tls.mode.none') }));
    expect(h.value()).toEqual({});
  });

  it('each source of the client certificate comes back as it was when it is chosen again', async () => {
    const stored = { tls: { client_cert: 'CERT', client_key: 'ENCRYPTED', verify: true } };
    const h = renderUpstream(stored, { section: 'tls', ctx });
    const source = (mode: string) => h.user.click(screen.getByRole('radio', { name: t(`up.tls.mode.${mode}`) }));
    await source('ssl');
    await h.user.click(screen.getByRole('combobox', { name: t('up.tls.ssl') }));
    await h.user.click(await screen.findByRole('option', { name: /mtls-client/ }));
    await source('none');
    expect(h.value()).toEqual({ tls: { verify: true } });
    await source('inline');
    expect(h.value()).toEqual(stored);
    expect(screen.getByText(t('up.tls.keyStored'))).toBeInTheDocument();
    await source('ssl');
    expect(h.value()).toEqual({ tls: { verify: true, client_cert_id: 'c1' } });
  });

  it('the SSL object picker says loading, not "not found", until the SSL list has loaded', () => {
    renderUpstream({ tls: { client_cert_id: 'c1' } }, { section: 'tls', ctx: ctxOf({ loaded: { ssls: false } }) });
    const picker = screen.getByRole('combobox', { name: t('up.tls.ssl') });
    expect(picker).toHaveTextContent('c1');
    expect(picker).toHaveAccessibleDescription(t('picker.loading'));
  });
});
