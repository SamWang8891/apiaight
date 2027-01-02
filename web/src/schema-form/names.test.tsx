// Names that every JavaScript object has (`constructor`, `__proto__`): as a key of a map, which a user types, and
// as a field of a custom plugin's schema. What a field looks up by its name it must find in the value itself.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { fieldErrors } from '../schema/ajv';
import { redactSecrets } from '../schema/secrets';
import { schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';
import { analyze } from './analyze';
import { placeErrors } from './errors';

/** Each with the name no object has that it is compared with (the form puts names with a leading `_` last). */
const NAMES = [['constructor', 'qordinary'], ['toString', 'qordinary'], ['__proto__', '_qordinary']] as const;
const text: Obj = { type: 'string' };
/** A schema for each kind of value, and a value of it. */
const KINDS: [string, Obj, unknown][] = [
  ['text', text, 'zq'],
  ['text with a line break', text, 'zq\nzr'],
  ['an enum of texts', { type: 'string', enum: ['zq', 'zr'] }, 'zq'],
  ['an integer', { type: 'integer' }, 4],
  ['a number or text', { type: ['integer', 'string'] }, 4],
  ['a boolean', { type: 'boolean' }, true],
  ['an enum', { enum: [1, true] }, 1],
  ['a list of texts', { type: 'array', items: text }, ['zq']],
  ['a list of objects', { type: 'array', items: { type: 'object', properties: { qa: text } } }, [{ qa: 'zq' }]],
  ['an object', { type: 'object', properties: { qa: text } }, { qa: 'zq' }],
  ['a map', { type: 'object', additionalProperties: text }, { qb: 'zq' }],
  ['one of two forms', { oneOf: [text, { type: 'object', properties: { qa: text }, required: ['qa'] }] }, { qa: 'zq' }],
  ['anything', {}, 'zq'],
];

/** An object with one entry, `__proto__` included. */
const entry = (name: string, value: unknown): Obj => Object.fromEntries([[name, value]]);

/** All the form shows, holds, checks and masks for `value`, and what it emits when the field beside is edited, as text. */
function seen(schema: Obj, value: Obj, name: string, path: string): string {
  const out: unknown[] = [];
  for (const extra of [{ locked: true }, {}, { baseline: value }]) {
    const form = renderSchemaForm(schema, value, { idPrefix: 't', ...extra });
    const boxes = [...form.container.querySelectorAll<HTMLInputElement>('input, textarea')].map((box) => `${box.getAttribute('aria-label') ?? box.id}=${box.value}`);
    out.push(form.container.textContent, boxes, form.changes.mock.calls.length, form.held());
    const beside = screen.queryByRole('textbox', { name: 'zbeside' });
    if (beside) fireEvent.change(beside, { target: { value: 'b2' } });
    out.push(form.value());
    cleanup();
  }
  out.push(fieldErrors(schema, value, { luaTables: true }), [...placeErrors(analyze(schema, {}), value, [{ path, message: 'm' }])], redactSecrets(value, '', [], schema));
  return JSON.stringify(out).replaceAll(name, 'NAME');
}

describe.each(NAMES)('%s', (name, ordinary) => {
  it.each(KINDS)('as a key of a map of %s', (_kind, sub, value) => {
    const schema: Obj = { type: 'object', properties: { field: { type: 'object', additionalProperties: sub }, zbeside: text } };
    const look = (key: string) => seen(schema, { field: entry(key, value), zbeside: 'b' }, key, `field.${key}`);
    expect(look(name)).toBe(look(ordinary));
  });

  it.each(KINDS)('as a field of a schema, of %s: set, and not set', (_kind, sub, value) => {
    const look = (key: string, set: boolean) =>
      seen({ type: 'object', properties: { ...entry(key, sub), zbeside: text } }, { ...(set && entry(key, value)), zbeside: 'b' }, key, key);
    expect(look(name, false)).toBe(look(ordinary, false));
    expect(look(name, true)).toBe(look(ordinary, true));
  });

  it.each<[string, (key: string) => Obj, Obj]>([
    ['has a default', (key) => ({ properties: { ...entry(key, { ...text, default: 'zd' }), zbeside: text } }), {}],
    ['is required', (key) => ({ properties: { ...entry(key, text), zbeside: text }, required: [key] }), {}],
    ['another field depends on', (key) => ({ properties: { ...entry(key, text), zbeside: text, zother: text }, dependencies: entry(key, ['zother']) }), {}],
    ['a condition asks for', (key) => ({ properties: { ...entry(key, text), zbeside: text }, if: { required: [key] }, then: { properties: { zother: text }, required: ['zother'] } }), {}],
    ['one of two sets names', (key) => ({ properties: { ...entry(key, text), zbeside: text, zother: text }, oneOf: [{ required: [key] }, { required: ['zother'] }] }), { zother: 'zq' }],
  ])('as a field that %s, not set', (_what, schema, value) => {
    const look = (key: string) => seen({ type: 'object', ...schema(key) }, { ...value, zbeside: 'b' }, key, key);
    expect(look(name)).toBe(look(ordinary));
  });

  it('as the key that tells the forms of a field apart: written with the first field, and again after a switch and back', async () => {
    const steps = async (key: string) => {
      const form = (kind: string, field: string): Obj => ({ type: 'object', title: kind, properties: { ...entry(key, { const: kind }), [field]: text } });
      const view = renderSchemaForm({ type: 'object', properties: { field: { oneOf: [form('one', 'zone'), form('two', 'ztwo')] } } }, {}, { idPrefix: 't' });
      const values: unknown[] = [];
      const pick = async (kind: string) => {
        await view.user.click(screen.getByRole('combobox', { name: /field/ }));
        await view.user.click(screen.getByRole('option', { name: kind }));
        values.push(view.value());
      };
      await view.user.type(screen.getByRole('textbox', { name: 'zone' }), 'x');
      values.push(view.value());
      await pick('two');
      await pick('one');
      cleanup();
      return JSON.stringify(values).replaceAll(key, 'NAME');
    };
    const right = await steps(ordinary);
    expect(right).toBe('[{"field":{"NAME":"one","zone":"x"}},{"field":{"NAME":"two"}},{"field":{"NAME":"one","zone":"x"}}]');
    expect(await steps(name)).toBe(right);
  });
});

describe('a map key in the editors of proxy-rewrite and http-logger', () => {
  // `toEqual` takes a function or a lost key for an entry left out: compared as what is sent.
  const sent = (form: { value: () => unknown }) => JSON.stringify(form.value());

  describe.each(['constructor', '__proto__'])('%s', (name) => {
    it('typed in the key/value editor, its value still empty, then given one', async () => {
      const form = renderSchemaForm(schemaOf('http-logger'), { uri: 'http://l', log_format: { host: '$host' } });
      const map = within(screen.getByRole('group', { name: 'log_format' }));
      await form.user.click(map.getByRole('button', { name: t('ui.kv.add') }));
      await form.user.keyboard(name);
      expect(sent(form)).toBe(`{"uri":"http://l","log_format":{"host":"$host","${name}":""}}`);
      await form.user.type(map.getByRole('textbox', { name: t('ui.kv.valueN', { n: 2 }) }), '{{}');
      expect(sent(form)).toBe(`{"uri":"http://l","log_format":{"host":"$host","${name}":"{}"}}`);
    });

    it('typed in rows, and stored there while another row is edited', async () => {
      const form = renderSchemaForm(schemaOf('proxy-rewrite'), { headers: { set: { 'X-A': ['a'] } } });
      const rows = within(screen.getByRole('group', { name: /^set/ }));
      await form.user.click(rows.getByRole('button', { name: t('sf.map.add') }));
      await form.user.type(rows.getByRole('textbox', { name: t('sf.map.keyOf', { n: 2 }) }), name);
      await form.user.type(rows.getByRole('textbox', { name: t('sf.map.valueOf', { key: name }) }), 'b');
      expect(sent(form)).toBe(`{"headers":{"set":{"X-A":["a"],"${name}":"b"}}}`);
      await form.user.type(rows.getByRole('textbox', { name: t('sf.map.keyOf', { n: 1 }) }), '2');
      expect(sent(form)).toBe(`{"headers":{"set":{"X-A2":["a"],"${name}":"b"}}}`);
    });
  });
});
