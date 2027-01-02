import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { DEV_CONN, renderApp, resetApp, saveConnections } from '../test/app';
import { html502, json } from '../test/fakeAdmin';
import { STORAGE_KEYS } from './store';

afterEach(resetApp);

const KEY = 'edd1c9f034335f136f87ad84b625c8f1';

async function openConnect(opts: Parameters<typeof renderApp>[0] = {}) {
  const user = userEvent.setup();
  const view = renderApp({ hash: '#/connect', ...opts });
  await screen.findByRole('heading', { level: 1, name: t('connect.title') });
  return { user, ...view };
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, url: string, key: string) {
  await user.type(screen.getByLabelText(t('connect.url')), url);
  if (key) await user.type(screen.getByLabelText(t('connect.key'), { exact: false }), key);
  await user.click(screen.getByRole('button', { name: t('connect.submit') }));
}

/** Requests to the Admin API (config.json excluded). */
function adminRequests<T extends { url: URL }>(requests: T[]): T[] {
  return requests.filter((r) => r.url.pathname.includes('/apisix/admin/'));
}

/** The logo sits before the app name, at 44 px, as decoration: the name beside it is the text. */
function expectLogoBesideName() {
  const name = screen.getByText(t('app.name'));
  const logo = name.querySelector(':scope > img');
  expect(logo).toHaveAttribute('alt', '');
  expect(logo).toHaveAttribute('src', expect.stringMatching(/logo.*\.png$/));
  expect(logo).toHaveAttribute('width', '44');
  expect(logo).toHaveAttribute('height', '44');
  expect(logo?.nextSibling?.textContent).toBe(t('app.name'));
  expect(within(name).queryByRole('img')).toBeNull();
}

/** The page as if opened by another protocol than jsdom's http:. */
function servedOver(protocol: 'https:' | 'file:') {
  vi.stubGlobal('location', new Proxy(window.location, { get: (target, name) => (name === 'protocol' ? protocol : (Reflect.get(target, name) as unknown)) }));
}

describe('Connect page', () => {
  it('shows the logo beside the app name', async () => {
    await openConnect();
    expectLogoBesideName();
  });

  it('shows it too when the server-side key was rejected', async () => {
    renderApp({ hash: '#/routes', config: { adminBase: '/apisix/admin', keyRequired: false }, key: 'server-side-key' });
    await screen.findByRole('heading', { level: 1, name: t('connect.serverKeyRejected.title') });
    expectLogoBesideName();
  });

  it('is where an empty browser starts', async () => {
    renderApp();
    expect(await screen.findByRole('heading', { level: 1, name: t('connect.title') })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/connect');
  });

  it('pings with the URL and key, saves the connection and opens the routes list', async () => {
    const { user, admin } = await openConnect({ key: KEY });
    await fillAndSubmit(user, '  http://127.0.0.1:9180/apisix/admin/  ', KEY);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));

    const ping = adminRequests(admin.requests)[0]!;
    expect(ping.url.href).toBe('http://127.0.0.1:9180/apisix/admin/routes?page=1&page_size=10');
    expect(ping.key).toBe(KEY);

    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.connections)!) as { name: string; baseUrl: string }[];
    expect(saved).toMatchObject([{ name: '127.0.0.1:9180', baseUrl: 'http://127.0.0.1:9180', key: KEY }]);
    expect(await screen.findByRole('navigation', { name: t('shell.nav') })).toBeInTheDocument();
  });

  it('without a name given, calls it after its host and path: several Admin APIs can be behind one host', async () => {
    const { user } = await openConnect({ key: KEY });
    await user.type(screen.getByLabelText(t('connect.url')), 'https://gw.example.com/staging/');
    expect(screen.getByLabelText(t('connect.name'))).toHaveAttribute('placeholder', 'gw.example.com/staging');
    await user.type(screen.getByLabelText(t('connect.key'), { exact: false }), KEY);
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain('"name":"gw.example.com/staging"');
  });

  it('uses the name given', async () => {
    const { user } = await openConnect({ key: KEY });
    await user.type(screen.getByLabelText(t('connect.name')), 'staging');
    await fillAndSubmit(user, 'https://apisix.example.com', KEY);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain('"name":"staging"');
  });

  it('shows the bad-key message on an auth error, and stays', async () => {
    const { user } = await openConnect({ key: KEY });
    await fillAndSubmit(user, 'http://127.0.0.1:9180', 'wrong-key');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('connect.badKey'));
    expect(alert).toHaveTextContent('failed to check token: wrong apikey');
    expect(window.location.hash).toBe('#/connect');
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toBeNull();
  });

  it('names allow_admin and enable_admin_cors when the request fails outright', async () => {
    const { user } = await openConnect({ replies: { routes: () => 'network' } });
    await fillAndSubmit(user, 'http://10.1.2.3:9180', KEY);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('allow_admin');
    expect(alert.textContent).toContain('enable_admin_cors');
  });

  it('says that no answer came, not that APISIX must allow this browser, when the connection is silent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: (ms) => void vi.advanceTimersByTime(ms) });
      renderApp({ hash: '#/connect' });
      await screen.findByRole('heading', { level: 1, name: t('connect.title') });
      vi.stubGlobal('fetch', (_: unknown, init?: RequestInit) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
      await fillAndSubmit(user, 'http://10.1.2.3:9180', KEY);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(t('connect.network', { url: 'http://10.1.2.3:9180/apisix/admin' }));
      expect(alert).toHaveTextContent(t('api.noAnswer', { seconds: 60 }));
      expect(alert).not.toHaveTextContent('enable_admin_cors');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says when the answer is not from an APISIX Admin API, with the status', async () => {
    const { user } = await openConnect({ replies: { routes: html502 } });
    await fillAndSubmit(user, 'http://10.1.2.3:9180', KEY);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('connect.notAdmin', { status: 'HTTP 502' }));
  });

  it('says the same for a JSON error that is not about the key', async () => {
    const { user } = await openConnect({ replies: { routes: () => json(404, { error_msg: 'not found' }) } });
    await fillAndSubmit(user, 'http://10.1.2.3:9180', KEY);
    expect(await screen.findByRole('alert')).toHaveTextContent(t('connect.notAdmin', { status: 'HTTP 404' }));
  });

  for (const url of ['ftp://10.1.2.3:21', 'localhost:9180', 'not a url', 'javascript:alert(1)']) {
    it(`rejects ${JSON.stringify(url)} inline without calling the API`, async () => {
      const { user, admin } = await openConnect();
      await fillAndSubmit(user, url, KEY);
      expect(await screen.findByText(t('connect.urlInvalid'))).toBeInTheDocument();
      expect(screen.getByLabelText(t('connect.url'))).toHaveAttribute('aria-invalid', 'true');
      expect(adminRequests(admin.requests)).toEqual([]);
    });
  }

  it.each([
    ['http://127.0.0.1:9180/ui/?page=1', 'connect.urlQuery'],
    ['http://127.0.0.1:9180/#/routes', 'connect.urlQuery'],
    ['http://admin:secret@127.0.0.1:9180', 'connect.urlCredentials'],
  ])('refuses %j inline and says why, without calling the API', async (url, reason) => {
    const { user, admin } = await openConnect();
    await fillAndSubmit(user, url, KEY);
    expect(await screen.findByText(t(reason))).toBeInTheDocument();
    expect(screen.getByLabelText(t('connect.url'))).toHaveAttribute('aria-invalid', 'true');
    expect(adminRequests(admin.requests)).toEqual([]);
  });

  it.each([
    ['a zero-width space from a chat or a document', `${KEY}\u200b`, 33, 'U+200B'],
    ['a smart quote', `\u201c${KEY}`, 1, 'U+201C'],
    ['a soft hyphen, which the browser would send as another byte', `${KEY.slice(0, 4)}\u00ad${KEY.slice(4)}`, 5, 'U+00AD'],
  ])('refuses a key with %s inline, naming the character, without calling the API', async (_, key, position, code) => {
    const { user, admin } = await openConnect();
    await user.type(screen.getByLabelText(t('connect.url')), 'http://127.0.0.1:9180');
    const field = screen.getByLabelText(t('connect.key'), { exact: false });
    await user.click(field);
    await user.paste(key);
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    expect(await screen.findByText(t('connect.keyCharacter', { position, code }))).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(adminRequests(admin.requests)).toEqual([]);
  });

  it('asks for a URL before calling the API', async () => {
    const { user, admin } = await openConnect();
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    expect(await screen.findByText(t('connect.urlRequired'))).toBeInTheDocument();
    expect(adminRequests(admin.requests)).toEqual([]);
  });

  it('shows the request it will make, from the normalised URL', async () => {
    const { user } = await openConnect();
    await user.type(screen.getByLabelText(t('connect.url')), 'http://h:9180/apisix/admin//');
    expect(screen.getByLabelText(t('connect.url'))).toHaveAccessibleDescription(
      `${t('connect.urlHelp')} ${t('connect.request', { url: 'http://h:9180/apisix/admin/routes' })}`,
    );
  });

  it('with "remember" unticked, writes nothing containing the key to localStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { user } = await openConnect({ key: KEY });
    await user.click(screen.getByRole('checkbox', { name: t('connect.remember') }));
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const localWrites = setItem.mock.calls.filter((_, i) => setItem.mock.contexts[i] === localStorage);
    expect(localWrites.length).toBeGreaterThan(0);
    for (const [name, value] of localWrites) {
      expect(name).not.toContain(KEY);
      expect(value).not.toContain(KEY);
    }
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys)).toContain(KEY);
  });
});

describe('the page served over https, an Admin API over http', () => {
  it('says before sending that the browser will block it', async () => {
    servedOver('https:');
    const { user } = await openConnect();
    await user.type(screen.getByLabelText(t('connect.url')), 'http://10.1.2.3:9180');
    expect(screen.getByText(t('connect.mixedContent'))).toBeInTheDocument();
  });

  it('on this very machine, where browsers differ, says so only once the request failed', async () => {
    servedOver('https:');
    const { user } = await openConnect({ replies: { routes: () => 'network' } });
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('connect.mixedContentLocal'));
    expect(alert).toHaveTextContent(t('connect.networkHint'));
    expect(document.body).not.toHaveTextContent(t('connect.mixedContent'));
  });
});

// Browsers give all local HTML files one localStorage (Chrome, for one): another file could read the key.
describe('the page opened from disk', () => {
  const openedFromDisk = () => servedOver('file:');
  const remember = () => screen.getByRole('checkbox', { name: t('connect.remember') });

  it('"remember" starts unticked and says why: the key is kept for this tab only', async () => {
    openedFromDisk();
    const { user } = await openConnect({ key: KEY });
    expect(remember()).not.toBeChecked();
    expect(remember()).toHaveAccessibleDescription(`${t('connect.rememberHelp')} ${t('connect.rememberFromDisk')}`);
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys)).toContain(KEY);
  });

  it('ticked by the user, the key is remembered', async () => {
    openedFromDisk();
    const { user } = await openConnect({ key: KEY });
    await user.click(remember());
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain(KEY);
  });

  it('asked again for a key that was remembered, it starts unticked too', async () => {
    openedFromDisk();
    saveConnections([DEV_CONN], DEV_CONN.id);
    renderApp({ hash: '#/routes', key: 'another-key' });
    await screen.findByText(t('connect.keyFor', { name: 'dev' }));
    expect(remember()).not.toBeChecked();
  });

  it('from a web server it starts ticked, without that sentence', async () => {
    await openConnect();
    expect(remember()).toBeChecked();
    expect(remember()).toHaveAccessibleDescription(t('connect.rememberHelp'));
  });
});

// Final wave G1: what is kept is decided when the check answers, and a check is about the fields as submitted.
describe('a check still pending', () => {
  /** A fake Admin API whose answer to the check waits for `release`. */
  function gated() {
    let release = () => {};
    const gate = new Promise<undefined>((done) => (release = () => done(undefined)));
    return { replies: { routes: () => gate }, release: () => release() };
  }

  it('Remember unticked while the check runs: the key is kept for this tab only, never in localStorage', async () => {
    const { replies, release } = gated();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { user } = await openConnect({ key: KEY, replies });
    const remember = screen.getByRole('checkbox', { name: t('connect.remember') });
    expect(remember).toBeChecked();
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    await user.click(remember);
    expect(remember).not.toBeChecked();
    release();
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const localWrites = setItem.mock.calls.filter((_, i) => setItem.mock.contexts[i] === localStorage);
    for (const [name, value] of localWrites) {
      expect(name).not.toContain(KEY);
      expect(value).not.toContain(KEY);
    }
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys)).toContain(KEY);
  });

  // Fix round 1, R1.4: no fixed wait. The test waits until the stale answer has been handed back, then
  // checks again with the fields as they are now: only that check decides what is saved.
  it('a connection field changed while the check runs: its answer is ignored, nothing is saved, the page stays', async () => {
    let release = () => {};
    const gate = new Promise<undefined>((done) => (release = () => done(undefined)));
    /** How many checks were answered: an answer is counted as it is handed back. */
    let answered = 0;
    const replies = { routes: () => gate.then(() => void answered++) };
    const { user } = await openConnect({ key: KEY, replies });
    await fillAndSubmit(user, 'http://127.0.0.1:9180', KEY);
    await user.type(screen.getByLabelText(t('connect.name')), 'renamed');
    release();
    await waitFor(() => expect(answered).toBe(1));
    // Let the stale answer run through the client and the dropped check.
    await act(async () => {
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(window.location.hash).toBe('#/connect');
    expect(localStorage.getItem(STORAGE_KEYS.connections) ?? '').not.toContain('127.0.0.1');
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys) ?? '').not.toContain(KEY);
    expect(screen.getByLabelText(t('connect.name'))).toHaveValue('renamed');
    // The fields as they are now: a new check is what connects, and only its connection is kept.
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const saved = (JSON.parse(localStorage.getItem(STORAGE_KEYS.connections) ?? '[]') as { name: string }[]).map((c) => c.name);
    expect(saved).toEqual(['renamed']);
  });
});

describe('saved connections', () => {
  const other = { id: 'other', name: 'prod', baseUrl: 'http://prod.test:9180', key: 'prod-key' };

  it('lists them; Connect switches, Remove asks first', async () => {
    saveConnections([DEV_CONN, other], DEV_CONN.id);
    const { user, admin } = await openConnect();
    const list = screen.getByRole('list', { name: t('connect.saved') });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => within(li).getByText(/^(dev|prod)$/).textContent)).toEqual(['dev', 'prod']);

    await user.click(within(items[1]!).getByRole('button', { name: t('connect.removeNamed', { name: 'prod' }) }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: t('connect.remove') }));
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    expect(localStorage.getItem(STORAGE_KEYS.connections)).not.toContain('prod-key');
    // Fix round 1, R1: its Remove button is gone; focus lands on the page's heading, never on body.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: t('connect.title') })).toHaveFocus());

    await user.click(within(list).getByRole('button', { name: t('connect.useNamed', { name: 'dev' }) }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    await waitFor(() => expect(adminRequests(admin.requests).length).toBeGreaterThan(0));
    expect(adminRequests(admin.requests).every((r) => r.url.origin === 'http://apisix.test:9180')).toBe(true);
  });

  it('one that another tab removed, which this page was not told of, opens nothing in its name', async () => {
    saveConnections([DEV_CONN, other], DEV_CONN.id);
    const { user } = await openConnect();
    localStorage.setItem(STORAGE_KEYS.connections, JSON.stringify([DEV_CONN]));
    await user.click(screen.getByRole('button', { name: t('connect.useNamed', { name: 'prod' }) }));
    expect(screen.queryByText('prod')).not.toBeInTheDocument();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(window.location.hash).toBe('#/connect');
  });

  it('Remove says which one, also when another has the same name', async () => {
    const at = (path: string) => ({ id: path, name: 'prod', baseUrl: `https://gw.example.com/${path}`, key: 'k' });
    saveConnections([at('blue'), at('green')], 'blue');
    const { user } = await openConnect();
    await user.click(screen.getAllByRole('button', { name: t('connect.removeNamed', { name: 'prod' }) })[1]!);
    expect(await screen.findByRole('alertdialog', { name: t('connect.removeTitle', { name: 'prod (gw.example.com/green)' }) })).toBeInTheDocument();
  });

  it('a connection whose key stayed in another tab asks only for the key', async () => {
    saveConnections([{ id: 'tab', name: 'staging', baseUrl: 'http://staging.test:9180', sessionOnly: true }], 'tab');
    const user = userEvent.setup();
    renderApp({ hash: '#/routes', key: KEY });
    await screen.findByRole('heading', { level: 1, name: t('connect.title') });
    expect(window.location.hash).toBe('#/connect');
    expect(screen.getByText('staging')).toBeInTheDocument();
    expect(screen.getByText('http://staging.test:9180')).toBeInTheDocument();
    expect(screen.queryByLabelText(t('connect.url'))).toBeNull();
    expect(screen.queryByLabelText(t('connect.name'))).toBeNull();

    // It was saved for one tab only; asking again keeps that choice.
    expect(screen.getByRole('checkbox', { name: t('connect.remember') })).not.toBeChecked();

    await user.type(screen.getByLabelText(t('connect.key'), { exact: false }), KEY);
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.connections)!) as { name: string }[];
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: 'staging', baseUrl: 'http://staging.test:9180', sessionOnly: true });
    expect(localStorage.getItem(STORAGE_KEYS.connections)).not.toContain(KEY);
    expect(sessionStorage.getItem(STORAGE_KEYS.sessionKeys)).toContain(KEY);
  });
});

// Back to it would ask for a key that the tab has by then.
describe('the visit to Connect is gone from the history once it is left', () => {
  const prod = { id: 'prod', name: 'prod', baseUrl: 'http://prod.test:9180', key: 'prod-key' };
  it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>]>([
    ['with a new connection', (user) => fillAndSubmit(user, 'http://127.0.0.1:9180', KEY)],
    ['with a saved one', (user) => user.click(screen.getByRole('button', { name: t('connect.useNamed', { name: 'prod' }) }))],
    ['back to the one in use', (user) => user.click(screen.getByRole('button', { name: t('connect.back', { name: 'dev' }) }))],
  ])('%s', async (_, leave) => {
    saveConnections([DEV_CONN, prod], DEV_CONN.id);
    const user = userEvent.setup();
    renderApp({ hash: '#/upstreams' });
    await user.click(await screen.findByRole('button', { name: /^Connection: dev/ }));
    await user.click(await screen.findByRole('menuitem', { name: t('header.addConnection') }));
    await screen.findByRole('heading', { level: 1, name: t('connect.title') });
    const visits = window.history.length;
    await leave(user);
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    expect(window.history.length).toBe(visits);
    act(() => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
  });
});

describe('a rejected key', () => {
  const staging = { id: 'stg', name: 'staging', baseUrl: 'http://staging.test:9180', sessionOnly: true };
  /** dev's key is rejected on the first read, so the app lands here asking for dev's key. */
  async function rejected() {
    saveConnections([DEV_CONN, staging], DEV_CONN.id);
    const user = userEvent.setup();
    const wrong = () => json(401, { error_msg: 'failed to check token', description: 'wrong apikey' });
    const view = renderApp({ hash: '#/routes', replies: { routes: (req) => (req.url.origin === DEV_CONN.baseUrl ? wrong() : undefined) } });
    await screen.findByText(t('connect.keyFor', { name: 'dev' }));
    return { user, ...view };
  }

  it('a reload of the page tries it once more, as it may be right by now; if not, the page says so again', async () => {
    const state = { reason: 'wrong apikey', connId: DEV_CONN.id, to: '/upstreams' };
    saveConnections([DEV_CONN], DEV_CONN.id);
    const { unmount } = renderApp({ hash: '#/connect', state, key: DEV_CONN.key });
    await waitFor(() => expect(window.location.hash).toBe('#/upstreams'));
    unmount();
    const { admin } = renderApp({ hash: '#/connect', state, key: 'another' });
    expect(await screen.findByText(t('connect.keyFor', { name: 'dev' }))).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(t('connect.reason.auth'));
    expect(adminRequests(admin.requests).length).toBeGreaterThan(0);
  });

  it('a new key may write, though the one before it was found read-only', async () => {
    const viewer = (req: { method: string; key: string | null }) =>
      req.method === 'DELETE' && req.key !== 'new-key' ? json(401, { error_msg: 'failed to check token', description: 'invalid method for role viewer' }) : undefined;
    saveConnections([DEV_CONN], DEV_CONN.id);
    const user = userEvent.setup();
    const { admin } = renderApp({ hash: '#/protos', objects: { protos: [{ id: 'p1', content: 'x' }] }, replies: { 'protos/p1': viewer } });
    await user.click(await screen.findByRole('button', { name: t('table.actionsFor', { name: 'p1' }) }));
    await user.click(await screen.findByRole('menuitem', { name: t('action.delete') }));
    const dialog = within(await screen.findByRole('alertdialog'));
    await user.click(dialog.getByRole('button', { name: t('delete.confirm', { kind: t('kind.protos.singular') }) }));
    expect(await screen.findByText(t('readOnly.banner'))).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: t('ui.cancel') }));
    admin.rotateKey('new-key');
    await user.click(screen.getByRole('button', { name: t('table.refresh') }));
    await user.type(await screen.findByLabelText(t('connect.key'), { exact: false }), 'new-key{Enter}');
    await screen.findByRole('button', { name: t('table.actionsFor', { name: 'p1' }) });
    expect(screen.queryByText(t('readOnly.banner'))).not.toBeInTheDocument();
  });

  it("says so, and asks for that connection's key", async () => {
    await rejected();
    expect(screen.getByRole('alert')).toHaveTextContent(t('connect.reason.auth'));
    expect(screen.getByText(DEV_CONN.baseUrl)).toBeInTheDocument();
  });

  it('another saved connection chosen instead is asked for its own key, which goes to its own address', async () => {
    const { user, admin } = await rejected();
    await user.click(screen.getByRole('button', { name: t('connect.other') }));
    await user.click(screen.getByRole('button', { name: t('connect.useNamed', { name: 'staging' }) }));
    expect(screen.getByText(t('connect.keyFor', { name: 'staging' }))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();

    await user.type(screen.getByLabelText(t('connect.key'), { exact: false }), 'key-of-staging');
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const sentTo = new Set(admin.requests.filter((r) => r.key === 'key-of-staging').map((r) => r.url.origin));
    expect(sentTo).toEqual(new Set(['http://staging.test:9180']));
    // dev is left as it was.
    expect(localStorage.getItem(STORAGE_KEYS.connections)).toContain(DEV_CONN.key);
  });
});

// A link opened in a new tab asks for the key whenever it is kept per tab: the page it names comes after.
describe('the page asked for', () => {
  const objects = { routes: [{ id: 'r1', name: 'shop', uri: '/' }] };
  const perTab = { id: 'tab', name: 'staging', baseUrl: 'http://staging.test:9180', sessionOnly: true };
  const enterKey = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText(t('connect.key'), { exact: false }), KEY);
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
  };

  it("opens once its connection's key is in, with its tab", async () => {
    saveConnections([perTab], 'tab');
    const user = userEvent.setup();
    renderApp({ hash: '#/routes/r1?tab=json', counts: {}, objects, key: KEY });
    await enterKey(user);
    await waitFor(() => expect(window.location.hash).toBe('#/routes/r1?tab=json'));
  });

  it('opens with the first connection ever made', async () => {
    const user = userEvent.setup();
    renderApp({ hash: '#/routes/r1', counts: {}, objects, key: KEY });
    await user.type(await screen.findByLabelText(t('connect.url')), 'http://127.0.0.1:9180');
    await enterKey(user);
    await waitFor(() => expect(window.location.hash).toBe('#/routes/r1'));
  });

  it('opens with a saved connection chosen while on none', async () => {
    saveConnections([DEV_CONN]);
    const user = userEvent.setup();
    renderApp({ hash: '#/routes/r1', counts: {}, objects });
    await user.click(await screen.findByRole('button', { name: t('connect.useNamed', { name: 'dev' }) }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes/r1'));
  });

  it('comes back after a rejected key was entered again; not on another connection, where its id means nothing', async () => {
    const user = userEvent.setup();
    const open = () => renderApp({ hash: '#/routes/r1', counts: {}, objects, key: KEY });
    saveConnections([DEV_CONN, { ...DEV_CONN, id: 'other', name: 'other', key: KEY }], DEV_CONN.id);
    const first = open();
    await screen.findByText(t('connect.keyFor', { name: 'dev' }));
    await user.click(screen.getByRole('button', { name: t('connect.other') }));
    await user.click(screen.getByRole('button', { name: t('connect.useNamed', { name: 'other' }) }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    first.unmount();

    sessionStorage.clear();
    saveConnections([DEV_CONN], DEV_CONN.id);
    open();
    await enterKey(user);
    await waitFor(() => expect(window.location.hash).toBe('#/routes/r1'));
  });

  it('opens once the key is in with apiaight’s server too', async () => {
    const user = userEvent.setup();
    renderApp({ hash: '#/routes/r1', config: { adminBase: '/apisix/admin', keyRequired: true }, counts: {}, objects, key: KEY });
    await enterKey(user);
    await waitFor(() => expect(window.location.hash).toBe('#/routes/r1'));
  });
});

describe('server-managed Connect', () => {
  it('with keyRequired, asks only for the key and talks to the page origin', async () => {
    const { user, admin } = await openConnect({ config: { adminBase: '/apisix/admin', keyRequired: true }, key: KEY });
    expect(screen.queryByLabelText(t('connect.url'))).toBeNull();
    expect(screen.queryByLabelText(t('connect.name'))).toBeNull();
    expect(screen.queryByRole('list', { name: t('connect.saved') })).toBeNull();

    await user.type(screen.getByLabelText(t('connect.key'), { exact: false }), KEY);
    await user.click(screen.getByRole('button', { name: t('connect.submit') }));
    await waitFor(() => expect(window.location.hash).toBe('#/routes'));
    const ping = adminRequests(admin.requests)[0]!;
    expect(ping.url.origin).toBe(location.origin);
    expect(ping.key).toBe(KEY);
  });
});
