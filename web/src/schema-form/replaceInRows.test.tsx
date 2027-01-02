// Replace on a value that is not shown, in a list's or a map's rows: what is stored there can't be known
// (context.ts BelowRows), so the field keeps the value that stood there until another is typed.
import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { schemaOf } from '../test/pluginFixture';
import { renderSchemaForm } from '../test/schemaForm';

const LINES = 'Basic abc\n def';
const pem = (body: string) => `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;

/** Whether `text` is anywhere on the page: in its markup, or in a box. */
const onPage = (text: string): boolean =>
  document.body.innerHTML.includes(text) || [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].some((box) => box.value.includes(text));
const valueOf = (key: string) => t('sf.map.valueOf', { key });
const replace = (name: string) => screen.getByRole('button', { name: t('sf.secret.replace', { name }) });
const keep = () => screen.queryByRole('button', { name: t('sf.secret.keepBefore') });
const box = (name: string) => screen.getByRole('textbox', { name });
const press = async (user: UserEvent, button: HTMLElement | null) => {
  button?.focus();
  await user.keyboard('{Enter}');
};

const headers = (set: Obj): Obj => ({ headers: { set } });
const extra = (extra_headers: Obj): Obj => ({ uri: 'http://a', extra_headers });

describe('Replace in a row, with nothing typed, leaves the value that stood there', () => {
  it.each<[what: string, plugin: string, key: string, secret: string, hidden: string, settings: (map: Obj) => Obj]>([
    ['a credential with a line break, in a field of a number or text', 'proxy-rewrite', 'Authorization', LINES, 'abc', headers],
    ['a credential with a line break, in a text field', 'forward-auth', 'Authorization', LINES, 'abc', extra],
    ['a private key, in a field of a number or text', 'proxy-rewrite', 'X-Cert', pem('QUJD'), 'QUJD', headers],
    ['a private key, in a text field', 'forward-auth', 'X-Cert', pem('QUJD'), 'QUJD', extra],
  ])('%s', async (_, plugin, key, secret, hidden, settings) => {
    const stored = settings({ [key]: secret, B: 'x' });
    const form = renderSchemaForm(schemaOf(plugin), stored, { baseline: stored });
    await press(form.user, replace(valueOf(key)));
    expect(box(valueOf(key))).toHaveFocus();
    expect(box(valueOf(key))).toHaveValue('');
    expect(form.value()).toEqual(stored);
    expect(form.held()).toEqual([]);
    expect(box(valueOf(key))).toHaveAccessibleDescription(new RegExp(t('sf.secret.emptyBefore')));
    expect(onPage(hidden)).toBe(false);

    // Typed: the new value, in the same box; emptied again: the one before.
    await form.user.keyboard('NEW');
    expect(box(valueOf(key))).toHaveFocus();
    expect(form.value()).toEqual(settings({ [key]: 'NEW', B: 'x' }));
    await form.user.clear(box(valueOf(key)));
    expect(form.value()).toEqual(stored);

    await form.user.keyboard('NEW');
    await press(form.user, keep());
    expect(form.value()).toEqual(stored);
    expect(replace(valueOf(key))).toHaveFocus();
    expect(screen.getByText(t('sf.secret.set'))).toBeInTheDocument();
    expect(keep()).toBeNull();
    expect(onPage(hidden)).toBe(false);
  });

  it('a private key where a member of an enum goes', async () => {
    const schema: Obj = { type: 'object', properties: { hosts: { type: 'array', items: { type: 'object', properties: { version: { enum: [1.1, 2] } } } } } };
    const stored = { hosts: [{ version: pem('QUJD') }, { version: 2 }] };
    const form = renderSchemaForm(schema, stored);
    await form.user.click(replace('version'));
    expect(form.value()).toEqual(stored);
    await form.user.keyboard('1.1');
    expect(form.value()).toEqual({ hosts: [{ version: 1.1 }, { version: 2 }] });
    await form.user.click(keep()!);
    expect(form.value()).toEqual(stored);
    expect(onPage('QUJD')).toBe(false);
  });

  it('pressed again on a private key entered since: that one, and the one before is gone', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), headers({ 'X-Cert': pem('QUJD'), B: 'x' }));
    await form.user.click(replace(valueOf('X-Cert')));
    await form.user.paste(pem('REVG'));
    await form.user.tab();
    await form.user.tab();
    expect(screen.getByText(t('sf.secret.set'))).toBeInTheDocument();
    expect(keep()).toBeNull();
    await form.user.click(replace(valueOf('X-Cert')));
    expect(form.value()).toEqual(headers({ 'X-Cert': pem('REVG'), B: 'x' }));
    expect(onPage('REVG') || onPage('QUJD')).toBe(false);
  });

  it('for the editing session only', async () => {
    const stored = headers({ Authorization: LINES, B: 'x' });
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), stored);
    await form.user.click(replace(valueOf('Authorization')));
    form.update({ locked: true });
    expect(onPage('abc')).toBe(false);
    form.update({ locked: false });
    expect(screen.getByText(t('sf.secret.set'))).toBeInTheDocument();
    expect(keep()).toBeNull();
    expect(form.value()).toEqual(stored);
  });
});

it('one cleared with the group around it is gone, and the words under an open box say so', async () => {
  const tls: Obj = { oneOf: [{ type: 'object', properties: { client_key: { type: 'string' }, depth: { type: 'integer' } } }, { type: 'boolean' }] };
  const form = renderSchemaForm({ type: 'object', properties: { hosts: { type: 'array', items: { type: 'object', properties: { tls } } } } }, { hosts: [{ tls: { client_key: pem('QUJD') } }] });
  await form.user.click(replace('client_key'));
  await form.user.click(screen.getByRole('button', { name: t('ui.select.clear') }));
  expect(form.value()).toEqual({ hosts: [{}] });
  expect(screen.queryByText(t('sf.secret.emptyBefore'))).toBeNull();
  expect(keep()).toBeNull();
});

describe('each row keeps its own', () => {
  it('in a list of objects, as another is added and one before it is removed', async () => {
    const schema: Obj = { type: 'object', properties: { pairs: { type: 'array', items: { type: 'object', properties: { private_key: { type: 'string' } } } } } };
    const form = renderSchemaForm(schema, { pairs: ['QQ', 'Qg', 'Qw'].map((body) => ({ private_key: pem(body) })) });
    for (const n of [2, 1]) await form.user.click(screen.getAllByRole('button', { name: t('sf.secret.replace', { name: 'private_key' }) })[n]!);
    const [second, third] = screen.getAllByRole('textbox', { name: 'private_key' });
    await form.user.type(second!, 'two');
    await form.user.type(third!, 'three');
    await form.user.click(screen.getByRole('button', { name: t('sf.list.addTo', { key: 'pairs' }) }));
    await form.user.click(screen.getByRole('button', { name: t('sf.list.remove', { n: 1 }) }));
    expect(form.value()).toMatchObject({ pairs: [{ private_key: 'two' }, { private_key: 'three' }, {}] });
    await form.user.clear(screen.getAllByRole('textbox', { name: 'private_key' })[1]!);
    await form.user.click(screen.getAllByRole('button', { name: t('sf.secret.keepBefore') })[0]!);
    expect(form.value()).toMatchObject({ pairs: [{ private_key: pem('Qg') }, { private_key: pem('Qw') }, {}] });
  });

  it('in a map, as its key is renamed to one that names no secret: what stood there is not shown', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), headers({ A: 'a', Authorization: LINES, Cookie: 'sid=1\n b' }));
    await form.user.click(replace(valueOf('Cookie')));
    await form.user.click(replace(valueOf('Authorization')));
    await form.user.type(screen.getByRole('textbox', { name: t('sf.map.keyOf', { n: 2 }) }), '-Note');
    await form.user.click(screen.getByRole('button', { name: t('sf.map.remove', { key: 'A' }) }));
    expect(onPage('abc') || onPage('sid=1')).toBe(false);
    expect(box(valueOf('Authorization-Note'))).toHaveValue('');
    expect(form.value()).toEqual(headers({ 'Authorization-Note': LINES, Cookie: 'sid=1\n b' }));
    await form.user.type(box(valueOf('Authorization-Note')), 'n');
    await form.user.type(box(valueOf('Cookie')), 'c');
    expect(form.value()).toEqual(headers({ 'Authorization-Note': 'n', Cookie: 'c' }));
    await form.user.click(screen.getAllByRole('button', { name: t('sf.secret.keepBefore') })[0]!);
    expect(form.value()).toEqual(headers({ 'Authorization-Note': LINES, Cookie: 'c' }));
  });

  it('a header of several values too', async () => {
    const stored = { headers: { add: { Cookie: ['sid=1\n b', 'c=2'] } } };
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), stored);
    await form.user.click(replace(t('sf.list.item', { n: 1 })));
    await form.user.type(screen.getByRole('textbox', { name: t('sf.map.keyOf', { n: 1 }) }), '-Note');
    expect(onPage('sid=1')).toBe(false);
    expect(form.value()).toEqual({ headers: { add: { 'Cookie-Note': stored.headers.add.Cookie } } });
  });
});

describe('a shown value emptied by hand', () => {
  it('goes out as empty text in a header, and the words say so', async () => {
    const form = renderSchemaForm(schemaOf('proxy-rewrite'), headers({ Authorization: LINES, B: 'x' }));
    await form.user.click(screen.getByRole('button', { name: t('sf.secret.show', { name: valueOf('Authorization') }) }));
    await form.user.clear(box(valueOf('Authorization')));
    expect(form.value()).toEqual(headers({ Authorization: '', B: 'x' }));
    expect(screen.getByText(t('sf.secret.emptyText'))).toBeInTheDocument();
    expect(screen.queryByText(t('sf.secret.emptyNone'))).toBeNull();
  });

  it('goes where the field is one of an item, as the words say', async () => {
    const schema: Obj = { type: 'object', properties: { users: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, password: { type: 'string' } } } } } };
    const form = renderSchemaForm(schema, { users: [{ name: 'u', password: 'a\nb' }] });
    await form.user.click(screen.getByRole('button', { name: t('sf.secret.show', { name: 'password' }) }));
    await form.user.clear(within(screen.getByRole('group', { name: /^users/ })).getByRole('textbox', { name: 'password' }));
    expect(form.value()).toEqual({ users: [{ name: 'u' }] });
    expect(screen.getByText(t('sf.secret.emptyNone'))).toBeInTheDocument();
  });
});
