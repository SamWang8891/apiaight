import { useRef, useState } from 'react';
import { t } from '../../i18n';
import { isObj } from '../../schema/refs';
import { PendingScope, Select, useHeld } from '../../ui';
import type { VariantNode } from '../analyze';
import { useFieldError, useFieldId } from '../context';
import { activeOption, completeEmpty, isEmpty, switchOption } from '../model';
import { FieldLabel } from './chrome';
import { useGroupEmit } from './group';
import { useFieldHelp } from './help';
import { JsonField } from './JsonField';
import { NodeField } from './NodeField';
import { ObjectBody } from './ObjectField';
import type { FieldProps } from './types';

/**
 * Alternatives (oneOf/anyOf) the analysis can tell apart: a select of the forms, then the chosen
 * form's fields. Switching keeps what both forms have and drops the rest; it waits while a field of
 * the current form holds input it has not emitted (useHeld). A value that matches no form is shown,
 * and kept, as JSON. An object's form is a group of fields (group.ts): the picker clears an optional one.
 */
export function VariantField(props: FieldProps<VariantNode>) {
  const { node, value, name, path, onChange, prop, required, ariaLabel } = props;
  const id = useFieldId(path);
  const error = useFieldError(path);
  const help = useFieldHelp(prop, node, value);
  const [chosen, setChosen] = useState<number>();
  const held = useHeld();
  const bodyRef = useRef<HTMLDivElement>(null);
  /** How often the value was cleared: the fields are mounted anew then, so none goes on showing what it held. */
  const [cleared, setCleared] = useState(0);
  const emitObject = useGroupEmit({ name, value, onChange, required });

  const matched = activeOption(node, value);
  const empty = isEmpty(value);
  if (matched < 0 && !empty) return <JsonField {...props} schema={node.schema} note={t('sf.variant.noMatch')} />;
  // The user's pick stands while the value fits it (an emptied value fits any).
  const index = chosen !== undefined && (empty || node.options[chosen]?.matches(value)) ? chosen : Math.max(matched, 0);
  const option = node.options[index];
  const key = prop?.key ?? ariaLabel ?? String(name);
  const inner = option?.node;
  const fieldsInside = inner?.kind === 'object';
  const group = fieldsInside && isObj(value);

  return (
    <div className="sf-variant">
      <div className="sf-variant__picker">
        <Select
          id={`${id}-form`}
          label={prop ? <FieldLabel name={prop.key} title={prop.title} /> : undefined}
          aria-label={prop ? undefined : t('sf.variant.form', { key })}
          help={help}
          // A field inside shows the errors at this path itself; an object's fields do not.
          error={fieldsInside ? error : undefined}
          required={required}
          value={String(index)}
          options={node.options.map((o, i) => ({ value: String(i), label: o.label }))}
          clearable={group && !required}
          onChange={(picked) => {
            if (picked === undefined) {
              setCleared((n) => n + 1);
              onChange(name, undefined);
              return;
            }
            const to = Number(picked);
            if (!Number.isInteger(to) || to === index || held.refuse(bodyRef.current)) return;
            setChosen(to);
            onChange(name, switchOption(node, index, to, value));
          }}
        />
      </div>
      {inner && (
        <div className="sf-variant__body" ref={bodyRef}>
          {group && empty && completeEmpty(inner) && <p className="sf-hint">{t('sf.group.empty')}</p>}
          <PendingScope key={cleared} onChange={held.track}>
            {inner.kind === 'object' ? (
              <ObjectBody node={inner} value={value} path={path} emit={emitObject} />
            ) : (
              <NodeField node={inner} value={value} name={name} path={path} onChange={onChange} required={required} ariaLabel={key} />
            )}
          </PendingScope>
        </div>
      )}
    </div>
  );
}
