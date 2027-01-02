// An editor that holds a draft is never unmounted or replaced by anything the network does: a
// background refetch (window focus, invalidation) whose answer arrives late, fails, finds nothing or
// finds the object, on a create-when-missing page, on a copy's and on a stored object's. Only the user (or a
// successful save) replaces it. The replies are delayed, as on a real network: an instant fake reply
// lets React batch the in-between states away.
import { act, screen, waitFor } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { EditorPage } from '../pages/EditorPage';
import { resetApp } from '../test/app';
import { GENERAL_TAB, openEditor, overrideDef } from '../test/editor';
import { json, type FakeAdminOptions, type FakeRequest } from '../test/fakeAdmin';
import { renderWithProviders } from '../test/providers';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0)) step();
  focusManager.setFocused(undefined);
  resetApp();
});

const later = (body: () => Response, ms = 60) => new Promise<Response>((resolve) => setTimeout(() => resolve(body()), ms));
const notFound = () => json(404, { message: 'Key not found' });

/** Answers GETs of one object: the first at once, every later one after a delay, from `answers` in turn (the last repeats). */
function gets(answers: (() => Response)[]) {
  let n = 0;
  return (req: FakeRequest) => {
    if (req.method !== 'GET') return undefined;
    const answer = answers[Math.min(n, answers.length - 1)] ?? notFound;
    n++;
    return n === 1 ? answer() : later(answer);
  };
}

/** Focus leaves and comes back (the user switched browser tabs), then the late answers arrive. */
async function refocus() {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
}

/** What was read is a minute older from now on, so that the next focus reads it again. */
function later60s() {
  const now = Date.now() + 60_000;
  vi.spyOn(Date, 'now').mockReturnValue(now);
}

const nameBox = () => screen.getByRole('textbox', { name: 'Name' });

describe('a create-when-missing page', () => {
  const open = (answers: (() => Response)[]) => {
    undo.push(overrideDef('consumer_groups', { createWhenMissing: true, tabs: [GENERAL_TAB], validate: () => [] }));
    const user = userEvent.setup();
    const app = renderWithProviders(<EditorPage kind="consumer_groups" id="fresh" />, { path: '/consumer_groups/fresh', counts: {}, replies: { 'consumer_groups/fresh': gets(answers) } });
    return { user, ...app };
  };

  it('keeps what was typed through a refetch that answers late with another 404', async () => {
    const { user } = open([notFound]);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'typed');
    await refocus();
    expect(nameBox()).toHaveValue('typed');
    expect(screen.queryByRole('status', { name: t('editor.loading', { kind: t('kind.consumer_groups.singular') }) })).not.toBeInTheDocument();
  });

  it('keeps it through a refetch that fails', async () => {
    const { user } = open([notFound, () => json(500, { error_msg: 'etcd down' })]);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'typed');
    await refocus();
    expect(nameBox()).toHaveValue('typed');
  });

  it('keeps it when a refetch finds the object stored meanwhile, says so, and shows it only when asked', async () => {
    const stored = () => json(200, { key: '/apisix/consumer_groups/fresh', value: { id: 'fresh', name: 'theirs', plugins: {} }, modifiedIndex: 9 });
    const { user } = open([notFound, stored]);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'typed');
    await refocus();
    expect(nameBox()).toHaveValue('typed');
    const notice = await screen.findByRole('note', { name: t('editor.foundMeanwhile.title') });
    expect(notice).toHaveTextContent(t('editor.foundMeanwhile.body', { kind: t('kind.consumer_groups.singular'), id: 'fresh' }));
    await user.click(screen.getByRole('button', { name: t('editor.taken.show') }));
    expect(await screen.findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'theirs' })).toBeInTheDocument();
  });

  it('still says that it was stored meanwhile after a read that fails', async () => {
    const stored = () => json(200, { key: '/apisix/consumer_groups/fresh', value: { id: 'fresh', name: 'theirs', plugins: {} }, modifiedIndex: 9 });
    const { user } = open([notFound, stored, () => json(500, { error_msg: 'etcd down' })]);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'typed');
    await refocus();
    expect(screen.getByRole('note', { name: t('editor.foundMeanwhile.title') })).toBeInTheDocument();
    later60s();
    await refocus();
    expect(screen.getByRole('note', { name: t('editor.foundMeanwhile.title') })).toBeInTheDocument();
  });

  it('after its entry was deleted, a read that fails does not say that it was stored meanwhile', async () => {
    const stored = () => json(200, { key: '/apisix/consumer_groups/fresh', value: { id: 'fresh', name: 'stored', plugins: {} }, modifiedIndex: 9 });
    open([stored, notFound, () => json(500, { error_msg: 'etcd down' })]);
    await screen.findByRole('button', { name: t('editor.edit') });
    await refocus();
    expect(screen.getByRole('button', { name: t('editor.create') })).toBeInTheDocument();
    await refocus();
    expect(screen.getByRole('button', { name: t('editor.create') })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: t('editor.foundMeanwhile.title') })).toBeNull();
  });

  it('a first read that fails for another reason than 404 shows the load error, not the create form', async () => {
    open([() => json(500, { error_msg: 'etcd down' })]);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('editor.loadFailed', { kind: t('kind.consumer_groups.singular'), id: 'fresh' }));
    expect(screen.queryByRole('button', { name: t('editor.create') })).not.toBeInTheDocument();
  });
});

describe("a copy's page", () => {
  it('keeps what was typed through refetches of the object copied: while one is out, when it finds another version, and when it finds none', async () => {
    undo.push(overrideDef('consumer_groups', { tabs: [GENERAL_TAB], validate: () => [] }));
    const user = userEvent.setup();
    const named = (name: string) => () => json(200, { key: '/apisix/consumer_groups/g1', value: { id: 'g1', name, plugins: {} }, modifiedIndex: 3 });
    const { admin } = renderWithProviders(<EditorPage kind="consumer_groups" />, {
      path: '/consumer_groups/~new?from=g1',
      counts: {},
      replies: { 'consumer_groups/g1': gets([named('stored'), named('renamed'), notFound]) },
    });
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), '!');
    const reads = () => admin.requests.filter((r) => r.url.pathname.endsWith('/consumer_groups/g1')).length;
    for (const expected of [2, 3]) {
      act(() => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      await waitFor(() => expect(reads()).toBe(expected));
      expect(nameBox()).toHaveValue('stored copy!');
      await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
      expect(nameBox()).toHaveValue('stored copy!');
    }
  });
});

describe("a stored object's page with unsaved changes", () => {
  const GROUP: Obj = { id: 'g1', name: 'stored', plugins: {} };

  it('keeps the draft through a refetch that answers late with 404 (deleted elsewhere) or fails', async () => {
    undo.push(overrideDef('consumer_groups', { tabs: [GENERAL_TAB], validate: () => [] }));
    const user = userEvent.setup();
    const ok = () => json(200, { key: '/apisix/consumer_groups/g1', value: GROUP, modifiedIndex: 3 });
    const { queryClient } = renderWithProviders(<EditorPage kind="consumer_groups" id="g1" />, {
      path: '/consumer_groups/g1',
      counts: {},
      replies: { 'consumer_groups/g1': gets([ok, notFound, () => json(500, { error_msg: 'etcd down' })]) },
    });
    await screen.findByRole('heading', { level: 1, name: 'stored' });
    await user.keyboard('e');
    await user.type(nameBox(), '!');
    for (let i = 0; i < 2; i++) {
      await act(() => queryClient.invalidateQueries());
      await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
      expect(nameBox()).toHaveValue('stored!');
    }
    await waitFor(() => expect(screen.getByRole('button', { name: t('editor.save') })).toBeInTheDocument());
  });

  describe('of an object deleted elsewhere and stored again', () => {
    const notFoundTitle = t('editor.notFound.title', { kind: t('kind.consumer_groups.singular'), id: 'g1' });

    /** Another client's writes of g1, each found by a read in the background. */
    async function openG1() {
      undo.push(overrideDef('consumer_groups', { tabs: [GENERAL_TAB], validate: () => [] }));
      const user = userEvent.setup();
      let down = false;
      const app = renderWithProviders(<EditorPage kind="consumer_groups" id="g1" />, {
        path: '/consumer_groups/g1',
        counts: {},
        objects: { consumer_groups: [GROUP] },
        replies: { 'consumer_groups/g1': (req) => (down && req.key !== 'other' ? json(500, { error_msg: 'etcd down' }) : undefined) },
      });
      const elsewhere = async (method: 'PUT' | 'DELETE') => {
        await app.admin.fetch('http://apisix.test:9180/apisix/admin/consumer_groups/g1', { method, headers: { 'X-API-KEY': 'other' }, body: method === 'PUT' ? JSON.stringify({ name: 'stored', plugins: {} }) : undefined });
      };
      const read = () => act(() => app.queryClient.invalidateQueries());
      await screen.findByRole('heading', { level: 1, name: 'stored' });
      await elsewhere('DELETE');
      await read();
      await screen.findByRole('heading', { level: 1, name: notFoundTitle });
      return { user, elsewhere, read, fail: (on: boolean) => void (down = on) };
    }

    it('keeps the draft when it is deleted once more', async () => {
      const { user, elsewhere, read } = await openG1();
      await elsewhere('PUT');
      await read();
      await screen.findByRole('heading', { level: 1, name: 'stored' });
      await user.keyboard('e');
      await user.type(nameBox(), '!');
      await elsewhere('DELETE');
      await read();
      expect(await screen.findByRole('note', { name: t('editor.removed.title') })).toBeInTheDocument();
      expect(nameBox()).toHaveValue('stored!');
    });

    it('a read that fails after that takes nothing back: still deleted, and Discard does not show the object as stored', async () => {
      const { user, elsewhere, read, fail } = await openG1();
      await elsewhere('PUT');
      await read();
      await user.click(await screen.findByRole('button', { name: t('editor.edit') }));
      await user.type(nameBox(), '!');
      await elsewhere('DELETE');
      await read();
      const notice = await screen.findByRole('note', { name: t('editor.removed.title') });
      fail(true);
      await read();
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(notice).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: t('editor.discard') }));
      await user.click(await screen.findByRole('button', { name: t('editor.leave.confirm') }));
      expect(await screen.findByRole('alert')).toHaveTextContent(t('editor.loadFailed', { kind: t('kind.consumer_groups.singular'), id: 'g1' }));
      expect(screen.queryByRole('button', { name: t('editor.edit') })).toBeNull();
    });

    it('a read that fails does not bring the deleted object back: the page says that it could not be loaded', async () => {
      const { read, fail } = await openG1();
      fail(true);
      await read();
      expect(await screen.findByRole('alert')).toHaveTextContent(t('editor.loadFailed', { kind: t('kind.consumer_groups.singular'), id: 'g1' }));
      expect(screen.queryByRole('button', { name: t('editor.edit') })).toBeNull();
      fail(false);
      await read();
      expect(await screen.findByRole('heading', { level: 1, name: notFoundTitle })).toBeInTheDocument();
    });
  });
});

describe('a page opened again after it found its object deleted', () => {
  const sleep = (ms = 40) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const goTo = async (hash: string) => {
    act(() => void (window.location.hash = hash));
    await sleep();
  };

  /** `path` is found deleted on one visit, and stored again by another client during the next page's. */
  async function visitedTwice(path: string, objects: NonNullable<FakeAdminOptions['objects']>, body: Obj) {
    const { user, admin } = await openEditor(`#/${path}`, { objects });
    await screen.findByRole('button', { name: t('editor.edit') });
    const elsewhere = (method: 'PUT' | 'DELETE') =>
      admin.fetch(`http://apisix.test:9180/apisix/admin/${path}`, { method, headers: { 'X-API-KEY': 'other' }, body: method === 'PUT' ? JSON.stringify(body) : undefined });
    const read = async () => {
      later60s();
      await refocus();
    };
    await elsewhere('DELETE');
    await read();
    expect(screen.queryByRole('button', { name: t('editor.edit') })).toBeNull();
    await goTo('#/services');
    await elsewhere('PUT');
    await goTo(`#/${path}`);
    return { user, elsewhere, read };
  }

  it('a route, stored again and edited: the draft stays when it is deleted once more', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], validate: () => [] }));
    const { user, elsewhere, read } = await visitedTwice('routes/r1', { routes: [{ id: 'r1', name: 'web', uri: '/a' }] }, { name: 'web', uri: '/a' });
    await user.click(await screen.findByRole('button', { name: t('editor.edit') }));
    await user.type(nameBox(), '!');
    await elsewhere('DELETE');
    await read();
    expect(nameBox()).toHaveValue('web!');
    expect(screen.getByRole('note', { name: t('editor.removed.title') })).toBeInTheDocument();
  });

  it('a plugin metadata entry, stored again, is shown: no form to create it, and nothing about "stored meanwhile"', async () => {
    const { user } = await visitedTwice('plugin_metadata/http-logger', { plugin_metadata: [{ id: 'http-logger', log_format: { host: '$host' } }] }, { log_format: { host: '$host' } });
    expect(await screen.findByRole('button', { name: t('editor.edit') })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: t('editor.foundMeanwhile.title') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('editor.edit') }));
    expect(screen.getByRole('button', { name: t('editor.save') })).toBeInTheDocument();
  });

  it.each([
    ['a route', 'routes/r1', 'Route', { routes: [{ id: 'r1', name: 'web', uri: '/a' }] }, t('editor.edit')],
    ['a plugin metadata entry', 'plugin_metadata/http-logger', 'Plugin Metadata', { plugin_metadata: [{ id: 'http-logger', log_format: {} }] }, t('editor.create')],
  ])('%s: loading until the first answer, which decides', async (_, path, kind, objects, button) => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], validate: () => [] }));
    let answer: (() => void) | undefined;
    let hold = false;
    const { admin } = await openEditor(`#/${path}`, {
      objects,
      replies: { [path]: () => (hold ? new Promise<undefined>((resolve) => (answer = () => resolve(undefined))) : undefined) },
    });
    await screen.findByRole('button', { name: t('editor.edit') });
    await admin.fetch(`http://apisix.test:9180/apisix/admin/${path}`, { method: 'DELETE', headers: { 'X-API-KEY': 'other' } });
    later60s();
    await refocus();
    expect(screen.queryByRole('button', { name: t('editor.edit') })).toBeNull();
    await goTo('#/services');
    hold = true;
    await goTo(`#/${path}`);
    expect(screen.getByRole('status', { name: t('editor.loading', { kind }) })).toBeInTheDocument();
    answer?.();
    await sleep();
    // Still deleted: as a first visit would find it.
    if (button === t('editor.create')) expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
    else expect(screen.getByRole('heading', { level: 1, name: t('editor.notFound.title', { kind, id: 'r1' }) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('editor.edit') })).toBeNull();
  });
});
