// A form whose every setting is taken away leaves an empty object, never nothing: what its owner keeps beside
// the settings (a plugin's `_meta`, a metadata entry's id) goes on an object, and no value would take the
// plugin itself away. It matters where the form is one field: a schema that names none (`type = "object"`,
// many custom plugins), or only alternatives.
import { screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { renderPluginsTab } from '../test/plugins';
import { pluginFixture, schemaOf } from '../test/pluginFixture';
import { json } from '../test/fakeAdmin';
import { renderSchemaForm } from '../test/schemaForm';

beforeAll(async () => {
  await import('../ui/codemirror/CodeEditorImpl');
});

const FREE: Obj = { type: 'object' };
const CHOICE: Obj = {
  oneOf: [
    { type: 'object', title: 'A', properties: { a: { type: 'string' } } },
    { type: 'object', title: 'B', properties: { b: { type: 'string' } } },
  ],
};
const key = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.keyN', { n }) });
const val = (n: number) => screen.getByRole('textbox', { name: t('ui.kv.valueN', { n }) });

describe('the form itself', () => {
  it('a map: its last entry removed', async () => {
    const form = renderSchemaForm(FREE, { mode: 'a' });
    await form.user.click(screen.getByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
    expect(form.value()).toEqual({});
    await form.user.type(key(1), 'mode');
    await form.user.type(val(1), 'b');
    expect(form.value()).toEqual({ mode: 'b' });
  });

  it('a choice of forms: cleared', async () => {
    const form = renderSchemaForm(CHOICE, { a: 'x' });
    await form.user.click(screen.getByRole('button', { name: t('ui.select.clear') }));
    expect(form.value()).toEqual({});
    expect(screen.getByRole('textbox', { name: 'a' })).toHaveValue('');
  });

  it('JSON: the box emptied stays empty while it is typed in anew', async () => {
    const form = renderSchemaForm({ type: 'object', additionalProperties: false }, { mode: 'a' });
    const box = await screen.findByRole('textbox', { name: /JSON/ });
    await form.user.click(box);
    await form.user.keyboard('{Control>}a{/Control}{Delete}');
    expect(form.value()).toEqual({});
    expect(box.querySelector('.cm-placeholder')?.textContent ?? box.textContent).toBe('');
    await form.user.paste('{"mode": "b"}');
    expect(form.value()).toEqual({ mode: 'b' });
  });
});

// The key/value editor stores "" for an emptied value; the rows, which show the same map when one value has two lines, are to do the same.
describe("a text value emptied in a map's rows is empty text, as in the key/value editor", () => {
  const rows = (name: string) => within(screen.getByRole('group', { name: new RegExp(`^${name}`) }));
  it.each<[plugin: string, name: string, settings: (headers: Obj) => Obj]>([
    ['response-rewrite', 'set', (headers) => ({ headers: { set: headers } })],
    ['proxy-rewrite', 'set', (headers) => ({ headers: { set: headers } })],
    ['forward-auth', 'extra_headers', (headers) => ({ uri: 'http://a', extra_headers: headers })],
  ])('%s', async (plugin, name, settings) => {
    const form = renderSchemaForm(schemaOf(plugin), settings({ 'X-Lines': 'a\nb', 'X-Api': 'k', Cookie: 'sid=1' }));
    for (const header of ['X-Api', 'Cookie']) await form.user.clear(rows(name).getByLabelText(t('sf.map.valueOf', { key: header })));
    await form.user.click(rows(name).getByRole('button', { name: t('sf.map.add') }));
    await form.user.type(rows(name).getByRole('textbox', { name: t('sf.map.keyOf', { n: 4 }) }), 'X-New');
    await form.user.tab();
    expect(form.held()).toEqual([]);
    expect(form.value()).toEqual(settings({ 'X-Lines': 'a\nb', 'X-Api': '', Cookie: '', 'X-New': '' }));
  });

  it('not where the schema refuses empty text, or takes a number only: a value is asked for', async () => {
    const schema: Obj = { type: 'object', properties: { names: { type: 'object', additionalProperties: { type: 'string', minLength: 1 } }, sizes: { type: 'object', additionalProperties: { type: 'integer' } } } };
    const form = renderSchemaForm(schema, { names: { a: 'x\ny', b: 'z' }, sizes: { c: 1 } });
    await form.user.clear(rows('names').getByLabelText(t('sf.map.valueOf', { key: 'b' })));
    await form.user.clear(rows('sizes').getByLabelText(t('sf.map.valueOf', { key: 'c' })));
    expect(form.held()).toEqual([t('ui.pending.noValue', { field: 'names', key: 'b' }), t('ui.pending.noValue', { field: 'sizes', key: 'c' })]);
  });
});

describe("a custom plugin's card", () => {
  const withMeta = (own: Obj): Obj => ({ ...own, properties: { _meta: (schemaOf('echo').properties as Obj)._meta } });
  const open = async (own: Obj, conf: Obj) => {
    const { http } = pluginFixture();
    const list = { ...http, 'my-free': { ...http.echo, schema: withMeta(own) } };
    const tab = renderPluginsTab({ scope: 'route', validate: false, value: { 'my-free': conf, cors: {} }, admin: { replies: { plugins: () => json(200, list) } } });
    const card = within(await screen.findByRole('group', { name: 'my-free' }));
    await tab.user.click(card.getByRole('button', { name: /^my-free/ }));
    return { tab, card };
  };

  it('keeps its run options, and its place in the plugins, as its only setting is replaced', async () => {
    const { tab, card } = await open(FREE, { _meta: { disable: true, priority: 7 }, mode: 'a' });
    await tab.user.click(await card.findByRole('button', { name: t('ui.kv.remove', { n: 1 }) }));
    expect(tab.value()).toEqual({ 'my-free': { _meta: { disable: true, priority: 7 } }, cors: {} });
    await tab.user.type(card.getByRole('textbox', { name: t('ui.kv.keyN', { n: 1 }) }), 'mode');
    await tab.user.type(card.getByRole('textbox', { name: t('ui.kv.valueN', { n: 1 }) }), 'b');
    expect(tab.value()).toEqual({ 'my-free': { _meta: { disable: true, priority: 7 }, mode: 'b' }, cors: {} });
  });

  it('keeps them as a choice of forms is cleared', async () => {
    const { tab, card } = await open(CHOICE, { _meta: { disable: true }, a: 'x' });
    await tab.user.click(await card.findByRole('button', { name: t('ui.select.clear') }));
    expect(tab.value()).toEqual({ 'my-free': { _meta: { disable: true } }, cors: {} });
  });
});
