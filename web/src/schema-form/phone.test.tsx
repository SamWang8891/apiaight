import { screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { onPhone, tapTwice } from '../test/phone';
import { renderSchemaForm } from '../test/schemaForm';
import { followTaps } from '../ui/doubleTap';

// An entry of a map or a list on a phone is a block: each field under its name, and a tap on the name goes to it.

beforeAll(followTaps);
beforeEach(() => {
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.layout;
});

const labels = (root: Element) => [...root.querySelectorAll<HTMLElement>('[data-label]')].map((cell) => cell.dataset.label);

it('a map’s entries: Key and Value, editing and locked', async () => {
  const schema: Obj = { type: 'object', properties: { weights: { type: 'object', patternProperties: { '.*': { type: 'integer', minimum: 0 } } } } };
  const h = renderSchemaForm(schema, { weights: { 'a:80': 1, 'b:80': 2 } });
  const names = [t('sf.map.key'), t('sf.map.value'), t('sf.map.key'), t('sf.map.value')];
  expect(labels(h.container)).toEqual(names);
  const key = screen.getByRole('textbox', { name: t('sf.map.keyOf', { n: 2 }) });
  await h.user.click(key.closest('[data-label]')!);
  expect(key).toHaveFocus();
  h.update({ locked: true });
  expect(labels(h.container)).toEqual(names);
});

it('a list’s text items: their number', () => {
  const schema: Obj = { type: 'object', properties: { functions: { type: 'array', items: { type: 'string', maxLength: 4096, minLength: 1, format: 'lua' } } } };
  const h = renderSchemaForm(schema, { functions: ['return 1', 'return 2'] });
  const rows = [...h.container.querySelectorAll('.sf-row')];
  expect(rows.map((row) => labels(row)[0])).toEqual([t('sf.list.item', { n: 1 }), t('sf.list.item', { n: 2 })]);
});

/** A map and a list, both as blocks. */
const MAP_AND_LIST: Obj = {
  type: 'object',
  properties: {
    weights: { type: 'object', patternProperties: { '.*': { type: 'integer', minimum: 0 } } },
    functions: { type: 'array', items: { type: 'string', maxLength: 4096, minLength: 1, format: 'lua' } },
  },
};

it('after Remove the focus is on the Remove that came in its place, and after the last one on Add', async () => {
  const { user } = renderSchemaForm(MAP_AND_LIST, { weights: { 'a:80': 1, 'b:80': 2 }, functions: ['return 1', 'return 2'] });
  const button = (name: string) => screen.getByRole('button', { name });
  await user.click(button(t('sf.map.remove', { key: 'a:80' })));
  expect(button(t('sf.map.remove', { key: 'b:80' }))).toHaveFocus();
  await user.click(button(t('sf.map.remove', { key: 'b:80' })));
  expect(button(t('sf.map.add'))).toHaveFocus();
  await user.click(button(t('sf.list.remove', { n: 1 })));
  expect(button(t('sf.list.remove', { n: 1 }))).toHaveFocus();
  await user.click(button(t('sf.list.remove', { n: 1 })));
  expect(button(t('sf.list.addTo', { key: 'functions' }))).toHaveFocus();
});

it('a double tap on Remove takes one entry and one item, though the next one comes up under the finger', async () => {
  const { user, value } = renderSchemaForm(MAP_AND_LIST, { weights: { 'a:80': 1, 'b:80': 2, 'c:80': 3 }, functions: ['return 1', 'return 2', 'return 3'] });
  await tapTwice(user, () => screen.getAllByRole('button', { name: /^Remove .:80$/ })[0]!);
  await tapTwice(user, () => screen.getByRole('button', { name: t('sf.list.remove', { n: 1 }) }), 400);
  expect(value()).toEqual({ weights: { 'b:80': 2, 'c:80': 3 }, functions: ['return 2', 'return 3'] });
});

it('a double tap on the last entry’s Remove adds none either: Add comes up there', async () => {
  const { user } = renderSchemaForm(MAP_AND_LIST, { weights: { 'a:80': 1, 'b:80': 2 } });
  const there = [screen.getByRole('button', { name: t('sf.map.remove', { key: 'b:80' }) }), screen.getByRole('button', { name: t('sf.map.add') })];
  await tapTwice(user, () => there.shift()!);
  expect(screen.getAllByRole('textbox', { name: /^Key/ })).toHaveLength(1);
});

it('turning the phone moves only the tools: to the top on a phone, before the fields; the fields stay', async () => {
  const turn = onPhone();
  const h = renderSchemaForm(MAP_AND_LIST, { weights: { 'a:80': 1 }, functions: ['return 1'] });
  const fields = () => [...h.container.querySelectorAll('input, textarea')];
  const before = fields();
  expect(before.length).toBeGreaterThan(2);
  const key = screen.getByRole('textbox', { name: t('sf.map.keyOf', { n: 1 }) });
  const remove = [t('sf.map.remove', { key: 'a:80' }), t('sf.list.remove', { n: 1 })].map((name) => () => screen.getByRole('button', { name }));
  const toolsFirst = () => remove.map((button) => button().closest('.sf-map__row, .sf-row')!.firstElementChild!.contains(button()));
  await h.user.click(key);
  expect(toolsFirst()).toEqual([true, true]);
  turn(false);
  expect(toolsFirst()).toEqual([false, false]);
  expect(fields().map((field, i) => field === before[i])).toEqual(before.map(() => true));
  expect(key).toHaveFocus();
});
