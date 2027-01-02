// The fixed form for a plugin config's `_meta`, the options APISIX injects into every plugin schema
// (schema_def.lua plugin_injected_schema): disable (boolean), priority (integer), filter (an array
// of vars conditions), error_response (a string or an object). pre_function is not offered; it and
// any other key are kept as they are and named.
import { useRef, useState } from 'react';
import { isLuaArray, isLuaObject } from '../api/lua';
import { isObj } from '../api/sanitize';
import type { Obj, PluginInfo } from '../api/types';
import { deepEqual } from '../editor/draft';
import { issueAt, type Issue } from '../editor/issues';
import { t } from '../i18n';
import { FieldLabel } from '../schema-form/fields/chrome';
import { CodeEditor, Field, NumberInput, PendingScope, Select, Switch, Textarea, useHeld, useLocked, usePending } from '../ui';
import { parseLoss } from '../ui/jsonText';

export interface MetaFormProps {
  /** The config's `_meta`. */
  meta: Obj | undefined;
  /** The next `_meta`; undefined when nothing is left in it. */
  onChange: (meta: Obj | undefined) => void;
  /** The plugin (its default priority). */
  info?: PluginInfo;
  /**
   * Where APISIX never sends error_response: then it is not offered, and a stored one shows with
   * that reason as its help. APISIX sends it in place of the body of any plugin that rejects an HTTP request
   * (plugin.lua run_plugin, `code >= 400`, the `is_http` branch, 1486–1506), so it is used everywhere
   * except in the stream subsystem (`stream`: the session is closed, ngx_exit) and for a consumer's or
   * credential's sign-in plugin (`signIn`: its config there is the credential; it runs on the route).
   */
  errorResponseIgnored?: 'stream' | 'signIn';
  /**
   * APISIX ignores `priority` here (a stream route: stream_filter never sorts by it, plugin.lua 675–702,
   * unlike the http filter, 617–661): then it is not offered, and a stored one says so.
   */
  priorityIgnored?: boolean;
  /** Issues with paths relative to `_meta` (`priority`, `filter`, …). */
  issues: Issue[];
  /** Prefix of the fields' DOM ids. */
  idPrefix: string;
  /** The plugin's name, which messages about held input start with ("limit-count._meta.filter"). */
  name: string;
  /**
   * What `disable` does here (plugins/auth.ts): the same as the card's switch ('switch', the default);
   * nothing ('none': a consumer's or credential's auth plugin signs in whatever it says), so it is not
   * offered, and a stored one is kept as it is and named with the other keys; or it stops the phases
   * other than the sign-in ('custom': a consumer's custom auth plugin).
   */
  disable?: 'switch' | 'none' | 'custom';
}

const KNOWN = new Set(['disable', 'priority', 'filter', 'error_response']);

const pretty = (v: unknown): string => (v === undefined ? '' : (JSON.stringify(v, null, 2) ?? ''));

/** Whether `text` is `value` written as JSON (so the value coming back need not replace what was typed). */
function says(text: string, value: unknown): boolean {
  if (text.trim() === '') return value === undefined;
  try {
    return deepEqual(JSON.parse(text), value);
  } catch {
    return false;
  }
}

/** The object (or empty list) that `text` writes as JSON, when it is one and JSON.parse keeps all it says (ui/jsonText.ts). */
function objectIn(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return isLuaObject(value) && parseLoss(text, '') === undefined ? value : undefined;
  } catch {
    return undefined;
  }
}

type Check = (parsed: unknown) => string | undefined;

/**
 * A JSON value edited as text: empty text removes it; text that does not parse, that `check` refuses
 * or that holds a number too long to keep stays here with an error, is not emitted, and holds Save
 * (usePending, named `fieldName`).
 */
function JsonValue({ value, onChange, label, ariaLabel, help, error, check, id, fieldName }: {
  value: unknown;
  onChange: (v: unknown) => void;
  label: string;
  ariaLabel: string;
  help?: string;
  error?: string;
  check: Check;
  id: string;
  fieldName: string;
}) {
  const locked = useLocked();
  /** `invalid` (shown) and `held` (for Save) are set while the text is not emitted. */
  const [state, setState] = useState(() => ({ text: pretty(value), synced: value, invalid: undefined as string | undefined, held: undefined as string | undefined }));
  // A value changed elsewhere replaces the text, unless the text holds Save: what was typed stays.
  let current = state;
  if (!Object.is(value, state.synced)) {
    current = state.held !== undefined || says(state.text, value) ? { ...state, synced: value } : { text: pretty(value), synced: value, invalid: undefined, held: undefined };
    setState(current);
  }
  usePending(locked ? undefined : current.held, error);

  function edit(text: string) {
    if (text.trim() === '') {
      setState({ text, synced: undefined, invalid: undefined, held: undefined });
      onChange(undefined);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      const invalid = t('pl.card.jsonInvalid', { error: e instanceof Error ? e.message : String(e) });
      setState((s) => ({ ...s, text, invalid, held: t('ui.pending.json', { field: fieldName }) }));
      return;
    }
    // Text JSON.parse would change (a number rounded, a key written twice) is not taken: what it shows is what would be sent.
    const loss = parseLoss(text, fieldName);
    if (loss) {
      setState((s) => ({ ...s, text, invalid: loss.error, held: loss.held }));
      return;
    }
    const refused = check(parsed);
    if (refused) {
      setState((s) => ({ ...s, text, invalid: refused, held: t('ui.pending.problem', { field: fieldName, problem: refused }) }));
      return;
    }
    setState({ text, synced: parsed, invalid: undefined, held: undefined });
    onChange(parsed);
  }

  return (
    <Field label={<FieldLabel name={label} />} help={help} error={current.invalid ?? error} controlId={id}>
      <CodeEditor language="json" value={current.text} onChange={edit} minLines={2} maxLines={12} aria-label={ariaLabel} aria-invalid={!locked && current.held !== undefined} />
    </Field>
  );
}

const arrayOnly: Check = (v) => (isLuaArray(v) ? undefined : t('pl.meta.filterNotArray'));
const objectOnly: Check = (v) => (isLuaObject(v) ? undefined : t('pl.meta.errorNotObject'));

export function MetaForm({ meta, onChange, info, issues, idPrefix, name, disable = 'switch', errorResponseIgnored, priorityIgnored }: MetaFormProps) {
  const locked = useLocked();
  const current = meta ?? {};
  const set = (key: string, v: unknown) => {
    const next = { ...current };
    if (v === undefined) delete next[key];
    else next[key] = v;
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };

  const errorResponse = current.error_response;
  const offerError = errorResponseIgnored === undefined || errorResponse !== undefined;
  // What the field is for, in its scope: where APISIX ignores it, why (never what it would send).
  const errorHelp = errorResponseIgnored === undefined ? t('pl.meta.errorHelp') : t(`pl.meta.errorIgnored.${errorResponseIgnored}`);
  // How error_response is written: as the one that is set; with none, as the last one was (so a box that is emptied stays) or as picked.
  const written = isLuaObject(errorResponse) ? 'json' : typeof errorResponse === 'string' ? 'text' : undefined;
  const [pick, setPick] = useState<'text' | 'json'>('text');
  if (written && written !== pick) setPick(written);
  const kind = written ?? pick;
  const errorHeld = useHeld();
  const errorRef = useRef<HTMLDivElement>(null);
  /**
   * A switch converts what is there, and the one back restores it: text becomes {"message": text} (as
   * the APISIX docs write it), an object with more than that its JSON as text. It waits while the JSON
   * holds text that is not emitted.
   */
  function switchKind(to: 'text' | 'json') {
    if (to === kind || errorHeld.refuse(errorRef.current)) return;
    setPick(to);
    if (to === 'json' && typeof errorResponse === 'string') set('error_response', objectIn(errorResponse) ?? { message: errorResponse });
    if (to === 'text' && written === 'json') {
      const { message, ...rest } = isObj(errorResponse) ? errorResponse : {};
      set('error_response', typeof message === 'string' && Object.keys(rest).length === 0 ? message : JSON.stringify(errorResponse));
    }
  }
  const others = Object.keys(current).filter((key) => !KNOWN.has(key) || (disable === 'none' && key === 'disable'));
  const priority = typeof current.priority === 'number' ? current.priority : undefined;
  const id = (key: string) => `${idPrefix}-meta-${key}`;
  const fieldName = (key: string) => `${name}._meta.${key}`;

  return (
    <div className="pl-meta">
      <div className="pl-meta__grid">
        {disable !== 'none' && (
          <Switch
            id={id('disable')}
            label={<FieldLabel name="disable" />}
            checked={current.disable === true}
            onLabel={t(disable === 'custom' ? 'pl.meta.disableCustomOn' : 'pl.meta.disableOn')}
            offLabel={t('pl.meta.disableOff')}
            help={t(disable === 'custom' ? 'pl.meta.disableCustomHelp' : 'pl.meta.disableHelp')}
            error={issueAt(issues, 'disable')}
            onChange={(on) => set('disable', on ? true : undefined)}
          />
        )}
        {(!priorityIgnored || current.priority !== undefined) && (
          <NumberInput
            id={id('priority')}
            label={<FieldLabel name="priority" />}
            fieldName={fieldName('priority')}
            integer
            value={priority}
            placeholder={info?.priority !== undefined ? t('pl.meta.priorityDefault', { priority: info.priority }) : undefined}
            help={t(priorityIgnored ? 'pl.meta.priorityIgnored' : 'pl.meta.priorityHelp')}
            error={issueAt(issues, 'priority')}
            onChange={(v) => set('priority', v)}
          />
        )}
      </div>
      <JsonValue
        id={id('filter')}
        fieldName={fieldName('filter')}
        value={current.filter}
        onChange={(v) => set('filter', v)}
        label="filter"
        ariaLabel={t('pl.meta.filterLabel')}
        help={t('pl.meta.filterHelp')}
        error={issueAt(issues, 'filter')}
        check={arrayOnly}
      />
      {offerError && (
        <div className="pl-meta__error" ref={errorRef}>
          {!locked && (
            <Select
              id={id('error-kind')}
              label={t('pl.meta.errorKind')}
              value={kind}
              options={[
                { value: 'text', label: t('pl.meta.errorText') },
                { value: 'json', label: t('pl.meta.errorJson') },
              ]}
              onChange={(v) => switchKind(v === 'json' ? 'json' : 'text')}
            />
          )}
          <PendingScope onChange={errorHeld.track}>
            {kind === 'json' ? (
              <JsonValue
                id={id('error_response')}
                fieldName={fieldName('error_response')}
                value={written === 'json' ? errorResponse : undefined}
                onChange={(v) => set('error_response', v)}
                label="error_response"
                ariaLabel={t('pl.meta.errorJsonLabel')}
                help={errorHelp}
                error={issueAt(issues, 'error_response')}
                check={objectOnly}
              />
            ) : (
              <Textarea
                id={id('error_response')}
                label={<FieldLabel name="error_response" />}
                rows={2}
                value={typeof errorResponse === 'string' ? errorResponse : ''}
                help={errorHelp}
                error={issueAt(issues, 'error_response')}
                onChange={(v) => set('error_response', v === '' ? undefined : v)}
              />
            )}
          </PendingScope>
        </div>
      )}
      {others.length > 0 && <p className="pl-note">{t('pl.meta.other', { keys: others.join(', ') })}</p>}
    </div>
  );
}
