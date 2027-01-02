import { useState } from 'react';
import { t } from '../../i18n';
import { holdsPrivateKey } from '../../schema/secrets';
import { Input, NumberInput, Textarea, useEditingState, useLocked, useManyLines, usePending, type FieldProps as KitFieldProps } from '../../ui';
import type { NumberNode } from '../analyze';
import { useFallback, useFieldError, useFieldId, useFieldName } from '../context';
import { INEXACT, typedNumber } from '../model';
import { FieldLabel } from './chrome';
import { keepFocus } from './focus';
import { SecretText } from './SecretText';
import { useFieldHelp } from './help';
import { placeholderOf } from './hints';
import type { FieldProps } from './types';

/**
 * A number (bounds checked as typed; exclusive bounds of integers become inclusive ones). One that
 * also takes text (`["string","integer"]`, limit-count's count) is a text box that emits a number for
 * text that reads as one and is written the same, and text otherwise; for an object's ID
 * (grpc-transcode's proto_id) always the text (model.ts typedNumber). A number stored as an ID stays what
 * it is until someone changes it, with a note and a button that makes it text.
 */
export function NumberField({ node, value, name, path, onChange, prop, required, ariaLabel }: FieldProps<NumberNode>) {
  const locked = useLocked();
  const id = useFieldId(path);
  const error = useFieldError(path);
  const help = useFieldHelp(prop, node, value);
  const fieldName = useFieldName(path);
  const label = prop ? <FieldLabel name={prop.key} title={prop.title} /> : undefined;
  const common = { id, label, help, error, required, placeholder: placeholderOf(prop), 'aria-label': label ? undefined : ariaLabel };

  if (node.orText) {
    const emptyCounts = required && node.mayBeEmpty === true;
    const called = prop?.key ?? ariaLabel ?? '';
    const numericId = node.id === true && typeof value === 'number' && (
      <>
        <NumericId name={called} onText={() => keepFocus(() => onChange(name, String(value)), () => document.getElementById(id))} />
        {help}
      </>
    );
    return (
      <NumberOrText
        common={numericId ? { ...common, help: numericId } : common}
        fieldName={fieldName}
        path={path}
        name={called}
        node={node}
        value={value}
        locked={locked}
        emptyCounts={emptyCounts}
        onChange={(v) => onChange(name, v === undefined && emptyCounts ? '' : v)}
      />
    );
  }
  const step = node.integer ? 1 : 0;
  const min = node.min === undefined ? undefined : node.exclusiveMin ? (node.integer ? Math.floor(node.min) + step : undefined) : node.min;
  const max = node.max === undefined ? undefined : node.exclusiveMax ? (node.integer ? Math.ceil(node.max) - step : undefined) : node.max;
  return (
    <NumberInput
      {...common}
      fieldName={fieldName}
      integer={node.integer}
      min={min}
      max={max}
      value={typeof value === 'number' ? value : undefined}
      onChange={(v) => onChange(name, v)}
    />
  );
}

/** What is wrong with an object's ID stored as a number, and while editing a button that makes it text. */
function NumericId({ name, onText }: { name: string; onText: () => void }) {
  const locked = useLocked();
  return (
    <span className="sf-note-line">
      {t('sf.id.number')}
      {!locked && (
        <>
          {' '}
          <button type="button" className="sf-link" onClick={onText}>
            {t('sf.id.toText', { key: name })}
          </button>
        </>
      )}
    </span>
  );
}

const textOf = (value: unknown): string => (typeof value === 'number' || typeof value === 'string' ? String(value) : '');

/**
 * The text box of a number that also takes text. It shows what was typed while that stands for the
 * value (" 5" is 5), else the value; locked, always the value. A limit with more digits than can be sent
 * (9007199254740993: typedNumber) is not emitted: it stays as typed, flagged, and holds Save (as the kit
 * NumberInput does), the value staying the last one that could be sent meanwhile.
 * Text that holds a PEM private key, stored or entered, is never shown, as in a plain text field
 * (StringField, SecretText): a key typed or pasted into the box shows until the box is left (Codex
 * final pass, X1). Text with line breaks gets a text area, which keeps them (ui/lineBreaks.ts). A secret
 * (a header's value under Authorization) is masked like any other, and stays the text it is typed as: an
 * API key of digits only is no number.
 */
function NumberOrText({ common, fieldName, path, name, node, value, locked, emptyCounts, onChange }: {
  common: KitFieldProps & { id: string; placeholder?: string; 'aria-label'?: string };
  fieldName: string;
  path: string;
  /** The property's name, for SecretText's buttons. */
  name: string;
  node: NumberNode;
  value: unknown;
  locked: boolean;
  /** Empty text is written as such. */
  emptyCounts: boolean;
  onChange: (v: number | string | undefined) => void;
}) {
  const { stored, storedKnown, remember } = useFallback(path, value);
  // What was typed belongs to the editing session (Save and Discard end it).
  const [typed, setTyped] = useEditingState<string | undefined>(undefined);
  /** Focus is in the box: a key being typed or pasted there shows until the box is left. */
  const [typing, setTyping] = useState(false);
  const secret = node.secret === true;
  const parsed = typed === undefined ? undefined : typedNumber(node, typed);
  const inexact = !locked && typed !== undefined && parsed === INEXACT;
  usePending(inexact ? t('ui.pending.inexact', { field: fieldName, text: typed.trim() }) : undefined, common.error);
  const error = common.error ?? (inexact ? t('ui.number.inexact') : undefined);
  const take = (next: string) => {
    setTyped(next);
    const v = typedNumber(node, next);
    if (v !== INEXACT) onChange(v);
  };
  const storedText = textOf(stored) === '' ? undefined : textOf(stored);
  const withBreaks = useManyLines(value, stored);
  /** Text from SecretText's box: the stored value's own text (Keep, an emptied box) is the stored value itself, with its type (fix round 1, Y4). */
  const fromBox = (next: string) => {
    if (storedText === undefined || next !== storedText) return take(next);
    setTyped(undefined);
    onChange(stored as number | string);
  };
  const neverShown = holdsPrivateKey(storedText) || holdsPrivateKey(value);
  if ((neverShown && !typing) || (secret && withBreaks)) {
    return (
      <SecretText
        common={{ ...common, error }}
        name={name}
        value={textOf(value)}
        stored={storedText}
        storedKnown={storedKnown}
        remember={remember}
        emptyIsValue={emptyCounts}
        mono={false}
        rows={3}
        neverShown={neverShown}
        onText={fromBox}
      />
    );
  }
  const text = !locked && typed !== undefined && (inexact || Object.is(parsed, value)) ? typed : textOf(value);
  const box = { ...common, error, spellCheck: false, autoComplete: 'off', value: text, onFocus: () => setTyping(true), onBlur: () => setTyping(false) };
  return withBreaks ? <Textarea {...box} rows={3} onChange={take} /> : <Input {...box} secret={secret} onChange={(e) => take(e.target.value)} />;
}
