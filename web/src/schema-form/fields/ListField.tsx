import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { Obj } from '../../api/types';
import { canonical } from '../../editor/json';
import { t } from '../../i18n';
import { isObj } from '../../schema/refs';
import { Button, useLocked } from '../../ui';
import { focusLabelled } from '../../ui/blockLabel';
import { isSecondTouch } from '../../ui/doubleTap';
import { errorId, helpId, useFieldIds } from '../../ui/fieldIds';
import { usePhone } from '../../ui/phone';
import type { ArrayNode, Node, ObjectPart } from '../analyze';
import { holdsPrivateKey, isNeverShownName, isSecretEntry } from '../../schema/secrets';
import { useFieldError, useFieldId, useLatest } from '../context';
import { blankOf, joinPath, type Key } from '../model';
import { ErrorLine, FieldLabel, GroupHelp, RequiredMark } from './chrome';
import { keepFocus } from './focus';
import { useFieldHelp } from './help';
import { NodeField } from './NodeField';
import { ObjectBody } from './ObjectField';
import type { FieldProps } from './types';

type ListNode = Extract<ArrayNode, { kind: 'array-object' }>;

const NO_ITEMS: unknown[] = [];

let lastKey = 0;
const freshKeys = (n: number) => Array.from({ length: n }, () => ++lastKey);

/** The keys of `next`, read from outside: each item keeps the key it had in `items` (the order of its own keys may differ), a new one gets a fresh key. */
function keysByItem(items: unknown[], keys: number[], next: unknown[]): number[] {
  const textOf = (item: unknown) => JSON.stringify(canonical(item)) ?? '';
  const known = new Map<string, number[]>();
  items.forEach((item, i) => {
    const key = keys[i];
    const text = textOf(item);
    if (key !== undefined) known.set(text, [...(known.get(text) ?? []), key]);
  });
  return next.map((item) => known.get(textOf(item))?.shift() ?? ++lastKey);
}

/**
 * Stable React keys for the rows, so a moved row keeps its own state (an open group, a draft). Locked, the
 * items change from outside only, where one may have gone from among them: a key kept by its place would
 * show the secret of an item because the one before it was asked for.
 */
function useRowKeys(items: unknown[], locked: boolean) {
  const [keys, setKeys] = useState(() => freshKeys(items.length));
  const [seen, setSeen] = useState(items);
  let next = keys;
  if (seen !== items) {
    setSeen(items);
    if (locked) next = keysByItem(seen, keys, items);
  }
  if (next.length < items.length) next = [...next, ...freshKeys(items.length - next.length)];
  else if (next.length > items.length) next = next.slice(0, items.length);
  if (next !== keys) setKeys(next);
  return { keys: next, setKeys };
}

/** The buttons of row `index` of the list whose rows are in `items`: up, down, Remove (not those of a list inside the row). */
const rowButtons = (items: HTMLElement | null, index: number): HTMLButtonElement[] => [
  ...(items?.children[index]?.querySelectorAll<HTMLButtonElement>(':scope > .sf-row__actions > button, :scope > .sf-card__head > .sf-row__actions > button') ?? []),
];

/** The fields an item's form has (its own, those of its conditions and of its object forms), by key, and whether each is a secret one. */
function itemFields(item: Node): Map<string, boolean> {
  const fields = new Map<string, boolean>();
  const collect = (part: ObjectPart) => {
    for (const p of part.props) fields.set(p.key, fields.get(p.key) === true || ((p.node.kind === 'string' || p.node.kind === 'number') && p.node.secret === true));
    for (const c of part.conditionals) [c.then, c.else].forEach((x) => x && collect(x));
  };
  if (item.kind === 'object') collect(item);
  if (item.kind === 'variant') item.options.forEach((o) => o.node.kind === 'object' && collect(o.node));
  return fields;
}

/**
 * A short "host=127.0.0.1, port=6379" of a row's first scalar values, for its header; never a secret,
 * never what is never shown: a never-shown name's value, or text holding a PEM private key, stored or
 * typed (Codex final pass, fix round 1, Y1). A key that is no field of the form is judged as a map's is,
 * as the JSON views judge it: it may be any header.
 */
function rowSummary(item: unknown, fields: Map<string, boolean>): string {
  if (!isObj(item)) return '';
  return Object.entries(item)
    .filter(([k, v]) => (v === null || typeof v !== 'object') && fields.get(k) !== true && !isSecretEntry(k, v, fields.has(k)) && !isNeverShownName(k) && !holdsPrivateKey(v))
    .slice(0, 3)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');
}

interface RowProps {
  item: Node;
  value: unknown;
  index: number;
  count: number;
  path: string;
  onItem: (index: Key, v: unknown) => void;
  onMove: (index: number, by: -1 | 1) => void;
  onRemove: (index: number) => void;
}

const Row = memo(function Row({ item, value, index, count, path, onItem, onMove, onRemove }: RowProps) {
  const locked = useLocked();
  const phone = usePhone();
  const id = useFieldId(path);
  // Of an object's form; any other shows the error at this path itself.
  const placed = useFieldError(path);
  const error = item.kind === 'object' ? placed : undefined;
  const n = index + 1;
  const emitObject = useCallback((next: Obj) => onItem(index, next), [onItem, index]);
  const actions = !locked && (
    <span className="sf-row__actions">
      <Button variant="ghost" size="sm" icon={<ArrowUp size={14} />} aria-label={t('sf.list.up', { n })} disabled={index === 0} onClick={() => onMove(index, -1)} />
      <Button
        variant="ghost"
        size="sm"
        icon={<ArrowDown size={14} />}
        aria-label={t('sf.list.down', { n })}
        disabled={index === count - 1}
        onClick={() => onMove(index, 1)}
      />
      <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} aria-label={t('sf.list.remove', { n })} onClick={(e) => !isSecondTouch(e) && onRemove(index)} />
    </span>
  );
  const label = t('sf.list.item', { n });
  const fields = useMemo(() => itemFields(item), [item]);

  // One-line items (a secret, a PEM) sit in a compact row; objects, maps and variants in a card.
  if (item.kind === 'string') {
    return (
      <div className="sf-row">
        {/* On a phone an item looks as a card does, its tools first; the field keeps its place here, so it is the
            same element in both layouts. data-label: the item's name there (schema-form.css). */}
        {phone && actions}
        <div className="sf-row__field" data-label={label}>
          <NodeField node={item} value={value} name={index} path={path} onChange={onItem} required ariaLabel={label} />
        </div>
        {!phone && actions}
      </div>
    );
  }
  return (
    <div
      className="sf-card"
      // Any other form is a group of its own, named as this item.
      role={item.kind === 'object' ? 'group' : undefined}
      aria-labelledby={item.kind === 'object' ? `${id}-label` : undefined}
      aria-describedby={error !== undefined ? errorId(id) : undefined}
    >
      <div className="sf-card__head">
        <span className="sf-card__title">
          <span className="sf-card__index" id={item.kind === 'object' ? `${id}-label` : undefined}>
            {label}
          </span>
          <span className="sf-card__summary mono">{rowSummary(value, fields)}</span>
        </span>
        {actions}
      </div>
      <div className="sf-card__body">
        {error !== undefined && <ErrorLine id={errorId(id)} message={error} />}
        {item.kind === 'object' ? (
          <ObjectBody node={item} value={value} path={path} emit={emitObject} />
        ) : (
          <NodeField node={item} value={value} name={index} path={path} onChange={onItem} required ariaLabel={label} />
        )}
      </div>
    </div>
  );
});

/**
 * An array of objects (or of maps, variants, multi-line or secret strings): one card per item with
 * Move up / Move down / Remove, and Add at the end. Removing the last item deletes the key unless the
 * list is required. Rows are never removed by anything but Remove.
 */
export function ListField({ node, value, name, path, onChange, prop, required, ariaLabel }: FieldProps<ListNode>) {
  const locked = useLocked();
  const phone = usePhone();
  const id = useFieldId(path);
  const error = useFieldError(path);
  const help = useFieldHelp(prop, node, value);
  const { describedBy } = useFieldIds(id, { help, error });
  const items: unknown[] = Array.isArray(value) ? (value as unknown[]) : NO_ITEMS;
  const { keys, setKeys } = useRowKeys(items, locked);
  const latestRef = useLatest({ items, keys, name, onChange, required });
  const itemsRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const emit = useCallback(
    (next: unknown[], nextKeys: number[]) => {
      const { name: key, onChange: change, required: needed } = latestRef.current;
      latestRef.current = { ...latestRef.current, items: next, keys: nextKeys };
      setKeys(nextKeys);
      change(key, next.length === 0 && !needed ? undefined : next);
    },
    [latestRef, setKeys],
  );
  const onItem = useCallback(
    (index: Key, v: unknown) => {
      const { items: cur, keys: ks } = latestRef.current;
      const next = [...cur];
      // A row emptied of everything stays a row: only Remove takes it away.
      next[Number(index)] = v === undefined ? blankOf(node.item) ?? null : v;
      emit(next, ks);
    },
    [latestRef, emit, node.item],
  );
  const onMove = useCallback(
    (index: number, by: -1 | 1) => {
      const { items: cur, keys: ks } = latestRef.current;
      const to = index + by;
      if (to < 0 || to >= cur.length) return;
      const swap = <T,>(list: T[]) => {
        const copy = [...list];
        [copy[index], copy[to]] = [copy[to] as T, copy[index] as T];
        return copy;
      };
      // The row takes its buttons along; at an end, one of its arrows goes dead.
      const arrows = () => {
        const [up, down] = rowButtons(itemsRef.current, to);
        return by < 0 ? [up, down] : [down, up];
      };
      keepFocus(() => emit(swap(cur), swap(ks)), () => arrows().find((b) => b?.disabled === false));
    },
    [latestRef, emit],
  );
  const onRemove = useCallback(
    (index: number) => {
      const { items: cur, keys: ks } = latestRef.current;
      const without = <T,>(list: T[]) => list.filter((_, i) => i !== index);
      keepFocus(() => emit(without(cur), without(ks)), () => rowButtons(itemsRef.current, index)[2] ?? addRef.current);
    },
    [latestRef, emit],
  );
  const add = () => {
    const { items: cur, keys: ks } = latestRef.current;
    emit([...cur, blankOf(node.item)], [...ks, ...freshKeys(1)]);
  };

  const key = prop?.key ?? ariaLabel ?? String(name);
  return (
    <div className="sf-list" role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
      <div className="sf-list__head">
        {prop ? (
          <span className="sf-list__label" id={`${id}-label`}>
            <FieldLabel name={key} title={prop.title} />
            {required && <RequiredMark />}
          </span>
        ) : (
          // Without a property of its own (a variant's form) the label above already names it.
          <span className="sf-sr-only" id={`${id}-label`}>
            {key}
          </span>
        )}
        {items.length > 0 && <span className="sf-list__count">{t(items.length === 1 ? 'sf.list.one' : 'sf.list.count', { count: items.length })}</span>}
      </div>
      {help !== undefined && <GroupHelp id={helpId(id)}>{help}</GroupHelp>}
      {error !== undefined && <ErrorLine id={errorId(id)} message={error} />}
      {locked && items.length === 0 && <span className="sf-empty">{t('ui.empty')}</span>}
      {items.length > 0 && (
        <div className="sf-list__items" ref={itemsRef} onClick={phone ? focusLabelled : undefined}>
          {items.map((item, i) => (
            <Row
              key={keys[i] ?? i}
              item={node.item}
              value={item}
              index={i}
              count={items.length}
              path={joinPath(path, i)}
              onItem={onItem}
              onMove={onMove}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
      {!locked && (
        <div>
          <Button
            ref={addRef}
            variant="secondary"
            size="sm"
            icon={<Plus size={14} />}
            aria-label={t('sf.list.addTo', { key })}
            aria-describedby={error !== undefined ? errorId(id) : undefined}
            onClick={add}
          >
            {t('sf.list.add')}
          </Button>
        </div>
      )}
    </div>
  );
}
