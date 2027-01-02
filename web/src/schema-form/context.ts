// What every field of one form shares: its id prefix and where its errors landed (errors.ts).
import { createContext, use, useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { t } from '../i18n';
import { isObj, ownValue } from '../schema/refs';
import { useEditingState } from '../ui';
import { fieldId } from './model';

export interface FormContextValue {
  prefix: string;
  /** What messages about the form's fields start with (a plugin's name); none by default. */
  name?: string;
  /** Dotted paths of secret values (the schema's encrypt_fields and the caller's), arrays transparent. */
  encrypt: string[];
  /** Messages by the dotted path of the rendered field that shows them ('' = the form as a whole). */
  errors: Map<string, string[]>;
  /**
   * The stored counterpart of the form's value, as the editor last loaded it from APISIX (SchemaForm's
   * `baseline`); undefined for a new object, or a part the stored object does not have.
   */
  baseline?: unknown;
}

export const FormContext = createContext<FormContextValue>({ prefix: 'sf', encrypt: [], errors: new Map() });

/**
 * True below a list's or a map's rows (NodeField). A row's stored counterpart can't be found by its
 * place, as rows are removed and moved, nor by splitting its path on ".", as a map key may hold one:
 * a field there has no stored value at all (Task 16b, item 129: fail safe, so no "Keep the stored
 * value" that would write another row's secret).
 */
export const BelowRows = createContext(false);

/** Whether the field's stored value can be known: not below a list's or a map's rows (BelowRows). */
export function useStoredKnown(): boolean {
  return !use(BelowRows);
}

/** The stored value at the field's dotted `path`, from the form's baseline; none below a list's or a map's rows (BelowRows). */
export function useStoredAt(path: string): unknown {
  const { baseline } = use(FormContext);
  if (use(BelowRows)) return undefined;
  if (path === '') return baseline;
  let at: unknown = baseline;
  for (const key of path.split('.')) {
    if (Array.isArray(at)) at = at[Number(key)];
    else if (isObj(at)) at = ownValue(at, key);
    else return undefined;
  }
  return at;
}

/**
 * Called by a field in a map's row as Replace is pressed on its value (useFallback): from then on the row
 * is not taken for one that holds no secret, as its key is renamed, and shows what it held (MapField).
 */
export const KeepsValue = createContext<() => void>(() => {});

/** What a field's value falls back to while the text that is to replace it is not typed (SecretText). */
export interface Fallback {
  /** The stored value, or below rows the one that stood there when Replace was pressed; undefined for none. */
  stored: unknown;
  /** Whether that is the stored value (useStoredKnown). */
  storedKnown: boolean;
  /** Below rows only: keeps the value that stands there now (Replace), or forgets the one kept (its box is closed). */
  remember?: (on: boolean) => void;
}

/**
 * The fallback of the field at `path`, which holds `value`. Below a list's or a map's rows what is stored
 * can't be known, so the field itself keeps the value that stood there while the box is open: its row is
 * mounted by an id of its own, whatever becomes of the rows around it or of its key.
 */
export function useFallback(path: string, value: unknown): Fallback {
  const stored = useStoredAt(path);
  const storedKnown = useStoredKnown();
  const keepsValue = use(KeepsValue);
  const [before, setBefore] = useEditingState<unknown>(undefined);
  const remember = useCallback(
    (on: boolean) => {
      // As a function: a value is data, never an updater.
      setBefore(() => (on ? value : undefined));
      if (on) keepsValue();
    },
    [setBefore, value, keepsValue],
  );
  return storedKnown ? { stored, storedKnown } : { stored: before, storedKnown, remember };
}

/** The secret paths of the form (see FormContextValue.encrypt). */
export function useEncryptPaths(): string[] {
  return use(FormContext).encrypt;
}

/** The DOM id of the field at `path`. */
export function useFieldId(path: string): string {
  return fieldId(use(FormContext).prefix, path);
}

/**
 * The nearest map row without a key (MapField): its path (`headers.~5`, an internal row id) and how
 * messages name it instead, by its place ("headers, row 3").
 */
export const RowNameContext = createContext<{ at: string; name: string } | undefined>(undefined);

/**
 * How a message about the field at `path` names it (usePending: a refused Save lists it): the dotted
 * path, after the form's name when it has one ("limit-count.count"); inside a map row without a key,
 * the row by its place, then the rest of the path ("limit-count.headers, row 3.port").
 */
export function useFieldName(path: string): string {
  const { name } = use(FormContext);
  const row = use(RowNameContext);
  if (row && (path === row.at || path.startsWith(`${row.at}.`))) return row.name + path.slice(row.at.length);
  return [name, path].filter((part) => part !== undefined && part !== '').join('.') || t('ui.pending.field');
}

/** The error to show on the field at `path` (several are joined), if any. */
export function useFieldError(path: string): string | undefined {
  const messages = use(FormContext).errors.get(path);
  return messages && messages.length > 0 ? messages.join('; ') : undefined;
}

/** Whether any error landed below `path` (a group holding one opens). */
export function useErrorBelow(path: string): boolean {
  const { errors } = use(FormContext);
  for (const at of errors.keys()) if (at !== path && (path === '' || at.startsWith(`${path}.`))) return true;
  return false;
}

/** A ref that always holds the latest `value`, for stable callbacks that need the current one. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** `value` while `key` stays the same, so a recomputed but equal value keeps its identity. */
export function useStableByKey<T>(value: T, key: string): T {
  const [held, setHeld] = useState({ key, value });
  if (held.key !== key) {
    setHeld({ key, value });
    return value;
  }
  return held.value;
}
