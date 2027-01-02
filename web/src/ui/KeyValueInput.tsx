import { Plus, X } from 'lucide-react';
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { t } from '../i18n';
import { Button } from './Button';
import { isSecondTouch } from './doubleTap';
import { Field, type FieldProps } from './Field';
import { errorId, helpId, nameOfField } from './fieldIds';
import { focusInView } from './focusInView';
import { useEditingState, useLocked } from './LockContext';
import { usePending } from './PendingContext';
import { changedEntry, commitEntry, entriesOf, entryHeld, entryRefusals, keepHeldRows, removeRow, type EntryRow, type EntryRules } from './entryRows';
import { Input } from './Input';
import { AS_TYPED, usePhone } from './phone';
import { ReadOnlyValue } from './ReadOnly';
import './collection.css';

export type KeyValueInputProps = FieldProps & {
  value: Record<string, string>;
  /**
   * The map in row order. A row whose key is empty or another row's leaves its last committed entry
   * in the map, in its place, until the key is good again (entryRows.ts); a row emptied completely,
   * or removed, takes its entry out.
   */
  onChange: (v: Record<string, string>) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  mono?: boolean;
  disabled?: boolean;
  /**
   * Why a key is not this map's to take, if it isn't (one with a field of its own): a row that comes
   * to it stays as typed, held. An entry stored under it can still be edited.
   */
  refuseKey?: (key: string) => string | undefined;
  /** How a refused Save names the field while a row holds input; default: the label (if text). */
  fieldName?: string;
  /**
   * The rows as they stand, after every change (before it renders too) and every render: what a
   * renderer taking over from this one starts from, so a row holding input is not lost (the schema
   * form's map, when a private key typed here needs its rows).
   */
  onRows?: (rows: readonly EntryRow<string>[]) => void;
  /** Whether an entry holds a secret (a credential's header): its value is then masked behind a reveal, in the locked state too. */
  secret?: (key: string, value: string) => boolean;
};

type Row = EntryRow<string>;

/** The marker of a key another row shows (the field's message names the key). */
const DUPLICATE = 'duplicate';
/** The marker of a row carried over a change of the value from outside (held until edited). */
const CARRIED = 'carried';
const RULES: EntryRules<string> = {
  duplicate: () => DUPLICATE,
  blank: (row) => row.key === '' && row.value === '',
  carried: () => CARRIED,
};

let lastRowId = 0;
/** A row; one made from an entry of the map has that entry as its last (it is in the map). */
const newRow = (key = '', value = '', fromMap = false): Row => ({ id: ++lastRowId, key, value, last: fromMap ? { key, value } : undefined });
/** One row per entry; an empty map gets one blank row, ready to type into (blank rows are not emitted). */
function toRows(map: Record<string, string>): Row[] {
  const rows = Object.entries(map).map(([k, v]) => newRow(k, v, true));
  return rows.length > 0 ? rows : [newRow()];
}

/** The rows for a map that came from outside, keeping the rows that hold input (never dropped) by the rules they were typed under. */
function rowsFor(map: Record<string, string>, rows: Row[], rules: EntryRules<string>): Row[] {
  const fresh = Object.entries(map).map(([k, v]) => newRow(k, v, true));
  const next = keepHeldRows(fresh, rows, rules);
  return next.length > 0 ? next : [newRow()];
}

function sameMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k, i) => k === bk[i] && a[k] === b[k]);
}

/** Whether a refusal is refuseKey's own message, not one of the markers. */
const isReason = (refusal: string | undefined): refusal is string => !!refusal && refusal !== DUPLICATE && refusal !== CARRIED;

/** What the rows hold that isn't in the map as shown (a value without a key, a repeated or refused key), as one message. */
function heldRows(rows: Row[], rules: EntryRules<string>, field: string): string | undefined {
  const refused = entryRefusals(rows, rules);
  const messages = rows.flatMap((row, i) => {
    const refusal = refused[i];
    if (!entryHeld(row, refusal, rules)) return [];
    if (refusal === CARRIED) return [t('ui.pending.kept', { field, n: i + 1 })];
    if (isReason(refusal)) return [t('ui.pending.problem', { field, problem: refusal })];
    return [refusal === '' ? t('ui.pending.noKey', { field, n: i + 1 }) : t('ui.pending.duplicateKey', { field, key: row.key })];
  });
  return messages.length > 0 ? messages.join('; ') : undefined;
}

/**
 * Editable rows of key/value pairs (labels, headers, vars). Locked: a two-column list. A row the map
 * leaves out though it holds something (a value without a key, a repeated or refused key) holds Save (usePending).
 */
export function KeyValueInput({ label, help, error, required, value, onChange, keyPlaceholder, valuePlaceholder, mono, disabled, refuseKey, fieldName, onRows, secret }: KeyValueInputProps) {
  const locked = useLocked();
  const phone = usePhone();
  const rules: EntryRules<string> = { ...RULES, refuseKey };
  // Rows being typed belong to the editing session: Save and Discard start them over from the value.
  const [rows, setRows] = useEditingState(() => toRows(value));
  // A value from outside that differs from what the rows say replaces the rows, but for rows that
  // hold something the map left out: those stay, as typed. What they hold is judged by the rules from
  // before it: a reason to refuse a key may have gone with the old value.
  const [synced, setSynced] = useState({ value, rules });
  if (value !== synced.value) {
    setSynced({ value, rules });
    if (!sameMap(entriesOf(rows, rules), value)) setRows(rowsFor(value, rows, synced.rules));
  }
  // The rows and the map last sent, as of the last change, also before it renders: every handler
  // reads them here, so two changes in one task build on each other, never on an older render's rows.
  const latest = useRef({ rows, sent: value });
  useLayoutEffect(() => {
    latest.current = { rows, sent: value };
    onRows?.(rows);
  });
  const [focus, setFocus] = useState<{ row: number } | { removedAt: number }>();
  const groupRef = useRef<HTMLDivElement>(null);
  /** The row whose value box has focus, and whether it masks: as it was when entered, so the box is not swapped under the cursor as its text changes. */
  const [entered, setEntered] = useState<{ row: number; masks: boolean }>();
  /** What the field's help and error are named after, so every input can be described by them. */
  const fieldId = useId();
  usePending(locked ? undefined : heldRows(rows, rules, nameOfField(fieldName, label, undefined)), error);

  useEffect(() => {
    if (!focus || !groupRef.current) return;
    const group = groupRef.current;
    // After a removal: the Remove button in its place, or the last one (there is always a row).
    const removes = [...group.querySelectorAll<HTMLElement>('.ui-kv__remove')];
    const target = 'row' in focus ? group.querySelector<HTMLElement>(`[data-row="${focus.row}"] .ui-kv__key`) : (removes[focus.removedAt] ?? removes.at(-1));
    focusInView(target);
  }, [focus]);

  if (locked) {
    const entries = Object.entries(value);
    return (
      <Field label={label} help={help} error={error} required={required}>
        {entries.length === 0 ? (
          <ReadOnlyValue>{undefined}</ReadOnlyValue>
        ) : (
          <dl className={mono ? 'ro-value ro-value--kv mono' : 'ro-value ro-value--kv'}>
            {entries.map(([k, v]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>{v === '' ? t('ui.empty') : secret?.(k, v) ? <Input secret mono={mono} value={v} /> : v}</dd>
              </Fragment>
            ))}
          </dl>
        )}
      </Field>
    );
  }

  /**
   * The one way the rows change (entryRows.ts rule 1): typing, leaving a row, adding, removing all
   * come here, and the map the rows make is sent whenever it differs from the value.
   */
  function update(next: Row[]) {
    // Nothing changed (leaving a row that commits nothing): no state update at all. A no-op update
    // still queued would be replayed over a later resync from outside and bring the old rows back.
    if (next === latest.current.rows) return;
    const { sent } = latest.current;
    const map = entriesOf(next, rules);
    const send = !sameMap(map, sent);
    latest.current = { rows: next, sent: send ? map : sent };
    onRows?.(next);
    setRows(next);
    if (send) onChange(map);
  }
  const current = () => latest.current.rows;
  /** Leaving a row: a good entry becomes the one the row keeps in the map while it later holds input. */
  const commit = (id: number) => update(commitEntry(current(), id, rules));

  const edit = (id: number, patch: Partial<Pick<Row, 'key' | 'value'>>) => update(current().map((r) => (r.id === id ? changedEntry({ ...r, ...patch }, rules) : r)));
  // A row that holds input is flagged on its key (a blank row is not): a repeated or refused key, a
  // value without a key, or a row carried over an outside change.
  const refused = entryRefusals(rows, rules);
  const duplicate = refused.map((r) => r === DUPLICATE);
  const noKey = refused.map((r, i) => r === '' && rows[i]?.value !== '');
  const carried = refused.map((r) => r === CARRIED);
  const shownError =
    error ??
    (carried.some(Boolean) ? t('ui.kv.kept') : duplicate.some(Boolean) ? t('ui.kv.duplicate') : (refused.find(isReason) ?? (noKey.some(Boolean) ? t('ui.kv.noKey') : undefined)));
  const inputClass = mono ? 'ui-input mono' : 'ui-input';
  const describedBy = shownError ? errorId(fieldId) : help ? helpId(fieldId) : undefined;
  const masks = (row: Row): boolean => (entered?.row === row.id ? entered.masks : (secret?.(row.key, row.value) ?? false));
  const valueBox = (row: Row, n: number) => {
    const box = {
      ...(phone ? AS_TYPED : undefined),
      id: idOf(row, 'value'),
      'aria-label': t('ui.kv.valueN', { n }),
      'aria-describedby': describedBy,
      placeholder: phone ? undefined : valueName,
      value: row.value,
      disabled,
      onChange: (e: ChangeEvent<HTMLInputElement>) => edit(row.id, { value: e.target.value }),
      onFocus: secret && (() => setEntered({ row: row.id, masks: masks(row) })),
      onBlur: () => {
        if (secret) setEntered(undefined);
        commit(row.id);
      },
    };
    return masks(row) ? <Input {...box} secret mono={mono} /> : <input {...box} className={`${inputClass} ui-kv__value`} spellCheck={false} autoComplete="off" />;
  };

  const add = !disabled && (
    <Button
      variant={phone ? 'secondary' : 'ghost'}
      size="sm"
      className="ui-kv__add"
      icon={<Plus size={13} />}
      // On a phone it comes up where the Remove of the last entry was.
      onClick={(e) => {
        if (isSecondTouch(e)) return;
        const row = newRow();
        update([...current(), row]);
        setFocus({ row: row.id });
      }}
    >
      {t('ui.kv.add')}
    </Button>
  );

  const remove = (row: Row, i: number) => (
    <Button
      variant="ghost"
      className="ui-kv__remove"
      icon={<X size={15} />}
      aria-label={t('ui.kv.remove', { n: i + 1 })}
      onClick={(e) => {
        if (isSecondTouch(e)) return;
        const rest = removeRow(current(), row.id, rules, (entry) => newRow(entry.key, entry.value, true));
        if (rest.length > 0) {
          update(rest);
          setFocus({ removedAt: i });
        } else {
          // Never zero rows: the last one is replaced by a blank one, focused.
          const blank = newRow();
          update([blank]);
          setFocus({ row: blank.id });
        }
      }}
    />
  );
  // On a phone an entry is a block: each field under its name, the button that removes it at the top, and "Add
  // entry" after the last one. The fields are the same elements there, so turning the phone keeps the one in use.
  const keyName = keyPlaceholder ?? t('ui.kv.key');
  const valueName = valuePlaceholder ?? t('ui.kv.value');
  const idOf = (row: Row, field: 'key' | 'value') => (phone ? `${fieldId}-${row.id}-${field}` : undefined);
  const name = (row: Row, field: 'key' | 'value') => (
    <label className="ui-kv__name" htmlFor={idOf(row, field)}>
      {field === 'key' ? keyName : valueName}
    </label>
  );

  return (
    <Field label={label} help={help} error={shownError} required={required} action={(!phone && add) || undefined} controlId={fieldId}>
      <div className="ui-kv" role="group" aria-label={typeof label === 'string' ? label : undefined} ref={groupRef}>
        {rows.map((row, i) => (
          <div className="ui-kv__row" key={row.id} data-row={row.id}>
            {phone && name(row, 'key')}
            {phone && !disabled && remove(row, i)}
            <input
              {...(phone ? AS_TYPED : undefined)}
              id={idOf(row, 'key')}
              className={`${inputClass} ui-kv__key`}
              aria-label={t('ui.kv.keyN', { n: i + 1 })}
              aria-invalid={duplicate[i] || noKey[i] || carried[i] || isReason(refused[i]) || undefined}
              aria-describedby={describedBy}
              placeholder={phone ? undefined : keyName}
              value={row.key}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => edit(row.id, { key: e.target.value })}
              onBlur={() => commit(row.id)}
            />
            {phone && name(row, 'value')}
            {valueBox(row, i + 1)}
            {!phone && !disabled && remove(row, i)}
          </div>
        ))}
        {phone && add}
      </div>
    </Field>
  );
}
