import { X } from 'lucide-react';
import { useCallback, useMemo, useRef, type ClipboardEvent, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { t } from '../i18n';
import { composing } from './composing';
import { isSecondTouch } from './doubleTap';
import { Field, type FieldProps } from './Field';
import { nameOfField, useFieldIds } from './fieldIds';
import { useEditingState, useLocked } from './LockContext';
import { usePending } from './PendingContext';
import { AS_TYPED, usePhone } from './phone';
import { holdsPrivateKey, withoutPrivateKeys } from './privateKeys';
import { ReadOnlyValue } from './ReadOnly';
import { LabelTip } from './Tooltip';
import './collection.css';

export type TagInputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'children' | 'type'> &
  FieldProps & {
    value: string[];
    onChange: (v: string[]) => void;
    /** Returns a message to refuse a tag; the text stays in the box with the message shown. */
    validate?: (tag: string) => string | undefined;
    mono?: boolean;
    /**
     * For values that may hold commas and spaces themselves (patterns, user agents, header lines,
     * sentences): a comma typed is part of the tag, and a paste is split at its line ends only. Leave it
     * out for names, hosts, addresses, methods: there a comma separates, and a space does in a paste.
     */
    freeText?: boolean;
    /**
     * For a list where a value's place counts, so that the same one can be there twice (pattern, template,
     * pattern, template …). Leave it out for a set (hosts, methods): there a repeat is skipped.
     */
    allowRepeats?: boolean;
    /** How a refused Save names the field while it holds refused text; default: the label (if text) or aria-label. */
    fieldName?: string;
  };

/** What a paste is split on, and what the parts of one that stay in the box are shown with between them. */
const WORDS = { separator: /[\s,]+/, between: ' ' };
/** Of free text: its line ends, which the box (one line) can't show, so ↵ stands for one there. */
const LINES = { separator: /[\r\n↵]+/, between: ' ↵ ' };
/**
 * The mask run the words left where a private key was taken out of the box start with (ssl.pem.marker,
 * the app's MASK): text holding it is never a tag. Any other text, a lone bullet included, is as before
 * (fix round 2, Z2); a pasted marker splits with this run as its first part, so it is refused there too.
 */
const TAKEN_OUT = '••••••••';

/**
 * Takes a tag out by its ✕. Its button goes with it, so focus that was on it goes to the one in its place, else
 * the last one, else the text box; focus on another tag's stays on that one's. A press puts none there (onMouseDown): Enter would then remove that tag too.
 */
function removeTag({ currentTarget }: MouseEvent, remove: () => void, input: HTMLInputElement | null): void {
  const box = currentTarget.closest('.ui-tags');
  const crosses = () => [...(box?.querySelectorAll<HTMLElement>('.ui-chip__remove') ?? [])];
  const before = crosses();
  const at = before.findIndex((cross) => cross === document.activeElement);
  const gone = before.findIndex((cross) => cross === currentTarget);
  flushSync(remove);
  if (at === -1) return;
  const left = crosses();
  (left[gone < at ? at - 1 : at] ?? left.at(-1) ?? input)?.focus();
}

/**
 * A list of short strings. Enter, comma, Tab or leaving the box adds what was typed; a paste replaces
 * the selection (or goes in at the caret) and the box's text is then split on whitespace and commas
 * (final wave O2), or only at line ends, a comma being text like any other, in a list of `freeText`;
 * Backspace in the empty box removes the last tag; duplicates are skipped unless `allowRepeats`. Text
 * `validate` refuses stays in the box, flagged, and holds Save (usePending) until it is changed. When a
 * part of a paste is refused, the parts before it are added, and it and every part after it stay in
 * the box, so nothing pasted is lost; that text is split the same way when it is next committed, once
 * the refused part is corrected (final wave O1). Text typed is one tag, spaces and all, also when it
 * comes in over the whole of such text (fix round 1, F4); typed inside it, it is split with it. A comma
 * is looked for in the text, not among the keys: a phone's keyboard names none. A private key in text
 * left refused is taken out of the page when the box is left, its words in its place, which are never
 * added as a tag; the held message never quotes a key, nor does a refusal message kept for the field
 * (Codex final pass, fix rounds 1 and 2, Y2, Z1).
 */
export function TagInput({
  label, help, error, required, htmlFor, id, value, onChange, validate, mono, freeText, allowRepeats, placeholder, className, disabled, onBlur, fieldName, ...native
}: TagInputProps) {
  const locked = useLocked();
  const phone = usePhone();
  const { separator, between } = freeText ? LINES : WORDS;
  const [draft, setDraft] = useEditingState('');
  const [rejected, setRejected] = useEditingState<string | undefined>(undefined);
  /** Editing state: the box holds several parts of a paste, left after a refused one: committed, they are split again (O1). */
  const [parts, setParts] = useEditingState(false);
  /** The text about to come in (typed, composed, a correction) replaces all there is, so it is typed text (F4). */
  const overAll = useRef(false);
  // Text still being typed is added when the box is left (an editor's Save leaves it first); text
  // that was refused cannot be, so Save waits for it.
  const text = draft.trim();
  usePending(
    locked || rejected === undefined || text === ''
      ? undefined
      : t('ui.pending.tag', { field: nameOfField(fieldName, label, native['aria-label']), text: withoutPrivateKeys(text, t('ssl.pem.marker')), reason: rejected }),
    error,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  // React has no event of its own for this one, which says it before the change, whatever makes it.
  const attach = useCallback((box: HTMLInputElement) => {
    inputRef.current = box;
    const before = () => {
      overAll.current = box.value !== '' && box.selectionStart === 0 && box.selectionEnd === box.value.length;
    };
    box.addEventListener('beforeinput', before);
    return () => {
      inputRef.current = null;
      box.removeEventListener('beforeinput', before);
    };
  }, []);
  // Drawn when they change, not for each character typed in the box: a list can hold thousands.
  const chips = useMemo(
    () =>
      value.map((tag, i) => (
        // Keyed by position too: a value loaded from the API may repeat a tag.
        <span key={`${i}:${tag}`} className={mono ? 'ui-chip mono' : 'ui-chip'}>
          {tag}
          {!locked && !disabled && (
            <LabelTip label={t('ui.tags.remove', { tag })}>
              <button
                type="button"
                className="ui-chip__remove"
                aria-label={t('ui.tags.remove', { tag })}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => !isSecondTouch(e) && removeTag(e, () => onChange(value.filter((_, j) => j !== i)), inputRef.current)}
              >
                <X aria-hidden="true" size={12} strokeWidth={2.5} />
              </button>
            </LabelTip>
          )}
        </span>
      )),
    [value, onChange, mono, locked, disabled],
  );
  const shownError = rejected ?? error;
  const ids = useFieldIds(id ?? htmlFor, { help, error: shownError });
  const field = { label, help, error: shownError, required, htmlFor: locked ? undefined : ids.id };

  if (locked) {
    return (
      <Field {...field} error={error}>
        <ReadOnlyValue className="ro-value--chips">{value.length === 0 ? undefined : chips}</ReadOnlyValue>
      </Field>
    );
  }

  /**
   * Adds the candidates that pass, in order, up to the first one refused; returns those to leave in the
   * box: that one and every one after it, not looked at yet (O1).
   */
  function add(candidates: string[]): string[] {
    const next = [...value];
    const tags = candidates.map((c) => c.trim()).filter(Boolean);
    for (const [i, tag] of tags.entries()) {
      if (!allowRepeats && next.includes(tag)) continue;
      const message = tag.includes(TAKEN_OUT) ? t('ui.tags.keyOut') : validate?.(tag);
      if (message) {
        // Kept with any private key it quotes taken out: the field's error and the held message (a
        // refused Save's toast) never hold one (fix round 2, Z1).
        setRejected(holdsPrivateKey(message) ? withoutPrivateKeys(message, t('ssl.pem.marker')) : message);
        if (next.length > value.length) onChange(next);
        return tags.slice(i);
      }
      next.push(tag);
    }
    setRejected(undefined);
    if (next.length > value.length) onChange(next);
    return [];
  }

  /** Adds the candidates; the box then holds those left, and `rest`, typed after them. Returns its text. */
  function take(candidates: string[], rest = ''): string {
    const left = add(candidates);
    const held = left.length > 0 && rest.trim() !== '' ? [...left, rest.trim()] : left;
    const text = left.length > 0 ? held.join(between) : rest.trimStart();
    setDraft(text);
    setParts(held.length > 1);
    return text;
  }

  /** Adds what the box holds; returns the text left in it ('' when all was taken). */
  function commit(): string {
    if (!draft.trim()) return '';
    return take(parts ? draft.split(separator) : [draft]);
  }

  /**
   * `text` is in the box. Where a comma separates, each one ends a tag and what follows the last is typed
   * on; in the text a paste left (`split`), a comma commits all of it, as Enter does. The words left where
   * a private key was taken out hold a comma of their own, which ends nothing.
   */
  function endAtComma(text: string, split: boolean) {
    if (freeText || !text.includes(',') || text.includes(TAKEN_OUT)) return setDraft(text);
    if (split) return void take(text.split(separator));
    const typed = text.split(',');
    take(typed.slice(0, -1), typed.at(-1));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composing(e)) return;
    if (e.key === 'Enter') {
      if (draft.trim()) e.preventDefault();
      commit();
    } else if (e.key === 'Tab' && draft.trim()) {
      // Move on as usual once the tag is in; stay put if it was refused, so the message is seen.
      if (commit() !== '') e.preventDefault();
    } else if (e.key === 'Backspace' && !e.repeat && draft === '' && value.length > 0) {
      // Not a held key's repeats: held to clear the text, it would go on to the tags.
      e.preventDefault();
      onChange(value.slice(0, -1));
    }
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    // One word (or line): the browser puts it where the selection is, as typing would.
    if (!separator.test(text)) return;
    e.preventDefault();
    // Several: the paste replaces the selection (or goes in at the caret) first, then the box's text is split (O2).
    const { selectionStart, selectionEnd } = e.currentTarget;
    const start = selectionStart ?? draft.length;
    const end = selectionEnd ?? start;
    take((draft.slice(0, start) + text + draft.slice(end)).split(separator));
  }

  const classes = ['ui-tags', shownError && 'ui-tags--error', disabled && 'ui-tags--disabled', className].filter(Boolean).join(' ');

  return (
    <Field {...field}>
      {/* A click on the box's padding focuses the text input, as it would in a plain input. */}
      <div
        className={classes}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {chips}
        <input
          // Enter, not "Next": some keyboards would go on to the next field instead of adding the tag.
          {...(phone ? { ...AS_TYPED, enterKeyHint: 'enter' } : undefined)}
          {...native}
          ref={attach}
          id={ids.id}
          type="text"
          disabled={disabled}
          value={draft}
          placeholder={value.length === 0 ? (placeholder ?? t('ui.tags.placeholder')) : undefined}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={ids.describedBy}
          autoComplete="off"
          spellCheck={mono ? false : native.spellCheck}
          className={mono ? 'ui-tags__input mono' : 'ui-tags__input'}
          onChange={(e) => {
            const text = e.target.value;
            setRejected(undefined);
            // Emptied, or typed over as a whole (fix round 1, F4), the box holds no part of a paste any more: what is typed is one tag.
            const anew = text === '' || overAll.current;
            overAll.current = false;
            const split = parts && !anew;
            setParts(split);
            // A comma an input method is composing ends nothing yet. Nor does one the box held before:
            // that is in the words for a private key taken out, being deleted from the front.
            if ((e.nativeEvent as InputEvent).isComposing || (!anew && draft.includes(','))) setDraft(text);
            else endAtComma(text, split);
          }}
          onCompositionEnd={(e) => endAtComma(e.currentTarget.value, parts)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={(e) => {
            const left = commit();
            // Text left refused stays, held (addendum rule 20), but a private key in it is taken out of
            // the page, its words in its place, as one piece from then on (fix round 1, Y2).
            if (holdsPrivateKey(left)) {
              setDraft(withoutPrivateKeys(left, t('ssl.pem.marker')));
              setParts(false);
            }
            onBlur?.(e);
          }}
        />
      </div>
    </Field>
  );
}
