// Save pressed from the keyboard keeps focus (the kit Button is busy, not disabled, while it saves):
// on Save while the write is out, and still on Save after APISIX refuses it. jsdom applies no focus
// fixup, so what is pinned here is that Save is never disabled meanwhile; e2e checks the focus itself.
//
// Final wave I1: after any refused save, focus returns to where the user was: the field that had focus
// before the frame's blur (useSaveRequest) if it still exists, else the button that was pressed, else
// Save. jsdom keeps the blur the frame makes, so these assert document.activeElement directly.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef, writesOf } from '../test/editor';
import { newPathFor } from '../router/paths';
import { json } from '../test/fakeAdmin';
import { pluginReplies } from '../test/plugins';
import type { TabDef, TabProps } from '../resources/registry';
import { issueAt } from './issues';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
});

const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } };
const REFUSED = 'refused by APISIX';
/** A local check stricter than APISIX, so Save anyway is offered: it refuses every URI under /strict. */
const strict = (d: Obj) => (typeof d.uri === 'string' && d.uri.startsWith('/strict') ? [{ path: 'uri', message: 'the local check refuses /strict' }] : []);

/** Route r1 open for editing, with APISIX answering every PUT with `reply` once `gate` opens. */
async function editing(reply: Parameters<typeof json>[1], gate: Promise<void> = Promise.resolve(), validate?: typeof strict) {
  undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], ...(validate ? { validate } : {}) }));
  const app = await openEditor('#/routes/r1', {
    objects: { routes: [ROUTE] },
    replies: { 'routes/r1': (req) => (req.method === 'PUT' ? gate.then(() => json(400, reply)) : undefined) },
  });
  await main().findByRole('heading', { level: 1, name: 'web' });
  await app.user.keyboard('e');
  return app;
}

const saveButton = () => main().getByRole('button', { name: t('editor.save') });
const pressCtrlS = () => fireEvent.keyDown(window, { key: 's', ctrlKey: true });

describe('Save from the keyboard', () => {
  it('keeps focus on Save while the save is out (busy, not disabled; a second press sends nothing) and after APISIX refuses it', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { user, admin } = await openEditor('#/routes/r1', {
      objects: { routes: [ROUTE] },
      replies: { 'routes/r1': (req) => (req.method === 'PUT' ? gate.then(() => json(400, { error_msg: 'refused by APISIX' })) : undefined) },
    });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await user.keyboard('e');
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/b');
    const save = main().getByRole('button', { name: t('editor.save') });
    save.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(save).toHaveAttribute('aria-busy', 'true'));
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(save).not.toBeDisabled();
    expect(save).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    release();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent('refused by APISIX');
    expect(save).not.toHaveAttribute('aria-busy');
    expect(save).not.toHaveAttribute('aria-disabled');
    expect(save).toHaveFocus();
    expect(writesOf(admin)).toHaveLength(1);
  });
});

describe('focus after a refused save (I1)', () => {
  it('Cmd/Ctrl-S from a field, refused by APISIX: focus is back in that field', async () => {
    const { user, admin } = await editing({ error_msg: REFUSED });
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/b');
    expect(uri).toHaveFocus();
    pressCtrlS();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    expect(writesOf(admin)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(main().getByRole('textbox', { name: 'URI' })));
    expect(main().getByRole('textbox', { name: 'URI' })).toHaveValue('/b');
  });

  it('a refusal that comes after the user moved on leaves focus where they went', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user, admin } = await editing({ error_msg: REFUSED }, gate);
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/b');
    pressCtrlS();
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    // While the save is out, the user goes on to the ⋯ menu's button.
    const more = main().getByRole('button', { name: t('editor.more') });
    more.focus();
    release();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    await new Promise((r) => setTimeout(r, 50));
    expect(document.activeElement).toBe(more);
  });

  it('the field left is gone after the refusal (APISIX names a property on another tab): focus is on Save', async () => {
    const { user } = await editing({ error_msg: 'invalid configuration: property "upstream" validation failed: wrong type' });
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/b');
    pressCtrlS();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent('validation failed');
    await waitFor(() => expect(main().getByRole('tab', { name: /^JSON/ })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
  });

  it('Save anyway, refused by APISIX: focus is on Save anyway', async () => {
    const { user, admin } = await editing({ error_msg: REFUSED }, Promise.resolve(), strict);
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/strict');
    await user.click(saveButton());
    const anyway = await main().findByRole('button', { name: t('editor.anyway.action') });
    await user.click(anyway);
    const dialog = await screen.findByRole('alertdialog', { name: t('editor.anyway.confirmTitle') });
    await user.click(within(dialog).getByRole('button', { name: t('editor.anyway.confirm') }));
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    expect(writesOf(admin)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(main().getByRole('button', { name: t('editor.anyway.action') })));
  });

  it('while a save runs, Discard and Save anyway are unavailable (aria-disabled), never disabled, so neither loses focus', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { user } = await editing({ error_msg: REFUSED }, gate, strict);
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/strict');
    await user.click(saveButton());
    const anyway = await main().findByRole('button', { name: t('editor.anyway.action') });
    await user.click(anyway);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('editor.anyway.confirm') }));
    await waitFor(() => expect(saveButton()).toHaveAttribute('aria-busy', 'true'));
    const discard = main().getByRole('button', { name: t('editor.discard') });
    for (const button of [discard, main().getByRole('button', { name: t('editor.anyway.action') })]) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).not.toBeDisabled();
    }
    // F8: and it says why, as the kit rule asks of an unavailable button.
    expect(discard).toHaveAccessibleDescription(t('editor.status.saving'));
    discard.focus();
    await user.keyboard('{Enter}');
    expect(discard).toHaveFocus();
    release();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    // Discard pressed during the save did nothing: the draft is still there, and the page still editing.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(main().getByRole('textbox', { name: 'URI' })).toHaveValue('/strict');
    expect(discard).not.toHaveAttribute('aria-disabled');
  });
});

// Last step, fix round 1, F1: a local refusal whose first problem is on another tab shows that tab; once
// it shows, its first flagged control has focus (never body).
function ExtraFields({ issues }: TabProps) {
  const problem = issueAt(issues, 'desc');
  return <input aria-label="Extra" aria-invalid={problem ? true : undefined} defaultValue="" />;
}
const EXTRA_TAB: TabDef = { id: 'extra', label: 'Extra', fields: ['desc'], render: (p) => <ExtraFields {...p} /> };
const needsDesc = (d: Obj) => (typeof d.desc === 'string' && d.desc !== '' ? [] : [{ path: 'desc', message: 'a description is needed' }]);

describe('a local refusal on another tab (F1)', () => {
  it('Cmd/Ctrl-S from a field, refused for a problem on another tab: that tab shows, and its flagged control has focus', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB, EXTRA_TAB], validate: needsDesc }));
    const { user, admin } = await openEditor('#/routes/r1', { objects: { routes: [ROUTE] } });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await user.keyboard('e');
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/b');
    pressCtrlS();
    await waitFor(() => expect(main().getByRole('tab', { name: /^Extra/ })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(document.activeElement).toBe(main().getByRole('textbox', { name: 'Extra' })));
    expect(writesOf(admin)).toEqual([]);
  });

  it('on the real route editor: Cmd/Ctrl-S from Description with limit-count missing its count shows the Plugins tab and focuses a flagged control there, never body', async () => {
    const route: Obj = { ...ROUTE, plugins: { 'limit-count': { time_window: 60 } } };
    const { user, admin } = await openEditor('#/routes/r1', { objects: { routes: [route], upstreams: [] }, replies: pluginReplies() });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await user.keyboard('e');
    const desc = await main().findByRole('textbox', { name: t('rt.general.desc') });
    await user.type(desc, 'x');
    pressCtrlS();
    await waitFor(() => expect(main().getByRole('tab', { name: new RegExp(`^${t('pl.tab')}`) })).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true'));
    expect(writesOf(admin)).toEqual([]);
  });
});

// F2: a save that meets a conflict, then the dialog closed without overwriting: focus goes back where
// the user was (the field, else the button pressed, else Save), and the dialog's own return of focus
// does not undo it.
describe('a conflict, then the dialog closed without overwriting (F2)', () => {
  // Fix round 2, G1: Overwrite is a save of its own; refused by APISIX, focus goes where the first save
  // came from, not to the main region the dialog's own return falls back to.
  it('Cmd/Ctrl-S from a field, a conflict, Overwrite, refused by APISIX: focus is back in that field', async () => {
    const { user, dialog, admin } = await conflicted('field', true);
    await user.click(within(dialog).getByRole('button', { name: t('editor.conflict.overwrite') }));
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    expect(writesOf(admin)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(main().getByRole('textbox', { name: 'URI' })));
  });

  it('Save pressed, a conflict, Overwrite, refused by APISIX: focus is on Save', async () => {
    const { user, dialog } = await conflicted('save', true);
    await user.click(within(dialog).getByRole('button', { name: t('editor.conflict.overwrite') }));
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
  });

  async function conflicted(from: 'field' | 'save', putRefused = false) {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const app = await openEditor('#/routes/r1', {
      objects: { routes: [ROUTE] },
      ...(putRefused ? { replies: { 'routes/r1': (req: { method: string }) => (req.method === 'PUT' ? json(400, { error_msg: REFUSED }) : undefined) } } : {}),
    });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await app.user.keyboard('e');
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await app.user.clear(uri);
    await app.user.type(uri, '/b');
    app.admin.touch('routes', 'r1', { uri: '/elsewhere' });
    if (from === 'field') pressCtrlS();
    else {
      saveButton().focus();
      await app.user.keyboard('{Enter}');
    }
    const dialog = await screen.findByRole('dialog', { name: t('editor.conflict.title', { kind: 'Route', name: 'web' }) });
    return { ...app, dialog };
  }

  for (const how of ['Cancel', 'Escape'] as const) {
    it(`Cmd/Ctrl-S from a field, a conflict, then ${how}: focus is back in that field`, async () => {
      const { user, dialog, admin } = await conflicted('field');
      if (how === 'Cancel') await user.click(within(dialog).getByRole('button', { name: t('ui.cancel') }));
      else {
        // The dialog's Close button took focus from a key press, so its tooltip shows, and an open
        // tooltip takes the first Escape (the kit's rule); the next one closes the dialog.
        await user.keyboard('{Escape}');
        if (screen.queryByRole('dialog')) await user.keyboard('{Escape}');
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(main().getByRole('textbox', { name: 'URI' })));
      // And it stays there once the dialog's own return of focus has run.
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(main().getByRole('textbox', { name: 'URI' }));
      expect(writesOf(admin)).toEqual([]);
    });

    it(`Save pressed, a conflict, then ${how}: focus is on Save`, async () => {
      const { user, dialog } = await conflicted('save');
      if (how === 'Cancel') await user.click(within(dialog).getByRole('button', { name: t('ui.cancel') }));
      else {
        // The dialog's Close button took focus from a key press, so its tooltip shows, and an open
        // tooltip takes the first Escape (the kit's rule); the next one closes the dialog.
        await user.keyboard('{Escape}');
        if (screen.queryByRole('dialog')) await user.keyboard('{Escape}');
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(saveButton()));
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(saveButton());
    });
  }
});

// F3: the field a refused save left is found again after the saving state remounted it (a new element,
// a new id): by its tab, its role, its accessible name and which one of that name it was. On the real
// route editor, every PUT refused by APISIX, Cmd/Ctrl-S from each control.
describe('a field remounted by the saving state is found again after a refusal (F3)', () => {
  const REAL: Obj = {
    id: 'r1',
    name: 'web',
    uri: '/a',
    hosts: ['a.test', 'b.test'],
    labels: { team: 'core' },
    upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }], retries: 2 },
  };
  const CASES: { tab: string; role: 'textbox' | 'combobox' | 'spinbutton'; name: string | RegExp }[] = [
    { tab: 'rt.tab.matching', role: 'textbox', name: new RegExp(`^${t('rt.match.uris')}\\b`) },
    { tab: 'rt.tab.matching', role: 'textbox', name: new RegExp(`^${t('rt.match.hosts')}\\b`) },
    { tab: 'rt.tab.general', role: 'textbox', name: t('ui.kv.keyN', { n: 1 }) },
    { tab: 'rt.tab.upstream', role: 'combobox', name: new RegExp(`^${t('rt.up.service')}\\b`) },
    { tab: 'rt.tab.upstream', role: 'textbox', name: t('up.nodes.hostN', { n: 1 }) },
    { tab: 'rt.tab.upstream', role: 'textbox', name: t('up.nodes.new') },
    { tab: 'rt.tab.upstream', role: 'spinbutton', name: new RegExp(`^${t('up.conn.retries')}\\b`) },
  ];

  for (const { tab, role, name } of CASES) {
    it(`${t(tab)}: ${String(name)} (${role})`, async () => {
      const { user, admin } = await openEditor('#/routes/r1', {
        objects: { routes: [REAL], upstreams: [], services: [{ id: 's1', name: 'billing', upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.2', port: 80, weight: 1 }] } }], plugin_configs: [] },
        replies: { ...pluginReplies(), 'routes/r1': (req) => (req.method === 'PUT' ? json(400, { error_msg: REFUSED }) : undefined) },
      });
      await main().findByRole('heading', { level: 1, name: 'web' });
      await user.keyboard('e');
      // Something to save: the description, on General.
      await user.type(await main().findByRole('textbox', { name: t('rt.general.desc') }), 'x');
      await user.click(main().getByRole('tab', { name: new RegExp(`^${t(tab)}`) }));
      const before = await main().findByRole(role, { name });
      before.focus();
      expect(before).toHaveFocus();
      pressCtrlS();
      expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
      expect(writesOf(admin)).toHaveLength(1);
      await waitFor(() => expect(document.activeElement).toBe(main().getByRole(role, { name })));
    });
  }
});

// EXPLORE-31: a problem on another tab took the focus to its field, one on the tab shown left it on the button.
describe('focus after a save the browser refuses, the problem on the tab shown', () => {
  it('Create pressed: focus is on the first field with a problem', async () => {
    const { user, admin } = await openEditor(`#${newPathFor('consumers')}`, { objects: { consumers: [], consumer_groups: [] }, replies: pluginReplies() });
    const name = await main().findByRole('textbox', { name: new RegExp(`^${t('cs.general.username')}`) });
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(writesOf(admin)).toEqual([]);
  });

  it('a choice still to be made, on another tab: focus is on the option Tab would stop at, as a group takes none', async () => {
    const { user } = await openEditor(`#${newPathFor('routes')}`, { objects: { routes: [] }, replies: pluginReplies() });
    await main().findByRole('textbox', { name: new RegExp(`^${t('rt.general.name')}`) });
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(document.activeElement).toBe(main().getByRole('radio', { name: t('rt.up.source.inline') })));
  });

  it('Cmd/Ctrl-S from another field: focus is back in that field, as the user was typing there', async () => {
    const { user } = await openEditor(`#${newPathFor('consumers')}`, { objects: { consumers: [], consumer_groups: [] }, replies: pluginReplies() });
    const desc = await main().findByRole('textbox', { name: t('cs.general.desc') });
    await user.type(desc, 'x');
    pressCtrlS();
    await waitFor(() => expect(main().getByRole('textbox', { name: new RegExp(`^${t('cs.general.username')}`) })).toHaveAttribute('aria-invalid', 'true'));
    expect(document.activeElement).toBe(desc);
  });
});

// F6: after a create, the page moves to the stored object; focus goes where a navigation puts it, the
// main region (as the command palette's navigation does), never body.
describe('focus after a create (F6)', () => {
  it('a new route created with Cmd/Ctrl-S from Name: on the stored page, focus is on the main region', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
    const { user, admin } = await openEditor(`#${newPathFor('routes')}?upstream_id=u1`, { objects: { routes: [], upstreams: [{ id: 'u1', name: 'pool', type: 'roundrobin', nodes: [] }] } });
    const name = await main().findByRole('textbox', { name: 'Name' });
    await user.type(name, 'hello');
    expect(name).toHaveFocus();
    pressCtrlS();
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(writesOf(admin)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')));
  });
});

// Fix round 2, G2: the remembered place resolves by its ordinal only while the panel still has as many
// controls of that kind and name; otherwise the ordinal could name another one (another card's).
describe('a place whose controls changed during the save (G2)', () => {
  it('two open cards with rejected_code, the first one’s focused; that card collapsed during the save and focus on body: after the 400, Save, not the other card’s rejected_code', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const route: Obj = {
      ...ROUTE,
      plugins: {
        'limit-conn': { conn: 1, burst: 0, default_conn_delay: 0.1, key: 'remote_addr', rejected_code: 503 },
        'limit-count': { count: 1, time_window: 60, rejected_code: 503 },
      },
    };
    const { user, admin } = await openEditor('#/routes/r1', {
      objects: { routes: [route], upstreams: [] },
      replies: { ...pluginReplies(), 'routes/r1': (req) => (req.method === 'PUT' ? gate.then(() => json(400, { error_msg: REFUSED })) : undefined) },
    });
    await main().findByRole('heading', { level: 1, name: 'web' });
    await user.keyboard('e');
    await user.type(await main().findByRole('textbox', { name: t('rt.general.desc') }), 'x');
    await user.click(main().getByRole('tab', { name: new RegExp(`^${t('pl.tab')}`) }));
    const toggleOf = async (name: string) => (await main().findAllByRole('button', { name: new RegExp(`^${name}\\b`) })).find((b) => b.hasAttribute('aria-expanded'))!;
    for (const name of ['limit-conn', 'limit-count']) {
      const toggle = await toggleOf(name);
      if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
    }
    // The cards' forms load lazily.
    await waitFor(() => expect(main().getAllByRole('spinbutton', { name: 'rejected_code' })).toHaveLength(2), { timeout: 5000 });
    const first = main().getAllByRole('spinbutton', { name: 'rejected_code' })[0]!;
    first.focus();
    pressCtrlS();
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    // While the PUT is out: the first card collapsed, and focus fallen to body.
    // (The fields read as text while the save is out; the card's toggle stays usable.)
    await user.click(await toggleOf('limit-conn'));
    await waitFor(async () => expect(await toggleOf('limit-conn')).toHaveAttribute('aria-expanded', 'false'));
    (document.activeElement as HTMLElement | null)?.blur();
    release();
    expect(await within(screen.getByRole('main')).findByRole('alert')).toHaveTextContent(REFUSED);
    await waitFor(() => expect(document.activeElement).toBe(saveButton()));
  });
});
