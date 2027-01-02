import { Eye, EyeOff } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Obj } from '../../api/types';
import { t } from '../../i18n';
import { CodeEditor, Field, Textarea, useEditingState, useLocked, usePending, useReveal } from '../../ui';
import { parseLoss } from '../../ui/jsonText';
import type { Node } from '../analyze';
import { useEncryptPaths, useFieldError, useFieldId, useFieldName } from '../context';
import { isEmpty, savedAsText } from '../model';
import { holdsKeyMaterial, mayHoldNotes, newKeyNotes, unveilValue, veilTypedText, veilValue, type KeyNotes } from '../../schema/keyNotes';
import { hideNeverShown, isNeverShownName, keyPath, redactSecrets } from '../../schema/secrets';
import { jsonType } from '../node';
import { FieldLabel } from './chrome';
import { useFieldHelp } from './help';
import type { FieldProps } from './types';

const toText = (v: unknown): string => (v === undefined ? '' : (JSON.stringify(v, null, 2) ?? ''));

/** The text for `value` while editing: every value never shown as a note (schema/keyNotes.ts), made with `notes`; `under`, the property it sits under. */
function veiledText(value: unknown, notes: KeyNotes, under: string | undefined): { text: string; notes: KeyNotes } {
  const veiled = veilValue(value, notes, { under });
  return { text: toText(veiled.value), notes: veiled.notes };
}

/** Whether `text` is `value` written as JSON, its notes read back (so a new value from outside need not replace it). `under` is none where the JSON is the whole form. */
function says(text: string, value: unknown, notes: KeyNotes, under: string | undefined): boolean {
  // No text takes the value away; the whole form is an empty object then (SchemaForm).
  if (text.trim() === '') return value === undefined || (under === undefined && isEmpty(value));
  try {
    const back = unveilValue(JSON.parse(text), notes, { under, before: value });
    return back.ok && JSON.stringify(back.value) === JSON.stringify(value);
  } catch {
    return false;
  }
}

const JSON_TYPES: readonly unknown[] = ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'];

/** The JSON types the field's value must have, where the schema says (a map is an object); undefined: any, also where it names another (Lua's `table`), which APISIX judges. */
function typesOf(node: Node): string[] | undefined {
  if (node.kind === 'map') return ['object'];
  if (node.kind !== 'json') return undefined;
  const types: unknown[] = Array.isArray(node.schema.type) ? node.schema.type : [node.schema.type];
  return types.every((x): x is string => JSON_TYPES.includes(x)) ? types : undefined;
}

const hasType = (types: string[], v: unknown): boolean => {
  const type = jsonType(v);
  return types.includes(type) || (type === 'integer' && types.includes('number'));
};

/**
 * The fallback: an inline JSON editor for a value the form has no fields for, checked against its
 * sub-schema. Text that does not parse stays here with an error and is not emitted, so the last
 * valid value stands, and Save waits for it (usePending); so does JSON of another type than the
 * schema's (or a map's object). Empty text deletes the key. Locked, the JSON is read-only text with its secrets
 * masked (encrypt paths, secret-named keys), behind the same reveal as a secret input.
 */
export function JsonField({
  node,
  value,
  name,
  path,
  onChange,
  prop,
  required,
  ariaLabel,
  schema,
  note,
}: FieldProps & { schema?: Obj; note?: string }) {
  const locked = useLocked();
  const id = useFieldId(path);
  const placed = useFieldError(path);
  const help = useFieldHelp(prop, node, value);
  const fieldName = useFieldName(path);
  // While editing, what is never shown (a PEM private key, a client_key) is a note in the text (fix round 1, R1).
  // The text, its notes, why it is not emitted and the value it was synced with are editing state, as the
  // JSON tab's: they start over from the value when the editing session ends (a save, Discard, a lock),
  // so no note of an earlier session resolves (schema/keyNotes.ts rule 2; Codex final pass, X2).
  const under = keyPath(path).at(-1);
  const [shownText, setShownText] = useEditingState(() => veiledText(value, newKeyNotes(), under));
  const { text, notes } = shownText;
  /** Private-key text was in the editor since its undo history was last emptied (schema/keyNotes.ts rule 3). */
  const sawKey = useRef(false);
  const [historyEpoch, setHistoryEpoch] = useState(0);
  /** Why the text typed is not emitted: shown on the field, and held for Save. */
  const [invalid, setInvalid] = useEditingState<{ error: string; held: string } | undefined>(undefined);
  usePending(locked ? undefined : invalid?.held, placed);
  const [synced, setSynced] = useEditingState(value);
  const [revealed, setRevealed] = useReveal();
  const encrypt = useEncryptPaths();
  // A never-shown value (a client_key, at or below this field) stays masked when the rest is shown.
  const hidden = useMemo(() => {
    if (!locked) return undefined;
    const never = hideNeverShown(value, keyPath(path).some(isNeverShownName));
    const masked = redactSecrets(never.value, path, encrypt, schema);
    return { value: masked.value, revealed: never.value, redacted: masked.redacted || never.hidden, revealable: masked.redacted };
  }, [locked, value, path, encrypt, schema]);
  // A new value from outside replaces the text, unless the text holds Save: what was typed stays.
  if (!Object.is(value, synced)) {
    setSynced(value);
    if (invalid === undefined && !says(text, value, notes, under)) setShownText(veiledText(value, notes, under));
  }

  const key = prop?.key ?? ariaLabel ?? path;
  const label = prop ? <FieldLabel name={prop.key} title={prop.title} /> : undefined;
  // Options of any kind (ai-proxy's request_body): text that reads as a number is likely one by mistake, as
  // 1.2.0's form wrote them all as text.
  const asText = useMemo(() => (node.kind === 'json' && node.schema.additionalProperties === true ? savedAsText(value) : []), [node, value]);
  const lines = [note, asText.length > 0 ? t('sf.json.asText', { keys: asText.join(', ') }) : undefined].filter((line) => line !== undefined);
  const fullHelp =
    lines.length > 0 ? (
      <>
        {lines.map((line) => (
          <span key={line} className="sf-note-line">
            {line}
          </span>
        ))}
        {help}
      </>
    ) : (
      help
    );

  if (locked) {
    // The stored value, never text typed before the lock (it could hold a secret in clear).
    const shown = hidden?.redacted ? toText(revealed ? hidden.revealed : hidden.value) : toText(value);
    return (
      <div className="sf-reveal">
        <Textarea id={id} label={label} help={fullHelp} error={placed} required={required} mono rows={2} value={shown} onChange={() => {}} />
        {hidden?.revealable && (
          <button
            type="button"
            className="sf-reveal__toggle"
            aria-label={revealed ? t('ui.secret.hide') : t('ui.secret.show')}
            aria-pressed={revealed}
            onClick={() => setRevealed((r) => !r)}
          >
            {revealed ? <EyeOff aria-hidden="true" size={14} /> : <Eye aria-hidden="true" size={14} />}
          </button>
        )}
      </div>
    );
  }

  /** `next` from the editor (`withNotes`: the notes it was written with, new ones on leaving). */
  function edit(next: string, withNotes: KeyNotes = notes) {
    if (!sawKey.current && (holdsKeyMaterial(next) || veilTypedText(next, withNotes, { under }).veiled)) sawKey.current = true;
    setShownText({ text: next, notes: withNotes });
    if (next.trim() === '') {
      setInvalid(undefined);
      onChange(name, undefined);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(next);
    } catch (e) {
      setInvalid({ error: t('sf.json.invalid', { error: e instanceof Error ? e.message : String(e) }), held: t('ui.pending.json', { field: fieldName }) });
      return;
    }
    // Text JSON.parse would change (a number rounded, a key written twice) is not taken: what it shows is what would be sent.
    const loss = parseLoss(next, fieldName);
    if (loss) {
      setInvalid(loss);
      return;
    }
    const types = typesOf(node);
    if (types && !hasType(types, parsed)) {
      const type = types.join(' | ');
      setInvalid({ error: t('sf.json.type', { type }), held: t('ui.pending.jsonType', { field: fieldName, type }) });
      return;
    }
    // Each note back to the key it stands for; a note that stands for none (or twice) holds the text.
    const back = mayHoldNotes(next, withNotes.session) ? unveilValue(parsed, withNotes, { under, before: synced }) : ({ ok: true, value: parsed } as const);
    if (!back.ok) {
      setInvalid({ error: back.problem, held: t('ui.pending.problem', { field: fieldName, problem: back.problem }) });
      return;
    }
    setInvalid(undefined);
    onChange(name, back.value);
  }

  /**
   * Leaving the editor: every key text typed or pasted here becomes a note (schema/keyNotes.ts rule 3),
   * whether or not the text parses or is held; the text then goes the usual way, and nothing else about
   * it changes. Once key text was in it, the editor's undo history goes too.
   */
  function leave() {
    const typed = veilTypedText(text, notes, { under });
    if (typed.veiled) edit(typed.text, typed.notes);
    if (sawKey.current) {
      sawKey.current = false;
      setHistoryEpoch((n) => n + 1);
    }
  }

  return (
    <Field label={label} help={fullHelp} error={invalid?.error ?? placed} required={required} controlId={id}>
      <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && leave()}>
        <CodeEditor
          language="json"
          jsonSchema={schema}
          value={text}
          onChange={edit}
          minLines={3}
          maxLines={16}
          aria-label={t('sf.json.label', { key })}
          aria-invalid={invalid !== undefined}
          historyEpoch={historyEpoch}
        />
      </div>
    </Field>
  );
}
