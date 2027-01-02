// Text that reads as a number, typed where a number or text goes (a header's value, a limit): it is sent as
// a number only when that reads back as it was typed, so a header keeps its 1.10 and its 007.
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { fieldErrors } from '../schema/ajv';
import { schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';

const group = (name: string) => within(screen.getByRole('group', { name: new RegExp(`^${name}`) }));

/** What is typed, and what is sent for it. */
const TYPED: [text: string, sent: number | string][] = [
  ['12', 12],
  ['-5', -5],
  ['0', 0],
  ['1.5', 1.5],
  ['12345678901234', 12345678901234],
  ['1.10', '1.10'],
  ['1.0', '1.0'],
  ['007', '007'],
  ['1e3', '1e3'],
  ['+5', '+5'],
  ['-0', '-0'],
  ['.5', '.5'],
  // APISIX keeps 14 digits of a number, and writes a small one with an exponent: a header would get 1.2345678901235e+14, 1e-05.
  ['123456789012345', '123456789012345'],
  ['0.00001', '0.00001'],
  ['12345678901234567890', '12345678901234567890'],
];

/** The plugins whose headers are shown as rows when one of them holds two lines, with the headers' place in their settings. */
const ROWS: [plugin: string, name: string, settings: (headers: Obj) => Obj][] = [
  ['response-rewrite', 'set', (headers) => ({ headers: { set: headers } })],
  ['mocking', 'response_headers', (headers) => ({ response_headers: headers })],
  ['fault-injection', 'headers', (headers) => ({ abort: { http_status: 200, headers } })],
];

describe.each(TYPED)('%s', (text, sent) => {
  it.each(ROWS)('as a header in a row of %s', async (plugin, name, settings) => {
    const form = renderSchemaForm(schemaOf(plugin), settings({ 'X-Lines': 'a\nb', 'X-Version': 'x' }));
    const box = group(name).getByLabelText<HTMLInputElement>(t('sf.map.valueOf', { key: 'X-Version' }));
    await form.user.clear(box);
    await form.user.type(box, text);
    await form.user.tab();
    expect(box).toHaveValue(text);
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual(settings({ 'X-Lines': 'a\nb', 'X-Version': sent }));
  });

  it('as one of the values of a header', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), { headers: { add: { 'X-V': ['a', 'b'] } } });
    await form.user.type(group('add').getByRole('textbox', { name: t('sf.map.valueOf', { key: 'X-V' }) }), `${text}{Enter}`);
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual({ headers: { add: { 'X-V': ['a', 'b', sent] } } });
  });
});

// APISIX reads a limit's text as a number only when a request comes, and answers each with a 500 when that
// is none it takes (00, 1.5). As a number it is checked here, and by APISIX on Save.
describe('a limit', () => {
  const limits = (count: unknown): Obj => ({ count, time_window: 60 });
  it.each<[text: string, sent: number | string, refused?: string]>([
    ['10', 10],
    ['007', 7],
    ['1e3', 1000],
    ['5.0', 5],
    ['00', 0, 'must be > 0'],
    ['-05', -5, 'must be > 0'],
    ['1.5', 1.5, 'must be integer'],
    // More digits than APISIX keeps of a number, and a variable: text, which it reads as it is.
    ['999999999999999', '999999999999999'],
    ['$http_quota', '$http_quota'],
  ])('typed as %s', async (text, sent, refused) => {
    const form = renderSchemaForm(schemaOf('limit-count'), limits(5));
    const count = screen.getByRole('textbox', { name: /^count/ });
    await form.user.clear(count);
    await form.user.type(count, text);
    await form.user.tab();
    expect(count).toHaveValue(text);
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual(limits(sent));
    expect(fieldErrors(schemaOf('limit-count'), form.value())).toEqual(refused === undefined ? [] : [{ path: 'count', message: refused }]);
  });

  it.each(['9007199254740993', '1e400'])('typed as %s, more than APISIX takes, is held', async (text) => {
    const form = renderSchemaForm(schemaOf('limit-count'), limits(5));
    const count = screen.getByRole('textbox', { name: /^count/ });
    await form.user.clear(count);
    await form.user.type(count, text);
    expect(form.held()).toEqual([t('ui.pending.inexact', { field: 'count', text })]);
  });
});

it('a whole number or text that no schema bounds can be anything (a version, a code): it stays as typed', async () => {
  const form = renderSchemaForm({ type: 'object', properties: { code: { type: ['integer', 'string'] } } }, {});
  for (const text of ['007', '12345678901234567890']) {
    await form.user.clear(screen.getByRole('textbox', { name: 'code' }));
    await form.user.type(screen.getByRole('textbox', { name: 'code' }), text);
    expect(form.value()).toEqual({ code: text });
  }
});
