// The node list: a row per node (host, port, weight, priority, and the share of requests its weight
// gives it), plus an empty row at the end to type a new node into or paste `host:port` lines into. Rows
// are keyed by ids that follow them through removals, copies and pastes (rowIds.ts), so what a
// row's fields hold stays on that row. The new-node row hands its id to the node it becomes, so the
// host field keeps focus while the node appears. A map-shaped list stays a map through edits (see
// NodesTable and nodes.ts). Locked, it is a plain table.
import { Copy, X } from 'lucide-react';
import { useEffect, useRef, useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { isObj } from '../api/sanitize';
import type { Obj } from '../api/types';
import { deepEqual } from '../editor/draft';
import { issueAt } from '../editor/issues';
import { t } from '../i18n';
import { HOST } from '../resources/ip';
import { keepFocus, removeEntry } from '../schema-form/fields/focus';
import { Button, composing, Input, NumberInput, Tooltip, useEditingState, useLocked, usePending, type InputProps } from '../ui';
import { focusLabelled } from '../ui/blockLabel';
import { isSecondTouch } from '../ui/doubleTap';
import { usePhone } from '../ui/phone';
import { IssueLine } from './fields';
import { freshIds, useRowIds, withNewIds, withoutId } from './rowIds';
import { portByScheme } from './meta';
import { Head, LockedNodes, ShareCell } from './NodeCells';
import {
  addMapNode,
  addNodes,
  addrOf,
  canDuplicate,
  committed,
  duplicateNode,
  hasNode,
  isIpv6,
  keepBoth,
  NEW_WEIGHT,
  portInHost,
  readNodeList,
  removeNode,
  rowsOf,
  setMapAddress,
  setNodeField,
  sharesOf,
  strayColon,
  unkeyable,
  wordsOf,
  type Address,
  type NodeRow,
} from './nodes';
import type { SectionProps } from './values';

/** `record` without the key `id` (a row that went). */
function without<T>(record: Record<number, T>, id: number | undefined): Record<number, T> {
  if (id === undefined || !(id in record)) return record;
  const out = { ...record };
  delete out[id];
  return out;
}

/** A host field: monospace, no autofill. */
function HostInput(props: Omit<InputProps, 'mono' | 'autoComplete'>) {
  return <Input {...props} mono autoComplete="off" />;
}

/**
 * What a map row (or "Add a node") holds that the map can't take: the host field's text exactly as
 * typed, and the port; `as`, the address an explicit commit (Enter, "Move <port> to Port") read it as,
 * when that moved a port off the text.
 */
interface Held extends Address {
  as?: Address;
}

/** The address a hold is judged as. */
const judged = (h: Held): Address => h.as ?? h;

/** `typed` as an explicit commit reads it (a port its host holds moved to its port), the split kept on the hold. */
function commitOf(typed: Address): Held {
  const as = committed(typed);
  return as === typed ? typed : { ...typed, as };
}

/**
 * A map's row ids after a write, by key: JavaScript puts an integer-like key (an all-digit host
 * without a port) before every other key, so a written map's rows need not be in the order the write
 * built them, and ids that follow positions would put one row's held text on another. Each id whose
 * key is still there stays with that key; the ids left (a renamed row's, an added row's) go to the
 * keys that came, in order; the new-node row's id stays last.
 */
function idsByKey(before: { keys: string[]; ids: number[] }, keys: string[], ids: number[]): number[] {
  const alive = new Set(ids.slice(0, -1));
  const kept = new Map<string, number>();
  before.keys.forEach((key, j) => {
    const id = before.ids[j];
    if (id !== undefined && alive.has(id) && keys.includes(key)) kept.set(key, id);
  });
  const placed = new Set(kept.values());
  const rest = ids.slice(0, -1).filter((id) => !placed.has(id));
  const out = keys.map((key) => kept.get(key) ?? rest.shift() ?? -1);
  return [...out, ids.at(-1) ?? -1];
}

const sameList = <T,>(a: readonly T[], b: readonly T[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** What a paste of a list did not add: addresses the list already has (a map), and lines that hold more than addresses. */
interface Skipped {
  dup: string[];
  bad: string[];
}

const NOTHING_SKIPPED: Skipped = { dup: [], bad: [] };

/** How many of them a message names, before it only counts. */
const NAMED = 5;
const named = (texts: string[]): string =>
  [...texts.slice(0, NAMED).map((text) => `"${text}"`), ...(texts.length > NAMED ? [t('up.nodes.skippedMore', { count: texts.length - NAMED })] : [])].join(', ');

/** Puts `text` into a field where its cursor is, as a paste does; React hears of it as of typed text. */
function insert(field: HTMLInputElement, text: string) {
  field.setRangeText(text, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * The editing table. Typing writes at once whenever the text is something the list can hold: any host
 * in an array; in a map, an address that is a valid key and that no other row has. Text a map can't
 * hold is held in the row's fields exactly as typed, flagged with why and what to do, and Save is refused
 * naming the node: an address another row has (the row goes back to its address from before the edit, a
 * row this edit added back to "Add a node" while nothing else was typed into it; the user changes it or
 * keeps both, which stores an array); an all-digit host without a port (JavaScript would move an integer
 * key to the top of the map under the cursor); a host with a stray colon (not an IPv6 address) or, beside a
 * port, an open bracket; a held address whose clash another row's edit resolved. An IPv6 address, half of which
 * is often one already, shows as typed beside its bracketed key. Leaving a node's field writes nothing and never
 * splits or rewrites what it shows. Enter is the explicit commit: in a host holding a port it moves the port to
 * Port, in a held map row it takes what the row holds (an all-digit host as the host name), in "Add a
 * node" it adds the node; "Move <port> to Port" does what Enter does. A node begun in "Add a node" takes the
 * port its host holds however it is committed, by leaving the field too (`begun`): no host name holds ":",
 * and `web:8080` stored as one gets every request a 503. A result another row has is not written: the field
 * stays as typed, held as a duplicate. A paste of one address goes in at the cursor and is judged as typed
 * text; a paste of a list adds a node for each address, judged as Enter in "Add a node" judges it (see paste). A change that turns the map into an array (a priority other than 0, "Keep
 * both") ends no other row's hold: what a row holds stays held in the array, which takes it on Enter or
 * when more is typed (a hold ends only when its own text is resolved).
 */
export function NodesTable({ value, onChange, issues, subsystem }: SectionProps) {
  const locked = useLocked();
  const phone = usePhone();
  // Both end with the editing session (Save, Discard): nothing held may come back on the next Edit.
  /** What map rows (or the new-node field) hold that the map can't take, by row id. */
  const [held, setHeld] = useEditingState<Record<number, Held>>({});
  const [skipped, setSkipped] = useEditingState<Skipped>(NOTHING_SKIPPED);
  /**
   * A map row's host as the user typed it, where its key reads it otherwise (an IPv6 address, bracketed
   * in the key): shown while the row's key is still that one, until the editing session ends.
   */
  const [typedAs, setTypedAs] = useEditingState<Record<number, { text: string; key: string }>>({});
  /** The node begun in "Add a node" whose host has not been left since, by row id. */
  const [begun, setBegun] = useEditingState<number | undefined>(undefined);
  /**
   * Each map row's address before the edit in progress, by row id ('new' for a row this edit added): what
   * a duplicate goes back to. The edit ends when its fields are left with nothing held there.
   */
  const start = useRef<Record<number, Address | 'new'>>({});
  useEffect(() => {
    if (locked) start.current = {};
  }, [locked]);
  const rows = rowsOf(value.nodes);
  const fresh = rows.length;
  /** The rows' ids, then the new-node row's. */
  const [positional, setIds] = useRowIds(rows.length + 1);
  // A map's ids follow its keys (idsByKey): a write that put an integer-like key first moves no id.
  const keys = isObj(value.nodes) ? rows.map((row) => row.addr ?? '') : undefined;
  const [seen, setSeen] = useState<{ keys: string[]; ids: number[] }>();
  const ids = keys && seen && !sameList(seen.keys, keys) && positional.length === keys.length + 1 ? idsByKey(seen, keys, positional) : positional;
  if (keys && (!seen || !sameList(seen.keys, keys) || !sameList(seen.ids, ids))) {
    setSeen({ keys, ids });
    if (!sameList(ids, positional)) setIds(ids);
  }
  const idOf = (i: number): number => ids[i] ?? -1;
  /** Whether row `i`'s host is still being typed as a new node ("Add a node" itself included). */
  const isNew = (i: number): boolean => i === fresh || begun === idOf(i);
  /**
   * The row that already has the address row `i` holds (computed from the rows now, so it follows
   * removals); -1 if none, and always in an array, which holds one address twice.
   */
  const otherOf = (i: number): number => {
    const h = held[idOf(i)];
    if (!h || !isObj(value.nodes)) return -1;
    const at = judged(h);
    // One no key can hold is no address yet: nothing can have it.
    if (unkeyable(at)) return -1;
    const key = addrOf(at.host, at.port);
    return rows.findIndex((row, j) => j !== i && (row.addr ?? addrOf(row.host ?? '', row.port)) === key);
  };
  // What the fields show but the upstream doesn't have yet: Save waits for it (usePending).
  const heldRows = ids.flatMap((id, i) => {
    const h = held[id];
    return h ? [{ i, h }] : [];
  });
  usePending(
    heldRows.length === 0
      ? undefined
      : heldRows
          .map(({ i, h }) => {
            const node = i === fresh ? t('up.pending.newNode') : t('up.pending.node', { n: i + 1 });
            const at = judged(h);
            // Text that is no address the map could hold is named as typed.
            const addr = unkeyable(at) ? h.host : addrOf(at.host, at.port);
            if (at.host === '') return t('up.pending.noHost', { node });
            return otherOf(i) >= 0 ? t('up.pending.duplicate', { node, addr }) : t('up.pending.unsaved', { node, addr });
          })
          .join('; '),
  );
  /** The port an empty one stands for, if any. */
  const schemePort = portByScheme(value.scheme, subsystem);
  const shares = sharesOf(rows, typeof value.type === 'string' ? value.type : undefined, schemePort);
  // APISIX stores a node without a port whatever the scheme, so where it fills none in that is said, and blocks nothing.
  const portless = (row: NodeRow, i: number): boolean => row.port === undefined && !isNew(i) && schemePort === undefined;
  // So is a node without a host, which a map can hold (an array's is an issue): APISIX leaves it out.
  const map = isObj(value.nodes);
  const hostless = (row: NodeRow, i: number): boolean => map && !row.host && !isNew(i);
  const notes = (
    <>
      {rows.some(hostless) && <p className="up-warn">{t('up.nodes.noHost')}</p>}
      {rows.some(portless) && <p className="up-warn">{t('up.nodes.noPort')}</p>}
    </>
  );
  if (locked) {
    return (
      <>
        <LockedNodes rows={rows} shares={shares} />
        {notes}
      </>
    );
  }

  const issue = (i: number, field: string) => issueAt(issues, `nodes.${i}.${field}`);
  const stored = (i: number): Address => ({ host: rows[i]?.host ?? '', port: rows[i]?.port });
  const shown = (i: number): Address => held[idOf(i)] ?? stored(i);
  const hold = (i: number, h: Held | undefined) => {
    const id = idOf(i);
    setHeld((prev) => {
      const next = { ...prev };
      if (h) next[id] = h;
      else delete next[id];
      return next;
    });
  };
  /** After `rows` became `count` rows by nodes added at the end: the new-node row's id goes to the first of them. */
  const appendedFromNew = (count: number) => setIds((prev) => [...prev, ...freshIds(count)]);
  const write = (up: Obj) => {
    setSkipped(NOTHING_SKIPPED);
    onChange(up);
  };

  /** An IPv6 host written to a map is bracketed in its key: the field keeps showing it as typed, so the next key goes on from there. */
  function showAsTyped(id: number, { host, port }: Address) {
    setTypedAs((prev) => {
      const next = without(prev, id);
      if (isIpv6(host) && !host.startsWith('[')) next[id] = { text: host, key: addrOf(host, port) };
      return next;
    });
  }

  /**
   * Map row `i` at the address `h` is judged as: the draft after it. Refused, the row holds `h` (its text
   * as typed); a duplicate goes back to the row's address from before the edit (a row this edit added,
   * back to "Add a node"), so the address another row has is never written. `commitDigits`: an explicit
   * commit, which takes an all-digit host. `leaving`: a row this edit added stays, as the user is on the
   * way to another of its fields.
   */
  function placeAddress(i: number, h: Held, commitDigits: boolean, leaving: boolean): { up: Obj; ok: boolean } {
    const id = idOf(i);
    start.current[id] ??= stored(i);
    const address = judged(h);
    const edit = setMapAddress(value, i, address, { commitDigits });
    if (edit.ok) {
      hold(i, undefined);
      showAsTyped(id, address);
      return { up: edit.up, ok: true };
    }
    hold(i, h);
    if (edit.reason === 'duplicate') {
      const before = start.current[id];
      // A node this edit added goes back to being the new-node row, which shows what it holds, only while
      // nothing else was typed into it (it has no port and the default weight) and "Add a node" holds
      // nothing of its own (Codex final pass 2b, V3: its text and hold would go): otherwise it stays, at its
      // last good address, holding the text as a duplicate, so nothing typed anywhere is lost.
      if (before === 'new' && !leaving && h.port === undefined && rows[i]?.weight === NEW_WEIGHT && !held[idOf(fresh)]) {
        setIds((prev) => [...withoutId(prev.slice(0, -1), i), id]);
        return { up: removeNode(value, i), ok: false };
      }
      if (before && before !== 'new') {
        const back = setMapAddress(value, i, before, { commitDigits: true });
        if (back.ok && !deepEqual(back.up.nodes, value.nodes)) return { up: back.up, ok: false };
      }
    }
    return { up: value, ok: false };
  }

  /** A map row's address edited (typed, or committed: `commitDigits`); true when it was written. */
  function editAddress(i: number, h: Held, commitDigits = false, leaving = false): boolean {
    const { up, ok } = placeAddress(i, h, commitDigits, leaving);
    if (up !== value) write(up);
    return ok;
  }

  /**
   * Text in the new-node field; true when a node was added. Typed, what the list can hold is added as it
   * is, and its host is being typed until it is left. `commit` (Enter, leaving or pasting `host:port`):
   * `host:port` is read as an address (committed) and an all-digit host is taken. A refusal holds the text
   * as typed.
   */
  function editNew(text: string, commit = false): boolean {
    if (text === '') {
      hold(fresh, undefined);
      return false;
    }
    if (!map) {
      // An array takes any host. What the field held (from before the list became an array) ends here;
      // Enter reads `host:port` as an address.
      const at = commit ? judged(commitOf({ host: text, port: undefined })) : { host: text, port: undefined };
      hold(fresh, undefined);
      if (!commit) setBegun(idOf(fresh));
      appendedFromNew(1);
      write(addNodes(value, [{ host: at.host, port: at.port, weight: NEW_WEIGHT }]).up);
      return true;
    }
    const typed: Address = { host: text, port: undefined };
    const h = commit ? commitOf(typed) : typed;
    const edit = addMapNode(value, judged(h), { commitDigits: commit });
    if (!edit.ok) {
      hold(fresh, h);
      return false;
    }
    hold(fresh, undefined);
    showAsTyped(idOf(fresh), judged(h));
    if (!commit) setBegun(idOf(fresh));
    start.current[idOf(fresh)] = 'new';
    appendedFromNew(1);
    write(edit.up);
    return true;
  }

  /**
   * Leaving a host or a port. A new node's host gives the port it holds to Port, as Enter does; else
   * nothing is written and nothing the fields show changes. With nothing held there, the edit in progress
   * ends: a duplicate typed later goes back to the address the row has then.
   */
  function leave(i: number, e: FocusEvent<HTMLInputElement>) {
    // The window lost focus, not the field (it still has it): the user is back in it next, maybe halfway through the port.
    if (document.activeElement === e.currentTarget) return;
    const id = idOf(i);
    const rests = isNew(i) && portInHost(hostText(i)) !== undefined ? movePort(i, true) : !held[id];
    if (begun === id) setBegun(undefined);
    if (rests) delete start.current[id];
  }

  /** "Keep both": the list becomes an array with the row at what it holds. Only that row's hold ends; another row's stays. */
  function keep(i: number) {
    const h = held[idOf(i)];
    if (!h) return;
    hold(i, undefined);
    start.current = {};
    if (i === fresh) appendedFromNew(1);
    write(keepBoth(value, i, judged(h)));
  }

  /** Removing a row discards what it held, with it. What adds a node is a field: only a key goes on to it, as for a finger the keyboard would come up. */
  function remove(i: number, click: MouseEvent<HTMLButtonElement>) {
    const body = click.currentTarget.closest('tbody');
    const id = idOf(i);
    removeEntry(click, i, {
      edit: () => {
        setHeld((prev) => without(prev, id));
        start.current = without(start.current, id);
        setIds((prev) => withoutId(prev, i));
        write(removeNode(value, i));
      },
      removes: () => body?.querySelectorAll<HTMLElement>('.up-table__actions > button:last-child') ?? [],
      adds: () => (click.detail === 0 ? body?.querySelector('input') : undefined),
    });
  }

  /** An edit that takes its own button away, or turns it off: focus goes on to the host of row `i`, for a key only too. */
  function toHost(i: number, { currentTarget, detail }: MouseEvent<HTMLButtonElement>, edit: () => void) {
    const body = currentTarget.closest('tbody');
    keepFocus(edit, () => (detail === 0 ? body?.rows[i]?.querySelector('input') : undefined));
  }

  /** A map takes one copy at a time, without a host: that is to be filled in. */
  function duplicate(i: number, click: MouseEvent<HTMLButtonElement>) {
    const next = duplicateNode(value, i);
    if (next === value) return;
    toHost(i + 1, click, () => {
      setIds((prev) => withNewIds(prev, i + 1, 1));
      write(next);
    });
  }

  /** The host row `i` shows (held text, a map host as typed, else the node's), and the port it holds, if any. */
  const hostText = (i: number): string => {
    const id = idOf(i);
    const h = held[id];
    if (h) return h.host;
    if (i === fresh) return '';
    const as = typedAs[id];
    return map && as && rows[i]?.addr === as.key ? as.text : (rows[i]?.host ?? '');
  };

  /**
   * Host text typed into an array row: written at once (an array takes any host), which ends a hold the
   * row had; a port it held (from before the list became an array) is written with it, as the field shows it.
   */
  function editArrayHost(i: number, text: string) {
    const h = held[idOf(i)];
    hold(i, undefined);
    const next = setNodeField(value, i, 'host', text);
    write(h ? setNodeField(next, i, 'port', h.port) : next);
  }

  /**
   * A port typed into an array row: written at once (an array takes any host and port), which ends a
   * hold the row had; the host it held (from before the list became an array) is written with it, as
   * the field shows it.
   */
  function editArrayPort(i: number, port: number | undefined) {
    const h = held[idOf(i)];
    hold(i, undefined);
    const next = h ? setNodeField(value, i, 'host', h.host) : value;
    write(setNodeField(next, i, 'port', port));
  }

  /**
   * Enter in a row's host field, the explicit commit: a host holding a port (`10.0.0.5:8080`,
   * `[::1]:9000`) does exactly what "Move <port> to Port" does, in either form; a held map row is placed
   * as it is judged (an all-digit host taken as the host name, an address whose clash has gone added);
   * a row still held from before the list became an array takes the address it holds, host and port as
   * its fields show them (or the port Enter moved off the text).
   */
  const enterCommits = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || composing(e)) return;
    const h = held[idOf(i)];
    setBegun(undefined);
    if (portInHost(hostText(i)) !== undefined) movePort(i);
    else if (h && map) editAddress(i, h, true);
    else if (h) {
      const at = judged(h);
      hold(i, undefined);
      write(setNodeField(setNodeField(value, i, 'host', at.host), i, 'port', at.port));
    } else return;
    e.preventDefault();
  };

  /**
   * "Move <port> to Port": the port a host holds goes to the node's port, in one change (an array row, a held
   * map row, the new-node field); true when it was written. `leaving`: see placeAddress.
   */
  function movePort(i: number, leaving = false): boolean {
    const text = hostText(i);
    if (i === fresh) return editNew(text, true);
    if (map) return editAddress(i, commitOf({ host: text, port: shown(i).port }), true, leaving);
    const split = committed({ host: text, port: shown(i).port });
    hold(i, undefined);
    write(setNodeField(setNodeField(value, i, 'host', split.host), i, 'port', split.port));
    return true;
  }

  /**
   * A paste into a host field (a row's or "Add a node"). One address, or any text without a separator,
   * goes in where the cursor is, as any paste does, without the space a copy brought along, and is then
   * judged as typed text; `host:port` into an empty "Add a node" is a whole node, and is read as Enter
   * reads it there. A list (several addresses, or one with its weight: readNodeList) leaves the
   * field as it was and becomes one node each, added at the end in one change, each judged as Enter judges
   * "Add a node" (`host:port` read as an address, an all-digit host taken). An address the list already has or
   * that came earlier in the paste is not added, and is named; so is a line that holds anything else.
   */
  function paste(i: number, e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    const words = wordsOf(text);
    if (words.length < 2) {
      const [word = ''] = words;
      if (i === fresh && hostText(i) === '' && portInHost(word) !== undefined) {
        e.preventDefault();
        if (!map && hasNode(value, committed({ host: word, port: undefined }), schemePort)) setSkipped({ dup: [word], bad: [] });
        else editNew(word, true);
        return;
      }
      if (word === text) return;
      e.preventDefault();
      insert(e.currentTarget, word);
      return;
    }
    e.preventDefault();
    const { nodes, bad } = readNodeList(text);
    let up = value;
    let added = 0;
    const left: Skipped = { dup: [], bad };
    for (const node of nodes) {
      if (map) {
        const edit = addMapNode(up, node, { commitDigits: true, weight: node.weight });
        if (!edit.ok) {
          left.dup.push(node.text);
          continue;
        }
        up = edit.up;
      } else if (hasNode(up, { host: node.host, port: node.port }, schemePort)) {
        left.dup.push(node.text);
        continue;
      } else {
        up = addNodes(up, [{ host: node.host, port: node.port, weight: node.weight ?? NEW_WEIGHT }]).up;
      }
      added++;
    }
    // The new nodes get new ids before the new-node row's: no field's text or focus moves.
    if (added > 0) {
      setIds((prev) => withNewIds(prev, prev.length - 1, added));
      onChange(up);
    }
    setSkipped(left);
  }

  /**
   * An array node whose host holds a stray colon: APISIX takes it (the host pattern allows ':' for
   * IPv6, schema_def.lua 57 host_def_pat, 346) but looks the whole text up as a name, so it gets a
   * hint, which disables nothing; a new node's only once it is left, as its port may be next, and goes to
   * Port then. A map row typed here can't hold one (it is held: heldMessage), but a stored key can, and it can
   * be without a host, or have one no name or address is written like (a space in it): APISIX checks no key.
   */
  const hostHint = (row: NodeRow, i: number): string | undefined => {
    if (hostless(row, i)) return t('up.nodes.needsHost');
    if (isNew(i)) return undefined;
    const host = hostText(i);
    if (map && !HOST.test(host)) return t('up.nodes.hostNoName');
    // Stored so by another client: typed here, the key has the brackets (addrOf).
    if (row.addr !== undefined && isIpv6(row.addr) && !row.addr.startsWith('[')) return t('up.issue.ipv6Brackets', { host: row.addr });
    const port = portInHost(host);
    return port !== undefined ? t('up.nodes.hostHasPort', { port }) : strayColon(host) ? t('up.nodes.hostColon') : undefined;
  };
  /**
   * Why a map row (or the new-node field) holds what it shows, and what to do, judged from the rows now
   * (a clash another row's edit resolved is judged again): every held field is flagged, so a refused
   * Save has it to focus. Not `host:port` while it is being typed as a new node: leaving it, as a Save does
   * first, takes it.
   */
  const heldMessage = (i: number): string | undefined => {
    const h = held[idOf(i)];
    if (!h) return undefined;
    // Held from before the list became an array (a priority, "Keep both"), which can take it: Enter does.
    if (!map) return notYet(i);
    if (isNew(i) && h.as === undefined && portInHost(h.host) !== undefined) return undefined;
    const at = judged(h);
    const other = otherOf(i);
    if (other >= 0) return t(at.host === '' ? 'up.nodes.needsHostToo' : 'up.nodes.dupOf', { n: other + 1 });
    if (unkeyable(at)) return t('up.nodes.colonHeld');
    if (at.port === undefined && /^\d+$/.test(at.host)) return t('up.nodes.digitsHeld');
    return notYet(i);
  };
  /** What Enter does with what a field holds: "Add a node" adds it; a node's row takes it as its address. */
  const notYet = (i: number): string => t(i === fresh ? 'up.nodes.heldNotYet' : 'up.nodes.heldReplace');
  /** The "Move <port> to Port" action, for a node's host that holds a port the row can take (in a map, text held for its stray colon). */
  const moveButton = (i: number) => {
    const port = portInHost(hostText(i));
    const h = held[idOf(i)];
    const colonHeld = h !== undefined && h.as === undefined && strayColon(h.host);
    if (port === undefined || isNew(i) || (map && !colonHeld)) return null;
    return (
      <Button size="sm" className="up-keep" aria-label={t('up.nodes.movePortN', { port, n: i + 1 })} onClick={(e) => toHost(i, e, () => movePort(i))}>
        {t('up.nodes.movePort', { port })}
      </Button>
    );
  };

  /** A held duplicate's button that keeps both (not of two that wait for a host). */
  const keepButton = (i: number) =>
    otherOf(i) >= 0 &&
    hostText(i) !== '' && (
      <>
        <Button
          size="sm"
          className="up-keep"
          aria-label={i === fresh ? t('up.nodes.keepBothNew') : t('up.nodes.keepBothN', { n: i + 1 })}
          title={t('up.nodes.keepBothTitle')}
          onClick={(e) => toHost(i, e, () => keep(i))}
        >
          {t('up.nodes.keepBoth')}
        </Button>
        {/* No pointer hovers there to read the title. */}
        {phone && <p className="up-help">{t('up.nodes.keepBothTitle')}</p>}
      </>
    );

  const nodeRow = (row: NodeRow, i: number) => {
    const n = i + 1;
    const address = shown(i);
    const copyable = canDuplicate(value, i);
    const copy = (
      <Button
        variant="ghost"
        size="sm"
        icon={<Copy size={14} />}
        aria-label={t('up.nodes.duplicateN', { n })}
        title={copyable ? undefined : t('up.nodes.duplicateTaken')}
        disabled={!copyable}
        onClick={(e) => duplicate(i, e)}
      />
    );
    const tools = (
      <td className="up-table__actions">
        {phone && !copyable ? (
          <Tooltip tap content={t('up.nodes.duplicateTaken')}>
            <span className="ed-tipwrap">{copy}</span>
          </Tooltip>
        ) : (
          copy
        )}
        <Button variant="ghost" size="sm" icon={<X size={15} />} aria-label={t('up.nodes.removeN', { n })} onClick={(e) => !isSecondTouch(e) && remove(i, e)} />
      </td>
    );
    return (
      <tr key={idOf(i)}>
        {/* On a phone a node is a block, its tools at the top right, and read first. The fields keep their places
            here, so they are the same elements in both layouts. data-label: the cell's name there, where the
            header row is not shown (upstream.css). */}
        {phone && tools}
        <td className="up-table__host" data-label={t('up.nodes.hostN', { n })}>
          <HostInput
            aria-label={t('up.nodes.hostN', { n })}
            value={hostText(i)}
            error={heldMessage(i) ?? issue(i, 'host')}
            help={hostHint(row, i)}
            onChange={(e) => (map ? editAddress(i, { host: e.target.value, port: address.port }) : editArrayHost(i, e.target.value))}
            onKeyDown={enterCommits(i)}
            onBlur={(e) => leave(i, e)}
            onPaste={(e) => paste(i, e)}
          />
          {keepButton(i)}
          {moveButton(i)}
        </td>
        <td className="up-table__num" data-label={t('up.nodes.port')}>
          <NumberInput
            aria-label={t('up.nodes.portN', { n })}
            mono
            integer
            min={1}
            max={65535}
            // A held address shows its port in either form, also once the list became an array.
            value={map || held[idOf(i)] ? address.port : row.port}
            error={issue(i, 'port')}
            help={portless(row, i) ? t('up.nodes.needsPort') : undefined}
            // A port edit keeps the host as the field shows it (an IPv6 address as typed, not bracketed).
            onChange={(v) => (map ? editAddress(i, { host: hostText(i), port: v }) : editArrayPort(i, v))}
            onBlur={(e) => leave(i, e)}
          />
        </td>
        <td className="up-table__num" data-label={t('up.nodes.weight')}>
          <NumberInput
            aria-label={t('up.nodes.weightN', { n })}
            integer
            min={0}
            value={row.weight}
            error={issue(i, 'weight')}
            onChange={(v) => write(setNodeField(value, i, 'weight', v))}
          />
        </td>
        <td className="up-table__num" data-label={t('up.nodes.priority')}>
          <NumberInput
            aria-label={t('up.nodes.priorityN', { n })}
            integer
            placeholder="0"
            value={row.priority}
            error={issue(i, 'priority')}
            onChange={(v) => {
              const next = setNodeField(value, i, 'priority', v);
              if (next === value) return;
              // A priority turns a map into an array; what any row holds stays held, its hold ending only
              // when its own text is resolved (an array takes it on Enter or more typing).
              write(next);
            }}
          />
        </td>
        {shares && (
          <td className="up-table__share" data-label={t('up.nodes.share')}>
            <ShareCell share={shares[i]} />
          </td>
        )}
        {!phone && tools}
      </tr>
    );
  };

  // Keyed in one list with the node rows: typing here turns this row (its id) into node n+1 in
  // place, so the field keeps focus. It spans host, port and weight; the cells after stay empty.
  const newRow = (
    <tr key={idOf(fresh)} className="up-table__new">
      {/* Where a node has its tools on a phone: the field keeps its place, and with it focus, as it becomes one. */}
      {null}
      <td className="up-table__host" colSpan={3} data-label={t('up.nodes.add')}>
        <HostInput
          aria-label={t('up.nodes.new')}
          value={held[idOf(fresh)]?.host ?? ''}
          placeholder={t(phone ? 'up.nodes.newPlaceholderPhone' : 'up.nodes.newPlaceholder')}
          error={heldMessage(fresh)}
          onChange={(e) => editNew(e.target.value)}
          // Enter adds what the field holds, `host:port` read as an address; leaving it adds `host:port` only.
          onKeyDown={(e) => {
            const text = held[idOf(fresh)]?.host;
            if (e.key !== 'Enter' || composing(e) || text === undefined) return;
            e.preventDefault();
            editNew(text, true);
          }}
          onBlur={(e) => leave(fresh, e)}
          onPaste={(e) => paste(fresh, e)}
        />
        {keepButton(fresh)}
      </td>
      <td colSpan={shares ? 3 : 2} />
    </tr>
  );

  return (
    <>
      <table className="up-table" onClick={phone ? focusLabelled : undefined}>
        <Head priority shares={shares !== undefined} actions />
        <tbody>{[...rows.map(nodeRow), newRow]}</tbody>
      </table>
      {notes}
      {skipped.dup.length > 0 && <IssueLine message={t('up.nodes.skipped', { list: named(skipped.dup) })} />}
      {skipped.bad.length > 0 && <IssueLine message={t('up.nodes.skippedBad', { list: named(skipped.bad) })} />}
    </>
  );
}
