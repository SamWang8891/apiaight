// Every page where an object is read and edited, on a phone: each tab of each kind, locked and in Edit with
// all of its parts open, a new object of each kind and what opens over an editor, all measured (phone.ts) at
// 320 and at 390px; whole tasks by touch; and the accessibility scan the desktop pages have (axe.ts).
import type { Locator, Page } from '@playwright/test';
import { RSA_CA } from '../src/test/certs';
import { EC_PAIR, RSA_PAIR } from '../src/test/pairs';
import { scan, still } from './axe';
import {
  Admin,
  afterFrames,
  banner,
  echoUpstream,
  expect,
  expectNotFound,
  goto,
  jsonEditor,
  nextWrite,
  openCard,
  openEditor,
  openNew,
  openTab,
  pluginCard,
  setCode,
  settled,
  storedRoute,
  t,
  tabNamed,
  test,
  toast,
  uid,
  unlock,
  type Json,
} from './fixtures';
import { doubleTap, expectFits, NARROWEST, ON_ITS_SIDE, PHONE } from './phone';

test.use(PHONE);

const PREFIX = 'e2e-phone-ed-';
const id = (what: string) => `${PREFIX}${what}`;
const USER = id('consumer').replace(/-/g, '_');
const ROUTE = t('kind.routes.singular');

const LONG_HOST = 'backend-primary.eu-central-1.internal.example.org';
const NODES = [
  { host: LONG_HOST, port: 8443, weight: 10 },
  { host: '10.0.0.12', port: 8080, weight: 5, priority: 1 },
  { host: '10.0.0.13', port: 8080, weight: 0 },
];
const CHECKS = {
  active: { type: 'https', http_path: '/healthz', host: 'health.internal.example.org', req_headers: ['User-Agent: probe'], healthy: { interval: 2, http_statuses: [200, 204] }, unhealthy: { http_statuses: [429, 500, 503] } },
  passive: { type: 'http', healthy: { http_statuses: [200, 201, 202, 302] }, unhealthy: { http_statuses: [500, 502, 503] } },
};
/** Plugins whose forms hold every shape a form has: a map, lists of texts, of code and of objects, a choice's own fields, a secret, JSON. */
const PLUGINS = {
  'limit-count': { count: 1000, time_window: 60, rejected_msg: 'Too many requests, please try again in a minute', key_type: 'var_combination', key: '$consumer_name $remote_addr', policy: 'redis', redis_host: 'redis-primary.internal.example.org', redis_password: 'hunter2', _meta: { priority: 1200, filter: [['arg_debug', '==', '1']] } },
  'proxy-rewrite': { regex_uri: ['^/a-very-long-prefix-for-the-partner-api/(.*)', '/partners/$1'], headers: { set: { 'X-Forwarded-Prefix': '/v2', 'X-Request-Origin-Region': 'eu-central-1' }, remove: ['X-Debug', 'X-Internal-Token'] } },
  'response-rewrite': { filters: [{ regex: 'X-Amzn-Trace-Id', scope: 'global', replace: 'X-Trace-Id' }] },
  cors: { allow_origins: 'https://www.apiaight.test,https://partners.apiaight.test', _meta: { disable: true } },
  'request-validation': { body_schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  'serverless-pre-function': { functions: ['return function(conf, ctx) ngx.log(ngx.WARN, "a long line of Lua that does not fit on a phone") end'] },
};

/** One object of every kind with something on each of its tabs, in an order in which they can be stored. */
const OBJECTS: [path: string, body: Json][] = [
  [`upstreams/${id('upstream')}`, { name: 'payments-backend-eu-central-1', desc: 'The payment service in Frankfurt, behind the second firewall', labels: { team: 'payments', region: 'eu-central-1' }, type: 'chash', hash_on: 'header', key: 'x-user-id', scheme: 'https', pass_host: 'rewrite', upstream_host: 'payments.internal.example.org', nodes: NODES, retries: 2, timeout: { connect: 3, send: 10, read: 30 }, keepalive_pool: { size: 64, idle_timeout: 60, requests: 1000 }, checks: CHECKS, tls: { client_cert: EC_PAIR.cert, client_key: EC_PAIR.key } }],
  [`upstreams/${id('discovered')}`, { type: 'roundrobin', discovery_type: 'nacos', service_name: 'APISIX-NACOS-PAYMENTS', discovery_args: { namespace_id: 'public-production' } }],
  [`services/${id('service')}`, { name: 'storefront-and-partner-api', desc: 'Everything the shop and its partners call', labels: { team: 'shop' }, hosts: ['shop.example.org', '*.eu-central-1.shop.example.org'], upstream_id: id('upstream'), plugins: { 'limit-count': { count: 50, time_window: 60 } } }],
  [`plugin_configs/${id('config')}`, { name: 'headers-and-limits', desc: 'Shared by the partner routes', plugins: { 'limit-req': { rate: 10, burst: 5, key: 'remote_addr' } } }],
  [`consumer_groups/${id('group')}`, { name: 'partners-with-high-volume', labels: { tier: 'gold' }, plugins: { 'limit-count': { count: 100000, time_window: 3600 } } }],
  ['consumers', { username: USER, desc: 'The mobile app', labels: { team: 'mobile' }, group_id: id('group'), plugins: { 'limit-count': { count: 5, time_window: 60 } } }],
  [`consumers/${USER}/credentials/${id('credential')}`, { name: 'The app’s key', desc: 'Rotated every quarter', plugins: { 'key-auth': { key: `${PREFIX}key` } } }],
  [`ssls/${id('ssl')}`, { snis: [`${id('ssl')}.example.org`, 'missing.example.org'], cert: EC_PAIR.cert, key: EC_PAIR.key, certs: [RSA_PAIR.cert], keys: [RSA_PAIR.key], labels: { managed_by: 'certbot' }, client: { ca: RSA_CA, depth: 2, skip_mtls_uri_regex: ['/public/.*'] }, ssl_protocols: ['TLSv1.2', 'TLSv1.3'] }],
  [`protos/${id('proto')}`, { name: 'greeter', desc: 'The greeter’s messages', content: 'syntax = "proto3";\n\n// A comment long enough to run past the right edge of a phone held upright.\nmessage HelloRequest {\n  string name = 1;\n}\n' }],
  [`routes/${id('route')}`, { name: 'partner-api-with-a-name-that-goes-on-for-a-while', desc: 'Everything partners call, rewritten to the old paths', labels: { team: 'shop', env: 'production' }, hosts: ['api.shop.example.org', 'partners.eu-central-1.shop.example.org'], uris: ['/v2/*', '/a-very-long-prefix-for-the-partner-api/*'], methods: ['GET', 'POST'], priority: 10, remote_addrs: ['10.0.0.0/8', '2001:db8::/32'], vars: [['http_x_tenant', '~~', '^[a-z0-9-]+$'], ['arg_version', '!', 'in', ['1', '2', 'preview-2026']]], service_id: id('service'), plugin_config_id: id('config'), timeout: { connect: 2, send: 5, read: 30 }, filter_func: 'function(vars) return vars["arg_debug"] ~= "1" end', plugins: PLUGINS, upstream: { type: 'roundrobin', nodes: NODES, checks: { active: CHECKS.active } } }],
  [`routes/${id('script')}`, { uri: `/${id('script')}`, script: 'local _M = {}\n\nfunction _M.access(api_ctx)\n    ngx.log(ngx.INFO, "a long line of Lua that does not fit on a phone")\nend\n\nreturn _M\n', upstream_id: id('upstream') }],
  [`routes/${id('grouped')}`, { uri: `/${id('grouped')}`, vars: [['OR', ['arg_name', '==', 'jack'], ['AND', ['arg_age', '>', 18], ['http_x_tenant', 'in', ['a', 'b']]]]], upstream: echoUpstream(), status: 0 }],
  [`global_rules/${id('rule')}`, { plugins: { prometheus: { prefer_name: true }, 'http-logger': { uri: 'https://logs.internal.example.org:8443/v1/ingest/apisix', auth_header: 'Bearer abc' } } }],
  ['plugin_metadata/http-logger', { log_format: { '@timestamp': '$time_iso8601', client_ip: '$remote_addr' } }],
  [`stream_routes/${id('stream')}`, { name: 'mqtt-over-tls', desc: 'Devices in the field', remote_addr: '192.0.2.0/24', server_port: 9100, sni: 'mqtt.eu-central-1.example.org', upstream: { type: 'roundrobin', nodes: NODES.slice(0, 2) }, plugins: { 'mqtt-proxy': { protocol_name: 'MQTT', protocol_level: 4 } } }],
  [`secrets/vault/${id('secret')}`, { uri: 'https://vault.eu-central-1.internal.example.org:8200', prefix: 'kv/apisix', token: 'hvs.secret' }],
  [`secrets/aws/${id('secret')}`, { access_key_id: 'AKIAEXAMPLE', secret_access_key: 'abc', region: 'eu-central-1' }],
  [`secrets/gcp/${id('secret')}`, { auth_config: { client_email: 'apisix@payments-production.iam.gserviceaccount.com', private_key: RSA_PAIR.key, project_id: 'payments-production' }, ssl_verify: true }],
];

/** The pages that show them, with all tabs, or with those that differ from the ones before. */
const EDITORS: [what: string, path: string, tabs?: string[]][] = [
  ['a route', `routes/${id('route')}`],
  ['a route with a script', `routes/${id('script')}`, [t('rt.tab.general'), t('pl.tab'), t('rt.tab.advanced')]],
  ['a route with grouped conditions', `routes/${id('grouped')}`, [t('rt.tab.matching')]],
  ['a service', `services/${id('service')}`],
  ['an upstream', `upstreams/${id('upstream')}`],
  ['an upstream found by service discovery', `upstreams/${id('discovered')}`, [t('up.section.nodes')]],
  ['a consumer', `consumers/${USER}`],
  ['a credential', `consumers/${USER}/credentials/${id('credential')}`],
  ['a consumer group', `consumer_groups/${id('group')}`],
  ['a certificate', `ssls/${id('ssl')}`],
  ['a global rule', `global_rules/${id('rule')}`],
  ['a plugin config', `plugin_configs/${id('config')}`],
  ['plugin metadata', 'plugin_metadata/http-logger'],
  ['a proto', `protos/${id('proto')}`],
  ['a stream route', `stream_routes/${id('stream')}`],
  ['a Vault secret', `secrets/vault%2F${id('secret')}`],
  ['an AWS secret', `secrets/aws%2F${id('secret')}`],
  ['a GCP secret', `secrets/gcp%2F${id('secret')}`],
];
const NEW = ['routes', 'services', 'upstreams', 'consumers', `consumers/${USER}/credentials`, 'consumer_groups', 'ssls', 'global_rules', 'plugin_configs', 'plugin_metadata', 'protos', 'stream_routes', 'secrets'];

test.beforeAll(async () => {
  const admin = new Admin();
  for (const [path, body] of OBJECTS) await admin.put(path, body);
});
test.afterAll(async () => {
  const admin = new Admin();
  await admin.removePrefixed(PREFIX);
  await admin.del('plugin_metadata/http-logger');
});

const main = (page: Page) => page.getByRole('main');
const button = (page: Page, name: string) => main(page).getByRole('button', { name, exact: true });
/** The bar with the object's name and its actions. */
const bar = (page: Page) => page.locator('.ed-head');
const tabLabels = async (page: Page) => (await main(page).getByRole('tablist').first().getByRole('tab').allTextContents()).map((label) => label.trim());

/** Waits for the code editors, which load by themselves, and for what slides or fades in. */
async function ready(page: Page): Promise<void> {
  await settled(page);
  await expect(page.locator('.ui-code__fallback')).toHaveCount(0);
  await still(page);
}

/** Measures what is shown at 320 and then at 390px, where it stays. */
async function expectFitsBoth(page: Page, what: string): Promise<void> {
  await ready(page);
  for (const size of [NARROWEST, PHONE.viewport]) {
    await page.setViewportSize(size);
    // An item's summary repeats the fields under it; a select's list has the whole of a long name.
    await expectFits(page, `${what}, ${size.width}px`, { cutOff: /sf-card__summary|ui-select__value/ });
  }
}

/** How far under the bar with the object's name something begins; the bar covers what is higher. */
const underBar = async (page: Page, what: Locator) => (await what.evaluate((el) => el.getBoundingClientRect().top)) - (await bar(page).evaluate((el) => el.getBoundingClientRect().bottom));

/** All of it is between that bar and the window's bottom. */
async function expectInSight(page: Page, what: Locator): Promise<void> {
  await afterFrames(page);
  expect(await underBar(page, what), 'under the bar').toBeGreaterThanOrEqual(0);
  expect(await what.evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom), 'above the window’s bottom').toBeGreaterThanOrEqual(0);
}

/** iOS zooms in on a field one types in whose text is smaller than 16px, and stays so. */
async function expectNoZoom(page: Page, what: string): Promise<void> {
  const small = await main(page)
    .locator('input:not([type="checkbox"], [type="radio"], [type="file"]), textarea, [contenteditable="true"]')
    .evaluateAll((fields) => fields.filter((f) => f.checkVisibility() && parseFloat(getComputedStyle(f).fontSize) < 16).map((f) => f.getAttribute('aria-label') ?? f.outerHTML.slice(0, 120)));
  expect.soft(small, `${what}: text one types is 16px`).toEqual([]);
}

/** Opens all that is folded on a tab: plugin cards, sections, groups of fields. */
async function openParts(panel: Locator): Promise<void> {
  const folded = panel.locator('button[aria-expanded="false"]:not([aria-haspopup], [role="combobox"])').first();
  while (await folded.isVisible()) await folded.tap();
}

test.describe('every tab fits, locked and in Edit', () => {
  for (const [what, path, only] of EDITORS) {
    test(what, async ({ page }) => {
      await openEditor(page, path);
      const labels = only ?? (await tabLabels(page));
      expect(labels.length).toBeGreaterThan(0);
      for (const state of ['locked', 'in Edit']) {
        if (state === 'in Edit') await unlock(page);
        for (const label of labels) {
          await openParts(await openTab(page, label));
          await expectFitsBoth(page, `${what}, ${label}, ${state}`);
          if (state === 'in Edit') await expectNoZoom(page, `${what}, ${label}`);
        }
      }
    });
  }
});

test.describe('every tab of a new object fits', () => {
  for (const path of NEW) {
    test(path.replace(USER, '…'), async ({ page }) => {
      await openNew(page, `${path}/~new`);
      for (const label of await tabLabels(page)) {
        await openParts(await openTab(page, label));
        await expectFitsBoth(page, `new, ${path}, ${label}`);
        await expectNoZoom(page, `new, ${path}, ${label}`);
      }
    });
  }
});

test.describe('what opens over an editor fits', () => {
  test('the menu, the JSON, and the question before a delete, which names what uses the object', async ({ page }) => {
    await openEditor(page, `upstreams/${id('upstream')}`);
    const choices = async (item?: string) => {
      await main(page).getByRole('button', { name: t('editor.more') }).tap();
      if (item) await page.getByRole('menuitem', { name: item }).tap();
    };
    await choices();
    await expect(page.getByRole('menu')).toBeVisible();
    await expectFitsBoth(page, 'the menu');
    await page.getByRole('menuitem', { name: t('action.viewJson') }).tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectFitsBoth(page, 'the JSON');
    await page.getByRole('dialog').getByRole('button', { name: t('ui.close') }).first().tap();
    await choices(t('action.delete'));
    await expect(page.getByRole('alertdialog')).toContainText('storefront-and-partner-api');
    await expectFitsBoth(page, 'the question before a delete');
  });

  test('the list of plugins, a search in it, and nothing found', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=plugins`);
    await unlock(page);
    await button(page, t('pl.add')).tap();
    const picker = page.getByRole('dialog', { name: t('pl.picker.title') });
    const search = picker.getByRole('combobox', { name: t('pl.picker.search') });
    await expect(picker.getByRole('option').first()).toBeVisible();
    await expectFitsBoth(page, 'the list of plugins');
    await search.fill('limit');
    await expectFitsBoth(page, 'a search for a plugin');
    await search.fill('zzzz');
    await expect(picker).toContainText(t('pl.picker.none', { query: 'zzzz' }));
    await expectFitsBoth(page, 'no plugin found');
  });

  test('a new certificate in place of the stored one', async ({ page }) => {
    await openEditor(page, `ssls/${id('ssl')}`);
    await unlock(page);
    await button(page, t('ssl.replace')).first().tap();
    const dialog = page.getByRole('dialog', { name: t('ssl.replace.title') });
    await expect(dialog).toBeVisible();
    await expectFitsBoth(page, 'Replace certificate, empty');
    await dialog.getByRole('textbox', { name: t('ssl.pem.cert') }).fill(RSA_PAIR.cert);
    await dialog.getByRole('textbox', { name: t('ssl.pem.key') }).fill(EC_PAIR.key);
    await expect(dialog).toContainText('rsa-extra.apiaight.test');
    await expectFitsBoth(page, 'Replace certificate, a pair that does not match');
  });

  test('what someone else changed meanwhile, line by line', async ({ page, admin }) => {
    const { id: route } = await storedRoute(admin, PREFIX, { desc: 'loaded', plugins: { 'limit-count': { count: 1, time_window: 60 } } });
    await openEditor(page, `routes/${route}`);
    await unlock(page);
    await main(page).getByRole('textbox', { name: t('rt.general.desc') }).fill('mine');
    await admin.patch(`routes/${route}`, { desc: 'theirs, and a good deal longer than the one before, so that its line has to go on', plugins: { 'limit-count': { count: 2 } } });
    await button(page, t('editor.save')).tap();
    await expect(page.getByRole('dialog', { name: t('editor.conflict.title', { kind: ROUTE, name: route }) })).toContainText('theirs');
    await expectFitsBoth(page, 'the comparison');
  });

  // Each on a page of its own: a copy is unsaved work, which the page asks about before another address takes its place.
  for (const [what, from] of [
    ['a certificate', `ssls/~new?from=${id('ssl')}`],
    ['a consumer', `consumers/~new?from=${USER}`],
    ['a credential', `consumers/${USER}/credentials/~new?from=${id('credential')}`],
    ['a global rule', `global_rules/~new?from=${id('rule')}`],
  ] as const) {
    test(`the notice of a copy: ${what}`, async ({ page }) => {
      await openNew(page, from);
      await expect(main(page)).toContainText(t('editor.copyNotice.title'));
      await expectFitsBoth(page, from);
    });
  }

  test('an object that is not there', async ({ page }) => {
    const gone = `routes/${id('gone-with-an-id-that-goes-on-for-a-while')}`;
    expectNotFound(page, gone);
    await goto(page, gone);
    await expect(main(page)).toContainText(t('editor.notFound.body'));
    await expectFitsBoth(page, 'not found');
  });
});

test.describe('a save that is refused fits', () => {
  test.use({ allowConsole: /^400 PUT .*\/apisix\/admin\/routes\// });

  test('by the checks here: the three buttons have a line to themselves, and the field in question is not under them; then APISIX’s own words', async ({ page, admin }) => {
    // APISIX takes this host and the local check does not (save-anyway.spec.ts).
    const { id: route, stored } = await storedRoute(admin, PREFIX, { plugins: { 'proxy-rewrite': { host: 'upstream.test\n' } } });
    await openEditor(page, `routes/${route}?tab=json`);
    await unlock(page);
    await setCode(page, jsonEditor(page, ROUTE), JSON.stringify({ ...stored, vars: [['arg_x', 'bogus', '1']] }, null, 2));
    await button(page, t('editor.save')).tap();
    const anyway = button(page, t('editor.anyway.action'));
    await expect(anyway).toBeVisible();
    const box = async (of: Locator) => (await of.boundingBox())!;
    const [discard, send, save] = [await box(button(page, t('editor.discard'))), await box(anyway), await box(button(page, t('editor.save')))];
    expect([discard.y, send.y]).toEqual([save.y, save.y]);
    expect(save.y).toBeGreaterThanOrEqual((await box(bar(page).getByRole('heading', { level: 1 }))).y + 20);
    // Focus goes to what is in question once its tab has loaded, and the page scrolls to it: not under the bar.
    await expect(button(page, t('editor.save'))).not.toBeFocused();
    const [inUse, head] = [await box(main(page).locator(':focus')), await box(bar(page))];
    expect(inUse.y, 'what is in question is below the bar').toBeGreaterThanOrEqual(head.y + head.height);
    await expectFitsBoth(page, 'Save anyway offered');

    await anyway.tap();
    await expect(page.getByRole('alertdialog', { name: t('editor.anyway.confirmTitle') })).toBeVisible();
    await expectFitsBoth(page, 'Save anyway asks');
    await page.getByRole('alertdialog').getByRole('button', { name: t('editor.anyway.confirm') }).tap();
    await expect(banner(page, t('editor.rejected'))).toContainText("invalid operator 'bogus'");
    await expectFitsBoth(page, 'refused by APISIX');
    expect(await admin.value(`routes/${route}`)).toEqual(stored);
  });
});

test.describe('a save that fails', () => {
  test.use({ allowConsole: /^500 (PUT|PATCH) .*\/apisix\/admin\/routes\// });

  test('says why where one sees it, however far down the page one saves; what was typed is still there', async ({ page }) => {
    await page.setViewportSize(NARROWEST);
    await openEditor(page, `routes/${id('route')}?tab=matching`);
    await unlock(page);
    await page.route(`**/apisix/admin/routes/${id('route')}*`, (r) => (r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, json: { error_msg: 'etcd has no leader' } })));
    const value = main(page).getByRole('textbox', { name: t('rt.vars.valueN', { n: 1 }) });
    const why = main(page).getByRole('alert').filter({ hasText: 'etcd has no leader' });
    for (const typed of ['first', 'second']) {
      await value.fill(typed);
      await value.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await button(page, t('editor.save')).tap();
      await expect(why).toBeInViewport({ ratio: 1 });
      const [head, reason] = [(await bar(page).boundingBox())!, (await why.boundingBox())!];
      expect(reason.y, 'below the bar').toBeGreaterThanOrEqual(head.y + head.height);
      await expect(value).toHaveValue(typed);
      // Two taps on one place within half a second are a double tap, whose second one Save leaves out (EditorHeader.tsx).
      await page.waitForTimeout(600);
    }
  });
});

test('the field on another tab that a refused Save goes to is clear of the bar above it and of the toast below', async ({ page, admin }) => {
  await page.setViewportSize(NARROWEST);
  const { id: route } = await storedRoute(admin, PREFIX, { plugins: { 'limit-count': { count: 1, time_window: 60 } } });
  const main = await openEditor(page, `routes/${route}?tab=plugins`);
  await unlock(page);
  const field = (await openCard(page, 'limit-count')).getByRole('textbox', { name: /^time_window\b/ });
  await field.fill('');
  const [top, bottom] = await field.evaluate((el) => [el.getBoundingClientRect().top + window.scrollY, el.getBoundingClientRect().bottom + window.scrollY] as const);
  // Where the page is scrolled to as the tab comes: the field would be at its lower edge, and behind the bar.
  for (const [place, y] of [['at the lower edge', bottom - NARROWEST.height + 4], ['behind the bar', top - 20]] as const) {
    await openTab(page, t('rt.tab.general'));
    await main.evaluate((el) => (el.style.minHeight = '3000px'));
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await button(page, t('editor.save')).tap();
    const said = toast(page, t('editor.fixOne')).last();
    await expect(said).toBeVisible();
    await expect(field).toBeFocused();
    await still(page);
    expect(await page.evaluate(() => window.scrollY), `${place}: the page moved to the field`).not.toBe(y);
    const [head, inUse, below] = [(await bar(page).boundingBox())!, (await field.boundingBox())!, (await said.boundingBox())!];
    expect.soft(inUse.y, `${place}: below the bar`).toBeGreaterThanOrEqual(head.y + head.height);
    expect.soft(inUse.y + inUse.height, `${place}: above the toast`).toBeLessThanOrEqual(below.y);
  }
  await expect(tabNamed(page, t('pl.tab'))).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('heading', { level: 1 })).toBeInViewport();
});

// Upright it has the phone's layout, where the window scrolls; on its side the desktop's, where an area in the page does.
test.describe('a small tablet, turned and turned back, stays where one is', () => {
  const ON_SIDE = { width: 1133, height: 744 } as const;
  test.beforeEach(({ page }) => page.setViewportSize(ON_SIDE));
  const turn = async (page: Page, upright: boolean) => {
    await page.setViewportSize(upright ? { width: ON_SIDE.height, height: ON_SIDE.width } : ON_SIDE);
    await expect(page.locator('html[data-layout="phone"]')).toHaveCount(upright ? 1 : 0);
    await afterFrames(page);
  };
  /** Scrolls it to the middle of what is seen. */
  const toMiddle = async (page: Page, what: Locator) => {
    await what.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await afterFrames(page);
  };
  /** The number of the first line of the JSON in sight, and how far under the bar, or its own frame, it begins. */
  const firstLine = (page: Page) =>
    main(page).evaluate((el) => {
      const top = Math.max(el.querySelector('.ed-head')!.getBoundingClientRect().bottom, el.querySelector('.cm-scroller')!.getBoundingClientRect().top);
      const line = [...el.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find((n) => n.getBoundingClientRect().height > 0 && n.getBoundingClientRect().bottom > top + 9);
      return Number(line?.textContent);
    });

  test('the field in use', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=upstream`);
    const panel = await unlock(page).then(() => main(page).getByRole('tabpanel'));
    await openParts(panel);
    const field = panel.getByRole('textbox').last();
    await toMiddle(page, field);
    await field.focus();
    await page.keyboard.type('1');
    await afterFrames(page);
    const before = await underBar(page, field);
    await turn(page, true);
    await expect(field).toBeFocused();
    await expectInSight(page, field);
    await turn(page, false);
    await expect(field).toBeFocused();
    expect(await underBar(page, field)).toBeCloseTo(before, -0.5);
  });

  test('what came first, with nothing in use', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=upstream`);
    await unlock(page);
    await openParts(main(page).getByRole('tabpanel'));
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    const heading = main(page).getByRole('tabpanel').getByRole('heading', { name: t('up.hc.active') });
    await heading.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await main(page).evaluate((el) => (el.scrollTop -= el.querySelector('.ed-head')!.getBoundingClientRect().height + 10));
    await afterFrames(page);
    const before = await underBar(page, heading);
    expect(before).toBeCloseTo(10, -0.5);
    for (const upright of [true, false, true, false]) {
      await turn(page, upright);
      expect(await underBar(page, heading), upright ? 'upright' : 'on its side').toBeCloseTo(before, -0.5);
    }
    // The page's own beginning is a place as well: nothing is left of the one before.
    await main(page).evaluate((el) => (el.scrollTop = 0));
    await afterFrames(page);
    await turn(page, true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test('the JSON: the line with the cursor, or else the one that came first', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=json`);
    await ready(page);
    await main(page).locator('.cm-scroller').evaluate((el) => (el.scrollTop = 40 * 18));
    await afterFrames(page);
    const first = await firstLine(page);
    expect(first).toBeGreaterThan(35);
    const height = () => main(page).locator('.cm-scroller').evaluate((el) => el.clientHeight);
    const before = await height();
    for (const upright of [true, false, true, false]) {
      await turn(page, upright);
      expect(await firstLine(page), upright ? 'upright' : 'on its side').toBe(first);
      // On its side the text has an area of its own, as high as the window lets it be: no higher for where the page was.
      if (!upright) expect(await height()).toBe(before);
    }

    await unlock(page);
    await jsonEditor(page, ROUTE).click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' ');
    const cursor = main(page).locator('.cm-cursor-primary');
    await expectInSight(page, cursor);
    for (const upright of [true, false, true, false]) {
      await turn(page, upright);
      await expectInSight(page, cursor);
    }
  });
});

test.describe('by touch', () => {
  /** Edit, and a moment: Save, which takes its place, leaves out the second tap of a double one (EditorHeader.tsx). */
  async function tapEdit(page: Page): Promise<void> {
    await button(page, t('editor.edit')).tap();
    await page.waitForTimeout(600);
  }

  /** Edit, then `act`, then Save: what is stored afterwards. */
  async function edited(page: Page, admin: Admin, path: string, act: () => Promise<void>): Promise<Json> {
    await tapEdit(page);
    await act();
    const write = await nextWrite(page, () => button(page, t('editor.save')).tap());
    expect(write.status).toBeLessThan(300);
    await expect(button(page, t('editor.edit'))).toBeVisible();
    return admin.must(path);
  }

  test('an upstream’s nodes: one changed, one added, one removed; neither Edit nor the first change moves what is below', async ({ page, admin }) => {
    const path = `upstreams/${id(uid())}`;
    await admin.put(path, { type: 'roundrobin', nodes: [{ host: '10.0.0.1', port: 80, weight: 1 }, { host: '10.0.0.2', port: 80, weight: 1 }] });
    await openEditor(page, `${path}?tab=nodes`);
    const below = () => main(page).getByRole('tabpanel').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await below();
    const stored = await edited(page, admin, path, async () => {
      // No field has the focus: a keyboard would cover half of the page.
      await expect(button(page, t('editor.save'))).toBeFocused();
      expect(await below(), 'after Edit').toBe(before);
      const weight = main(page).getByRole('spinbutton', { name: t('up.nodes.weightN', { n: 1 }) });
      await weight.tap();
      await weight.fill('3');
      await expect(main(page).getByText(t('editor.unsaved'))).toBeVisible();
      expect(await below(), 'after a change').toBe(before);

      // The label stands for its field, as a <label> does.
      await main(page).getByRole('textbox', { name: t('up.nodes.new') }).tap();
      await page.keyboard.type('10.0.0.3');
      const port = main(page).getByLabel(t('up.nodes.portN', { n: 3 }), { exact: true });
      await port.locator('xpath=ancestor::td').tap({ position: { x: 4, y: 6 } });
      await expect(port).toBeFocused();
      // All of a field is the field's: the line under it, which a tap explains, begins where it ends.
      for (const name of ['up.nodes.portN', 'up.nodes.weightN', 'up.nodes.priorityN'] as const) {
        const field = main(page).getByLabel(t(name, { n: 1 }), { exact: true });
        const whole = await field.evaluate((el) => {
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          return [2, r.height / 2, r.height - 2].every((y) => [8, r.width / 2, r.width - 8].every((x) => document.elementFromPoint(r.left + x, r.top + y) === el));
        });
        expect(whole, name).toBe(true);
      }
      await page.keyboard.type('8080');
      await button(page, t('up.nodes.removeN', { n: 2 })).tap();
    });
    expect(stored.nodes).toEqual([
      { host: '10.0.0.1', port: 80, weight: 3 },
      { host: '10.0.0.3', port: 8080, weight: 1 },
    ]);
  });

  test('a plugin: picked from the list, which opens without a keyboard, and set in its form', async ({ page, admin }) => {
    const { id: route } = await storedRoute(admin, PREFIX);
    await openEditor(page, `routes/${route}?tab=plugins`);
    const stored = await edited(page, admin, `routes/${route}`, async () => {
      await button(page, t('pl.add')).first().tap();
      const picker = page.getByRole('dialog', { name: t('pl.picker.title') });
      const search = picker.getByRole('combobox', { name: t('pl.picker.search') });
      await expect(search).toBeVisible();
      await expect(search).not.toBeFocused();
      await search.tap();
      await page.keyboard.type('limit-count');
      await picker.getByRole('option', { name: 'limit-count', exact: true }).tap();
      await expect(picker).toBeHidden();
      const card = pluginCard(page, 'limit-count');
      for (const [field, value] of [['count', '20'], ['time_window', '60']] as const) {
        await card.getByRole('textbox', { name: new RegExp(`^${field}\\b`) }).tap();
        await page.keyboard.type(value);
      }
    });
    expect(stored.plugins).toMatchObject({ 'limit-count': { count: 20, time_window: 60 } });
  });

  test('a double tap on Add plugin opens the list, and adds nothing: its second tap lands on a plugin', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=plugins`);
    await tapEdit(page);
    await doubleTap(page, button(page, t('pl.add')).first());
    await expect(page.getByRole('dialog', { name: t('pl.picker.title') })).toBeVisible();
    await expect(main(page).getByText(t('editor.unsaved'))).toHaveCount(0);
  });

  test('a double tap on Remove takes one: a host, a condition, a label, a node, a plugin', async ({ page, admin }) => {
    const path = `routes/${id(uid())}`;
    const nodes = ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4'].map((host) => ({ host, port: 80, weight: 1 }));
    const vars = ['a', 'b', 'c', 'd'].map((name) => [`arg_${name}`, '==', '1']);
    await admin.put(path, {
      uri: `/${path}`,
      hosts: ['a.test', 'b.test', 'c.test', 'd.test'],
      vars,
      labels: { a: '1', b: '2', c: '3', d: '4' },
      upstream: { type: 'roundrobin', nodes },
      plugins: { cors: {}, gzip: {}, 'key-auth': {}, 'real-ip': { source: 'arg_ip' } },
    });
    await openEditor(page, `${path}?tab=general`);
    await tapEdit(page);
    const first = (name: RegExp) => main(page).getByRole('button', { name }).first();
    for (const [tab, what, name] of [
      ['rt.tab.general', 'labels', /^Remove entry/],
      ['rt.tab.matching', 'hosts', /^Remove a\.test$|^Remove b\.test$/],
      ['rt.tab.matching', 'vars', /^Remove condition/],
      ['rt.tab.upstream', 'nodes', /^Remove node/],
      ['pl.tab', 'plugins', /^Remove /],
    ] as const) {
      await openTab(page, t(tab));
      const all = main(page).getByRole('button', { name });
      const before = await all.count();
      await first(name).scrollIntoViewIfNeeded();
      await doubleTap(page, first(name));
      await expect(all, what).toHaveCount(before - 1);
    }
  });

  test('Remove of the last plugin, under one whose long form is open: the page stays, and the focus goes on', async ({ page, admin }) => {
    const path = `routes/${id(uid())}`;
    await admin.put(path, { uri: `/${path}`, upstream: echoUpstream(), plugins: { cors: {}, gzip: {}, 'real-ip': { source: 'arg_ip' } } });
    await openEditor(page, `${path}?tab=plugins`);
    await tapEdit(page);
    await pluginCard(page, 'cors').getByRole('button', { name: 'cors', exact: true }).tap();
    const remove = (name: string) => button(page, t('pl.card.remove', { name }));
    const last = remove('real-ip');
    await last.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const before = await page.evaluate(() => window.scrollY);
    expect(before, 'the form is longer than the screen').toBeGreaterThan(600);
    await last.tap();
    await expect(remove('gzip')).toBeFocused();
    await page.waitForTimeout(600);
    await remove('gzip').tap();
    await expect(remove('cors')).toBeFocused();
    await expect(pluginCard(page, 'cors').getByRole('button', { name: 'cors', exact: true })).toHaveAttribute('aria-expanded', 'true');
    // Its Remove is far up. The page has only as much less as went from its end.
    await expect(remove('cors')).not.toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 250);
  });

  test('the JSON', async ({ page, admin }) => {
    const { id: route, stored: before } = await storedRoute(admin, PREFIX);
    await openEditor(page, `routes/${route}?tab=json`);
    const stored = await edited(page, admin, `routes/${route}`, async () => {
      await ready(page);
      await setCode(page, jsonEditor(page, ROUTE), JSON.stringify({ ...before, desc: 'typed as JSON' }, null, 2));
    });
    expect(stored).toEqual({ ...before, desc: 'typed as JSON' });
  });

  test('a condition: another operator', async ({ page, admin }) => {
    const { id: route } = await storedRoute(admin, PREFIX, { vars: [['arg_age', '==', '17']] });
    await openEditor(page, `routes/${route}?tab=matching`);
    const stored = await edited(page, admin, `routes/${route}`, async () => {
      // What a condition's operator means is its label.
      await expect(main(page).locator(`[data-label="${t('rt.vars.operatorMeans', { meaning: t('rt.vars.op.==') })}"]`)).toBeVisible();
      await main(page).getByRole('combobox', { name: t('rt.vars.operatorN', { n: 1 }) }).tap();
      await page.getByRole('option', { name: /^> / }).tap();
    });
    expect(stored.vars).toEqual([['arg_age', '>', 17]]);
  });

  test('leaving with unsaved changes asks: Cancel keeps them, and after Discard the list is there', async ({ page }) => {
    await openEditor(page, `upstreams/${id('upstream')}`);
    await tapEdit(page);
    const description = main(page).getByRole('textbox', { name: t('up.general.desc') });
    await description.tap();
    await page.keyboard.type('Changed');
    const back = bar(page).getByRole('link', { name: t('editor.back', { plural: t('kind.upstreams.plural') }) });
    await back.tap();
    const question = page.getByRole('alertdialog', { name: t('editor.leave.title') });
    await expect(question).toBeVisible();
    await expectFitsBoth(page, 'the question before leaving');
    await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
    await expect(question).toHaveCount(0);
    await expect(description).toHaveValue(/Changed/);
    await back.tap();
    await question.getByRole('button', { name: t('editor.leave.confirm'), exact: true }).tap();
    await expect(main(page).getByRole('heading', { level: 1, name: t('kind.upstreams.plural') })).toBeVisible();
  });

  test('turning the phone, or a tablet, loses neither what is typed nor the place in it', async ({ page }) => {
    await openEditor(page, `upstreams/${id('upstream')}?tab=nodes`);
    await tapEdit(page);
    const host = main(page).getByRole('textbox', { name: t('up.nodes.hostN', { n: 2 }) });
    await host.fill('a');
    for (const [size, phone] of [
      [ON_ITS_SIDE, true],
      [{ width: 1024, height: 768 }, false],
      [PHONE.viewport, true],
    ] as const) {
      await page.setViewportSize(size);
      await expect(page.locator('html[data-layout="phone"]')).toHaveCount(phone ? 1 : 0);
      await expect(host).toBeFocused();
      await expectInSight(page, host);
      await page.keyboard.type('b');
    }
    await expect(host).toHaveValue('abbb');
  });

  test('the name and the actions stay as the page scrolls, in the place of the app’s own bar', async ({ page }) => {
    await page.setViewportSize(NARROWEST);
    await openEditor(page, `routes/${id('route')}?tab=matching`);
    await page.evaluate(() => window.scrollTo(0, 300));
    await expect.poll(() => bar(page).evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
    // All along its height: nothing of the app's bar is seen or pressed.
    expect(await bar(page).evaluate((el) => [4, 26, 48].every((y) => [20, 160, 300].every((x) => el.contains(document.elementFromPoint(x, y)))))).toBe(true);
    await tapEdit(page);
    await expect(button(page, t('editor.save'))).toBeInViewport();
    // With the keyboard up, iOS shows a lower part of the window; what it says of that is stood in for (ui/keyboard.ts).
    await page.evaluate(() => document.documentElement.style.setProperty('--seen-top', '180px'));
    expect(await bar(page).evaluate((el) => el.getBoundingClientRect().top)).toBe(180);
  });

  test('with a keyboard, what has the focus in the app’s own bar is seen, though the page is scrolled', async ({ page }) => {
    await openEditor(page, `routes/${id('route')}?tab=matching`);
    await page.evaluate(() => window.scrollTo(0, 300));
    await button(page, t('editor.edit')).focus();
    const seen = () =>
      page.evaluate(() => {
        const el = document.activeElement!;
        const r = el.getBoundingClientRect();
        return [el.closest('header')?.className, el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))];
      });
    await page.keyboard.press('Shift+Tab');
    expect(await seen(), 'the editor’s').toEqual([expect.stringContaining('ed-head'), true]);
    await page.keyboard.press('Shift+Tab');
    expect(await seen(), 'the app’s').toEqual([expect.stringContaining('shell-bar'), true]);
    await page.keyboard.press('Tab');
    expect(await seen(), 'the editor’s again').toEqual([expect.stringContaining('ed-head'), true]);
  });

  test('a tap opens what the desktop tells in a tooltip: what Locked means, and what a node’s share is', async ({ page }) => {
    await openEditor(page, `upstreams/${id('upstream')}?tab=nodes`);
    const tip = page.getByRole('tooltip');
    await main(page).getByText(t('editor.locked'), { exact: true }).tap();
    await expect(tip).toContainText(t('editor.lockedHintPhone'));
    await main(page).getByText(t('up.nodes.standby'), { exact: true }).first().tap();
    await expect(tip).toContainText(t('up.nodes.standbyTitle'));
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test('a route: every tab locked, then every tab in Edit, all parts open', async ({ page }) => {
      test.setTimeout(180_000);
      await openEditor(page, `routes/${id('route')}`);
      const labels = await tabLabels(page);
      for (const state of ['locked', 'in Edit']) {
        if (state === 'in Edit') await unlock(page);
        for (const label of labels) {
          await openParts(await openTab(page, label));
          await ready(page);
          await scan(page, `a route on a phone, ${label}, ${state}`);
        }
      }
    });

    test('an upstream’s health checks, a certificate, and a new route that is not complete', async ({ page }) => {
      await openEditor(page, `upstreams/${id('upstream')}?tab=health`);
      await unlock(page);
      await scan(page, 'health checks on a phone, in Edit');
      await openEditor(page, `ssls/${id('ssl')}`);
      await scan(page, 'a certificate on a phone, locked');
      await unlock(page);
      await scan(page, 'a certificate on a phone, in Edit');
      await openNew(page, 'routes/~new');
      await button(page, t('editor.create')).tap();
      await expect(toast(page, /./).first()).toBeVisible();
      await scan(page, 'a new route on a phone, after Create');
    });
  });
}
