// A new object's id is the frame's to refuse (fix round 1, R4): missing, refused by the kind's id rule
// (a consumer's username too), or not one path segment once nginx decodes it (a slash, `.`, `..`).
// Such a draft is never sent: not by Save, not by Save anyway, which is not offered for it.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { resetReadOnlyKeys } from '../api/write';
import { t } from '../i18n';
import { consumerIssues } from '../resources/consumers/validate';
import type { ValidateEnv } from '../resources/registry';
import { secretIdProblem } from '../resources/secrets/validate';
import { resetApp } from '../test/app';
import { GENERAL_TAB, jsonEditor, main, openEditor, overrideDef, writesOf } from '../test/editor';
import { json } from '../test/fakeAdmin';
import { pluginReplies } from '../test/plugins';
import { getToasts, toastsRaised } from '../ui/toast';
import { ApiError } from '../api/errors';
import { saveFailure } from './failure';
import { newIdState, segmentProblem } from './newId';
import { newPathFor } from '../router/paths';

const undo: (() => void)[] = [];
afterEach(() => {
  for (const u of undo.splice(0)) u();
  resetApp();
  resetReadOnlyKeys();
});

const STRICT = 'a local check that refuses this draft';
const offerButton = () => main().queryByRole('button', { name: t('editor.anyway.action') });

describe('segmentProblem and newIdState', () => {
  it('an id that would not stay one path segment', () => {
    for (const id of ['a/b', '.', '..', '/', 'x/..']) expect(segmentProblem(id), id).toBe(t('editor.id.segment', { id }));
    for (const id of ['a.b', '..a', 'a..', 'r1', 'a-b_c']) expect(segmentProblem(id), id).toBeUndefined();
    // A kind whose ids hold one slash: each segment is checked.
    expect(segmentProblem('vault/my-id', true)).toBeUndefined();
    expect(segmentProblem('vault/..', true)).toBe(t('editor.id.segment', { id: 'vault/..' }));
  });

  it("a secret's name can't be . or .. either", () => {
    expect(secretIdProblem('vault/..')).toBe(t('editor.id.segment', { id: 'vault/..' }));
    expect(secretIdProblem('vault/.')).toBe(t('editor.id.segment', { id: 'vault/.' }));
    expect(secretIdProblem('vault/my-id')).toBeUndefined();
  });

  it('white space around an id typed in its field is not part of it, nor around the part after a secret’s manager', () => {
    const secret = { idMode: 'required' as const, idProblem: secretIdProblem, idWithSlash: true };
    expect(newIdState(secret, {}, { isNew: true, newId: 'vault/ my-id ' })).toMatchObject({ createId: 'vault/my-id', fieldId: 'vault/my-id', refused: undefined });
    expect(newIdState(secret, {}, { isNew: true, newId: 'vault/  ' })).toMatchObject({ createId: 'vault/', refused: t('sc.id.empty') });
    expect(newIdState({ idMode: 'optional' as const }, { id: 'typed' }, { isNew: true, newId: ' r1 ' })).toMatchObject({ createId: 'r1', fieldId: 'r1' });
    expect(newIdState({ idMode: 'optional' as const }, { id: 'typed' }, { isNew: true, newId: '  ' })).toMatchObject({ createId: 'typed', fieldId: '' });
  });

  it('a consumer: a missing username is missing, a refused one is refused', () => {
    const consumer = { idMode: 'required' as const, idFromDraft: (d: Obj) => (typeof d.username === 'string' && d.username !== '' ? d.username : undefined), idProblem: (id: string) => (/^[\w-]+$/.test(id) ? undefined : 'bad') };
    expect(newIdState(consumer, {}, { isNew: true, newId: '' })).toMatchObject({ createId: undefined, missing: true });
    expect(newIdState(consumer, { username: 'a/b' }, { isNew: true, newId: '' })).toMatchObject({ createId: 'a/b', refused: 'bad' });
    // A stored object's id is not judged.
    expect(newIdState(consumer, { username: 'a/b' }, { isNew: false, newId: '' })).toMatchObject({ missing: false, refused: undefined });
  });

  it('an id of "" in the JSON is the frame’s refusal, not "no id" (Task 16b, item 142)', () => {
    const typed = { idMode: 'required' as const };
    expect(newIdState(typed, { id: '' }, { isNew: true, newId: '' })).toMatchObject({ createId: '', missing: false, refused: t('editor.id.empty') });
    expect(newIdState({ idMode: 'optional' as const }, { id: '' }, { isNew: true, newId: '' })).toMatchObject({ createId: '', refused: t('editor.id.empty') });
    // No id at all stays "missing" (or, where optional, APISIX's to give).
    expect(newIdState(typed, {}, { isNew: true, newId: '' })).toMatchObject({ createId: undefined, missing: true, refused: undefined });
  });
});

describe('an empty id typed into the JSON of a new object (Task 16b, item 142)', () => {
  it.each([
    ['a global rule', '#/global_rules/~new', { id: '', plugins: {} }],
    ['a route', '#/routes/~new?upstream_id=u1', { id: '', uri: '/a', upstream_id: 'u1' }],
  ] as const)('%s: no request at all, and the ID is named', async (_, hash, body) => {
    const { user, admin } = await openEditor(`${hash}${hash.includes('?') ? '&' : '?'}tab=json`, {
      objects: { global_rules: [], routes: [], upstreams: [{ id: 'u1', name: 'pool', type: 'roundrobin', nodes: [] }] },
      replies: pluginReplies(),
    });
    const box = await jsonEditor(hash.includes('global') ? t('kind.global_rules.singular') : t('kind.routes.singular'));
    await user.click(box);
    await user.keyboard('{Control>}a{/Control}');
    await user.paste(JSON.stringify(body));
    const before = admin.requests.length;
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(getToasts().at(-1)?.message).toBe(t('editor.fixHeld', { fix: t('editor.fixOne'), message: t('editor.id.empty') })));
    expect(admin.requests.slice(before).filter((r) => r.url.pathname.includes('/apisix/admin/'))).toEqual([]);
    expect(writesOf(admin)).toEqual([]);
    expect(offerButton()).toBeNull();
  });
});

// The draft takes no edits while a save is out (useEdit). Nor does a new object's ID, or a kind's own
// control for it: a switch of manager then left the first manager's settings, its token with them, in
// what the next Create sent to the other one.
describe('while a create is out', () => {
  /** A create that waits for `open`, then is refused by APISIX. */
  function refusedLater() {
    let open = () => {};
    const waits = new Promise<void>((resolve) => (open = resolve));
    const reply = (req: { method: string }) => (req.method === 'PUT' ? waits.then(() => json(400, { error_msg: 'failed to put: etcd is busy' })) : undefined);
    return { reply, open: () => open() };
  }

  it('the ID reads as what was sent; once refused it can be typed in again, and has the focus it had', async () => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], validate: () => [] }));
    const create = refusedLater();
    const { user, admin } = await openEditor(`#${newPathFor('routes')}`, { objects: { routes: [] }, replies: { 'routes/r9': create.reply } });
    const box = () => main().queryByRole('textbox', { name: new RegExp(`^${t('editor.id.label')}`) });
    await user.type(box() as HTMLElement, 'r9');
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(box()).toBeNull();
    expect(main().getByText('r9')).toBeInTheDocument();
    create.open();
    await waitFor(() => expect(box()).toHaveValue('r9'));
    expect(box()).toHaveFocus();
  });

  it("a secret's manager and ID can't change under it", async () => {
    const create = refusedLater();
    const { user, admin } = await openEditor(`#${newPathFor('secrets')}`, { objects: { secrets: [] }, replies: { 'secrets/vault/v1': create.reply } });
    const manager = () => main().queryByRole('combobox', { name: new RegExp(`^${t('sc.manager.label')}`) });
    const id = () => main().queryByRole('textbox', { name: new RegExp(`^${t('sc.id.label')}`) });
    await waitFor(() => expect(manager()).not.toBeNull());
    await user.click(manager() as HTMLElement);
    await user.click(await screen.findByRole('option', { name: new RegExp(t('sc.manager.vault')) }));
    await user.type(id() as HTMLElement, 'v1');
    await user.type(await main().findByRole('textbox', { name: /^uri/ }), 'http://vault.test:8200');
    await user.type(main().getByRole('textbox', { name: /^prefix/ }), '/v1/kv');
    await user.type(main().getByLabelText(/^token/), 'hvs-1');
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(writesOf(admin)).toHaveLength(1));
    expect(manager()).toBeNull();
    expect(id()).toBeNull();
    create.open();
    await waitFor(() => expect(manager()).toHaveTextContent(t('sc.manager.vault')));
    expect(id()).toHaveValue('v1');
  });
});

describe('the API client is the last line (fix round 2, R4)', () => {
  it("a write it refused is named as not sent, not as APISIX's refusal", () => {
    const error = new ApiError('refused', 'nothing sent', { status: 404, errorMsg: '"a/b" can’t be an ID' });
    expect(saveFailure(error)).toEqual({ title: t('editor.notSent'), message: '"a/b" can’t be an ID' });
    expect(saveFailure(new ApiError('http', 'HTTP 400', { status: 400, errorMsg: 'bad' }), { path: 'uri' })).toEqual({ message: 'bad', path: 'uri' });
  });
});

describe('a consumer whose username is not an id: no request, and no Save anyway, beside another local issue', () => {
  it.each([
    ['empty', ''],
    ['with a slash', 'a/b'],
    ['..', '..'],
  ])('%s', async (_, username) => {
    undo.push(overrideDef('consumers', { validate: (d: Obj, env: ValidateEnv) => [...consumerIssues(d, env), { path: 'desc', message: STRICT }] }));
    const { user, admin } = await openEditor(`#${newPathFor('consumers')}`, { objects: { consumers: [] }, replies: pluginReplies() });
    const field = await main().findByRole('textbox', { name: /^Username/ });
    if (username !== '') await user.type(field, username);
    const before = toastsRaised();
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(toastsRaised()).toBe(before + 2));
    for (const toast of getToasts().filter((item) => item.id > before)) expect(toast.message).not.toContain(t('editor.anyway.action'));
    expect(offerButton()).toBeNull();
    expect(writesOf(admin)).toEqual([]);
  });
});

describe('a typed id that is not one path segment (routes)', () => {
  it.each([
    ['a slash', 'a/b'],
    ['..', '..'],
  ])('%s: a plain Create is refused, the ID field says why; with a local issue too, no Save anyway (the idRefused exclusion)', async (_, id) => {
    undo.push(overrideDef('routes', { tabs: [GENERAL_TAB], validate: (d) => (d.name === 'strict' ? [{ path: 'name', message: STRICT }] : []) }));
    const { user, admin } = await openEditor(`#${newPathFor('routes')}?upstream_id=u1`, { objects: { routes: [], upstreams: [{ id: 'u1', name: 'pool', type: 'roundrobin', nodes: [] }] } });
    const idField = await main().findByRole('textbox', { name: 'ID' });
    await user.type(idField, id);
    expect(idField).toHaveAccessibleDescription(expect.stringContaining(t('editor.id.segment', { id })) as string);
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(getToasts().at(-1)?.message).toBe(t('editor.fixHeld', { fix: t('editor.fixOne'), message: t('editor.id.segment', { id }) })));
    expect(writesOf(admin)).toEqual([]);
    await user.type(main().getByRole('textbox', { name: 'Name' }), 'strict');
    await user.click(main().getByRole('button', { name: t('editor.create') }));
    await waitFor(() => expect(getToasts().at(-1)?.message).toBe(t('editor.fixHeld', { fix: t('editor.fixMany', { count: 2 }), message: t('editor.id.segment', { id }) })));
    expect(offerButton()).toBeNull();
    expect(writesOf(admin)).toEqual([]);
  });
});
