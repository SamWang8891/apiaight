// A key written twice in one object of JSON text: JSON.parse keeps the last value and drops the first
// without a word, so the text would show what is not sent. As a number that would be rounded
// (jsonNumbers.test.tsx), it is held where it is typed, with a message naming the key, and marked in the
// text: in the editor's JSON tab, a plugin card's JSON view and a schema-form JSON field (the `_meta`
// editors: plugins/pending.test.tsx; a route's conditions: resources/routes/VarsBuilder.test.tsx).
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef, writesOf } from '../test/editor';
import { renderPluginsTab } from '../test/plugins';
import { renderSchemaForm } from '../test/schemaForm';
import { repeatedKeyIn } from '../ui/jsonText';
import { getToasts } from '../ui/toast';

beforeAll(async () => {
  await import('../ui/codemirror/CodeEditorImpl');
});

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
});

async function replace(user: UserEvent, box: HTMLElement, text: string) {
  await user.click(box);
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(text);
}

/** The key found twice, and the text it is marked on. */
function found(json: string) {
  const again = repeatedKeyIn(json);
  return again && [again.key, json.slice(0, again.from), json.slice(again.from, again.to)];
}

describe('repeatedKeyIn', () => {
  it('finds the first key written again in the same object, and where', () => {
    expect(found('{"a": 1, "b": 2, "a": 3}')).toEqual(['a', '{"a": 1, "b": 2, ', '"a"']);
    expect(found('{"x": {"a": 1, "a": 2}}')).toEqual(['a', '{"x": {"a": 1, ', '"a"']);
    expect(found('[{"a": {"b": 1}, "c": [{}], "a" \n : 2}]')).toEqual(['a', '[{"a": {"b": 1}, "c": [{}], ', '"a"']);
    expect(found('{"": 1, "": 2}')).toEqual(['', '{"": 1, ', '""']);
    expect(found('{"__proto__": 1, "__proto__": 2}')).toEqual(['__proto__', '{"__proto__": 1, ', '"__proto__"']);
  });

  it('reads escapes: two spellings of one key are one key', () => {
    expect(found('{"a\\"b": 1, "a\\u0022b": 2}')).toEqual(['a"b', '{"a\\"b": 1, ', '"a\\u0022b"']);
  });

  it('is silent about the same key in other objects, and about text in strings', () => {
    expect(found('{"a": {"a": {"a": 1}}, "b": [{"a": 1}, {"a": 2}], "c": "a", "d": "{\\"a\\": 1, \\"a\\": 2}"}')).toBeUndefined();
    expect(found('["a", "a", {"k": ["a", "a"]}]')).toBeUndefined();
    expect(found('{"constructor": 1, "toString": 2}')).toBeUndefined();
  });

  it('copes with text that is not JSON yet', () => {
    for (const json of ['', '"', '{"a": 1}, "a": 2}', '}}"a": 1', '{"a": 1, "a', '{"a": 1, "a"', '{"a": "\\']) expect(found(json)).toBeUndefined();
  });
});

describe('a key written twice, typed as JSON', () => {
  it('the editor’s JSON tab: held with a message naming it, marked in the text, Save sends nothing; fixed, both parts are sent', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', plugins: { cors: {} }, upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } };
    const { user, admin } = await openEditor('#/routes/r1?tab=json', { objects: { routes: [ROUTE] } });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await user.keyboard('e');
    const box = await screen.findByRole('textbox', { name: t('editor.json.label', { kind: 'Route' }) });
    const text = (plugins: string) => `{\n  "id": "r1",\n  "name": "web",\n  "uri": "/a",\n  ${plugins},\n  "upstream": ${JSON.stringify(ROUTE.upstream)}\n}`;
    await replace(user, box, text('"plugins": {"cors": {}},\n  "plugins": {"ip-restriction": {"whitelist": ["10.0.0.0/8"]}}'));
    expect(await main().findByText(t('json.repeatedKey', { key: 'plugins', line: 6 }))).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect([...document.querySelectorAll('.cm-lintRange-error')].map((e) => e.textContent)).toEqual(['"plugins"']));
    expect(main().getByRole('button', { name: t('editor.save') })).toBeDisabled();
    await user.keyboard('{Control>}s{/Control}');
    expect(getToasts().at(-1)?.message).toBe(t('editor.fixHeld', { fix: t('editor.fixOne'), message: t('ui.pending.duplicateKey', { field: t('editor.json.tab'), key: 'plugins' }) }));
    expect(writesOf(admin)).toEqual([]);

    await replace(user, box, text('"plugins": {"cors": {}, "ip-restriction": {"whitelist": ["10.0.0.0/8"]}}'));
    await user.click(main().getByRole('button', { name: t('editor.save') }));
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(writesOf(admin)[0]?.body).toMatchObject({ plugins: { cors: {}, 'ip-restriction': { whitelist: ['10.0.0.0/8'] } } });
  });

  it('a plugin card’s JSON view: held, the config unchanged', async () => {
    const harness = renderPluginsTab({ scope: 'route', value: { 'limit-count': { count: 1, time_window: 60 } } });
    await waitFor(() => expect(screen.queryByText(t('pl.loading'))).not.toBeInTheDocument());
    const card = screen.getByRole('group', { name: 'limit-count' });
    await harness.user.click(within(card).getByRole('button', { name: 'limit-count' }));
    await harness.user.click(within(card).getByRole('button', { name: t('pl.card.json') }));
    const box = await within(card).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'limit-count' }) });
    await replace(harness.user, box, '{"count": 1, "time_window": 60,\n"count": 100}');
    expect(harness.held()).toEqual([t('ui.pending.duplicateKey', { field: 'limit-count', key: 'count' })]);
    expect(within(card).getByText(t('json.repeatedKey', { key: 'count', line: 2 }))).toBeInTheDocument();
    expect(harness.value()).toEqual({ 'limit-count': { count: 1, time_window: 60 } });
  });

  it('a schema-form JSON field: held, nothing emitted', async () => {
    const form = renderSchemaForm({ type: 'object', properties: { body_schema: { type: 'object' } } }, {});
    const box = await screen.findByRole('textbox', { name: t('sf.json.label', { key: 'body_schema' }) });
    await replace(form.user, box, '{"properties": {"id": {"type": "string", "type": "integer"}}}');
    expect(form.held()).toEqual([t('ui.pending.duplicateKey', { field: 'body_schema', key: 'type' })]);
    expect(screen.getByText(t('json.repeatedKey', { key: 'type', line: 1 }))).toBeInTheDocument();
    expect(form.changes).not.toHaveBeenCalled();
  });
});
