// Field components the upstream sections share: a select with a "Default (x)" choice that clears
// the key, lists edited as lines or as status codes, a titled group of fields, PEM text with
// upload, and the line that shows a problem not tied to one input. Plain helpers are in values.ts.
import { CircleAlert, Upload } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { leftOutBefore, masked, takenValue } from '../resources/ssls/pemBox';
import { holdsKeyPart, keyMaterialIn } from '../schema/secrets';
import { Button, Field, Input, NumberInput, Select, Switch, TagInput, Textarea, toast, useEditingState, useLocked, usePending, type InputProps, type NumberInputProps } from '../ui';
import { ReadOnlyValue } from '../ui/ReadOnly';
import { certLine } from './values';

/**
 * A number field whose unset value means APISIX's default: the default is the placeholder while
 * editing, and locked it reads "Default (60)" rather than a dash. `off`: unset, the setting is off
 * instead, and these words say so in both. Help is for editing only: a locked form shows values.
 */
export function NumberField({ byDefault, off, help, ...rest }: Omit<NumberInputProps, 'placeholder' | 'help'> & { byDefault?: number | string; off?: string; help?: string }) {
  const locked = useLocked();
  const unset = off ?? (byDefault === undefined ? undefined : t('up.default', { value: byDefault }));
  if (locked && rest.value === undefined && unset !== undefined) {
    return (
      <Field label={rest.label} error={rest.error}>
        <ReadOnlyValue>{unset}</ReadOnlyValue>
      </Field>
    );
  }
  return <NumberInput {...rest} placeholder={off ?? (typeof byDefault === 'number' ? String(byDefault) : undefined)} help={locked ? undefined : help} />;
}

/** A text field with the same treatment of its default and help as NumberField. */
export function TextField({ byDefault, help, value, ...rest }: Omit<InputProps, 'placeholder' | 'help' | 'value'> & { value: string; byDefault?: string; help?: string }) {
  const locked = useLocked();
  if (locked && value === '' && byDefault !== undefined) {
    return (
      <Field label={rest.label} error={rest.error}>
        <ReadOnlyValue>{t('up.default', { value: byDefault })}</ReadOnlyValue>
      </Field>
    );
  }
  return <Input {...rest} value={value} placeholder={byDefault} help={locked ? undefined : help} />;
}

export interface Choice {
  value: string;
  label: string;
}

/**
 * A select over `choices` plus a first "Default (x)" choice that removes the key. A stored value
 * that isn't among the choices is offered as it is, so it shows and survives.
 */
export function ChoiceSelect({
  label,
  help,
  error,
  value,
  choices,
  defaultLabel,
  mono,
  onChange,
}: {
  label: string;
  help?: ReactNode;
  error?: string;
  value: string | undefined;
  choices: Choice[];
  /** What APISIX uses when the key is unset, as shown in the first choice. */
  defaultLabel: string;
  mono?: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const locked = useLocked();
  const known = value === undefined || choices.some((c) => c.value === value);
  const options = [{ value: '', label: defaultLabel }, ...choices, ...(known ? [] : [{ value: value ?? '', label: value ?? '' }])];
  return (
    <Select
      label={label}
      help={locked ? undefined : help}
      error={error}
      mono={mono}
      value={value ?? ''}
      options={options}
      onChange={(v) => onChange(v === '' ? undefined : v)}
    />
  );
}

/** Lines of text as a list of strings (request headers): blank lines are dropped, and typing a new line works. */
export function LinesInput({ label, help, error, value, onChange }: { label: string; help?: string; error?: string; value: string[]; onChange: (v: string[] | undefined) => void }) {
  const toLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const locked = useLocked();
  const [text, setText] = useState(() => value.join('\n'));
  const [synced, setSynced] = useState(value);
  if (!same(value, synced)) {
    setSynced(value);
    if (!same(toLines(text), value)) setText(value.join('\n'));
  }
  return (
    <Textarea
      label={label}
      help={locked ? undefined : help}
      error={error}
      mono
      rows={2}
      value={text}
      onChange={(next) => {
        setText(next);
        const lines = toLines(next);
        setSynced(lines);
        onChange(lines.length > 0 ? lines : undefined);
      }}
    />
  );
}

/**
 * A list of HTTP status codes as tags; anything but 200–599 is refused as it is typed. Unset, it
 * means `byDefault` (APISIX's list), or with `off` that none count: the help says so while editing,
 * and locked it reads as such.
 */
export function StatusesInput({ label, byDefault, off, error, value, onChange }: { label: string; byDefault: string; off?: string; error?: string; value: unknown; onChange: (v: number[] | undefined) => void }) {
  const locked = useLocked();
  const list = Array.isArray(value) ? value.map(String) : [];
  if (locked && list.length === 0) {
    return (
      <Field label={label} error={error}>
        <ReadOnlyValue>{off ?? t('up.default', { value: byDefault })}</ReadOnlyValue>
      </Field>
    );
  }
  return (
    <TagInput
      label={label}
      help={locked ? undefined : (off ?? t('up.hc.statusesDefault', { value: byDefault }))}
      error={error}
      mono
      value={list}
      validate={(tag) => (/^\d{3}$/.test(tag) && Number(tag) >= 200 && Number(tag) <= 599 ? undefined : t('up.hc.statusInvalid'))}
      // Typed tags are digits (validate); a stored entry that isn't a number is written back as it was.
      onChange={(tags) => onChange(tags.length > 0 ? tags.map((tag) => (/^\d+$/.test(tag) ? Number(tag) : tag) as number) : undefined)}
    />
  );
}

/**
 * A group of fields under a small heading (Probe, Timeouts, …), named after it for assistive tech;
 * `three` lays them out three to a row (connect / send / read).
 */
export function Group({ title, three, children, after }: { title: string; three?: boolean; children: ReactNode; after?: ReactNode }) {
  const id = useId();
  const locked = useLocked();
  return (
    <div className="up-group" role="group" aria-labelledby={id}>
      <h4 className="up-group__title" id={id}>
        {title}
      </h4>
      <div className={three ? 'up-row3' : 'ed-grid'}>{children}</div>
      {!locked && after}
    </div>
  );
}

/** Under a setting a stream upstream has stored but APISIX ignores there: shown locked and editing, blocks nothing. */
export function StreamNote() {
  return <p className="up-warn">{t('up.stream.noEffect')}</p>;
}

/** Above settings a Kafka upstream has no use for (isKafka): shown locked and editing, blocks nothing. */
export function KafkaNote({ text = t('up.kafka.noEffect') }: { text?: string }) {
  return <p className="up-warn">{text}</p>;
}

/** A titled block with its on/off switch beside the title (active checks, slow start); help is for editing only. */
export function SwitchBlock({ title, checked, disabled, onToggle, help, children }: { title: string; checked: boolean; disabled?: boolean; onToggle: (on: boolean) => void; help: string; children: ReactNode }) {
  const id = useId();
  const locked = useLocked();
  return (
    <section className="up-block" role="group" aria-labelledby={id}>
      <div className="up-block__head">
        <h3 className="up-block__title" id={id}>
          {title}
        </h3>
        <Switch aria-label={title} checked={checked} disabled={disabled} onChange={onToggle} />
      </div>
      {!locked && <p className="up-help">{help}</p>}
      {children}
    </section>
  );
}

/** A problem about a whole part of the form (the node list, a block), not one input. */
export function IssueLine({ message }: { message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p className="up-issue">
      <CircleAlert aria-hidden="true" size={14} strokeWidth={2.25} />
      <span>{message}</span>
    </p>
  );
}

/** A button that picks a text file (a PEM) and hands it over, to be read by the field. */
function UploadButton({ label, onFile }: { label: string; onFile: (file: File) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={fileRef}
        type="file"
        accept=".pem,.crt,.cer,.key,text/plain"
        className="up-file"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
      <Button size="sm" variant="ghost" icon={<Upload size={13} />} aria-label={t('up.tls.uploadLabel', { label })} onClick={() => fileRef.current?.click()}>
        {t('up.tls.upload')}
      </Button>
    </>
  );
}

/**
 * Why a certificate field doesn't take `text` (keyMaterialIn, the rule every PEM box follows, in the
 * SSL boxes' words): the marker left where a key was masked, or a private key or a part of one.
 */
function keyWhy(text: string): string | undefined {
  const material = keyMaterialIn(text);
  return material === 'marker' ? t('ssl.pem.markerCert') : material === 'key' ? t('ssl.pem.hasKey') : undefined;
}

/** The end of a private-key block: a text that has one is a whole key, no longer being typed. */
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

/** Whether the last PEM block of `text` has its end. */
const ended = (text: string): boolean => text.lastIndexOf('-----END ') > text.lastIndexOf('-----BEGIN ');

/**
 * PEM text: pasted, or read from a file, and taken laid out as APISIX's OpenSSL reads it, as the SSL
 * boxes take it (ssls/pemBox.ts takenValue). Locked, a certificate that parses reads as its subject and
 * expiry. A certificate field never shows private-key material: a value holding some reads "holds a
 * private key, not shown" (an empty box stands over it and keeps it), and text or a file holding some is
 * refused there; emptied, the box puts back a stored value (`stored`, the frame's) it cannot show. A
 * `secret` (a private key) is never shown once set: it reads "set, not shown" (the
 * stored key) or "a new key was entered, not shown", with Replace (APISIX hands back only its encrypted
 * form anyway). Its box closes over a whole key, taken from its BEGIN line, and stays open until then;
 * text without such a line is taken as it is (APISIX's own encrypted form has none). `stored` is the
 * key as the editor last loaded it (from the frame, never what the field saw when it mounted, so a tab
 * switch changes nothing): an empty replacement keeps it, and "Keep the stored key" puts it back; with
 * no stored key neither exists, and an empty box means no key.
 */
export function PemField({
  label,
  value,
  onChange,
  secret,
  error,
  help,
  extra,
  stored,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  secret?: boolean;
  error?: string;
  help?: ReactNode;
  /** More controls beside Upload (e.g. Remove). */
  extra?: ReactNode;
  /**
   * The value as stored (the frame's, never what the field saw at mount); undefined when none is
   * stored. For a `secret`, what an empty replacement keeps; for a certificate, what an emptied box
   * puts back when it holds private-key material (it is never shown).
   */
  stored?: string;
}) {
  const locked = useLocked();
  /** Session flag: the key box is open, by Replace or as a key is being typed (it ends with the editing session, and on a remount). */
  const [replacing, setReplacing] = useEditingState(false);
  /** The key just taken had lines before its BEGIN line, which were left out. */
  const [leftOut, setLeftOut] = useEditingState(false);
  // A key box that closes takes the focused control away: focus goes to Replace, which takes its place.
  const replaceRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  useLayoutEffect(() => {
    if (closing.current && document.activeElement === document.body) replaceRef.current?.focus();
    closing.current = false;
  });
  // A file is read asynchronously (final wave F1, as the SSL boxes do, PemInput.tsx): what it finds
  // goes through the handler as it is when the read finishes, so it lands on the draft as it is then,
  // and a read is stale (ignored) once anything later happened to the field: it was typed in, given
  // another file or changed from outside, it locked (a save in flight included) or unlocked, the
  // editing session ended, or it went away.
  const now = useRef({ onChange, value });
  useLayoutEffect(() => {
    now.current = { onChange, value };
  });
  const gestures = useRef(0);
  const [session] = useEditingState(() => ({}));
  useEffect(
    () => () => {
      gestures.current++;
    },
    [session, locked],
  );
  // A certificate field (not `secret`) never shows private-key material (final wave F3, as the SSL
  // editor's CA box): a value holding some (APISIX checks only the length of `ca_certs` entries) is
  // `hidden`, the box empty over it and keeping it; text holding some, or the marker left where some
  // was masked, is not taken: the box holds it (Save refused, naming the field) while the value stays
  // as it was, and its key blocks are masked when the box is left; a file holding some changes nothing,
  // and says why until the box next changes. Editing state: they end with the editing session.
  const hidden = !secret && holdsKeyPart(value);
  /** A stored certificate value the box can't show: an emptied box puts it back (the PEM box rule's point 4). */
  const hiddenStored = !secret && holdsKeyPart(stored) ? stored : undefined;
  const [held, setHeld] = useEditingState<string | undefined>(undefined);
  const [fileWhy, setFileWhy] = useEditingState<string | undefined>(undefined);
  const heldWhy = held === undefined ? undefined : keyWhy(held);
  usePending(locked || heldWhy === undefined ? undefined : t('ui.pending.problem', { field: label, problem: heldWhy }), error);
  /** The key box shows; else what stands for a key that is set. */
  const open = secret && (!value || replacing);
  /** A key's text: whole, or all there is of it (`file`), it closes the box; else the box stays open for the rest. */
  const takeKey = (text: string, file = false) => {
    const whole = KEY_END.test(text);
    const close = whole || file;
    if (close && open) closing.current = true;
    setReplacing(!close);
    setLeftOut(whole && leftOutBefore(text));
    now.current.onChange(whole ? takenValue('key', text) : text);
  };
  const read = (file: File) => {
    if (locked) return;
    const mine = ++gestures.current;
    const at = now.current.value;
    const fresh = () => gestures.current === mine && now.current.value === at;
    file
      .text()
      .then((text) => {
        if (!fresh()) return;
        if (!secret && holdsKeyPart(text)) {
          setFileWhy(t('ssl.pem.fileHasKey'));
          return;
        }
        setHeld(undefined);
        setFileWhy(undefined);
        if (text.trim() === '') now.current.onChange(undefined);
        else if (secret) takeKey(text, true);
        else now.current.onChange(takenValue('cert', text));
      })
      .catch(() => {
        // Told as the SSL boxes tell it (PemInput.tsx): at the field and in a toast; nothing changes.
        if (!fresh()) return;
        setFileWhy(t('ssl.pem.readFailed'));
        toast.error(t('ssl.pem.readFailed'), { pageBound: true });
      });
  };
  const typeKey = (text: string) => {
    gestures.current++;
    if (text !== '') {
      takeKey(text);
      return;
    }
    // An empty box means the stored key, or none.
    setReplacing(true);
    onChange(stored);
  };
  const certText = held ?? (hidden || value === undefined ? '' : value);
  const typeCert = (text: string) => {
    gestures.current++;
    setFileWhy(undefined);
    if (keyWhy(text) !== undefined) {
      setHeld(text);
      return;
    }
    setHeld(undefined);
    // An empty box over a value it can't show keeps that value; emptied over one it took, it puts back
    // the stored value it can't show, if there is one.
    if (text === '' && hidden) return;
    // Laid out when it arrives in one go (pasted, dropped), never under the typing hand.
    const pasted = text.length > certText.length + 1 && ended(text);
    onChange(text === '' ? hiddenStored : pasted ? takenValue('cert', text) : text);
  };
  // Keep the stored key: wherever a new key stands, or a replacement box is open over the stored one.
  const keep = secret && stored !== undefined && (value !== stored || replacing) && (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        gestures.current++;
        closing.current = true;
        onChange(stored);
        setReplacing(false);
        setLeftOut(false);
      }}
    >
      {t('up.tls.keepKey')}
    </Button>
  );
  // Key material is detected before any parsing.
  const parsed = secret || hidden ? undefined : certLine(value);
  const upload = <UploadButton label={label} onFile={read} />;

  if (locked) {
    if (hidden) {
      return (
        <Field label={label} error={error}>
          <ReadOnlyValue>{t('up.tls.keyInCert')}</ReadOnlyValue>
        </Field>
      );
    }
    return (
      <Field label={label} error={error}>
        {secret || parsed !== undefined || !value ? (
          <ReadOnlyValue>{value ? (secret ? t('up.tls.keyStored') : parsed) : undefined}</ReadOnlyValue>
        ) : (
          <ReadOnlyValue mono className="ro-value--block">
            {value}
          </ReadOnlyValue>
        )}
      </Field>
    );
  }

  if (secret && !open) {
    return (
      <Field label={label} help={help} error={error}>
        <span className="up-pem__stored">
          <span>{value === stored ? t('up.tls.keyStored') : t('up.tls.keyEntered')}</span>
          <Button
            ref={replaceRef}
            size="sm"
            onClick={() => {
              gestures.current++;
              setReplacing(true);
              setLeftOut(false);
              // An empty replacement means the stored key (or none): rule 3 of a secret field.
              if (value !== stored) onChange(stored);
            }}
          >
            {t('up.tls.replaceKey')}
          </Button>
          {upload}
          {extra}
          {keep}
        </span>
        {leftOut && <p className="up-help">{t('ssl.key.leftOut')}</p>}
      </Field>
    );
  }

  if (!secret) {
    const problems = [fileWhy, heldWhy ?? error].filter((m): m is string => m !== undefined && m !== '');
    return (
      <div className="up-pem">
        <Textarea
          label={label}
          help={
            hidden && held === undefined
              ? t(hiddenStored !== undefined && value === hiddenStored ? 'up.tls.keyInCertKept' : 'up.tls.keyInCertHere')
              : hiddenStored !== undefined
                ? t('up.tls.keyInCertBack')
                : (parsed ?? help)
          }
          error={problems.length > 0 ? problems.join(' ') : undefined}
          mono
          rows={4}
          value={certText}
          // An error takes the help's place: the empty box itself says what it stands over.
          placeholder={hidden ? t('up.tls.keyInCert') : '-----BEGIN …-----'}
          onChange={typeCert}
          // Leaving masks the key blocks of text that was not taken (the SSL boxes' marker line); it stays held.
          onBlur={() => held !== undefined && setHeld(masked(held))}
        />
        <span className="up-pem__bar">
          {upload}
          {extra}
        </span>
      </div>
    );
  }

  return (
    <div className="up-pem">
      <Textarea
        label={label}
        help={parsed ?? help}
        error={error}
        mono
        rows={4}
        value={value === undefined || (replacing && value === stored) ? '' : value}
        placeholder="-----BEGIN …-----"
        autoFocus={replacing}
        onChange={typeKey}
      />
      {replacing && <p className="up-help">{stored !== undefined ? t('up.tls.emptyStored') : t('up.tls.emptyNone')}</p>}
      <span className="up-pem__bar">
        {upload}
        {extra}
        {keep}
      </span>
    </div>
  );
}
