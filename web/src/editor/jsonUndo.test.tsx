// Undo in the JSON tab after its text was replaced by something other than typing (Format, the header's
// status switch): it never writes a piece of the replaced text into the new one, which would leave text
// that is no longer JSON.
import { undo as undoStep } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, jsonEditor, main, openEditor, overrideDef } from '../test/editor';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
});

const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', desc: 'old words', status: 1, upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } };

/** The route being edited in its JSON tab, its "desc" line just deleted. */
async function withoutDesc() {
  undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
  const { user } = await openEditor('#/routes/r1?tab=json', { objects: { routes: [ROUTE] } });
  await main().findByRole('heading', { level: 1, name: 'web' });
  await user.keyboard('e');
  await main().findByRole('button', { name: t('editor.save') });
  const view = EditorView.findFromDOM(await jsonEditor('Route'));
  if (!view) throw new Error('no view');
  const text = () => view.state.doc.toString();
  const change = (from: string, to: string) =>
    act(() => view.dispatch({ changes: { from: text().indexOf(from), to: text().indexOf(from) + from.length, insert: to }, userEvent: 'input' }));
  change('  "desc": "old words",\n', '');
  expect(text()).not.toContain('desc');
  return { user, view, text, change };
}

describe('undo in the JSON tab', () => {
  it('takes back what was typed', async () => {
    const { view, text } = await withoutDesc();
    act(() => void undoStep(view));
    expect(JSON.parse(text())).toEqual(ROUTE);
  });

  it('after Format, leaves the formatted text', async () => {
    const { user, view, text, change } = await withoutDesc();
    change('"status": 1', '"status":1');
    await user.click(main().getByRole('button', { name: t('editor.json.format') }));
    const formatted = text();
    expect(formatted).toContain('"status": 1');
    for (let i = 0; i < 3; i += 1) act(() => void undoStep(view));
    expect(text()).toBe(formatted);
  });

  it('after the header’s status switch, leaves the text with the new status', async () => {
    const { user, view, text } = await withoutDesc();
    await user.click(main().getByRole('switch'));
    await waitFor(() => expect(text()).toContain('"status": 0'));
    const switched = text();
    act(() => void undoStep(view));
    expect(text()).toBe(switched);
  });
});
