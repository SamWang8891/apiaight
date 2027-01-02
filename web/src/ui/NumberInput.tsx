import { useState, type ComponentProps, type KeyboardEvent } from 'react';
import { t } from '../i18n';
import { DECIMAL_TEXT, exactly } from './decimal';
import { Field, type FieldProps } from './Field';
import { nameOfField, useFieldIds } from './fieldIds';
import { useLocked } from './LockContext';
import { usePending } from './PendingContext';
import { usePhone } from './phone';
import { holdsPrivateKey, withoutPrivateKeys } from './privateKeys';
import { ReadOnlyValue } from './ReadOnly';
import './input.css';

export type NumberInputProps = Omit<
  ComponentProps<'input'>,
  'value' | 'onChange' | 'type' | 'min' | 'max' | 'step' | 'children'
> &
  FieldProps & {
    value: number | undefined;
    /** A number, or undefined when the field is cleared. Text that is not a number is not emitted. */
    onChange: (v: number | undefined) => void;
    min?: number;
    max?: number;
    /** Arrow Up/Down step; default 1. */
    step?: number;
    integer?: boolean;
    mono?: boolean;
    /** How a refused Save names the field while it shows text that is not a number; default: the label (if text) or aria-label. */
    fieldName?: string;
  };

type Problem = 'invalid' | 'whole' | 'inexact';
type Parsed = { ok: true; value: number | undefined } | { ok: false; message: string; problem: Problem };

function parse(text: string, integer: boolean | undefined): Parsed {
  const s = text.trim();
  if (s === '') return { ok: true, value: undefined };
  const n = Number(s);
  if (!DECIMAL_TEXT.test(s) || !Number.isFinite(n)) return { ok: false, message: t('ui.number.invalid'), problem: 'invalid' };
  if (integer && !Number.isInteger(n)) return { ok: false, message: t('ui.number.integer'), problem: 'whole' };
  // The number emitted must be the one shown, not a rounded one (more digits than a double keeps,
  // e.g. most integers past 2^53). Text that reads back as the same number is emitted: "1.50", "1e3",
  // ".5", and big integers a double holds exactly (2^53, 1e19).
  if (!exactly(s, n)) return { ok: false, message: t('ui.number.inexact'), problem: 'inexact' };
  return { ok: true, value: n };
}

const HELD: Record<Problem, string> = { invalid: 'ui.pending.notNumber', whole: 'ui.pending.notInteger', inexact: 'ui.pending.inexact' };

const format = (n: number | undefined): string => (n === undefined ? '' : String(n));

/** The decimals of a number as it is written, 1e-7 included; no more than toFixed takes. */
function decimals(n: number): number {
  const [digits = '', exponent = '0'] = String(n).split('e');
  return Math.min(100, Math.max(0, (digits.split('.')[1] ?? '').length - Number(exponent)));
}

export function NumberInput({
  label, help, error, required, htmlFor, mono, id, value, onChange, min, max, step = 1, integer, fieldName, className, onKeyDown, onBlur, ...native
}: NumberInputProps) {
  const locked = useLocked();
  const phone = usePhone();
  // The text being edited, which may be mid-way ("-", "1.") or invalid ("abc").
  const [draft, setDraft] = useState(() => format(value));
  // The value `draft` was last reconciled with; a different incoming value replaces the draft.
  const [shown, setShown] = useState(value);
  if (!Object.is(value, shown)) {
    setShown(value);
    const parsed = parse(draft, integer);
    // Text that holds Save stays as typed: a value from outside never replaces it behind the user's back.
    if (parsed.ok ? !Object.is(parsed.value, value) : draft === format(shown)) setDraft(format(value));
  }

  const parsed = parse(draft, integer);
  // Text that is not a number is shown but not emitted: Save waits until it is one, or is cleared. Not when it is
  // how the value itself reads (a fraction APISIX stored in a switched-off plugin): nobody typed that. The
  // message never quotes a private key (fix round 1, Y2): its words stand in for it, as once the box is left.
  const named = nameOfField(fieldName, label, native['aria-label']);
  usePending(locked || parsed.ok || draft === format(value) ? undefined : t(HELD[parsed.problem], { field: named, text: withoutPrivateKeys(draft, t('ssl.pem.marker')).trim() }), error);
  const rangeError =
    parsed.ok && parsed.value !== undefined
      ? min !== undefined && parsed.value < min
        ? t('ui.number.min', { min })
        : max !== undefined && parsed.value > max
          ? t('ui.number.max', { max })
          : undefined
      : undefined;
  const shownError = error ?? (parsed.ok ? rangeError : parsed.message);
  const ids = useFieldIds(id ?? htmlFor, { help, error: shownError });
  const field = { label, help, error: shownError, required, htmlFor: locked ? undefined : ids.id };

  if (locked) {
    return (
      <Field {...field} error={error}>
        <ReadOnlyValue mono={mono} className="ui-number">
          {format(value)}
        </ReadOnlyValue>
      </Field>
    );
  }

  function edit(text: string) {
    setDraft(text);
    const next = parse(text, integer);
    if (next.ok) onChange(next.value);
  }

  function stepBy(e: KeyboardEvent<HTMLInputElement>) {
    onKeyDown?.(e);
    if (e.defaultPrevented || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const base = parsed.ok ? (parsed.value ?? 0) : (value ?? 0);
    let next = Number((base + (e.key === 'ArrowUp' ? step : -step)).toFixed(Math.max(decimals(step), decimals(base))));
    if (integer) next = e.key === 'ArrowUp' ? Math.floor(next) : Math.ceil(next);
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    // Not the same text again: React would put that back over the next value from outside.
    if (format(next) !== draft) setDraft(format(next));
    onChange(next);
  }

  return (
    <Field {...field}>
      <input
        {...native}
        id={ids.id}
        type="text"
        role="spinbutton"
        // An iPhone's keypads have no minus: where one may be needed, a phone gets the keyboard that has all the signs.
        inputMode={phone && (min === undefined || min < 0) ? 'text' : integer ? 'numeric' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        required={required}
        aria-valuenow={parsed.ok ? parsed.value : undefined}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={ids.describedBy}
        onChange={(e) => edit(e.target.value)}
        onKeyDown={stepBy}
        onBlur={(e) => {
          // Leaving the box: text not taken stays, held (addendum rule 20), but a private key in it is
          // taken out of the page, its words in its place (fix round 1, Y2). Such text is never a number.
          if (holdsPrivateKey(draft)) setDraft(withoutPrivateKeys(draft, t('ssl.pem.marker')));
          onBlur?.(e);
        }}
        className={['ui-input ui-number', mono && 'mono', className].filter(Boolean).join(' ')}
      />
    </Field>
  );
}
