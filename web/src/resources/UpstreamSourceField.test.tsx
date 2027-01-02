// The shared "Proxy to" control as the service editor uses it (no service of its own) and as the
// stream route editor words it. Its route behaviour is covered by routes/tabs.test.tsx, through the
// route editor's Upstream tab, which is a thin user of it.
import { cleanup, screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { ctxOf, itemOf } from '../test/ctx';
import { editableControls } from '../test/schemaForm';
import { renderTab, type TabOptions } from '../test/tab';
import { ViewMemory } from '../ui';
import { upstreamIssues } from '../upstream/validate';
import { isObj } from '../api/sanitize';
import type { TabProps } from './registry';
import { UpstreamSourceField } from './UpstreamSourceField';

beforeAll(async () => {
  await import('../upstream/UpstreamForm');
});

const CTX = ctxOf({
  upstreams: [itemOf('u1', { name: 'web-pool', nodes: [{ host: '10.0.0.11', port: 8080, weight: 1 }] })],
  services: [itemOf('s1', { name: 'web', upstream_id: 'u1' })],
});

const inlineIssues = (draft: Obj) => (isObj(draft.upstream) ? upstreamIssues(draft.upstream, 'upstream') : []);

function ServiceSource(p: TabProps) {
  return <UpstreamSourceField draft={p.draft} setDraft={p.setDraft} ctx={p.ctx} issues={p.issues} isNew={p.isNew} kind={p.kind} allowService={false} />;
}
function StreamSource(p: TabProps) {
  return <UpstreamSourceField draft={p.draft} setDraft={p.setDraft} ctx={p.ctx} issues={p.issues} isNew={p.isNew} kind={p.kind} allowService />;
}

const service = (draft: Obj, opts: TabOptions = {}) => renderTab('services', ServiceSource, draft, inlineIssues, { ctx: CTX, ...opts });
const radio = (key: string) => screen.getByRole('radio', { name: t(`rt.up.source.${key}`) });

describe('allowService={false} (a service)', () => {
  it('offers Existing and Inline only, and no service picker', () => {
    service({ name: 'svc', upstream_id: 'u1' });
    const group = screen.getByRole('radiogroup', { name: t('rt.up.source') });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual([t('rt.up.source.existing'), t('rt.up.source.inline')]);
    expect(screen.queryByRole('combobox', { name: t('rt.up.service') })).not.toBeInTheDocument();
    expect(radio('existing')).toBeChecked();
  });

  it('switching never writes service_id: Existing → Inline → Existing, then a pick', async () => {
    const h = service({ name: 'svc', upstream_id: 'u1' });
    await h.user.click(radio('inline'));
    expect(h.value()).toEqual({ name: 'svc' });
    await h.user.click(radio('existing'));
    await h.user.click(screen.getByRole('combobox', { name: t('rt.up.upstream') }));
    await h.user.click(await screen.findByRole('option', { name: /web-pool/ }));
    expect(h.value()).toEqual({ name: 'svc', upstream_id: 'u1' });
    for (const [draft] of h.changes.mock.calls) expect(draft).not.toHaveProperty('service_id');
  });

  it('a service_id in the draft (only possible through the JSON) is no source and is left alone', async () => {
    const h = service({ name: 'svc', service_id: 's1', upstream: { nodes: [{ host: 'h', port: 1, weight: 1 }] } });
    expect(radio('inline')).toBeChecked();
    await h.user.click(radio('existing'));
    await h.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('rt.up.discard.confirm') }));
    expect(h.value()).toEqual({ name: 'svc', service_id: 's1' });
  });

  it('a new service starts on Inline with the node table; nothing is written until a node is typed', async () => {
    const h = service({}, { isNew: true });
    expect(radio('inline')).toBeChecked();
    expect(await screen.findByRole('textbox', { name: t('up.nodes.new') })).toBeInTheDocument();
    expect(h.changes).not.toHaveBeenCalled();
  });

  // UPSTREAM-17: while it reads 10.0.0.1, both nodes are at one address.
  it('"Resolves to" follows a host retyped past another node\'s address, leaving nothing of it behind', async () => {
    const at = (host: string) => ({ host, port: 80, weight: 1 });
    const h = service({ name: 'svc', upstream: { nodes: [at('10.0.0.5'), at('10.0.0.1')] } });
    const host = await screen.findByRole('textbox', { name: t('up.nodes.hostN', { n: 1 }) });
    await h.user.clear(host);
    await h.user.type(host, '10.0.0.12');
    const chips = within(screen.getByRole('group', { name: t('rt.up.resolves') })).getAllByText(/^10\.|^:80/);
    expect(chips.map((chip) => chip.textContent)).toEqual(['10.0.0.12:80', '10.0.0.1:80']);
  });

  it('a stored service without an upstream: no choice, a note, and "Resolves to" says its routes set their own (not a problem)', () => {
    service({ name: 'svc' });
    expect(radio('existing')).not.toBeChecked();
    expect(radio('inline')).not.toBeChecked();
    expect(screen.getByText(t('svc.up.noneNote'))).toBeInTheDocument();
    const line = screen.getByRole('group', { name: t('rt.up.resolves') });
    expect(line).toHaveTextContent(t('svc.up.resolvesNone'));
    expect(within(line).getByText(t('svc.up.resolvesNone'))).not.toHaveClass('res-resolves__label--none');
  });

  it('locked without an upstream: "No upstream", no form controls', () => {
    const { container } = service({ name: 'svc' }, { locked: true });
    expect(screen.getByText(t('rt.up.source.none'))).toBeInTheDocument();
    expect(screen.getByRole('group', { name: t('rt.up.resolves') })).toHaveTextContent(t('svc.up.resolvesNone'));
    expect(editableControls(container)).toEqual([]);
  });

  it('Inline → Existing asks before discarding a non-empty inline upstream, in a service\'s words', async () => {
    const h = service({ name: 'svc', upstream: { nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } });
    await h.user.click(radio('existing'));
    const dialog = await screen.findByRole('alertdialog', { name: t('rt.up.discard.title') });
    expect(dialog).toHaveTextContent(t('svc.up.discard.body'));
    expect(h.changes).not.toHaveBeenCalled();
    await h.user.click(within(dialog).getByRole('button', { name: t('rt.up.discard.confirm') }));
    expect(h.value()).toEqual({ name: 'svc' });
  });

  it('asks for input held in the inline form, and not again once that is discarded', async () => {
    const h = service({ name: 'svc', upstream_id: 'u1' });
    await h.user.click(radio('inline'));
    await h.user.type(await screen.findByRole('textbox', { name: t('up.nodes.new') }), '10.0.0.1:80{Enter}');
    const weight = screen.getAllByRole('spinbutton', { name: /weight/i })[0]!;
    await h.user.clear(weight);
    await h.user.type(weight, '-');
    await h.user.click(radio('existing'));
    const ask = screen.getByRole('alertdialog');
    await h.user.click(within(ask).getByRole('button', { name: t('rt.up.discard.confirm') }));
    expect(radio('existing')).toBeChecked();
    await h.user.click(radio('inline'));
    expect(await screen.findByRole('textbox', { name: t('up.nodes.new') })).toHaveValue('');
    await h.user.click(radio('existing'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(radio('existing')).toBeChecked();
  });

  // The parts a choice in the form took out are kept for it (upstream/useRemoved.ts), as the editor's page remembers them.
  describe('what was kept of an inline upstream', () => {
    const Remembering = (p: TabProps) => (
      <ViewMemory>
        <ServiceSource {...p} />
      </ViewMemory>
    );
    const NODES = { nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] };
    const passHost = async (user: UserEvent, value: string) => {
      await user.click(await screen.findByRole('combobox', { name: t('up.conn.passHost') }));
      await user.click(await screen.findByRole('option', { name: t(`up.conn.pass.${value}`) }));
    };
    const upstreamHost = () => screen.getByRole('textbox', { name: new RegExp(`^${t('up.conn.upstreamHost')}`) });
    async function leaveAndReturn(user: UserEvent, asks: boolean) {
      await user.click(radio('existing'));
      if (asks) await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('rt.up.discard.confirm') }));
      await user.click(radio('inline'));
      await screen.findByRole('textbox', { name: t('up.nodes.new') });
    }
    const openConnection = async (user: UserEvent) => {
      const head = screen.getByRole('button', { name: new RegExp(`^${t('up.section.connection')}`) });
      if (head.getAttribute('aria-expanded') === 'false') await user.click(head);
    };

    it('"Discard and switch" forgets it: the next one starts with nothing of the discarded one', async () => {
      const h = renderTab('services', Remembering, { name: 'svc', upstream: { ...NODES, pass_host: 'rewrite', upstream_host: 'old.internal' } }, inlineIssues, { ctx: CTX });
      await passHost(h.user, 'node');
      expect(h.value().upstream).toEqual({ ...NODES, pass_host: 'node' });
      await leaveAndReturn(h.user, true);
      await openConnection(h.user);
      await passHost(h.user, 'rewrite');
      expect(h.value().upstream).toEqual({ pass_host: 'rewrite' });
      expect(upstreamHost()).toHaveValue('');
    });

    it('nor does the next one start on the service discovery the discarded one was on', async () => {
      const h = renderTab('services', Remembering, { name: 'svc', upstream: NODES }, inlineIssues, { ctx: CTX });
      await h.user.click(await screen.findByRole('radio', { name: t('up.target.discovery') }));
      await h.user.type(await screen.findByRole('textbox', { name: t('up.discovery.service') }), 'web');
      await h.user.click(radio('existing'));
      await h.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('rt.up.discard.confirm') }));
      await h.user.click(radio('inline'));
      expect(await screen.findByRole('radio', { name: t('up.target.nodes') })).toBeChecked();
    });

    it('a switch that discards nothing, and so asks nothing, keeps it', async () => {
      const h = renderTab('services', Remembering, { name: 'svc', upstream: { pass_host: 'rewrite', upstream_host: 'old.internal' } }, inlineIssues, { ctx: CTX });
      await passHost(h.user, 'pass');
      await h.user.click(screen.getByRole('combobox', { name: t('up.conn.passHost') }));
      await h.user.click(await screen.findByRole('option', { name: t('up.default', { value: 'pass' }) }));
      expect(h.value()).toEqual({ name: 'svc', upstream: {} });
      await leaveAndReturn(h.user, false);
      await openConnection(h.user);
      await passHost(h.user, 'rewrite');
      expect(upstreamHost()).toHaveValue('old.internal');
    });
  });

  it('an inline upstream resolves to its nodes', () => {
    service({ upstream: { nodes: [{ host: '10.0.1.20', port: 3000, weight: 1 }] } }, { locked: true });
    expect(screen.getByRole('group', { name: t('rt.up.resolves') })).toHaveTextContent('10.0.1.20:3000');
  });
});

describe('an inline upstream left beside an upstream_id: what it means, per kind (fix round 1)', () => {
  const both = { upstream_id: 'u1', upstream: { nodes: [{ host: 'h', port: 1, weight: 1 }] } };
  function RouteSource(p: TabProps) {
    return <UpstreamSourceField draft={p.draft} setDraft={p.setDraft} ctx={p.ctx} issues={p.issues} isNew={p.isNew} kind={p.kind} allowService />;
  }

  it('a route, and a stream route: APISIX ignores it (its own upstream_id wins, init.lua 724 and 1894)', () => {
    renderTab('routes', RouteSource, { uri: '/x', ...both }, inlineIssues, { ctx: CTX });
    expect(screen.getByText(t('rt.up.alsoInline'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('rt.up.removeInline') })).toBeInTheDocument();
    cleanup();
    renderTab('stream_routes', StreamSource, { server_port: 9100, ...both }, inlineIssues, { ctx: CTX });
    expect(screen.getByText(t('rt.up.alsoInline'))).toBeInTheDocument();
  });

  it('a service: its routes use the chosen upstream, its stream routes the inline one; removing says so', async () => {
    const h = service({ name: 'svc', ...both });
    expect(screen.getByText(t('svc.up.alsoInline'))).toBeInTheDocument();
    expect(screen.queryByText(t('rt.up.alsoInline'))).not.toBeInTheDocument();
    await h.user.click(screen.getByRole('button', { name: t('svc.up.removeInline') }));
    expect(h.value()).toEqual({ name: 'svc', upstream_id: 'u1' });
  });

  it('what goes with its own button leaves the focus on the source: the inline one removed, and the chosen one cleared', async () => {
    const h = service({ name: 'svc', ...both });
    screen.getByRole('button', { name: t('svc.up.removeInline') }).focus();
    await h.user.keyboard('{Enter}');
    expect(radio('existing')).toHaveFocus();
    h.unmount();
    const again = service({ name: 'svc', ...both });
    screen.getByRole('button', { name: t('ui.select.clear') }).focus();
    await again.user.keyboard('{Enter}');
    expect(again.value()).toEqual({ name: 'svc', upstream: both.upstream });
    expect(radio('inline')).toBeChecked();
    expect(radio('inline')).toHaveFocus();
  });
});

describe('"Resolves to" follows the subsystem (Ruling 4): a service with both an upstream_id and an inline upstream', () => {
  const both = ctxOf({
    upstreams: [itemOf('u1', { name: 'web-pool', nodes: [{ host: '10.0.0.11', port: 8080, weight: 1 }] })],
    services: [itemOf('s1', { name: 'both', upstream_id: 'u1', upstream: { nodes: [{ host: '10.0.9.9', port: 3000, weight: 1 }] } })],
  });
  function RouteSource(p: TabProps) {
    return <UpstreamSourceField draft={p.draft} setDraft={p.setDraft} ctx={p.ctx} issues={p.issues} isNew={p.isNew} kind={p.kind} allowService />;
  }

  it('a route resolves to its upstream_id (http)', () => {
    renderTab('routes', RouteSource, { uri: '/x', service_id: 's1' }, inlineIssues, { ctx: both, locked: true });
    const line = screen.getByRole('group', { name: t('rt.up.resolves') });
    expect(line).toHaveTextContent(`web-pool${t('rt.up.viaService', { name: 'both' })}10.0.0.11:8080`);
  });

  it('a stream route resolves to its inline upstream', () => {
    renderTab('stream_routes', StreamSource, { server_port: 9100, service_id: 's1' }, inlineIssues, { ctx: both, locked: true });
    const line = screen.getByRole('group', { name: t('rt.up.resolves') });
    expect(line).toHaveTextContent(`${t('rt.up.serviceInline')}${t('rt.up.viaService', { name: 'both' })}10.0.9.9:3000`);
  });
});

describe('a stream route (allowService, kind stream_routes)', () => {
  it('offers the service\'s upstream, and says what having none means for a stream route', async () => {
    const h = renderTab('stream_routes', StreamSource, { server_port: 9100 }, inlineIssues, { ctx: CTX });
    expect(screen.getByRole('combobox', { name: t('rt.up.service') })).toBeInTheDocument();
    // Disabled, still readable (aria-disabled, known item 17), and not chosen by a click.
    expect(radio('service')).toHaveAttribute('aria-disabled', 'true');
    const checked = screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true');
    await h.user.click(radio('service'));
    expect(radio('service')).not.toBeChecked();
    expect(screen.getAllByRole('radio').find((r) => r.getAttribute('aria-checked') === 'true')).toBe(checked);
    expect(h.changes).not.toHaveBeenCalled();
    expect(screen.getByText(t('sr.up.noneNote'))).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: t('rt.up.resolves') })).getByText(t('rt.up.resolvesNone'))).toHaveClass('res-resolves__label--none');
  });

  // By reading: xRPC takes such a route's inline upstream first (apisix/stream/xrpc/sdk.lua 165–177).
  it('a subordinate (xRPC) that stores both upstreams shows the inline one, which it uses, and never says that APISIX ignores it', () => {
    const draft = { protocol: { name: 'redis', superior_id: 'sup' }, upstream_id: 'u1', upstream: { nodes: [{ host: '10.0.0.9', port: 80, weight: 1 }] } };
    renderTab('stream_routes', StreamSource, draft, inlineIssues, { ctx: CTX });
    expect(radio('inline')).toBeChecked();
    expect(screen.queryByText(t('rt.up.alsoInline'))).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: t('rt.up.resolves') })).toHaveTextContent('10.0.0.9:80');
  });

  // LISTS-8. APISIX merges no service into such a route: "Service's upstream" was shown, beside "Nothing: no upstream".
  it('a subordinate with only a service has no upstream: that is said, and its service is no choice', async () => {
    const draft = { protocol: { name: 'redis', superior_id: 'sup' }, service_id: 's1' };
    const h = renderTab('stream_routes', StreamSource, draft, inlineIssues, { ctx: CTX });
    expect(screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true')).toEqual([]);
    expect(radio('service')).toHaveAttribute('aria-disabled', 'true');
    expect(radio('service')).toHaveAccessibleDescription(t('sr.up.subordinateService'));
    await h.user.click(radio('service'));
    expect(h.changes).not.toHaveBeenCalled();
    expect(screen.getByText(t('sr.up.subordinateNote'))).toBeInTheDocument();
    for (const claim of ['sr.up.noneNote', 'rt.up.serviceHelp', 'rt.up.sourceHelpNoService'] as const) expect(screen.queryByText(t(claim)), claim).not.toBeInTheDocument();
    h.lock(true);
    expect(screen.getByText(t('rt.up.source'), { selector: 'label' }).closest('.ui-field')).toHaveTextContent(t('rt.up.source.none'));
    expect(screen.getByText(t('sr.up.subordinateService'))).toBeInTheDocument();
    // A new one starts on Inline, as without a service.
    cleanup();
    renderTab('stream_routes', StreamSource, draft, inlineIssues, { ctx: CTX, isNew: true });
    expect(radio('inline')).toBeChecked();
  });

  it('with a service, starts on its upstream and resolves through it', () => {
    renderTab('stream_routes', StreamSource, { server_port: 9100, service_id: 's1' }, inlineIssues, { ctx: CTX, locked: true });
    expect(screen.getByRole('group', { name: t('rt.up.resolves') })).toHaveTextContent(`web-pool${t('rt.up.viaService', { name: 'web' })}`);
  });
});
