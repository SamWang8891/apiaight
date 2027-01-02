import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { json } from '../test/fakeAdmin';
import { tapTwice } from '../test/phone';
import { pluginFixture } from '../test/pluginFixture';
import { renderPluginsTab } from '../test/plugins';
import { editableControls } from '../test/schemaForm';
import { followTaps } from '../ui/doubleTap';

/** The card of plugin `name`, once the plugin list has loaded. */
async function card(name: string) {
  const el = await screen.findByRole('group', { name });
  await waitFor(() => expect(screen.queryByText(t('pl.loading'))).not.toBeInTheDocument());
  return el;
}
/** The card's open/close button (named after the plugin). */
const toggle = (el: HTMLElement, name: string) => within(el).getByRole('button', { name });

async function openPicker(user: ReturnType<typeof renderPluginsTab>['user']) {
  await user.click(await screen.findByRole('button', { name: t('pl.add') }));
  return screen.findByRole('dialog', { name: t('pl.picker.title') });
}

/** Replaces a CodeMirror editor's text: select all, then paste (typing `{` would be auto-closed). */
async function replaceCode(user: ReturnType<typeof renderPluginsTab>['user'], box: HTMLElement, text: string) {
  await user.click(box);
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(text);
}

describe('adding a plugin', () => {
  it('the picker closed with Escape gives focus back to "Add plugin" (fix round 1, F2: its search box takes focus at mount)', async () => {
    const { user } = renderPluginsTab({ scope: 'route' });
    const add = await screen.findByRole('button', { name: t('pl.add') });
    await user.click(add);
    const dialog = await screen.findByRole('dialog', { name: t('pl.picker.title') });
    expect(within(dialog).getByRole('combobox', { name: t('pl.picker.search') })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(add).toHaveFocus());
  });

  it('on a phone the picker opens without its keyboard: the search takes no focus until it is tapped', async () => {
    document.documentElement.dataset.layout = 'phone';
    onTestFinished(() => void delete document.documentElement.dataset.layout);
    const { user } = renderPluginsTab({ scope: 'route' });
    const dialog = await openPicker(user);
    const search = within(dialog).getByRole('combobox', { name: t('pl.picker.search') });
    expect(search).not.toHaveFocus();
    await user.type(search, 'limit');
    expect(within(dialog).getByRole('option', { selected: true })).toHaveAttribute('data-plugin', 'limit-conn');
  });

  it('limit-count from the picker: a card with an empty form and a required-field error on count; count and time_window clear it', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route' });
    const dialog = await openPicker(user);
    await user.type(within(dialog).getByRole('combobox', { name: t('pl.picker.search') }), 'limit-count');
    await user.click(within(dialog).getByRole('option', { name: /^limit-count\b/ }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(value()).toEqual({ 'limit-count': {} });

    const el = await card('limit-count');
    expect(toggle(el, 'limit-count')).toHaveAttribute('aria-expanded', 'true');
    const count = within(el).getByRole('textbox', { name: 'count (required)' });
    expect(count).toHaveValue('');
    expect(count).toHaveAccessibleDescription(t('schema.required'));
    expect(within(el).getByText(t('pl.card.problems.many', { count: 2 }))).toBeInTheDocument();

    await user.type(count, '2');
    await user.type(within(el).getByRole('textbox', { name: 'time_window (required)' }), '60');
    expect(value()).toEqual({ 'limit-count': { count: 2, time_window: 60 } });
    expect(within(el).getByRole('textbox', { name: 'count (required)' })).not.toHaveAccessibleDescription(t('schema.required'));
    expect(within(el).queryByText(/problems?$/)).not.toBeInTheDocument();
  });

  it('emits { ...existing, name: {} } and opens only the new card', async () => {
    const { user, changes } = renderPluginsTab({ scope: 'route', value: { cors: { allow_origins: '*' } } });
    expect(toggle(await card('cors'), 'cors')).toHaveAttribute('aria-expanded', 'false');
    const dialog = await openPicker(user);
    await user.click(within(dialog).getByRole('option', { name: /^key-auth\b/ }));
    expect(changes).toHaveBeenLastCalledWith({ cors: { allow_origins: '*' }, 'key-auth': {} });
    expect(toggle(await card('key-auth'), 'key-auth')).toHaveAttribute('aria-expanded', 'true');
    expect(toggle(await card('cors'), 'cors')).toHaveAttribute('aria-expanded', 'false');
  });

  it('the picker groups by category, marks configured plugins as added and picks with the keyboard', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { 'limit-count': { count: 1, time_window: 1 } } });
    const dialog = await openPicker(user);
    const search = within(dialog).getByRole('combobox', { name: t('pl.picker.search') });
    expect(search).toHaveFocus();
    const traffic = within(dialog).getByRole('group', { name: t('pl.category.traffic') });
    expect(within(traffic).getByRole('option', { name: /^limit-count\b/ })).toHaveAttribute('aria-disabled', 'true');
    expect(within(traffic).getByRole('option', { name: /^limit-count\b/ })).toHaveTextContent(t('pl.picker.added'));
    // Plugins the docs catalog does not list fall under Other.
    expect(within(within(dialog).getByRole('group', { name: t('pl.category.other') })).getByRole('option', { name: /^example-plugin\b/ })).toBeInTheDocument();
    // A description matches too.
    await user.type(search, 'sliding window');
    expect(within(dialog).getAllByRole('option').map((o) => o.getAttribute('data-plugin'))).toEqual(['limit-count']);
    await user.clear(search);
    await user.type(search, 'zzz-nothing');
    expect(within(dialog).getByText(t('pl.picker.none', { query: 'zzz-nothing' }))).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'proxy-rew');
    await user.keyboard('{Enter}');
    expect(value()).toEqual({ 'limit-count': { count: 1, time_window: 1 }, 'proxy-rewrite': {} });
  });

  it('Enter or Escape that belongs to an input method adds no plugin and keeps the picker open', async () => {
    const { user, changes } = renderPluginsTab({ scope: 'route' });
    const dialog = await openPicker(user);
    const search = within(dialog).getByRole('combobox', { name: t('pl.picker.search') });
    await user.type(search, 'limit');
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(search, { key: 'Escape', isComposing: true });
    expect(changes).not.toHaveBeenCalled();
    expect(search).toHaveValue('limit');
    expect(dialog).toBeInTheDocument();
  });

  it('Enter takes the best name match, not the first row: "limit" adds limit-conn, not ai-rate-limiting', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route' });
    const dialog = await openPicker(user);
    await user.type(within(dialog).getByRole('combobox', { name: t('pl.picker.search') }), 'limit');
    expect(within(dialog).getAllByRole('option')[0]).toHaveAttribute('data-plugin', 'ai-rate-limiting');
    expect(within(dialog).getByRole('option', { selected: true })).toHaveAttribute('data-plugin', 'limit-conn');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(value()).toEqual({ 'limit-count': {} });
  });

  it('a row the mouse passed over, or the arrows reached, is not what Enter adds once more is typed', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route' });
    const dialog = await openPicker(user);
    const row = within(dialog).getByRole('option', { name: /^ai-rate-limiting\b/ });
    await user.hover(row);
    expect(row).toHaveAttribute('aria-selected', 'true');
    await user.type(within(dialog).getByRole('combobox', { name: t('pl.picker.search') }), 'limit{Enter}');
    expect(value()).toEqual({ 'limit-conn': {} });
  });

  it('is not offered while locked', async () => {
    renderPluginsTab({ scope: 'route', value: { cors: {} }, locked: true });
    await card('cors');
    expect(screen.queryByRole('button', { name: t('pl.add') })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove cors' })).not.toBeInTheDocument();
  });

  it('a stream route offers stream plugins only', async () => {
    const { user } = renderPluginsTab({ scope: 'stream_route' });
    const dialog = await openPicker(user);
    const names = within(dialog).getAllByRole('option').map((o) => o.getAttribute('data-plugin'));
    expect(names.sort()).toEqual(['ip-restriction', 'limit-conn', 'mqtt-proxy', 'syslog', 'traffic-split']);
    expect(within(dialog).queryByRole('option', { name: /^proxy-rewrite\b/ })).not.toBeInTheDocument();
  });

  it('a credential offers auth plugins with a consumer schema, and holds one', async () => {
    const { user } = renderPluginsTab({ scope: 'credential' });
    const dialog = await openPicker(user);
    const names = within(dialog).getAllByRole('option').map((o) => o.getAttribute('data-plugin'));
    expect(names.sort()).toEqual(['basic-auth', 'hmac-auth', 'jwe-decrypt', 'jwt-auth', 'key-auth', 'ldap-auth', 'ldap-auth-advanced', 'wolf-rbac']);
    await user.click(within(dialog).getByRole('option', { name: /^key-auth\b/ }));
    await card('key-auth');
    expect(screen.queryByRole('button', { name: t('pl.add') })).not.toBeInTheDocument();
    expect(screen.getByText(t('pl.credentialOne'))).toBeInTheDocument();
  });
});

describe('removing a plugin', () => {
  it('the last one on a route leaves no plugins at all', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { cors: {}, 'key-auth': {} } });
    await user.click(within(await card('cors')).getByRole('button', { name: 'Remove cors' }));
    expect(value()).toEqual({ 'key-auth': {} });
    await user.click(within(await card('key-auth')).getByRole('button', { name: 'Remove key-auth' }));
    expect(value()).toBeUndefined();
    expect(screen.getByText(t('pl.empty'))).toBeInTheDocument();
  });

  it.each(['global_rule', 'plugin_config'] as const)('the last one on a %s leaves {} (APISIX requires plugins there)', async (scope) => {
    const { user, value } = renderPluginsTab({ scope, value: { cors: {} } });
    await user.click(within(await card('cors')).getByRole('button', { name: 'Remove cors' }));
    expect(value()).toEqual({});
  });
});

describe('the on/off switch', () => {
  it('off writes _meta.disable: true; on removes it, and _meta with it when nothing else is there', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { cors: { allow_origins: '*' } } });
    const el = await card('cors');
    const sw = within(el).getByRole('switch', { name: t('pl.card.enable', { name: 'cors' }) });
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(value()).toEqual({ cors: { _meta: { disable: true }, allow_origins: '*' } });
    expect(within(el).getByRole('switch', { name: t('pl.card.enable', { name: 'cors' }) })).not.toBeChecked();
    await user.click(sw);
    expect(value()).toEqual({ cors: { allow_origins: '*' } });
  });

  it('keeps the other _meta keys', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { cors: { _meta: { priority: 5 } } } });
    const sw = within(await card('cors')).getByRole('switch', { name: t('pl.card.enable', { name: 'cors' }) });
    await user.click(sw);
    expect(value()).toEqual({ cors: { _meta: { priority: 5, disable: true } } });
    await user.click(sw);
    expect(value()).toEqual({ cors: { _meta: { priority: 5 } } });
  });

  it('locked: reads On / Off as text', async () => {
    renderPluginsTab({ scope: 'route', value: { cors: { _meta: { disable: true } } }, locked: true });
    const el = await card('cors');
    expect(within(el).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(el).getByText(t('ui.off'))).toBeInTheDocument();
  });
});

describe('a config stored as an empty list (APISIX takes and returns one for an empty config)', () => {
  const stored = () => renderPluginsTab({ scope: 'route', value: { cors: [] as unknown as Obj } });

  it('has no problem, its switch and its form; it is written as an object only once edited', async () => {
    const { user, value, changes } = stored();
    const el = await card('cors');
    expect(el).not.toHaveClass('pl-card--error');
    expect(within(el).getByText(t('pl.summary.defaults'))).toBeInTheDocument();
    await user.click(toggle(el, 'cors'));
    const maxAge = within(el).getByRole('spinbutton', { name: 'max_age' });
    expect(changes).not.toHaveBeenCalled();
    expect(value()).toEqual({ cors: [] });
    await user.type(maxAge, '9');
    expect(value()).toEqual({ cors: { max_age: 9 } });
  });

  it('can be switched off', async () => {
    const { user, value } = stored();
    await user.click(within(await card('cors')).getByRole('switch', { name: t('pl.card.enable', { name: 'cors' }) }));
    expect(value()).toEqual({ cors: { _meta: { disable: true } } });
  });

  it('its JSON view shows the list, and takes it', async () => {
    const { user, value } = stored();
    const el = await card('cors');
    await user.click(toggle(el, 'cors'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    const box = await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'cors' }) });
    expect(box.textContent).toBe('[]');
    await replaceCode(user, box, '[ ]');
    expect(within(el).queryByText(t('pl.card.notObject'))).not.toBeInTheDocument();
    expect(value()).toEqual({ cors: [] });
  });
});

describe('Form and JSON', () => {
  it('the JSON tab shows the same value, and editing the JSON updates the form', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { 'limit-count': { count: 2, time_window: 60 } } });
    const el = await card('limit-count');
    await user.click(toggle(el, 'limit-count'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    const box = await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'limit-count' }) });
    expect(box.textContent).toContain('"count": 2');
    await replaceCode(user, box, '{"count": 7, "time_window": 60, "rejected_code": 429}');
    expect(value()).toEqual({ 'limit-count': { count: 7, time_window: 60, rejected_code: 429 } });
    await user.click(within(el).getByRole('button', { name: t('pl.card.form') }));
    expect(within(el).getByRole('textbox', { name: 'count (required)' })).toHaveValue('7');
  });

  it('a schema with a pattern JavaScript cannot read: no issue from it, and a quiet note in the JSON view (Task 16 B18)', async () => {
    // openwhisk (3.20) checks action, namespace and package with PCRE's \A…\z.
    const conf = { api_host: 'http://ow.test', service_token: 'u:p', namespace: 'guest', action: 'hello world' };
    const { user, value } = renderPluginsTab({ scope: 'route', value: { openwhisk: conf } });
    const el = await card('openwhisk');
    expect(within(el).queryByText(t('pl.card.problems.one'))).not.toBeInTheDocument();
    await user.click(toggle(el, 'openwhisk'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    const note = t('sf.gaps.some', { parts: t('sf.gaps.patterns') });
    expect(await within(el).findByText(note)).toBeInTheDocument();
    expect(value()).toEqual({ openwhisk: conf });
    // The note belongs to the JSON view: the Form view of the same plugin has none.
    await user.click(within(el).getByRole('button', { name: t('pl.card.form') }));
    expect(within(el).queryByText(note)).not.toBeInTheDocument();
  });

  it('a schema with formats the browser does not check: the note names them (Task 16b, item 153)', async () => {
    const conf = { allowlist: ['10.0.0.1'] };
    const { user } = renderPluginsTab({ scope: 'route', value: { 'ip-restriction': conf } });
    const el = await card('ip-restriction');
    await user.click(toggle(el, 'ip-restriction'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    expect(await within(el).findByText(t('sf.gaps.some', { parts: t('sf.gaps.formats', { formats: 'ipv4, ipv6' }) }))).toBeInTheDocument();
  });

  it('JSON that does not parse, or is not an object, is not emitted', async () => {
    const { user, changes } = renderPluginsTab({ scope: 'route', value: { cors: {} } });
    const el = await card('cors');
    await user.click(toggle(el, 'cors'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    const box = await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'cors' }) });
    await replaceCode(user, box, '{"allow_origins": ');
    expect(within(el).getByText(/^Not valid JSON/)).toBeInTheDocument();
    await replaceCode(user, box, '[1]');
    expect(within(el).getByText(t('pl.card.notObject'))).toBeInTheDocument();
    expect(changes).not.toHaveBeenCalled();
  });

  it('a form edit keeps a key the schema does not know, and _meta', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { cors: { _meta: { priority: 3 }, x_custom: { a: [1] }, max_age: 5 } }, validate: false });
    const el = await card('cors');
    await user.click(toggle(el, 'cors'));
    // _meta is not part of the form: it is not named as a field the schema lacks.
    expect(within(el).getByText(t('sf.unknown.one', { keys: 'x_custom' }))).toBeInTheDocument();
    const maxAge = within(el).getByRole('spinbutton', { name: 'max_age' });
    await user.clear(maxAge);
    await user.type(maxAge, '9');
    expect(value()).toEqual({ cors: { _meta: { priority: 3 }, x_custom: { a: [1] }, max_age: 9 } });
  });

  it('consumer scope gives key-auth its consumer form: a secret key, required', async () => {
    const { user } = renderPluginsTab({ scope: 'consumer', value: { 'key-auth': {} } });
    const el = await card('key-auth');
    await user.click(toggle(el, 'key-auth'));
    const key = within(el).getByLabelText(/^key\b(?!-)/);
    expect(key).toHaveAttribute('type', 'password');
    expect(key).toBeRequired();
    // The route-side fields are not there.
    expect(within(el).queryByRole('textbox', { name: 'header' })).not.toBeInTheDocument();
  });
});

describe('_meta', () => {
  async function openMeta(scope: 'route' | 'consumer' | 'stream_route', value: Record<string, Record<string, unknown>>) {
    const harness = renderPluginsTab({ scope, value, validate: false });
    const name = Object.keys(value)[0] ?? '';
    const el = await card(name);
    await harness.user.click(toggle(el, name));
    await harness.user.click(within(el).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) }));
    return { ...harness, el };
  }

  it('priority round-trips as a number, with the default priority as placeholder', async () => {
    const { user, value, el } = await openMeta('route', { 'limit-count': { count: 1, time_window: 1 } });
    const priority = within(el).getByRole('spinbutton', { name: 'priority' });
    expect(priority).toHaveAttribute('placeholder', t('pl.meta.priorityDefault', { priority: 1002 }));
    await user.type(priority, '-20');
    expect(value()).toEqual({ 'limit-count': { _meta: { priority: -20 }, count: 1, time_window: 1 } });
    await user.clear(priority);
    expect(value()).toEqual({ 'limit-count': { count: 1, time_window: 1 } });
  });

  it('filter: a JSON array is emitted, text that does not parse is not', async () => {
    const { user, value, changes, el } = await openMeta('route', { cors: {} });
    const box = await within(el).findByRole('textbox', { name: t('pl.meta.filterLabel') });
    await replaceCode(user, box, '[["arg_version", "==", "v2"]]');
    expect(value()).toEqual({ cors: { _meta: { filter: [['arg_version', '==', 'v2']] } } });
    const calls = changes.mock.calls.length;
    await replaceCode(user, box, '[["arg_version", "==",');
    expect(changes.mock.calls.length).toBe(calls);
    expect(within(el).getByText(/^Not valid JSON/)).toBeInTheDocument();
    await replaceCode(user, box, '{"a": 1}');
    expect(changes.mock.calls.length).toBe(calls);
    expect(within(el).getByText(t('pl.meta.filterNotArray'))).toBeInTheDocument();
  });

  it.each([
    ['filter', { cors: {} }, 'pl.meta.filterLabel', '[["arg_id", "==", 9007199254740993]]', '9007199254740993'],
    ['error_response', { cors: { _meta: { error_response: {} } } }, 'pl.meta.errorJsonLabel', '{"code": 0.12345678901234567891}', '0.12345678901234567891'],
  ] as const)('%s: a number with more digits than can be kept holds Save, named, and is never rounded', async (field, stored, label, text, number) => {
    const { user, value, changes, held, el } = await openMeta('route', stored);
    await replaceCode(user, await within(el).findByRole('textbox', { name: t(label) }), text);
    expect(within(el).getByText(t('json.inexact', { number }))).toBeInTheDocument();
    expect(held()).toEqual([t('ui.pending.inexact', { field: `cors._meta.${field}`, text: number })]);
    expect(changes).not.toHaveBeenCalled();
    expect(value()).toEqual(stored);
  });

  // stream_filter never sorts by _meta.priority (apisix/plugin.lua 675–702; seen live), the http filter does (617–661).
  it('priority: not offered on a stream route, where APISIX ignores it; a stored one shows, and says so', async () => {
    const conf = { conn: 1, burst: 0, default_conn_delay: 0.1, key: 'remote_addr' };
    const none = await openMeta('stream_route', { 'limit-conn': conf });
    expect(within(none.el).queryByRole('spinbutton', { name: 'priority' })).not.toBeInTheDocument();
    expect(within(none.el).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) })).toHaveTextContent(t('pl.meta.none.stream'));
    none.unmount();
    const { user, value, el } = await openMeta('stream_route', { 'limit-conn': { ...conf, _meta: { priority: 5 } } });
    const priority = within(el).getByRole('spinbutton', { name: 'priority' });
    expect(priority).toHaveValue('5');
    expect(priority).toHaveAccessibleDescription(t('pl.meta.priorityIgnored'));
    await user.clear(priority);
    expect(value()).toEqual({ 'limit-conn': conf });
  });

  it('disable in _meta is the header switch', async () => {
    const { user, value, el } = await openMeta('route', { cors: {} });
    await user.click(within(el).getByRole('switch', { name: 'disable' }));
    expect(value()).toEqual({ cors: { _meta: { disable: true } } });
    expect(within(el).getByRole('switch', { name: t('pl.card.enable', { name: 'cors' }) })).not.toBeChecked();
  });

  it('error_response: offered for auth plugins, as text or a JSON object', async () => {
    const { user, value, el } = await openMeta('route', { 'key-auth': {} });
    await user.type(within(el).getByRole('textbox', { name: 'error_response' }), 'Missing credential');
    expect(value()).toEqual({ 'key-auth': { _meta: { error_response: 'Missing credential' } } });
  });

  it('error_response: offered for any plugin on an HTTP request, since APISIX sends it whenever a plugin rejects one (known item 6)', async () => {
    const { user, value, el } = await openMeta('route', { 'limit-count': { count: 1, time_window: 1 } });
    await user.type(within(el).getByRole('textbox', { name: 'error_response' }), 'Slow down');
    expect(value()).toEqual({ 'limit-count': { _meta: { error_response: 'Slow down' }, count: 1, time_window: 1 } });
  });

  it('error_response: not offered where APISIX never sends it, a stream route or a consumer\'s sign-in plugin', async () => {
    const stream = await openMeta('stream_route', { 'limit-conn': { conn: 1, burst: 0, default_conn_delay: 0.1, key: 'remote_addr' } });
    expect(within(stream.el).queryByRole('textbox', { name: 'error_response' })).not.toBeInTheDocument();
    stream.unmount();
    const consumer = await openMeta('consumer', { 'limit-count': { count: 1, time_window: 1 } });
    expect(within(consumer.el).getByRole('textbox', { name: 'error_response' })).toBeInTheDocument();
    consumer.unmount();
    const signIn = await openMeta('consumer', { 'key-auth': { key: 'k' } });
    expect(within(signIn.el).queryByRole('textbox', { name: 'error_response' })).not.toBeInTheDocument();
  });

  it('error_response: a box that is emptied stays the box it is, with the focus: what is typed next goes in there', async () => {
    const { user, value, el } = await openMeta('route', { 'key-auth': {} });
    // Put there in the card's JSON view, in the other kind than the box that was offered with none set.
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    const config = await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'key-auth' }) });
    await replaceCode(user, config, '{"_meta": {"error_response": {"code": 1}}}');
    const json = await within(el).findByRole('textbox', { name: t('pl.meta.errorJsonLabel') });
    await user.click(json);
    await user.keyboard('{Control>}a{/Control}{Delete}');
    expect(value()).toEqual({ 'key-auth': {} });
    expect(json).toHaveFocus();
    await user.paste('{"code": 2}');
    expect(value()).toEqual({ 'key-auth': { _meta: { error_response: { code: 2 } } } });

    await replaceCode(user, config, '{"_meta": {"error_response": "Denied"}}');
    await user.clear(within(el).getByRole('textbox', { name: 'error_response' }));
    expect(value()).toEqual({ 'key-auth': {} });
    await user.keyboard('No');
    expect(value()).toEqual({ 'key-auth': { _meta: { error_response: 'No' } } });
  });

  // APISIX's validator sees an empty table either way (api/lua.ts): it stores both, and answers a request the plugin rejects with the body [].
  it('takes {} as a run condition and [] as an error response, and shows a stored [] in the JSON box', async () => {
    const { user, value, el, unmount } = await openMeta('route', { 'key-auth': {} });
    await replaceCode(user, await within(el).findByRole('textbox', { name: t('pl.meta.filterLabel') }), '{}');
    expect(value()).toEqual({ 'key-auth': { _meta: { filter: {} } } });
    expect(within(el).queryByText(t('pl.meta.filterNotArray'))).not.toBeInTheDocument();
    unmount();

    const stored = await openMeta('route', { 'key-auth': { _meta: { error_response: [] } } });
    const box = await within(stored.el).findByRole('textbox', { name: t('pl.meta.errorJsonLabel') });
    expect(box).toHaveTextContent('[]');
    await replaceCode(stored.user, box, '{"code": 1}');
    await replaceCode(stored.user, box, '["a"]');
    expect(within(stored.el).getByText(t('pl.meta.errorNotObject'))).toBeInTheDocument();
    await replaceCode(stored.user, box, '[]');
    expect(stored.value()).toEqual({ 'key-auth': { _meta: { error_response: [] } } });
    await stored.user.click(within(stored.el).getByRole('combobox', { name: t('pl.meta.errorKind') }));
    await stored.user.click(screen.getByRole('option', { name: t('pl.meta.errorText') }));
    expect(stored.value()).toEqual({ 'key-auth': { _meta: { error_response: '[]' } } });
  });

  // The form has no field for it, so it is not the form's to drop: APISIX stores an empty one, and on a consumer any value.
  it.each([
    ['route', 'cors', '{"_meta":{},"max_age":5}', '{"_meta":{},"max_age":59}'],
    ['route', 'cors', '{"_meta":[],"max_age":5}', '{"_meta":[],"max_age":59}'],
    ['consumer', 'key-auth', '{"_meta":"x","key":"k"}', '{"_meta":"x","key":"k9"}'],
  ] as const)('%s, %s: an edit in the form keeps the _meta stored in %s', async (scope, name, before, after) => {
    const { user, value } = renderPluginsTab({ scope, value: { [name]: JSON.parse(before) as Obj }, validate: false });
    const el = await card(name);
    await user.click(toggle(el, name));
    await user.type(name === 'cors' ? within(el).getByRole('spinbutton', { name: 'max_age' }) : within(el).getByLabelText(/^key\b(?!-)/), '9');
    expect(JSON.stringify(value()?.[name])).toBe(after);
  });

  it('error_response: switching between text and JSON converts the value ({"message": text})', async () => {
    const { user, value, el } = await openMeta('route', { 'key-auth': { _meta: { error_response: 'Denied' } } });
    await user.click(within(el).getByRole('combobox', { name: t('pl.meta.errorKind') }));
    await user.click(screen.getByRole('option', { name: t('pl.meta.errorJson') }));
    expect(value()).toEqual({ 'key-auth': { _meta: { error_response: { message: 'Denied' } } } });
    expect(await within(el).findByRole('textbox', { name: t('pl.meta.errorJsonLabel') })).toBeInTheDocument();
    await user.click(within(el).getByRole('combobox', { name: t('pl.meta.errorKind') }));
    await user.click(screen.getByRole('option', { name: t('pl.meta.errorText') }));
    expect(value()).toEqual({ 'key-auth': { _meta: { error_response: 'Denied' } } });
  });

  it('error_response: an object with more than a message goes to text and back with every key; text that is no object stays a message', async () => {
    const pick = async ({ user, el }: Awaited<ReturnType<typeof openMeta>>, to: string) => {
      await user.click(within(el).getByRole('combobox', { name: t('pl.meta.errorKind') }));
      await user.click(screen.getByRole('option', { name: t(to) }));
    };
    const stored = { 'key-auth': { _meta: { error_response: { code: 4001, message: 'Denied', docs: 'https://d.test' } } } };
    const rich = await openMeta('route', stored);
    await pick(rich, 'pl.meta.errorText');
    expect(rich.value()).toEqual({ 'key-auth': { _meta: { error_response: '{"code":4001,"message":"Denied","docs":"https://d.test"}' } } });
    await pick(rich, 'pl.meta.errorJson');
    expect(rich.value()).toEqual(stored);
    rich.unmount();
    for (const text of ['[1]', '{"id": 9007199254740993}', '{oops']) {
      const plain = await openMeta('route', { 'key-auth': { _meta: { error_response: text } } });
      await pick(plain, 'pl.meta.errorJson');
      expect(plain.value()).toEqual({ 'key-auth': { _meta: { error_response: { message: text } } } });
      plain.unmount();
    }
  });

  it('a stored error_response always shows; where APISIX ignores it a line says so (fix round 1, R4.4)', async () => {
    const http = await openMeta('route', { 'limit-count': { count: 1, time_window: 1, _meta: { error_response: 'Slow down' } } });
    expect(within(http.el).getByRole('textbox', { name: 'error_response' })).toHaveValue('Slow down');
    expect(within(http.el).getByRole('textbox', { name: 'error_response' })).toHaveAccessibleDescription(t('pl.meta.errorHelp'));
    expect(within(http.el).queryByText(t('pl.meta.errorIgnored.stream'))).not.toBeInTheDocument();
    expect(within(http.el).queryByText(t('pl.meta.errorIgnored.signIn'))).not.toBeInTheDocument();
    http.unmount();
    const stream = await openMeta('stream_route', { 'limit-conn': { conn: 1, burst: 0, default_conn_delay: 0.1, key: 'remote_addr', _meta: { error_response: 'closed' } } });
    expect(within(stream.el).getByRole('textbox', { name: 'error_response' })).toHaveValue('closed');
    expect(within(stream.el).getByText(t('pl.meta.errorIgnored.stream'))).toBeInTheDocument();
    // Task 16b item 165: the field's help follows the scope: it never says the body is sent where it is ignored.
    expect(within(stream.el).getByRole('textbox', { name: 'error_response' })).toHaveAccessibleDescription(t('pl.meta.errorIgnored.stream'));
    expect(within(stream.el).queryByText(t('pl.meta.errorHelp'))).not.toBeInTheDocument();
    stream.unmount();
    const signIn = await openMeta('consumer', { 'key-auth': { key: 'k', _meta: { error_response: 'who are you' } } });
    expect(within(signIn.el).getByRole('textbox', { name: 'error_response' })).toHaveValue('who are you');
    expect(within(signIn.el).getByText(t('pl.meta.errorIgnored.signIn'))).toBeInTheDocument();
    expect(within(signIn.el).getByRole('textbox', { name: 'error_response' })).toHaveAccessibleDescription(t('pl.meta.errorIgnored.signIn'));
    expect(within(signIn.el).queryByText(t('pl.meta.errorHelp'))).not.toBeInTheDocument();
  });

  it('pre_function and unknown keys are kept and named', async () => {
    const { el } = await openMeta('route', { cors: { _meta: { pre_function: 'return function() end', x: 1 } } });
    expect(within(el).getByText(t('pl.meta.other', { keys: 'pre_function, x' }))).toBeInTheDocument();
  });
});

describe('issues', () => {
  it('a card with issues shows their count, and opens when Save is attempted', async () => {
    const { update } = renderPluginsTab({ scope: 'route', value: { 'limit-count': {}, cors: {} } });
    const el = await card('limit-count');
    expect(toggle(el, 'limit-count')).toHaveAttribute('aria-expanded', 'false');
    expect(within(el).getByText(t('pl.card.problems.many', { count: 2 }))).toBeInTheDocument();
    update({ saveAttempts: 1 });
    await waitFor(() => expect(toggle(el, 'limit-count')).toHaveAttribute('aria-expanded', 'true'));
    expect(toggle(await card('cors'), 'cors')).toHaveAttribute('aria-expanded', 'false');
  });

  it("APISIX's error about a plugin shows on its card", async () => {
    const message = 'failed to check the configuration of plugin cors err: boom';
    const { user } = renderPluginsTab({ scope: 'route', value: { cors: {} }, extraIssues: [{ path: 'plugins.cors', message }] });
    const el = await card('cors');
    expect(within(el).getByText(t('pl.card.problems.one'))).toBeInTheDocument();
    await user.click(toggle(el, 'cors'));
    expect(within(el).getByText(message)).toBeInTheDocument();
  });

  it('a plugin this APISIX has not loaded: the issue, and JSON instead of a form', async () => {
    const { user } = renderPluginsTab({ scope: 'route', value: { 'my-plugin': { a: 1 } } });
    const el = await card('my-plugin');
    await user.click(toggle(el, 'my-plugin'));
    expect(within(el).getByText(t('pl.issue.unknown'))).toBeInTheDocument();
    expect(within(el).getByText(t('pl.card.noForm', { name: 'my-plugin' }))).toBeInTheDocument();
    expect(await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'my-plugin' }) })).toBeInTheDocument();
  });

  it('a plugin named like what every object has, typed on the JSON tab: an unknown plugin, without a docs link', async () => {
    const { user } = renderPluginsTab({ scope: 'route', value: JSON.parse('{"constructor":{"token":"T-1"}}') as Record<string, Obj> });
    const el = await card('constructor');
    await user.click(toggle(el, 'constructor'));
    expect(within(el).getByText(t('pl.issue.unknown'))).toBeInTheDocument();
    expect(within(el).queryByRole('link')).toBeNull();
    expect(el.querySelector('.pl-card__summary')?.textContent).toBe('');
  });

  it('a plugin this APISIX has not loaded, locked: no summary and every value masked (which are secret is not known), revealable', async () => {
    const { user } = renderPluginsTab({ scope: 'route', locked: true, value: { 'my-logger': { endpoint: 'https://log.example', auth_header: 'Bearer zz9', port: 4433 } } });
    const el = await card('my-logger');
    await waitFor(() => expect(screen.queryByText(t('pl.loading'))).not.toBeInTheDocument());
    expect(el.querySelector('.pl-card__summary')?.textContent).toBe('');
    await user.click(toggle(el, 'my-logger'));
    const box = await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'my-logger' }) });
    expect(document.body.innerHTML).not.toMatch(/Bearer zz9|log\.example|4433/);
    await user.click(within(el).getByRole('button', { name: t('pl.card.secrets.show') }));
    expect(box.textContent).toContain('Bearer zz9');
  });

  it('the plugin list failing to load leaves the configs editable as JSON', async () => {
    const { user } = renderPluginsTab({ scope: 'route', value: { cors: {} }, admin: { replies: { plugins: () => json(503, { error_msg: 'down' }) } } });
    expect(await screen.findByText(/Couldn't load the plugin list/)).toBeInTheDocument();
    const el = await card('cors');
    await user.click(toggle(el, 'cors'));
    expect(await within(el).findByRole('textbox', { name: t('pl.card.jsonLabel', { name: 'cors' }) })).toBeInTheDocument();
  });
});

describe('the card header', () => {
  it('name, category, summary and a docs link that opens in a new tab', async () => {
    renderPluginsTab({ scope: 'route', value: { 'limit-count': { count: 2, time_window: 60, rejected_code: 429 } } });
    const el = await card('limit-count');
    expect(within(el).getByText('Traffic')).toBeInTheDocument();
    expect(within(el).getByText('count=2, time_window=60, rejected_code=429')).toBeInTheDocument();
    const docs = within(el).getByRole('link', { name: t('pl.card.docs', { name: 'limit-count' }) });
    expect(docs).toHaveAttribute('href', 'https://apisix.apache.org/docs/apisix/plugins/limit-count/');
    expect(docs).toHaveAttribute('target', '_blank');
    expect(docs).toHaveAttribute('rel', 'noreferrer');
  });

  it('cards are sorted by name and collapsed by default', async () => {
    renderPluginsTab({ scope: 'route', value: { zipkin: {}, cors: {}, 'key-auth': {} } });
    await card('cors');
    const names = screen.getAllByRole('group').filter((g) => g.classList.contains('pl-card')).map((g) => g.getAttribute('aria-label') ?? g.textContent);
    expect(names).toHaveLength(3);
    const order = ['cors', 'key-auth', 'zipkin'].map((n) => screen.getByRole('group', { name: n }));
    expect(order[0]?.compareDocumentPosition(order[1] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(order[1]?.compareDocumentPosition(order[2] as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    for (const n of ['cors', 'key-auth', 'zipkin']) expect(toggle(screen.getByRole('group', { name: n }), n)).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows no summary until the plugin list says which fields are secret', async () => {
    renderPluginsTab({
      scope: 'consumer',
      value: { 'key-auth': { key: 'super-secret-key' } },
      locked: true,
      admin: { replies: { plugins: () => new Promise<Response | undefined>(() => {}) } },
    });
    const el = await screen.findByRole('group', { name: 'key-auth' });
    expect(screen.getByText(t('pl.loading'))).toBeInTheDocument();
    expect(el.textContent).not.toContain('super-secret-key');
  });

  it('the summary shows a flag and a number that only sound like a secret, as the form and the JSON do', async () => {
    renderPluginsTab({ scope: 'route', value: { 'openid-connect': { access_token_expires_leeway: 30, revoke_tokens_on_logout: true } }, validate: false, locked: true });
    expect((await card('openid-connect')).querySelector('.pl-card__summary')).toHaveTextContent('access_token_expires_leeway=30, revoke_tokens_on_logout=true');
  });

  it('a secret never shows in the summary', async () => {
    renderPluginsTab({ scope: 'consumer', value: { 'key-auth': { key: 'super-secret-key' } }, locked: true });
    const el = await card('key-auth');
    expect(el.textContent).not.toContain('super-secret-key');
  });
});

describe('locked', () => {
  it('cards still open; nothing takes input; secrets masked in the form and in the JSON', async () => {
    const { user, container } = renderPluginsTab({
      scope: 'consumer',
      value: { 'key-auth': { key: 'super-secret-key' }, 'limit-count': { count: 2, time_window: 60, _meta: { priority: 3 } } },
      locked: true,
    });
    const ka = await card('key-auth');
    await user.click(toggle(ka, 'key-auth'));
    expect(ka.textContent).not.toContain('super-secret-key');
    await user.click(within(ka).getByRole('button', { name: t('pl.card.json') }));
    expect(ka.textContent).not.toContain('super-secret-key');
    await user.click(within(ka).getByRole('button', { name: t('pl.card.secrets.show') }));
    expect(ka.textContent).toContain('super-secret-key');

    const lc = await card('limit-count');
    await user.click(toggle(lc, 'limit-count'));
    await user.click(within(lc).getByRole('button', { name: new RegExp(`^${t('pl.meta.title')}`) }));
    expect(within(lc).getByText('3')).toBeInTheDocument();
    expect(editableControls(container).filter((el) => !el.closest('.cm-editor'))).toEqual([]);
  });
});

describe("a credential APISIX's schema does not list as secret (ai-request-rewrite's provider key)", () => {
  const value = { 'ai-request-rewrite': { provider: 'openai', prompt: 'p', auth: { header: { Authorization: 'Bearer sk-live-1' } } } };
  /** On screen: as text, or in a box that does not hide what it holds. */
  const readable = (el: HTMLElement) => (el.textContent ?? '').includes('sk-live-1') || [...el.querySelectorAll<HTMLInputElement>('input, textarea')].some((box) => box.type !== 'password' && box.value.includes('sk-live-1'));

  it('locked: masked in the form and in the JSON, until Show secrets', async () => {
    const { user } = renderPluginsTab({ scope: 'route', value, locked: true });
    const el = await card('ai-request-rewrite');
    await user.click(toggle(el, 'ai-request-rewrite'));
    expect(readable(el)).toBe(false);
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    expect(readable(el)).toBe(false);
    await user.click(within(el).getByRole('button', { name: t('pl.card.secrets.show') }));
    expect(el.textContent).toContain('sk-live-1');
  });

  it('editing: the form holds it as the secret it is, like the other plugins that sign in to a provider', async () => {
    const { user } = renderPluginsTab({ scope: 'route', value: { ...value, 'ai-proxy': { provider: 'openai', auth: { header: { Authorization: 'Bearer sk-live-1' } } } }, validate: false });
    const shown = async (name: string) => {
      const el = await card(name);
      await user.click(toggle(el, name));
      return readable(el);
    };
    expect({ proxy: await shown('ai-proxy'), rewrite: await shown('ai-request-rewrite') }).toEqual({ proxy: false, rewrite: false });
  });
});

describe('the JSON view of a card, locked', () => {
  it('marks what breaks the schema, never a masked secret: its eight dots are not its length (UI-10)', async () => {
    await import('../ui/codemirror/CodeEditorImpl');
    const conf = { client_id: 'apiaight', client_secret: 'x'.repeat(40), discovery: 'https://id.example.com/oidc', scope: 5, session: { secret: 'y'.repeat(32) } };
    const { user } = renderPluginsTab({ scope: 'route', value: { 'openid-connect': conf }, locked: true });
    const el = await card('openid-connect');
    await user.click(toggle(el, 'openid-connect'));
    await user.click(within(el).getByRole('button', { name: t('pl.card.json') }));
    await waitFor(() => expect([...el.querySelectorAll('.cm-lintRange-error')].map((mark) => mark.textContent)).toEqual(['5']));
    expect(el).toHaveTextContent('"secret": "••••••••"');
  });
});

describe('inherited plugins', () => {
  it('list their origin and off state, say when this object overrides one, and are not editable', async () => {
    renderPluginsTab({
      scope: 'route',
      value: { cors: {} },
      inherited: [
        { name: 'cors', from: 'service', disabled: false },
        { name: 'key-auth', from: 'plugin_config', disabled: true },
      ],
    });
    const list = await screen.findByRole('list', { name: t('pl.inherited.title') });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('cors');
    expect(rows[0]).toHaveTextContent(t('pl.inherited.fromService'));
    expect(rows[0]).toHaveTextContent(t('pl.inherited.overridden'));
    expect(rows[1]).toHaveTextContent('key-auth');
    expect(rows[1]).toHaveTextContent(t('pl.inherited.fromPluginConfig'));
    expect(rows[1]).toHaveTextContent(t('pl.inherited.off'));
    expect(within(list).queryByRole('button')).not.toBeInTheDocument();
    expect(within(list).queryByRole('switch')).not.toBeInTheDocument();
  });

  // APISIX goes through the plugins it has loaded and takes each one's settings (plugin.filter, stream_filter): one it has not loaded never comes up.
  it.each([
    ['route', 'pl.inherited.notUsedWhy'],
    ['stream_route', 'pl.inherited.notUsedStreamWhy'],
  ] as const)('%s: one this APISIX has not loaded is not used, even when set here too; nothing is said of it before the list is there', async (scope, why) => {
    // Answered whenever the app asks: a read may wait its turn before it goes out.
    let answer: (res: Response) => void = () => {};
    const list = new Promise<Response>((resolve) => (answer = resolve));
    const { http, stream } = pluginFixture();
    renderPluginsTab({
      scope,
      value: { 'gone-too': {} },
      inherited: [
        { name: 'gone', from: 'service', disabled: false },
        { name: 'gone-too', from: 'service', disabled: false },
        { name: 'ip-restriction', from: 'service', disabled: false },
        // It runs for the whole instance, or not at all: its entry does nothing either way.
        { name: 'node-status', from: 'service', disabled: false, noEffect: true },
      ],
      admin: { replies: { plugins: () => list } },
    });
    const rows = () => within(screen.getByRole('list', { name: t('pl.inherited.title') })).getAllByRole('listitem').map((li) => li.textContent);
    const from = t('pl.inherited.fromService');
    const plain = [`ip-restriction${from}`, `node-status${from}${t('pl.card.instance')}`];
    expect(rows()).toEqual([`gone${from}`, `gone-too${from}${t('pl.inherited.overridden')}`, ...plain]);
    answer(json(200, scope === 'route' ? { 'ip-restriction': http['ip-restriction'] } : { 'ip-restriction': stream['ip-restriction'] }));
    const not = `${t('pl.inherited.notUsed')}${t(why)}`;
    await waitFor(() => expect(rows()).toEqual([`gone${from}${not}`, `gone-too${from}${not}`, ...plain]));
  });
});

describe('the focus after Remove', () => {
  const removeOf = (name: string) => screen.getByRole('button', { name: t('pl.card.remove', { name }) });
  const press = async (user: ReturnType<typeof renderPluginsTab>['user'], how: string, name: string) => {
    if (how === 'by mouse') return user.click(removeOf(name));
    removeOf(name).focus();
    return user.keyboard('{Enter}');
  };

  it.each(['by key', 'by mouse'])('%s: on the next card’s, which neither opens nor closes; after the last one on the one before, and with none left on "Add plugin"', async (how) => {
    // The cards are in the order of their names, whatever the config's.
    const { user } = renderPluginsTab({ scope: 'route', value: { 'key-auth': {}, cors: {}, gzip: {} } });
    await user.click(toggle(await card('cors'), 'cors'));
    await press(user, how, 'gzip');
    expect(removeOf('key-auth')).toHaveFocus();
    expect(toggle(await card('key-auth'), 'key-auth')).toHaveAttribute('aria-expanded', 'false');
    await press(user, how, 'key-auth');
    expect(removeOf('cors')).toHaveFocus();
    expect(toggle(await card('cors'), 'cors')).toHaveAttribute('aria-expanded', 'true');
    await press(user, how, 'cors');
    expect(screen.getByRole('button', { name: t('pl.add') })).toHaveFocus();
  });

  it('a credential’s only plugin: on "Add plugin", which comes with its going', async () => {
    const { user } = renderPluginsTab({ scope: 'credential', value: { 'key-auth': { key: 'k' } } });
    await card('key-auth');
    expect(screen.queryByRole('button', { name: t('pl.add') })).toBeNull();
    await press(user, 'by key', 'key-auth');
    expect(screen.getByRole('button', { name: t('pl.add') })).toHaveFocus();
  });
});

describe('a double tap on Remove', () => {
  beforeAll(followTaps);

  it('takes one plugin, though the next card comes up under the finger; a mouse’s two clicks take two', async () => {
    const { user, value } = renderPluginsTab({ scope: 'route', value: { cors: {}, gzip: {}, 'ip-restriction': {}, 'key-auth': {} } });
    await card('cors');
    const first = () => screen.getAllByRole('button', { name: /^Remove / })[0]!;
    await tapTwice(user, first);
    expect(Object.keys(value() ?? {})).toHaveLength(3);
    await user.click(first());
    await user.click(first());
    expect(Object.keys(value() ?? {})).toHaveLength(1);
  });
});
