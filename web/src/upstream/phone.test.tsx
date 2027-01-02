import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { onPhone, tapTwice } from '../test/phone';
import { renderUpstream } from '../test/upstream';
import { followTaps } from '../ui/doubleTap';

// The node list on a phone, where a node is a block: the header row is not shown, and each cell says what it is.

beforeAll(followTaps);
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.layout;
});

const NODES: Obj = { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 3 }, { host: '10.0.0.2', port: 80, weight: 1 }, { host: 'dr.example', port: 80, weight: 1, priority: -1 }] };
const tap = (user: UserEvent, target: Element) => user.pointer([{ keys: '[TouchA>]', target }, { keys: '[/TouchA]' }]);
const host = (n: number) => screen.getByRole('textbox', { name: t('up.nodes.hostN', { n }) });
/** The labels of a row's cells, as drawn. */
const labels = (row: Element) => [...row.querySelectorAll<HTMLElement>('td[data-label]')].map((cell) => cell.dataset.label);

describe('a node as a block', () => {
  it('every field has a label one sees, the host with the node’s number; locked as well', () => {
    const h = renderUpstream(NODES, { section: 'nodes' });
    const rows = () => [...h.container.querySelectorAll('tbody tr')];
    const numbers = [t('up.nodes.port'), t('up.nodes.weight'), t('up.nodes.priority'), t('up.nodes.share')];
    expect(rows().map(labels)).toEqual([...[1, 2, 3].map((n) => [t('up.nodes.hostN', { n }), ...numbers]), [t('up.nodes.add')]]);
    h.update({ locked: true });
    expect(rows().map(labels)).toEqual([1, 2, 3].map(() => [t('up.nodes.host'), ...numbers]));
  });

  it('a tap on a label goes to its field', async () => {
    const h = renderUpstream(NODES, { section: 'nodes' });
    await tap(h.user, host(2).closest('td')!);
    expect(host(2)).toHaveFocus();
    await tap(h.user, screen.getByRole('spinbutton', { name: t('up.nodes.weightN', { n: 1 }) }).closest('td')!);
    expect(screen.getByRole('spinbutton', { name: t('up.nodes.weightN', { n: 1 }) })).toHaveFocus();
  });

  it('its tools come first, at the top of the block; a host typed as a new node stays the same field', async () => {
    const h = renderUpstream({ nodes: [] }, { section: 'nodes' });
    const typed = screen.getByRole('textbox', { name: t('up.nodes.new') });
    await h.user.type(typed, 'web.internal');
    expect(typed).toHaveFocus();
    expect(host(1)).toBe(typed);
    const [row] = h.container.querySelectorAll('tbody tr');
    expect(row!.firstElementChild).toContainElement(screen.getByRole('button', { name: t('up.nodes.removeN', { n: 1 }) }));
  });

  it('turning the phone keeps every field: the one in use, its text and its focus', async () => {
    const turn = onPhone();
    const h = renderUpstream(NODES, { section: 'nodes' });
    const fields = () => [...h.container.querySelectorAll('input')];
    const before = fields();
    await h.user.type(host(2), 'x');
    for (const phone of [false, true]) {
      turn(phone);
      expect(fields()).toEqual(before);
      expect(fields().every((field, i) => field === before[i])).toBe(true);
      expect(host(2)).toHaveFocus();
      expect(host(2)).toHaveValue('10.0.0.2x');
    }
  });

  it('a double tap on Remove takes one node, though the next one comes up under the finger', async () => {
    const h = renderUpstream(NODES, { section: 'nodes' });
    await tapTwice(h.user, () => screen.getByRole('button', { name: t('up.nodes.removeN', { n: 1 }) }));
    expect(h.value().nodes).toEqual((NODES.nodes as Obj[]).slice(1));
  });

  it('on the desktop a click beside a field stays what it was', async () => {
    delete document.documentElement.dataset.layout;
    const h = renderUpstream(NODES, { section: 'nodes' });
    await h.user.click(host(2).closest('td')!);
    expect(document.body).toHaveFocus();
  });
});

it('a double tap on Remove takes one CA certificate', async () => {
  const h = renderUpstream({ tls: { ca_certs: ['one', 'two', 'three'] } }, { section: 'tls' });
  await tapTwice(h.user, () => screen.getByRole('button', { name: t('up.tls.removeCa', { n: 1 }) }));
  expect(h.value()).toEqual({ tls: { ca_certs: ['two', 'three'] } });
});

describe('what a pointer learns by resting on it', () => {
  it('a tap tells what a share and standby mean', async () => {
    const h = renderUpstream(NODES, { section: 'nodes', locked: true });
    await tap(h.user, screen.getByText('75%'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(t('up.nodes.shareTitle', { share: '75%' }));
    await tap(h.user, screen.getByText(t('up.nodes.standby')));
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(t('up.nodes.standbyTitle')));
  });

  it('a tap on Duplicate says why it is off', async () => {
    const h = renderUpstream({ nodes: { '10.0.0.1:80': 1 } }, { section: 'nodes' });
    const duplicate = () => screen.getByRole('button', { name: t('up.nodes.duplicateN', { n: 1 }), description: '' });
    await h.user.click(duplicate());
    const off = h.container.querySelector('tbody tr .ed-tipwrap')!;
    expect(within(off as HTMLElement).getByRole('button')).toBeDisabled();
    await tap(h.user, off);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(t('up.nodes.duplicateTaken'));
  });

  it('"Keep both" says what it does to the list beside it', async () => {
    const h = renderUpstream({ nodes: { '10.0.0.1:80': 1, '10.0.0.2:80': 1 } }, { section: 'nodes' });
    await h.user.clear(host(2));
    await h.user.type(host(2), '10.0.0.1');
    await h.user.tab();
    expect(screen.getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) })).toBeInTheDocument();
    expect(screen.getByText(t('up.nodes.keepBothTitle'))).toBeInTheDocument();
  });
});
