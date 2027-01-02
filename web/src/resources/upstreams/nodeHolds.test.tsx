// Fix round 3: the node table's one rule, pinned on the upstream page with the frame's Save.
// 1. Leaving a field writes nothing, but for a node begun in "Add a node", which takes host:port however it is
// committed (EXPLORE-6). 2. Typing writes what the list can hold at once. 3. Text a map can't hold is held
// exactly as typed, flagged, and named by a refused Save. 4. Enter is the explicit commit; 5. "Move <port> to
// Port" does what Enter does. A commit whose result another row has writes nothing and holds the text as a
// duplicate. A paste (final wave F7): one address goes in at the cursor and is judged as typed text (host:port
// into an empty "Add a node": as Enter there); several become one node each, as "Add a node" with Enter
// would make them.
import { waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { useCallback, useLayoutEffect } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Obj } from '../../api/types';
import { resetReadOnlyKeys } from '../../api/write';
import { t } from '../../i18n';
import { resetApp } from '../../test/app';
import { main, openEditor, overrideDef, writesOf } from '../../test/editor';
import { getToasts } from '../../ui/toast';
import { registry, type TabDef, type TabProps } from '../registry';

/** Every draft the upstream's tabs set (one entry per draft change), and the draft they last showed. */
const seen: { changes: Obj[]; draft: Obj | undefined } = { changes: [], draft: undefined };

/** A tab as the registry has it, its draft changes counted. */
function Counted({ tab, props }: { tab: TabDef; props: TabProps }) {
  const { setDraft, draft } = props;
  const counted = useCallback(
    (next: Obj) => {
      seen.changes.push(next);
      setDraft(next);
    },
    [setDraft],
  );
  useLayoutEffect(() => {
    seen.draft = draft;
  });
  return tab.render({ ...props, setDraft: counted });
}

let undo: (() => void) | undefined;
beforeAll(async () => {
  await import('../../upstream/SectionTab');
});
beforeEach(() => {
  seen.changes = [];
  seen.draft = undefined;
  const tabs = registry.upstreams.tabs.map((tab): TabDef => ({ ...tab, render: (props) => <Counted tab={tab} props={props} /> }));
  undo = overrideDef('upstreams', { tabs });
});
afterEach(() => {
  undo?.();
  resetApp();
  resetReadOnlyKeys();
});

const newHost = () => main().getByRole('textbox', { name: t('up.nodes.new') });
const hostN = (n: number) => main().getByRole('textbox', { name: t('up.nodes.hostN', { n }) });
const priorityN = (n: number) => main().getByRole('spinbutton', { name: t('up.nodes.priorityN', { n }) });
const weightN = (n: number) => main().getByRole('spinbutton', { name: t('up.nodes.weightN', { n }) });
const portN = (n: number) => main().getByRole('spinbutton', { name: t('up.nodes.portN', { n }) });
const save = () => main().getByRole('button', { name: t('editor.save') });
const newNode = () => t('up.pending.newNode');
const node = (n: number) => t('up.pending.node', { n });
const nodesNow = (): unknown => structuredClone(seen.draft?.nodes);

/** The upstream page in Edit, on the Nodes tab, its nodes `nodes`. */
async function edit(nodes: unknown) {
  const app = await openEditor('#/upstreams/m1?tab=nodes', { objects: { upstreams: [{ id: 'm1', name: 'map-pool', type: 'roundrobin', nodes }] } });
  await main().findByRole('heading', { level: 1, name: 'map-pool' });
  await app.user.keyboard('e');
  await main().findByRole('textbox', { name: t('up.nodes.new') });
  return app;
}

const typeInto = async (user: UserEvent, field: HTMLElement, text: string, clear = false) => {
  if (clear) await user.clear(field);
  await user.type(field, text);
};

interface HeldCase {
  nodes: unknown;
  /** From a fresh Edit to the held state. */
  reach: (user: UserEvent) => Promise<void>;
  /** The held field. */
  field: () => HTMLElement;
  /** What it shows: exactly what was typed (or pasted). */
  typed: string;
  /** Its flag's message. */
  message: string;
  /** What a refused Save names. */
  pending: string;
  /**
   * The draft's nodes once the hold is reached, checked before any way out (final wave F8): what the
   * gesture that reached it wrote. A duplicate an explicit commit (Enter, Move) or a paste reached writes
   * nothing, so these are the stored nodes.
   */
  after?: unknown;
}

const HELD: [string, HeldCase][] = [
  [
    'an all-digit host typed into "Add a node"',
    { nodes: { 'a.example': 1 }, reach: (u) => typeInto(u, newHost(), '42'), field: newHost, typed: '42', message: t('up.nodes.digitsHeld'), pending: t('up.pending.unsaved', { node: newNode(), addr: '42' }) },
  ],
  [
    'an all-digit host typed into a row',
    { nodes: { 'a.example': 1, 'b.example': 1 }, reach: (u) => typeInto(u, hostN(2), '42', true), field: () => hostN(2), typed: '42', message: t('up.nodes.digitsHeld'), pending: t('up.pending.unsaved', { node: node(2), addr: '42' }) },
  ],
  [
    'a stray colon typed into "Add a node"',
    { nodes: { 'a.example': 1 }, reach: (u) => typeInto(u, newHost(), '10:'), field: newHost, typed: '10:', message: t('up.nodes.colonHeld'), pending: t('up.pending.unsaved', { node: newNode(), addr: '10:' }) },
  ],
  [
    'a stray colon typed into a row',
    {
      nodes: { 'a.example:80': 1, 'b.example:80': 1 },
      reach: (u) => typeInto(u, hostN(1), '10.0.0.9:', true),
      field: () => hostN(1),
      typed: '10.0.0.9:',
      message: t('up.nodes.colonHeld'),
      pending: t('up.pending.unsaved', { node: node(1), addr: '10.0.0.9:' }),
    },
  ],
  [
    'an address the list has, typed into "Add a node"',
    {
      nodes: { 'a.example': 1, 'b.example': 1 },
      reach: (u) => typeInto(u, newHost(), 'a.example'),
      field: newHost,
      typed: 'a.example',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: newNode(), addr: 'a.example' }),
    },
  ],
  [
    'an address the list has, typed into a row',
    { nodes: { 'a:80': 1, 'b:80': 1 }, reach: (u) => typeInto(u, hostN(2), 'a', true), field: () => hostN(2), typed: 'a', message: t('up.nodes.dupOf', { n: 1 }), pending: t('up.pending.duplicate', { node: node(2), addr: 'a:80' }) },
  ],
  [
    'an address the list has, by Enter in "Add a node" (re-review 2)',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '10.0.0.5:8080');
        await u.keyboard('{Enter}');
      },
      field: newHost,
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: newNode(), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
    },
  ],
  [
    'an address the list has, by Enter in a row',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), '10.0.0.5:8080', true);
        await u.keyboard('{Enter}');
      },
      field: () => hostN(2),
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: node(2), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
    },
  ],
  [
    // Re-review 2, out of scope: digits:port never becomes a row, and Enter judged it as the unsplit text.
    'an address the list has, by Enter in "Add a node" holding digits:port',
    {
      nodes: { '10:9090': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '10:9090');
        await u.keyboard('{Enter}');
      },
      field: newHost,
      typed: '10:9090',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: newNode(), addr: '10:9090' }),
      after: { '10:9090': 1 },
    },
  ],
  [
    // EXPLORE-6: the row stays where it is, so what the user went on to does not go from under them.
    'an address the list has, by leaving a node begun in "Add a node"',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '10.0.0.5:8080');
        await u.tab();
        expect(portN(3)).toHaveFocus();
      },
      field: () => hostN(3),
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: node(3), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1, '10.0.0.5': 1 },
    },
  ],
  [
    'an address the list has, by leaving "Add a node" holding digits:port',
    {
      nodes: { '10:9090': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '10:9090');
        await u.tab();
      },
      field: newHost,
      typed: '10:9090',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: newNode(), addr: '10:9090' }),
      after: { '10:9090': 1 },
    },
  ],
  [
    'an address the list has, by "Move <port> to Port" in a row',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), '10.0.0.5:8080', true);
        await u.click(main().getByRole('button', { name: t('up.nodes.movePortN', { port: 8080, n: 2 }) }));
      },
      field: () => hostN(2),
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: node(2), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
    },
  ],
  [
    'an address the list has, host:port pasted into "Add a node" (read as an address at once, EXPLORE-6)',
    {
      nodes: { '10.0.0.5:8080': 1 },
      reach: async (u) => {
        await u.click(newHost());
        await u.paste('10.0.0.5:8080');
      },
      field: newHost,
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: newNode(), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1 },
    },
  ],
  // Final wave F7 (these expectations changed): one pasted address goes in as typed, then is judged as typed text.
  [
    'host:port pasted over a row\'s host (judged as typed: a stray colon)',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await u.tripleClick(hostN(2));
        await u.paste('10.0.0.5:8080');
      },
      field: () => hostN(2),
      typed: '10.0.0.5:8080',
      message: t('up.nodes.colonHeld'),
      pending: t('up.pending.unsaved', { node: node(2), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
    },
  ],
  [
    'a port pasted at the end of a stored host (re-review 3, O3: inserted at the cursor, not over the host)',
    {
      nodes: { '10.0.0.5:80': 1 },
      reach: async (u) => {
        await u.click(hostN(1));
        await u.keyboard('{End}');
        await u.paste(':9090');
      },
      field: () => hostN(1),
      typed: '10.0.0.5:9090',
      message: t('up.nodes.colonHeld'),
      pending: t('up.pending.unsaved', { node: node(1), addr: '10.0.0.5:9090' }),
      after: { '10.0.0.5:80': 1 },
    },
  ],
  [
    'a row whose clash another row resolved (not in the list yet)',
    {
      nodes: { 'a:80': 1, 'b:80': 1, 'c:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(3), 'a', true);
        await typeInto(u, hostN(1), 'z', true);
      },
      field: () => hostN(3),
      typed: 'a',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(3), addr: 'a:80' }),
    },
  ],
  [
    '"Add a node" whose clash another row resolved (not in the list yet)',
    {
      nodes: { a: 1, b: 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), 'a');
        await typeInto(u, hostN(1), 'z', true);
      },
      field: newHost,
      typed: 'a',
      message: t('up.nodes.heldNotYet'),
      pending: t('up.pending.unsaved', { node: newNode(), addr: 'a' }),
    },
  ],
  // Final wave F8 (re-review 3, minor 2): a row this edit added keeps a weight typed into it when Enter finds a duplicate.
  [
    'a row added in this edit, a weight typed into it, then Enter on a duplicate: the row stays, with its weight',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '10.0.0.5:8080');
        await typeInto(u, weightN(3), '5', true);
        await u.click(hostN(3));
        await u.keyboard('{Enter}');
      },
      field: () => hostN(3),
      typed: '10.0.0.5:8080',
      message: t('up.nodes.dupOf', { n: 1 }),
      pending: t('up.pending.duplicate', { node: node(3), addr: '10.0.0.5:8080' }),
      after: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1, '10.0.0.5': 5 },
    },
  ],
  // Final wave F2/F6: a change that turns the map into an array (a priority, "Keep both") ends no other row's hold.
  [
    'a duplicate held in a row, then a priority set on another row (the list becomes an array)',
    {
      nodes: { 'a:80': 1, 'b:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await typeInto(u, priorityN(1), '1');
      },
      field: () => hostN(2),
      typed: 'a',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(2), addr: 'a:80' }),
      after: [{ host: 'a', port: 80, weight: 1, priority: 1 }, { host: 'b', port: 80, weight: 1 }],
    },
  ],
  [
    'a duplicate held in a row, then a priority set on that row',
    {
      nodes: { 'a:80': 1, 'b:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await typeInto(u, priorityN(2), '1');
      },
      field: () => hostN(2),
      typed: 'a',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(2), addr: 'a:80' }),
      after: [{ host: 'a', port: 80, weight: 1 }, { host: 'b', port: 80, weight: 1, priority: 1 }],
    },
  ],
  [
    '"Add a node" holding digits, then "Keep both" on a row',
    {
      nodes: { 'a:80': 1, 'b:80': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '42');
        await typeInto(u, hostN(2), 'a', true);
        await u.click(main().getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) }));
      },
      field: newHost,
      typed: '42',
      message: t('up.nodes.heldNotYet'),
      pending: t('up.pending.unsaved', { node: newNode(), addr: '42' }),
      after: [{ host: 'a', port: 80, weight: 1 }, { host: 'a', port: 80, weight: 1 }],
    },
  ],
  [
    'a stray colon held in a row, then "Keep both" on another row',
    {
      nodes: { 'a:80': 1, 'b:80': 1, 'c:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(3), '10:', true);
        await typeInto(u, hostN(2), 'a', true);
        await u.click(main().getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) }));
      },
      field: () => hostN(3),
      typed: '10:',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(3), addr: '10:' }),
      after: [{ host: 'a', port: 80, weight: 1 }, { host: 'a', port: 80, weight: 1 }, { host: '10', port: 80, weight: 1 }],
    },
  ],
  // Fix round 1, F3: a hold reached through the port keeps its port through a conversion: the row reads as before it.
  [
    'a duplicate held through its port, then a priority set on another row: the port as typed stays',
    {
      nodes: { 'a:80': 1, 'b:90': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await u.tab();
        await typeInto(u, portN(2), '80', true);
        await typeInto(u, priorityN(1), '1');
        expect(portN(2)).toHaveValue('80');
      },
      field: () => hostN(2),
      typed: 'a',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(2), addr: 'a:80' }),
      after: [{ host: 'a', port: 80, weight: 1, priority: 1 }, { host: 'a', port: 90, weight: 1 }],
    },
  ],
  [
    'a duplicate held through its port, then "Keep both" on another row: the port as typed stays',
    {
      nodes: { 'a:80': 1, 'b:90': 1, 'c:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await u.tab();
        await typeInto(u, portN(2), '80', true);
        await typeInto(u, hostN(3), 'a', true);
        await u.click(main().getByRole('button', { name: t('up.nodes.keepBothN', { n: 3 }) }));
        expect(portN(2)).toHaveValue('80');
      },
      field: () => hostN(2),
      typed: 'a',
      message: t('up.nodes.heldReplace'),
      pending: t('up.pending.unsaved', { node: node(2), addr: 'a:80' }),
      after: [{ host: 'a', port: 80, weight: 1 }, { host: 'a', port: 90, weight: 1 }, { host: 'a', port: 80, weight: 1 }],
    },
  ],
  // Fix round 1, R2.3: a write that puts an integer-like key first moves no row's hold to another row.
  [
    'a duplicate held in a row, then "7" and "c.example:80" pasted, a line each, into "Add a node" (the digits key goes first)',
    {
      nodes: { 'a.example:80': 1, 'b.example:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a.example', true);
        await u.click(newHost());
        await u.paste('7\nc.example:80');
      },
      field: () => hostN(3),
      typed: 'a.example',
      message: t('up.nodes.dupOf', { n: 2 }),
      pending: t('up.pending.duplicate', { node: node(3), addr: 'a.example:80' }),
      after: { 7: 1, 'a.example:80': 1, 'b.example:80': 1, 'c.example:80': 1 },
    },
  ],
  // Codex final pass 2b, V3: a row this edit added, held, then turned into a duplicate while "Add a node"
  // holds input: the duplicate stays on its row (no row removed, no id re-keyed), and "Add a node" keeps
  // its text and its hold. Both fields are pinned, each as its own case.
  ...((): [string, HeldCase][] => {
    const reach = async (u: UserEvent) => {
      await typeInto(u, newHost(), 'b');
      await typeInto(u, hostN(2), ':');
      await typeInto(u, newHost(), '42');
      // `b:` becomes `a` in one change (the text selected, then typed over).
      await u.tripleClick(hostN(2));
      await u.keyboard('a');
    };
    const nodes = { a: 1 };
    const after = { a: 1, b: 1 };
    return [
      [
        'a row this edit added, held, made a duplicate while "Add a node" holds digits: the duplicate stays on the row',
        { nodes, reach, field: () => hostN(2), typed: 'a', message: t('up.nodes.dupOf', { n: 1 }), pending: t('up.pending.duplicate', { node: node(2), addr: 'a' }), after },
      ],
      [
        'a row this edit added, held, made a duplicate while "Add a node" holds digits: "Add a node" keeps its text and hold',
        { nodes, reach, field: newHost, typed: '42', message: t('up.nodes.digitsHeld'), pending: t('up.pending.unsaved', { node: newNode(), addr: '42' }), after },
      ],
    ];
  })(),
];

const saveKeys = (u: UserEvent) => u.keyboard('{Control>}s{/Control}');
/** Each way out that must change nothing; `saves` when it is the save gesture itself. */
const WAYS_OUT: [string, { go: (u: UserEvent) => Promise<void>; saves: boolean }][] = [
  ['Tab away', { go: (u) => u.tab(), saves: false }],
  ['a click elsewhere', { go: (u) => u.click(main().getByRole('heading', { level: 1 })), saves: false }],
  ['Cmd/Ctrl-S at once, focus in the field', { go: saveKeys, saves: true }],
  [
    'Cmd/Ctrl-S after leaving',
    {
      go: async (u) => {
        await u.tab();
        await saveKeys(u);
      },
      saves: true,
    },
  ],
];

describe('the node table: a held field changes nothing on any way out', () => {
  describe.each(HELD)('%s', (_, c) => {
    it.each(WAYS_OUT)('%s: the draft as it was, no request, the toast names the node, the field as typed and flagged', async (_way, way) => {
      const { user, admin } = await edit(c.nodes);
      expect(nodesNow()).toEqual(c.nodes);
      await c.reach(user);
      // What the gesture that reached the hold wrote, before any way out (final wave F8).
      if (c.after !== undefined) expect(nodesNow()).toEqual(c.after);
      await user.click(c.field());
      expect(c.field()).toHaveValue(c.typed);
      expect(c.field()).toHaveAttribute('aria-invalid', 'true');
      expect(c.field()).toHaveAccessibleDescription(c.message);
      const nodes = nodesNow();
      const changes = seen.changes.length;

      await way.go(user);
      // Not a save gesture: the frame's Save, after it.
      if (!way.saves) await user.click(save());
      await waitFor(() => expect(getToasts().at(-1)?.message).toContain(c.pending));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(writesOf(admin)).toEqual([]);
      expect(seen.changes).toHaveLength(changes);
      expect(nodesNow()).toEqual(nodes);
      expect(c.field()).toHaveValue(c.typed);
      expect(c.field()).toHaveAttribute('aria-invalid', 'true');
      expect(c.field()).toHaveAccessibleDescription(c.message);
    });
  });
});

interface CommitCase {
  nodes: unknown;
  /** From a fresh Edit to just before the commit. */
  reach: (user: UserEvent) => Promise<void>;
  commit: (user: UserEvent) => Promise<void>;
  /** The nodes after it, and what Save then sends. */
  expected: unknown;
}

const enter = (u: UserEvent) => u.keyboard('{Enter}');
const moveButton = (name: string) => (u: UserEvent) => u.click(main().getByRole('button', { name }));

const COMMITS: [string, CommitCase][] = [
  [
    'Enter in a map row whose host holds a port',
    { nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 }, reach: (u) => typeInto(u, hostN(2), '10.0.0.7:9090', true), commit: enter, expected: { '10.0.0.5:8080': 1, '10.0.0.7:9090': 1 } },
  ],
  [
    'Enter in a stored array row whose host holds a port',
    {
      nodes: [{ host: '10.0.0.7:9090', port: 80, weight: 1 }],
      reach: (u) => u.click(hostN(1)),
      commit: enter,
      expected: [{ host: '10.0.0.7', port: 9090, weight: 1 }],
    },
  ],
  [
    'Enter after host:port typed into "Add a node" (an array)',
    {
      nodes: [{ host: '10.0.0.6', port: 80, weight: 1 }],
      reach: (u) => typeInto(u, newHost(), '10.0.0.5:8080'),
      commit: enter,
      expected: [
        { host: '10.0.0.6', port: 80, weight: 1 },
        { host: '10.0.0.5', port: 8080, weight: 1 },
      ],
    },
  ],
  [
    'Enter after host:port typed into "Add a node" (a map)',
    { nodes: { '10.0.0.6:80': 1 }, reach: (u) => typeInto(u, newHost(), '10.0.0.5:8080'), commit: enter, expected: { '10.0.0.6:80': 1, '10.0.0.5:8080': 1 } },
  ],
  [
    'Enter in "Add a node" holding digits:port (a map)',
    { nodes: { 'a.example': 1 }, reach: (u) => typeInto(u, newHost(), '10:9090'), commit: enter, expected: { 'a.example': 1, '10:9090': 1 } },
  ],
  ['Enter in a held all-digit host, a row', { nodes: { 'a.example': 1, 'b.example': 1 }, reach: (u) => typeInto(u, hostN(2), '42', true), commit: enter, expected: { 'a.example': 1, 42: 1 } }],
  ['Enter in a held all-digit host, "Add a node"', { nodes: { 'a.example': 1 }, reach: (u) => typeInto(u, newHost(), '42'), commit: enter, expected: { 'a.example': 1, 42: 1 } }],
  [
    'Enter in a row whose clash another row resolved',
    {
      nodes: { 'a:80': 1, 'b:80': 1, 'c:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(3), 'a', true);
        await typeInto(u, hostN(1), 'z', true);
        await u.click(hostN(3));
      },
      commit: enter,
      expected: { 'z:80': 1, 'b:80': 1, 'a:80': 1 },
    },
  ],
  [
    'Enter in "Add a node" whose clash another row resolved',
    {
      nodes: { a: 1, b: 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), 'a');
        await typeInto(u, hostN(1), 'z', true);
        await u.click(newHost());
      },
      commit: enter,
      expected: { z: 1, b: 1, a: 1 },
    },
  ],
  [
    '"Move <port> to Port" in a map row',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: (u) => typeInto(u, hostN(2), '10.0.0.7:9090', true),
      commit: moveButton(t('up.nodes.movePortN', { port: 9090, n: 2 })),
      expected: { '10.0.0.5:8080': 1, '10.0.0.7:9090': 1 },
    },
  ],
  [
    'leaving "Add a node" holding digits:port (a map)',
    { nodes: { 'a.example': 1 }, reach: (u) => typeInto(u, newHost(), '10:9090'), commit: (u) => u.tab(), expected: { 'a.example': 1, '10:9090': 1 } },
  ],
  [
    '"Move <port> to Port" in an array row',
    {
      nodes: [{ host: '10.0.0.7:9090', port: 80, weight: 1 }],
      reach: async () => {},
      commit: moveButton(t('up.nodes.movePortN', { port: 9090, n: 1 })),
      expected: [{ host: '10.0.0.7', port: 9090, weight: 1 }],
    },
  ],
  [
    'Enter after host:port pasted over a map row\'s host',
    {
      nodes: { '10.0.0.5:8080': 1, '10.0.0.6:80': 1 },
      reach: async (u) => {
        await u.tripleClick(hostN(2));
        await u.paste('10.0.0.7:9090');
      },
      commit: enter,
      expected: { '10.0.0.5:8080': 1, '10.0.0.7:9090': 1 },
    },
  ],
  [
    'a paste of two addresses into "Add a node" (a map)',
    { nodes: { '10.0.0.5:8080': 1 }, reach: (u) => u.click(newHost()), commit: (u) => u.paste('10.0.0.7:9090\n10.0.0.8:80'), expected: { '10.0.0.5:8080': 1, '10.0.0.7:9090': 1, '10.0.0.8:80': 1 } },
  ],
  [
    // Final wave F7: each address judged as "Add a node" judges it; the clash and the stray colon in the middle are not written.
    'a paste of four addresses, a clash and a stray colon in the middle (a map)',
    {
      nodes: { '10.0.0.5:8080': 1 },
      reach: (u) => u.click(newHost()),
      commit: (u) => u.paste('10.0.0.7:9090\n10.0.0.5:8080\n10.0.0.9:\n10.0.0.8:80'),
      expected: { '10.0.0.5:8080': 1, '10.0.0.7:9090': 1, '10.0.0.8:80': 1 },
    },
  ],
  [
    'Enter in a row still held after a priority made the list an array (F2)',
    {
      nodes: { 'a:80': 1, 'b:80': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await typeInto(u, priorityN(1), '1');
        await u.click(hostN(2));
      },
      commit: enter,
      expected: [
        { host: 'a', port: 80, weight: 1, priority: 1 },
        { host: 'a', port: 80, weight: 1 },
      ],
    },
  ],
  [
    'Enter in "Add a node" still held after "Keep both" made the list an array (F6)',
    {
      nodes: { 'a:80': 1, 'b:80': 1 },
      reach: async (u) => {
        await typeInto(u, newHost(), '42');
        await typeInto(u, hostN(2), 'a', true);
        await u.click(main().getByRole('button', { name: t('up.nodes.keepBothN', { n: 2 }) }));
        await u.click(newHost());
      },
      commit: enter,
      expected: [
        { host: 'a', port: 80, weight: 1 },
        { host: 'a', port: 80, weight: 1 },
        { host: '42', weight: 1 },
      ],
    },
  ],
  [
    'Enter in a row held through its port after a priority made the list an array (F3): the port as typed',
    {
      nodes: { 'a:80': 1, 'b:90': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await u.tab();
        await typeInto(u, portN(2), '80', true);
        await typeInto(u, priorityN(1), '1');
        await u.click(hostN(2));
      },
      commit: enter,
      expected: [
        { host: 'a', port: 80, weight: 1, priority: 1 },
        { host: 'a', port: 80, weight: 1 },
      ],
    },
  ],
  [
    // Fix round 2, item 3: typing writes what the list can hold at once, and an array holds any host and port.
    'a port typed into a row held through a conversion: host and port written at once, the hold ended',
    {
      nodes: { 'a:80': 1, 'b:90': 1 },
      reach: async (u) => {
        await typeInto(u, hostN(2), 'a', true);
        await u.tab();
        await typeInto(u, portN(2), '80', true);
        await typeInto(u, priorityN(1), '1');
        await u.tripleClick(portN(2));
      },
      commit: (u) => u.paste('81'),
      expected: [
        { host: 'a', port: 80, weight: 1, priority: 1 },
        { host: 'a', port: 81, weight: 1 },
      ],
    },
  ],
  [
    'a paste of two addresses into an array row (the row as it was, the nodes added at the end)',
    {
      nodes: [{ host: 'a', port: 80, weight: 1 }],
      reach: (u) => u.click(hostN(1)),
      commit: (u) => u.paste('10.0.0.7:9090 10.0.0.8'),
      expected: [{ host: 'a', port: 80, weight: 1 }, { host: '10.0.0.7', port: 9090, weight: 1 }, { host: '10.0.0.8', weight: 1 }],
    },
  ],
];

describe('the node table: each commit is exactly one draft change', () => {
  it.each(COMMITS)('%s', async (_, c) => {
    const { user, admin } = await edit(c.nodes);
    await c.reach(user);
    const changes = seen.changes.length;
    await c.commit(user);
    expect(seen.changes).toHaveLength(changes + 1);
    expect(seen.changes.at(-1)?.nodes).toEqual(c.expected);
    expect(nodesNow()).toEqual(c.expected);
    // Nothing is left held: Save sends exactly that.
    await user.click(save());
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body?.nodes).toEqual(c.expected);
  });
});

// EXPLORE-6: stored as a host named "web:8080", without a port, every request to it got 503; only Enter split it.
describe('host:port typed into "Add a node" is split however it is committed', () => {
  const heading = () => main().getByRole('heading', { level: 1 });
  const WAYS: [string, (u: UserEvent) => Promise<void>][] = [
    ['Save', (u) => u.click(save())],
    ['Cmd/Ctrl-S at once', saveKeys],
    [
      'Enter, then Save',
      async (u) => {
        await enter(u);
        await u.click(save());
      },
    ],
    [
      'Tab, then Cmd/Ctrl-S',
      async (u) => {
        await u.tab();
        await saveKeys(u);
      },
    ],
    [
      'a click elsewhere, then Save',
      async (u) => {
        await u.click(heading());
        await u.click(save());
      },
    ],
    [
      'another tab, then Save',
      async (u) => {
        await u.click(main().getByRole('tab', { name: new RegExp(`^${t('up.tab.general')}`) }));
        await u.click(save());
      },
    ],
  ];
  const typed = (text: string) => (u: UserEvent) => typeInto(u, newHost(), text);
  const pasted = async (u: UserEvent) => {
    await u.click(newHost());
    await u.paste('web:8080');
  };
  const LISTS: [string, { nodes: unknown; begin: (u: UserEvent) => Promise<void>; expected: unknown }][] = [
    ['an array', { nodes: [{ host: 'a', port: 80, weight: 1 }], begin: typed('web:8080'), expected: [{ host: 'a', port: 80, weight: 1 }, { host: 'web', port: 8080, weight: 1 }] }],
    ['an array, pasted', { nodes: [], begin: pasted, expected: [{ host: 'web', port: 8080, weight: 1 }] }],
    ['a map', { nodes: { 'a:80': 1 }, begin: typed('web:8080'), expected: { 'a:80': 1, 'web:8080': 1 } }],
    ['a map, all digits before the colon', { nodes: { 'a:80': 1 }, begin: typed('10:9090'), expected: { 'a:80': 1, '10:9090': 1 } }],
    ['a map, pasted', { nodes: { 'a:80': 1 }, begin: pasted, expected: { 'a:80': 1, 'web:8080': 1 } }],
  ];

  describe.each(LISTS)('%s', (_, c) => {
    it.each(WAYS)('%s', async (_way, commit) => {
      const { user, admin } = await edit(c.nodes);
      await c.begin(user);
      await commit(user);
      await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
      expect(writesOf(admin)[0]?.body?.nodes).toEqual(c.expected);
    });
  });
});
