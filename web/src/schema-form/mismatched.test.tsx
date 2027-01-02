// Every kind of field, given every type of value: also those its schema does not take (stored before the
// schema changed, or written in the JSON tab). The form tells what the value is, changes nothing by
// showing it, and keeps it as it is when the field beside it is edited.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { isObj } from '../schema/refs';
import { renderSchemaForm } from '../test/schemaForm';
import { analyze, type Node } from './analyze';

const text: Obj = { type: 'string' };
/** At least one schema for each kind of node; the keys are of letters no label of the form holds. */
const KINDS: Record<Node['kind'], Obj[]> = {
  string: [text, { type: 'string', enum: ['qa', 'qb'] }, { type: 'string', minLength: 300 }],
  number: [{ type: 'integer' }, { type: ['integer', 'string'] }],
  boolean: [{ type: 'boolean' }],
  enum: [{ enum: [1, 'qa'] }],
  object: [{ type: 'object', properties: { qa: text, qn: { type: 'integer' } } }],
  'array-scalar': [{ type: 'array', items: text }, { type: 'array', items: { type: 'integer' } }],
  'array-object': [{ type: 'array', items: { type: 'object', properties: { qa: text } } }],
  map: [{ type: 'object', additionalProperties: text }, { type: 'object', additionalProperties: { type: 'integer' } }, { type: 'object' }],
  variant: [{ oneOf: [text, { type: 'object', properties: { qa: text }, required: ['qa'] }] }],
  json: [{}],
};

const VALUES: unknown[] = [
  ...[null, true, false, 0, 47.5, '', 'zq', 'zq\nzr'],
  ...[[], ['zq', 'zr'], [4711, null], [{ qa: 'zq', qb: 1 }], [{ qa: 'zq' }, 'zr']],
  ...[{}, { qa: 'zq' }, { qa: 4711, qn: 'zq' }, { qb: { qc: ['zq'] } }],
];

const schemaFor = (field: Obj): Obj => ({ type: 'object', properties: { field, other: text } });

/** Whether `shown` tells what `value` holds: each text, number and key, or that a key is not in the schema. */
function tells(shown: string, value: unknown): boolean {
  if (Array.isArray(value)) return value.every((item) => tells(shown, item));
  if (isObj(value)) return Object.entries(value).every(([key, v]) => shown.includes(t('sf.unknown.one', { count: 1, keys: key })) || (shown.includes(key) && tells(shown, v)));
  if (typeof value === 'string') return value.split('\n').every((line) => shown.includes(line));
  return shown.includes(String(value)) || (typeof value === 'boolean' && shown.includes(value ? 'On' : 'Off'));
}

describe.each(Object.entries(KINDS).flatMap(([kind, schemas]) => schemas.map((schema) => ({ kind, schema, as: JSON.stringify(schema) }))))('$kind: $as', ({ kind, schema }) => {
  it('is of its kind', () => {
    const node = analyze(schemaFor(schema), {});
    expect(node.kind === 'object' && node.props.find((p) => p.key === 'field')?.node.kind).toBe(kind);
  });

  it.each(VALUES.map((value) => ({ value, as: JSON.stringify(value) })))('$as', ({ value }) => {
    const before = { field: value, other: 'o' };
    const locked = renderSchemaForm(schemaFor(schema), before, { locked: true });
    expect(tells(locked.container.textContent ?? '', value)).toBe(true);
    expect(locked.changes).not.toHaveBeenCalled();
    cleanup();

    const form = renderSchemaForm(schemaFor(schema), before);
    expect(form.changes).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'other' }), { target: { value: 'o2' } });
    expect(JSON.stringify(form.value())).toBe(JSON.stringify({ ...before, other: 'o2' }));
    // A fraction stays in a whole number's box, and there it is held: APISIX refuses the whole object for it.
    expect(form.held()).toEqual(value === 47.5 && schema.type === 'integer' ? [t('ui.pending.notInteger', { field: 'field', text: '47.5' })] : []);
  });
});
