// What the page says and does when a save did not simply work: the object changed again or is gone, no
// answer came, or something other than APISIX answered.
import { focusManager } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Kind, Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { resetApp } from '../test/app';
import { GENERAL_TAB, main, openEditor, overrideDef, writesOf } from '../test/editor';
import { errorPage, json, type FakeAdminOptions } from '../test/fakeAdmin';
import { getToasts, toastsRaised } from '../ui/toast';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  focusManager.setFocused(undefined);
  resetApp();
  resetReadOnlyKeys();
});

const ROUTE: Obj = { id: 'r1', name: 'web', uri: '/a', upstream: { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }] } };
const button = (name: string) => main().getByRole('button', { name });

/** The user comes back to the page a minute later: everything on it is read again. */
async function comeBack() {
  const now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
}

/** Route r1 being edited, with "/mine" typed after its URI. */
async function edited(opts: Omit<FakeAdminOptions, 'objects'> = {}) {
  undo.push(overrideDef('routes', { tabs: [GENERAL_TAB] }));
  const app = await openEditor('#/routes/r1', { objects: { routes: [ROUTE] }, ...opts });
  await main().findByRole('heading', { level: 1, name: 'web' });
  await app.user.keyboard('e');
  await app.user.type(await main().findByRole('textbox', { name: 'URI' }), '/mine');
  return app;
}

/** Replies that lose the answer to the first `method` on `path`; `lost.by` says where its body is stored all the same. */
function losing(method: string, path: string) {
  let store: ((body: Obj) => void) | undefined;
  const lost = {
    by: (admin: Awaited<ReturnType<typeof openEditor>>['admin'], kind: Kind, id: string) => (store = (body) => admin.touch(kind, id, body)),
  };
  const replies: FakeAdminOptions['replies'] = {
    [path]: (req) => {
      if (req.method !== method || !store) return undefined;
      store(req.body as Obj);
      store = undefined;
      return 'network';
    },
  };
  return { lost, replies };
}

describe('a write that was carried out although its answer was lost', () => {
  it('an edit: Save again finds it stored, and does not blame someone else for it', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    lost.by(admin, 'routes', 'r1');
    await user.click(button(t('editor.save')));
    expect(await main().findByText(t('editor.unreachable'))).toBeInTheDocument();
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine');

    await user.click(button(t('editor.save')));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(main().queryByText(t('editor.unsaved'))).toBeNull();
    expect(writesOf(admin)).toHaveLength(1);
  });

  it('an edit that is typed on: Save goes on from what it stored, and asks nothing', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    // Twice, so that the second loss does not forget the first.
    for (const more of ['/2', '/3']) {
      lost.by(admin, 'routes', 'r1');
      await user.click(button(t('editor.save')));
      await main().findByText(t('editor.unreachable'));
      await user.type(await main().findByRole('textbox', { name: 'URI' }), more);
    }
    await user.click(button(t('editor.save')));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine/2/3');
  });

  it('an edit that is typed on: someone else’s save after it is still asked about', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    lost.by(admin, 'routes', 'r1');
    await user.click(button(t('editor.save')));
    await main().findByText(t('editor.unreachable'));
    admin.touch('routes', 'r1', { desc: 'theirs' });
    await user.type(await main().findByRole('textbox', { name: 'URI' }), '/2');
    await user.click(button(t('editor.save')));
    expect(await screen.findByRole('dialog')).toHaveTextContent('theirs');
    expect(writesOf(admin)).toHaveLength(1);
  });

  it('an edit: Discard shows what is stored now, the change included', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    lost.by(admin, 'routes', 'r1');
    await user.click(button(t('editor.save')));
    await main().findByText(t('editor.unreachable'));
    await user.click(button(t('editor.discard')));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('editor.leave.confirm') }));
    expect(await main().findByText('/a/mine')).toBeInTheDocument();
  });

  it('an edit that is put back: that is a change too, which leaving asks about and Save stores', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    lost.by(admin, 'routes', 'r1');
    await user.click(button(t('editor.save')));
    await main().findByText(t('editor.unreachable'));
    const uri = await main().findByRole('textbox', { name: 'URI' });
    await user.clear(uri);
    await user.type(uri, '/a');
    expect(main().getByText(t('editor.unsaved'))).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^Upstreams/ }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('ui.cancel') }));
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine');

    await user.click(button(t('editor.save')));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(admin.stored('routes')[0]?.uri).toBe('/a');
    // Settled: nothing is left to ask about.
    expect(main().queryByText(t('editor.unsaved'))).toBeNull();
    await user.click(screen.getByRole('link', { name: /^Upstreams/ }));
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
  });

  it('an edit whose lost save someone else puts back later: asked about, as it is their save now', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    for (const more of ['/2', '/3']) {
      lost.by(admin, 'routes', 'r1');
      await user.click(button(t('editor.save')));
      await main().findByText(t('editor.unreachable'));
      await user.type(await main().findByRole('textbox', { name: 'URI' }), more);
    }
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine/2');
    admin.touch('routes', 'r1', { uri: '/a/mine' });
    await user.click(button(t('editor.save')));
    expect(await screen.findByRole('dialog', { name: t('editor.conflict.title', { kind: 'Route', name: 'web' }) })).toBeInTheDocument();
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine');
  });

  it('is forgotten once the edit ends: the same content, stored by someone else later, is asked about', async () => {
    const { lost, replies } = losing('PUT', 'routes/r1');
    const { user, admin } = await edited({ replies });
    lost.by(admin, 'routes', 'r1');
    await user.click(button(t('editor.save')));
    await main().findByText(t('editor.unreachable'));
    await user.type(await main().findByRole('textbox', { name: 'URI' }), '/2');
    await user.click(button(t('editor.save')));
    await user.click(await main().findByRole('button', { name: t('editor.edit') }));
    await user.type(await main().findByRole('textbox', { name: 'URI' }), '/3');
    admin.touch('routes', 'r1', { uri: '/a/mine' });
    await user.click(button(t('editor.save')));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine');
  });

  describe('a create', () => {
    /** The create page of an upstream named "pool", Create pressed, and no answer to it. */
    async function created(hash: string) {
      undo.push(overrideDef('upstreams', { tabs: [GENERAL_TAB], validate: () => [] }));
      const noAnswer = (req: { method: string }) => (req.method === 'GET' ? undefined : ('network' as const));
      const app = await openEditor(hash, { objects: { upstreams: [] }, replies: { upstreams: noAnswer, 'upstreams/u1': noAnswer } });
      await app.user.type(await main().findByRole('textbox', { name: 'Name' }), 'pool');
      return app;
    }

    it('without an ID: may be in the list already, and Create again would add a second one, so it says to look first', async () => {
      const { user } = await created('#/upstreams/~new');
      await user.click(button(t('editor.create')));
      expect((await main().findByText(t('editor.unreachable'))).closest('[role="alert"]')).toHaveTextContent(t('editor.lookInList'));
    });

    it('with an ID, typed on: Create again stores the whole of it, and does not call the ID taken', async () => {
      undo.push(overrideDef('upstreams', { tabs: [GENERAL_TAB], validate: () => [] }));
      let lose = true;
      const { user, admin } = await openEditor('#/upstreams/~new', {
        objects: { upstreams: [] },
        replies: {
          'upstreams/u1': async (req) => {
            if (req.method !== 'PUT' || !lose) return undefined;
            lose = false;
            await admin.fetch('http://apisix.test:9180/apisix/admin/upstreams/u1', { method: 'PUT', headers: { 'X-API-KEY': 'other' }, body: JSON.stringify(req.body) });
            return errorPage(504);
          },
        },
      });
      await user.type(await main().findByRole('textbox', { name: 'Name' }), 'pool');
      await user.type(main().getByRole('textbox', { name: /^ID/ }), 'u1');
      await user.click(button(t('editor.create')));
      await main().findByText(t('editor.unclear'));
      await user.type(await main().findByRole('textbox', { name: 'Name' }), ' 2');
      await user.click(button(t('editor.create')));
      await waitFor(() => expect(window.location.hash).toBe('#/upstreams/u1'));
      expect(admin.stored('upstreams')).toMatchObject([{ id: 'u1', name: 'pool 2' }]);
    });

    it('with an ID: nothing to look for, as Create again looks whether that ID is taken', async () => {
      const { user } = await created('#/upstreams/~new');
      await user.type(main().getByRole('textbox', { name: /^ID/ }), 'u1');
      await user.click(button(t('editor.create')));
      await main().findByText(t('editor.unreachable'));
      expect(main().queryByText(t('editor.lookInList'))).toBeNull();
    });
  });
});

describe('a save that failed is not called APISIX’s refusal when it was not one', () => {
  const html = (status: number) => new Response('<html><h1>nginx</h1></html>', { status, headers: { 'Content-Type': 'text/html' } });

  it('the read before the write failed: not sent, and the next Save goes through', async () => {
    let down = false;
    const { user, admin } = await edited({ replies: { 'routes/r1': () => (down ? json(503, { error_msg: 'etcd cluster is unavailable' }) : undefined) } });
    down = true;
    await user.click(button(t('editor.save')));
    const banner = (await main().findByText(t('editor.readFailed'))).closest('[role="alert"]');
    expect(banner).toHaveTextContent('etcd cluster is unavailable');
    expect(banner).not.toHaveTextContent(t('editor.rejected'));
    expect(writesOf(admin)).toEqual([]);

    down = false;
    await user.click(button(t('editor.save')));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
  });

  it.each([
    ['a proxy gave up waiting (504): it may be stored', 504, 'editor.unclear'],
    ['something in front refused it (403)', 403, 'editor.refusedInFront'],
  ] as const)('%s', async (_what, status, title) => {
    const { user } = await edited({ replies: { 'routes/r1': (req) => (req.method === 'PUT' ? html(status) : undefined) } });
    await user.click(button(t('editor.save')));
    expect(await main().findByText(t(title))).toBeInTheDocument();
    expect(main().queryByText(t('editor.rejected'))).toBeNull();
    expect(main().getByRole('textbox', { name: 'URI' })).toHaveValue('/a/mine');
  });
});

describe('a save of an object that was deleted meanwhile', () => {
  it('says so as a refresh does, calls it no refusal, and keeps the draft; Discard then shows Not found', async () => {
    const { user, admin } = await edited();
    await admin.fetch('http://apisix.test:9180/apisix/admin/routes/r1', { method: 'DELETE', headers: { 'X-API-KEY': 'k' } });
    const before = writesOf(admin).length;
    await user.click(button(t('editor.save')));
    expect(await screen.findByRole('note', { name: t('editor.removed.title') })).toBeInTheDocument();
    expect(getToasts().at(-1)).toMatchObject({ tone: 'error', message: t('editor.removed.notSaved', { kind: 'Route', name: 'web' }) });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(writesOf(admin)).toHaveLength(before);
    expect(main().getByRole('textbox', { name: 'URI' })).toHaveValue('/a/mine');

    await user.click(button(t('editor.discard')));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t('editor.leave.confirm') }));
    expect(await main().findByRole('heading', { level: 1, name: t('editor.notFound.title', { kind: 'Route', id: 'r1' }) })).toBeInTheDocument();
  });
});

describe('Overwrite with mine', () => {
  const dialog = () => screen.findByRole('dialog', { name: t('editor.conflict.title', { kind: 'Route', name: 'web' }) });
  const overwrite = async () => within(await dialog()).getByRole('button', { name: t('editor.conflict.overwrite') });

  it('covers the version shown: changed once more, the newest is shown and asked about', async () => {
    const { user, admin } = await edited();
    admin.touch('routes', 'r1', { desc: 'second save' });
    await user.click(button(t('editor.save')));
    expect(within(await dialog()).getByText(t('editor.conflict.body'))).toBeInTheDocument();

    admin.touch('routes', 'r1', { desc: 'third save' });
    await user.click(await overwrite());
    expect(await screen.findByText(t('editor.conflict.bodyAgain'))).toBeInTheDocument();
    expect((await dialog()).textContent).toContain('third save');
    expect(writesOf(admin)).toEqual([]);

    await user.click(await overwrite());
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(await main().findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(admin.stored('routes')[0]).toMatchObject({ uri: '/a/mine' });
  });
});

describe('Reload theirs, with the dialog open for a while', () => {
  /** A conflict about "theirs 1", then `meanwhile`, found by a read in the background. */
  async function conflictThen(meanwhile: (admin: Awaited<ReturnType<typeof edited>>['admin']) => unknown) {
    const { user, admin } = await edited();
    admin.touch('routes', 'r1', { uri: '/theirs-1' });
    await user.click(button(t('editor.save')));
    const dialog = await screen.findByRole('dialog');
    await meanwhile(admin);
    await comeBack();
    await user.click(within(dialog).getByRole('button', { name: t('editor.conflict.reload') }));
  }

  it('loads the latest version, as it says: the one read since, not the one in the dialog', async () => {
    await conflictThen((admin) => admin.touch('routes', 'r1', { uri: '/theirs-2' }));
    expect(await main().findByText('/theirs-2')).toBeInTheDocument();
    expect(getToasts().at(-1)?.message).toBe(t('editor.conflict.reloaded', { name: 'web' }));
  });

  it('shows Not found when the object was deleted since', async () => {
    const before = toastsRaised();
    await conflictThen((admin) => admin.fetch('http://apisix.test:9180/apisix/admin/routes/r1', { method: 'DELETE', headers: { 'X-API-KEY': 'other' } }));
    expect(await main().findByRole('heading', { level: 1, name: t('editor.notFound.title', { kind: 'Route', id: 'r1' }) })).toBeInTheDocument();
    expect(toastsRaised()).toBe(before);
  });
});

// A read in the background and a save answered together: a new key was rolled out over APISIX's nodes, say.
describe('a key rejected by a read just when a save ends well', () => {
  it.each(['the read first', 'the save first'])('the save counts, and the page gives way to Connect: %s', async (order) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reads: ((answer: Response | undefined) => void)[] = [];
    const saves: ((answer: Response | undefined) => void)[] = [];
    let out = false;
    const { user, admin } = await edited({
      replies: {
        services: () => (out ? new Promise((resolve) => reads.push(resolve)) : undefined),
        'routes/r1': (req) => (out && req.method === 'PUT' ? new Promise((resolve) => saves.push(resolve)) : undefined),
      },
    });
    out = true;
    await comeBack();
    expect(reads).not.toEqual([]);
    await user.click(button(t('editor.save')));
    await waitFor(() => expect(saves).not.toEqual([]));
    await act(async () => {
      const answers = [() => reads.forEach((answer) => answer(json(401, { error_msg: 'failed to check token', description: 'wrong apikey' }))), () => saves.forEach((answer) => answer(undefined))];
      for (const answer of order === 'the read first' ? answers : answers.reverse()) answer();
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(errors).not.toHaveBeenCalled();
    expect(admin.stored('routes')[0]?.uri).toBe('/a/mine');
    expect(screen.queryByText(t('error.title'))).toBeNull();
    expect(window.location.hash).toBe('#/connect');
  });
});
