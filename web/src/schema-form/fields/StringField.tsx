import { useState } from 'react';
import { holdsPrivateKey } from '../../schema/secrets';
import { Input, Select, Textarea, useManyLines } from '../../ui';
import type { StringNode } from '../analyze';
import { useFallback, useFieldError, useFieldId } from '../context';
import { FieldLabel } from './chrome';
import { SecretText } from './SecretText';
import { useFieldHelp } from './help';
import { placeholderOf } from './hints';
import type { FieldProps } from './types';

/** Enums longer than this get a search box. */
const SEARCHABLE = 8;

/**
 * Text: a select for an enum, a textarea for PEM/Lua/long text and any text with line breaks, a masked input
 * for a secret. Empty text deletes the key, except where it does something of its own (`mayBeEmpty`): there
 * a box emptied, or left empty, writes it.
 */
export function StringField({ node, value, name, path, onChange, prop, required, ariaLabel }: FieldProps<StringNode>) {
  const id = useFieldId(path);
  const { stored, storedKnown, remember } = useFallback(path, value);
  const error = useFieldError(path);
  const help = useFieldHelp(prop, node, value);
  const label = prop ? <FieldLabel name={prop.key} title={prop.title} /> : undefined;
  const placeholder = placeholderOf(prop);
  const text = typeof value === 'string' ? value : '';
  const emptyCounts = required && node.mayBeEmpty === true;
  const emitBox = (next: string) => onChange(name, next === '' && !emptyCounts ? undefined : next);
  const common = { id, label, help, error, required, placeholder, 'aria-label': label ? undefined : ariaLabel };
  // Empty text stored is nothing stored, except where it is a value: there, or a member of the enum.
  const storedText = typeof stored === 'string' && (stored !== '' || emptyCounts || node.enum?.includes('')) ? stored : undefined;
  const withBreaks = useManyLines(text, storedText);
  const multiline = node.multiline || withBreaks;
  /** Focus is in the plain box: a key being typed or pasted there shows until the box is left. */
  const [typing, setTyping] = useState(false);
  const typed = {
    onFocus: () => setTyping(true),
    onBlur: () => {
      setTyping(false);
      if (emptyCounts && value === undefined) onChange(name, '');
    },
  };
  // Never shown (fix round 1, R1): a never-shown name's value, or one that holds a PEM private key, stored
  // or entered, whatever the field; a key typed into a plain box from the moment the box is left.
  const neverShown = node.neverShown === true || holdsPrivateKey(storedText) || holdsPrivateKey(text);

  // A multi-line secret (a PEM private key): one component locked or not, so a save in flight keeps
  // what it shows; a stored one is not put on the page until revealed or replaced (SecretText). A value
  // never shown is in words whatever renderer it would have had, an enum's select included (APISIX
  // takes `$env://…` text there without checking the enum: Codex final pass, X1).
  if ((multiline && node.secret && !node.enum) || (neverShown && !typing)) {
    return (
      <SecretText
        common={common}
        name={prop?.key ?? ariaLabel ?? ''}
        value={text}
        stored={storedText}
        storedKnown={storedKnown}
        remember={remember}
        emptyIsValue={emptyCounts}
        mono={node.mono}
        rows={node.mono ? 6 : 3}
        neverShown={neverShown}
        onText={(next) => (next === storedText ? onChange(name, next) : emitBox(next))}
      />
    );
  }
  if (node.enum) {
    return (
      <Select
        {...common}
        value={typeof value === 'string' ? value : undefined}
        options={node.enum.map((v) => ({ value: v, label: v }))}
        onChange={(v) => onChange(name, v)}
        clearable={!required}
        searchable={node.enum.length > SEARCHABLE}
      />
    );
  }
  if (multiline) {
    return <Textarea {...common} {...typed} mono={node.mono} rows={node.mono ? 6 : 3} value={text} onChange={emitBox} />;
  }
  return <Input {...common} {...typed} mono={node.mono} secret={node.secret} value={text} onChange={(e) => emitBox(e.target.value)} />;
}
