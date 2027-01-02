// Text of several lines in a form: an <input> drops line breaks, so the first key typed into one that
// shows such a text would write it back on one line (a casbin policy of ten rules became one).
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { schemaOf, type SchemaKind } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';

const box = (path: string) => document.getElementById(`t-${path}`) as HTMLInputElement | HTMLTextAreaElement;
const open = (schema: Obj, value: unknown, extra: { locked?: boolean; baseline?: unknown } = {}) => renderSchemaForm(schema, value, { idPrefix: 't', ...extra });
const text = (properties: Obj): Obj => ({ type: 'object', properties });

const MODEL = '[request_definition]\nr = sub, obj, act\n\n[matchers]\nm = r.sub == p.sub';
const POLICY = 'p, alice, /, GET\np, bob, /, GET';

describe('a text with line breaks keeps them through an edit', () => {
  it.each<SchemaKind>(['schema', 'metadata_schema'])('authz-casbin, %s: a character added to the policy', async (kind) => {
    const form = open(schemaOf('authz-casbin', kind), { model: MODEL, policy: POLICY });
    await form.user.type(box('policy'), 'X');
    expect(form.value()).toEqual({ model: MODEL, policy: `${POLICY}X` });
  });

  it('whatever the field is called, also where only the stored value has them', async () => {
    const form = open(text({ note: { type: 'string' }, other: { type: 'string' } }), { note: 'a\nb', other: 'one' }, { baseline: { note: 'a\nb', other: 'x\ny' } });
    await form.user.type(box('note'), 'X');
    expect(form.value()).toEqual({ note: 'a\nbX', other: 'one' });
    expect(box('other').tagName).toBe('TEXTAREA');
  });

  it('a number field that also takes text', async () => {
    const form = open(text({ count: { type: ['integer', 'string'] } }), { count: 'a\nb' });
    await form.user.type(box('count'), 'X');
    expect(form.value()).toEqual({ count: 'a\nbX' });
  });

  it('a secret: shown on request, edited, and never on one line', async () => {
    const form = open(text({ password: { type: 'string' } }), { password: 'a\nb' }, { baseline: { password: 'a\nb' } });
    expect(document.querySelector('input')).toBeNull();
    await form.user.click(screen.getByRole('button', { name: t('sf.secret.show', { name: 'password' }) }));
    await form.user.type(box('password'), 'X');
    expect(form.value()).toEqual({ password: 'a\nbX' });
  });

  it.each([
    ['text', { type: 'string' }],
    ['text or a number', { oneOf: [{ type: 'string' }, { type: 'number' }] }],
  ])('an entry of a map of %s', async (_kind, entry) => {
    const form = open(text({ headers: { type: 'object', additionalProperties: entry } }), { headers: { 'X-A': 'a', 'X-B': 'b\nc' } });
    await form.user.type(box('headers.X-B'), 'X');
    expect(form.value()).toEqual({ headers: { 'X-A': 'a', 'X-B': 'b\ncX' } });
  });

  it('an entry of a free-form map, in JSON', async () => {
    open(text({ log_format: { type: 'object' } }), { log_format: { a: 'b\nc' } });
    expect((await screen.findByRole('textbox', { name: t('sf.json.label', { key: 'log_format' }) })).textContent).toContain('b\\nc');
  });

  it('Windows line ends stay Windows line ends, the new line too', async () => {
    const form = open(schemaOf('response-rewrite'), { body: 'a\r\nb' });
    await form.user.type(box('body'), '{Enter}c');
    expect(form.value()).toEqual({ body: 'a\r\nb\r\nc' });
  });
});

describe('the box of a text with line breaks', () => {
  it('is not swapped under the cursor when the last one goes, and is a plain one again in the next editing session', async () => {
    const schema = text({ note: { type: 'string' } });
    const form = open(schema, { note: 'a\n' });
    const area = box('note');
    await form.user.type(area, '{Backspace}bc');
    expect(form.value()).toEqual({ note: 'abc' });
    expect(box('note')).toBe(area);
    expect(area).toHaveFocus();
    form.update({ idPrefix: 't', locked: true });
    form.update({ idPrefix: 't' });
    expect(box('note').tagName).toBe('INPUT');
  });

  it("a map's rows stay as well", async () => {
    const form = open(text({ headers: { type: 'object', additionalProperties: { type: 'string' } } }), { headers: { 'X-A': 'a\n' } });
    const area = box('headers.X-A');
    await form.user.type(area, '{Backspace}bc');
    expect(form.value()).toEqual({ headers: { 'X-A': 'abc' } });
    expect(box('headers.X-A')).toBe(area);
    expect(area).toHaveFocus();
  });

  it('locked, the text shows on its lines', () => {
    open(text({ note: { type: 'string' } }), { note: 'a\nb' }, { locked: true });
    expect(screen.getByText((_, el) => el?.textContent === 'a\nb' && el.classList.contains('ro-value--block'))).toBeInTheDocument();
  });
});
