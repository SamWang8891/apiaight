// A map's entry under a credential's name (an Authorization header in proxy-rewrite) is a secret in the
// form as it is in the JSON beside it: masked behind a reveal, locked and while editing.
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';

/** On screen: as text, or in a box that does not hide what it holds. */
const readable = (text: string): boolean =>
  (document.body.textContent ?? '').includes(text) || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some((box) => box.type !== 'password' && box.value.includes(text));
const open = (schema: Obj, value: unknown, locked = false) => renderSchemaForm(schema, value, { idPrefix: 't', locked });
/** A box of the first key/value editor on the page (a logger has two such maps). */
const kvValue = (n: number) => screen.getAllByLabelText<HTMLInputElement>(t('ui.kv.valueN', { n }))[0]!;
const kvKey = (n: number) => screen.getAllByRole('textbox', { name: t('ui.kv.keyN', { n }) })[0]!;

describe('locked', () => {
  it.each<[string, Obj]>([
    ['proxy-rewrite', { headers: { set: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } } }],
    ['proxy-rewrite', { headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } }],
    // Rows, as one header has several values.
    ['proxy-rewrite', { headers: { add: { Cookie: ['Basic dTpw', 'b=2'], 'X-Trace': ['on', 'off'], 'X-Api-Key': 'Basic dTpw' } } }],
    ['response-rewrite', { headers: { set: { 'X-Api-Key': 'Basic dTpw', 'X-Trace': 'on' } } }],
    ['forward-auth', { uri: 'http://auth', extra_headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } }],
    ['oas-validator', { spec_url: 'https://x', spec_url_request_headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } }],
    ['openapi-to-mcp', { base_url: 'https://x', headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } }],
    ['fault-injection', { abort: { http_status: 403, headers: { 'X-Token': 'Basic dTpw', 'X-Trace': 'on' } } }],
    ['mocking', { response_example: '{}', response_headers: { 'X-Token': 'Basic dTpw', 'X-Trace': 'on' } }],
    ['echo', { headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } }],
    ['ai-request-rewrite', { prompt: 'p', provider: 'openai', auth: { header: { Authorization: 'Basic dTpw' } } }],
  ])('%s %j: the credential is masked, its name and the other headers are not', (plugin, value) => {
    open(schemaOf(plugin), value, true);
    expect(readable('dTpw')).toBe(false);
    if (JSON.stringify(value).includes('X-Trace')) expect(readable('on')).toBe(true);
  });

  it('is shown on request, one at a time', async () => {
    const form = open(schemaOf('proxy-rewrite'), { headers: { set: { Authorization: 'Basic dTpw', Cookie: 'sid=1' } } }, true);
    expect(screen.getByText('Authorization')).toBeInTheDocument();
    await form.user.click(screen.getAllByRole('button', { name: t('ui.secret.show') })[0]!);
    expect(readable('dTpw')).toBe(true);
    expect(readable('sid=1')).toBe(false);
  });

  it('a value that is only a variable is readable: it says what is logged', () => {
    open(schemaOf('http-logger'), { uri: 'http://log', log_format: { cookie: '$http_cookie', authorization: '$http_authorization' } }, true);
    expect(readable('$http_cookie')).toBe(true);
    expect(readable('$http_authorization')).toBe(true);
  });
});

describe('editing in the key/value editor', () => {
  it('the value under such a name is a masked box that takes text like any other', async () => {
    const form = open(schemaOf('forward-auth'), { uri: 'http://auth', extra_headers: { Authorization: 'Basic dTpw', 'X-Trace': 'on' } });
    expect(readable('dTpw')).toBe(false);
    expect(kvValue(1)).toHaveAttribute('type', 'password');
    expect(kvValue(2)).not.toHaveAttribute('type', 'password');
    await form.user.type(kvValue(1), 'X');
    expect(kvValue(1)).toHaveFocus();
    expect(form.value()).toEqual({ uri: 'http://auth', extra_headers: { Authorization: 'Basic dTpwX', 'X-Trace': 'on' } });
  });

  it('it becomes one while its key is typed, which keeps the keyboard', async () => {
    const form = open(schemaOf('forward-auth'), { uri: 'http://auth', extra_headers: { 'X-Api': 'k-1' } });
    await form.user.type(kvKey(1), '-Key');
    expect(kvKey(1)).toHaveFocus();
    expect(kvValue(1)).toHaveAttribute('type', 'password');
    expect(form.value()).toEqual({ uri: 'http://auth', extra_headers: { 'X-Api-Key': 'k-1' } });
    await form.user.type(kvKey(1), 's');
    expect(kvValue(1)).not.toHaveAttribute('type', 'password');
  });

  it('a variable typed over by a value is masked once the box is left, not under the cursor', async () => {
    const form = open(schemaOf('http-logger'), { uri: 'http://log', log_format: { cookie: '$http_cookie' } });
    const box = kvValue(1);
    await form.user.type(box, '=1');
    expect(kvValue(1)).toBe(box);
    expect(box).toHaveFocus();
    await form.user.tab();
    expect(readable('$http_cookie=1')).toBe(false);
    expect(form.value()).toEqual({ uri: 'http://log', log_format: { cookie: '$http_cookie=1' } });
  });

  it("the field's help still describes a masked box", () => {
    open({ type: 'object', properties: { headers: { type: 'object', description: 'Sent with each request', additionalProperties: { type: 'string' } } } }, { headers: { Authorization: 'x' } });
    expect(kvValue(1)).toHaveAccessibleDescription('Sent with each request');
  });
});

describe('editing in rows', () => {
  const value = { headers: { set: { 'X-List': ['a', 'b'], Authorization: 'Basic dTpw', Cookie: ['sid=1', 'b=2'] } } };
  const group = () => within(screen.getByRole('group', { name: /^set/ }));
  const row = (key: string) => within(group().getByDisplayValue(key).closest('.sf-map__row')!);

  it('text and every value of a list are masked boxes', async () => {
    const form = open(schemaOf('proxy-rewrite'), value);
    expect(readable('dTpw') || readable('sid=1') || readable('b=2')).toBe(false);
    const box = row('Authorization').getByLabelText<HTMLInputElement>(t('sf.map.valueOf', { key: 'Authorization' }));
    await form.user.type(box, 'X');
    expect(box).toHaveFocus();
    expect(form.value()).toEqual({ headers: { set: { ...value.headers.set, Authorization: 'Basic dTpwX' } } });
    await form.user.type(row('Cookie').getByLabelText(t('sf.list.item', { n: 2 })), '2');
    expect(form.value()).toEqual({ headers: { set: { 'X-List': ['a', 'b'], Authorization: 'Basic dTpwX', Cookie: ['sid=1', 'b=22'] } } });
  });

  it('a field that takes a number or text keeps a key of digits only as the text it is', async () => {
    const digits = '12345678901234567890';
    const form = open(schemaOf('response-rewrite'), { headers: { set: { 'X-Lines': 'a\nb', 'X-Api-Key': 'k' } } });
    const box = row('X-Api-Key').getByLabelText<HTMLInputElement>(t('sf.map.valueOf', { key: 'X-Api-Key' }));
    expect(box).toHaveAttribute('type', 'password');
    await form.user.clear(box);
    await form.user.type(box, digits);
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual({ headers: { set: { 'X-Lines': 'a\nb', 'X-Api-Key': digits } } });
  });
});

it('a field of a schema that takes a number or text is masked by its name too', () => {
  open({ type: 'object', encrypt_fields: ['pin'], properties: { password: { type: ['string', 'integer'] }, pin: { oneOf: [{ type: 'string' }, { type: 'integer' }] } } }, { password: 'pw-1', pin: 4242 });
  expect(readable('pw-1') || readable('4242')).toBe(false);
});
