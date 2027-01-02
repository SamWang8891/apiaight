// The lists on a phone, with real touch: cards in the table's place, the controls above and below them, and
// whole tasks done with a finger. The frame around them is in phone-shell.spec.ts.
import type { Locator, Page } from '@playwright/test';
import { Admin, KINDS, type Json } from './admin';
import { scan, still } from './axe';
import { afterFrames, ECHO, echoRoute, expect, expectNoCredentials, goto, settled, t, test, toast, uid, unlock } from './fixtures';
import { doubleTap, expectFits, NARROWEST, ON_ITS_SIDE, PHONE } from './phone';

test.use(PHONE);

const SIZES = [
  ['upright', PHONE.viewport],
  ['at its narrowest', NARROWEST],
  ['on its side', ON_ITS_SIDE],
] as const;

/** Another page in the same tab: the app is loaded again after it, as by a bookmark or a link of another site. */
const ELSEWHERE = '/favicon-32x32.png';

const PREFIX = 'e2e-phone-list-';
const LONG = `${PREFIX}checkout-orders-refunds-and-receipts-public-api`;
const CONSUMER = `${PREFIX.replaceAll('-', '_')}a_consumer_with_a_rather_long_name`;
/** Enough routes of its own for a second page of 25. */
const MANY = Array.from({ length: 30 }, (_, i) => `${PREFIX}many-${String(i).padStart(2, '0')}`);

/** One object of a kind with everything that makes a card long: names, hosts, paths, labels and plugins. */
const RICH: [string, Json][] = [
  [`upstreams/${PREFIX}pool`, { name: `${LONG}-backend`, type: 'chash', hash_on: 'header', key: 'x-a-rather-long-header-name-to-hash-on', nodes: Array.from({ length: 7 }, (_, i) => ({ host: `node-${i}.backend.eu-central-1.internal.example.com`, port: 8443, weight: 1 })) }],
  [
    `services/${PREFIX}svc`,
    { name: `${LONG}-service`, desc: 'Everything between the basket and the receipt, for every region', hosts: ['checkout.shop.example.com', 'a-very-long-subdomain-for-a-customer.eu-central-1.internal.example.com'], upstream_id: `${PREFIX}pool`, labels: { team: 'payments', region: 'eu-central-1' }, plugins: { cors: {}, gzip: {} } },
  ],
  [
    `routes/${PREFIX}rich`,
    {
      name: LONG,
      desc: 'Orders, refunds and receipts for the public checkout, with the partners’ callbacks and the nightly export',
      hosts: ['checkout.shop.example.com', 'pay.shop.example.com', 'a-very-long-subdomain-for-a-customer.eu-central-1.internal.example.com'],
      uris: ['/api/v1/orders', '/api/v1/orders/*', '/api/v1/receipts/*/download'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
      priority: 20,
      service_id: `${PREFIX}svc`,
      labels: { team: 'payments', region: 'eu-central-1', compliance: 'pci-dss', owner: 'checkout-platform-team-with-a-long-name' },
      remote_addrs: ['10.0.0.0/8', '2001:db8:85a3::/48'],
      timeout: { connect: 3, send: 30, read: 60 },
      plugins: { 'key-auth': {}, 'limit-count': { count: 100, time_window: 60, key_type: 'var', key: 'remote_addr' }, 'uri-blocker': { block_rules: ['x'] }, 'client-control': { max_body_size: 1 }, 'ip-restriction': { _meta: { disable: true }, whitelist: ['127.0.0.1'] } },
    },
  ],
  ['consumers', { username: CONSUMER, desc: 'Nightly exports', group_id: 'partners', plugins: { 'key-auth': { key: `${PREFIX}key` } } }],
  [`secrets/vault/${PREFIX}vault`, { uri: 'https://vault.production.eu-central-1.internal.example.com:8200', prefix: 'kv/apisix', token: 'e2e-not-a-token' }],
  ['plugin_metadata/http-logger', { log_format: { host: '$host', '@timestamp': '$time_iso8601', client_ip: '$remote_addr' } }],
];

test.beforeAll(async () => {
  const admin = new Admin();
  for (const [path, value] of RICH) await admin.put(path, value);
  for (const [i, id] of MANY.entries()) await admin.put(`routes/${id}`, echoRoute(id, `h${i % 4}.phone.e2e.test`));
});

test.afterAll(async () => {
  const admin = new Admin();
  await admin.removePrefixed(PREFIX);
  await admin.del('plugin_metadata/http-logger');
});

/** Opens a list, or an editor's tab that has one, and waits for its cards. */
async function openCards(page: Page, path: string): Promise<Locator> {
  // The list of consumers asks each for its credentials.
  expectNoCredentials(page, CONSUMER);
  const main = await goto(page, path);
  await expect(main.getByRole('listitem').first()).toBeVisible();
  await settled(page);
  return main;
}

/** An object's page is shown. */
async function expectObject(page: Page, name: string): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name })).toHaveCount(1);
  await expect(main.getByRole('button', { name: t('editor.edit'), exact: true })).toBeVisible();
}

const select = (main: Locator, name: string) => main.getByRole('checkbox', { name: t('table.selectRow', { name }), exact: true });
const card = (main: Locator, name: string) => main.getByRole('listitem').filter({ has: main.page().getByRole('checkbox', { name: t('table.selectRow', { name }), exact: true }) });
/** What the cards are headed by, from the top. */
const names = (main: Locator) => main.getByRole('listitem').evaluateAll((cards) => cards.map((el) => el.querySelector('a')?.textContent ?? ''));
/** A card's labels, from the top. */
const labels = (of: Locator) => of.locator('dt').allTextContents();
const button = (within: Locator, name: string | RegExp) => within.getByRole('button', { name, exact: true });
const searchBox = (main: Locator) => main.getByRole('searchbox');
const dock = (main: Locator, count: number) => main.getByRole('group', { name: t('table.selected', { count }), exact: true });
const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** A tap on the screen where an element is, on whatever takes it there: a card's link lies over its values. */
async function tapAt(page: Page, where: Locator): Promise<void> {
  await where.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await where.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Where a card shows beside what is open over the list. */
async function besideIt(page: Page): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(() => {
    const x = window.innerWidth * 0.75;
    for (let y = window.innerHeight - 8; y > 60; y -= 6) {
      const here = document.elementsFromPoint(x, y);
      if (!here.some((el) => el.closest('[data-radix-popper-content-wrapper]')) && here.some((el) => el.matches('li a'))) return { x, y };
    }
    return undefined;
  });
  expect(at, 'a card shows beside what is open').toBeDefined();
  return at!;
}

/** A finger that goes down in the middle of an element and moves up the screen. */
async function swipeUp(page: Page, from: Locator, by: number): Promise<void> {
  const box = (await from.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - (by * i) / 8 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test.describe('every list fits', () => {
  for (const [how, size] of SIZES) {
    test(how, async ({ page }) => {
      await page.setViewportSize(size);
      for (const kind of KINDS) {
        await openCards(page, kind);
        await expectFits(page, `${kind}, ${how}`);
      }
    });
  }

  // At 320 and 390px phone-editors.spec.ts measures them, with the other tabs.
  test('inside an object’s page too', async ({ page }) => {
    await page.setViewportSize(ON_ITS_SIDE);
    for (const path of ['consumers/alice?tab=credentials', 'services/web?tab=routes', 'consumer_groups/partners?tab=members', 'plugin_configs/common-headers?tab=used_by']) {
      await openCards(page, path);
      await expectFits(page, `${path}, on its side`);
    }
  });

  test('with every column shown, grouped, and nothing found', async ({ page }) => {
    await page.setViewportSize(NARROWEST);
    const main = await openCards(page, `routes?q=${LONG}`);
    await button(main, t('table.columns')).tap();
    const columns = page.getByRole('dialog', { name: t('table.columns.title') });
    const hidden = columns.getByRole('checkbox', { checked: false });
    for (let left = await hidden.count(); left > 0; left--) {
      await hidden.first().tap();
      await expect(hidden).toHaveCount(left - 1);
    }
    await expectFits(page, 'the Columns menu with every column');
    await page.keyboard.press('Escape');
    expect((await labels(card(main, LONG))).length).toBeGreaterThan(15);
    await expectFits(page, 'a rich route with every column');
    await main.getByRole('switch', { name: t('group.byHost') }).tap();
    await expect(main.getByRole('heading', { level: 2 }).first()).toBeVisible();
    await expectFits(page, 'a rich route under each of its hosts');
    await searchBox(main).fill('no-such-route');
    await expect(main.getByRole('heading', { name: t('table.empty.noMatch', { plural: t('kind.routes.plural') }) })).toBeVisible();
    await expectFits(page, 'nothing found');
  });
});

test.describe('a card', () => {
  test('opens its object wherever it is tapped; what is on it does its own', async ({ page, admin }) => {
    const id = `${PREFIX}one-${uid()}`;
    await admin.put(`routes/${id}`, { name: id, uri: ECHO.path, upstream_id: 'web-pool' });
    const main = await openCards(page, `routes?q=${id}`);
    const list = page.url();
    const it = card(main, id);

    await it.getByRole('switch', { name: t('table.status.toggle', { name: id }) }).tap();
    await expect.poll(async () => (await admin.raw(`routes/${id}`))?.status).toBe(0);
    await select(main, id).tap();
    await expect(dock(main, 1)).toBeVisible();
    await button(dock(main, 1), t('table.clearSelection')).tap();
    await expect(dock(main, 1)).toHaveCount(0);
    await button(it, t('cell.nodes', { count: 2 })).tap();
    await expect(page.getByText('10.0.0.12:8080').first()).toBeVisible();
    // The tap that closes it is that one's only, though a card is under it.
    await tapAt(page, it.locator('dt').first());
    await expect(page.getByText('10.0.0.12:8080')).toHaveCount(0);
    expect(page.url(), 'still on the list').toBe(list);

    await it.getByRole('link', { name: 'web-pool', exact: true }).tap();
    await expectObject(page, 'web-pool');
    await page.goBack();
    await tapAt(page, it.locator('dd').first());
    await expectObject(page, id);
  });

  test('a scroll that starts on any control of it only scrolls', async ({ page, admin }) => {
    const main = await openCards(page, 'routes');
    const list = page.url();
    const it = card(main, 'api-v1');
    const controls = [button(it, t('table.actionsFor', { name: 'api-v1' })), it.getByRole('switch'), select(main, 'api-v1'), it.getByRole('link').first(), button(it, t('cell.nodes', { count: 2 }))];
    for (const control of controls) {
      await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const before = await scrolled(page);
      await swipeUp(page, control, 200);
      await expect.poll(() => scrolled(page)).toBeGreaterThan(before + 100);
      await expect(page.locator('[data-radix-popper-content-wrapper]')).toHaveCount(0);
    }
    expect(page.url()).toBe(list);
    await expect(select(main, 'api-v1')).not.toBeChecked();
    expect((await admin.raw('routes/api-v1'))?.status ?? 1).toBe(1);
  });
});

test.describe('above the cards', () => {
  test('find one: by what is typed, by a field’s value, by a filter; the address keeps it', async ({ page }) => {
    const main = await openCards(page, 'routes');
    await searchBox(main).tap();
    await page.keyboard.type('grpc');
    await expect.poll(() => names(main)).toEqual(['grpc-greeter']);
    await page.keyboard.press('Enter');
    await expect(searchBox(main), 'the keyboard goes').not.toBeFocused();
    await expect(page).toHaveURL(/[?&]q=grpc/);
    await button(main, t('table.search.clear')).tap();
    await expect.poll(async () => (await names(main)).length).toBeGreaterThan(20);

    await button(main, t('table.suggest.help')).tap();
    await expect(page.getByRole('option').first()).toBeVisible();
    await still(page);
    await expectFits(page, 'the fields to search by');
    await page.getByRole('option', { name: /^host/ }).first().tap();
    await expect(searchBox(main)).toHaveValue(/^host=/);
    await page.getByRole('option', { name: /^billing\.apiaight\.test/ }).tap();
    await expect.poll(() => names(main)).toEqual(['billing-api']);
    await button(main, t('table.search.clear')).tap();

    await button(main, t('table.filter.label', { label: t('filter.host') })).tap();
    const filter = page.getByRole('dialog', { name: t('filter.host') });
    await still(page);
    await expectFits(page, 'a filter with long values');
    await filter.getByRole('checkbox', { name: 'wiki.example.org' }).tap();
    await expect.poll(() => names(main)).toEqual(['old-wiki']);
    await filter.press('Escape');
    await expect(button(main, t('table.filter.labelCount', { label: t('filter.host'), count: 1 }))).toBeFocused();
    await expect(main.getByText(/^1 of \d+$/)).toBeVisible();
    await page.reload();
    await expect.poll(() => names(main)).toEqual(['old-wiki']);
  });

  test('sort them, and choose what they show and in what order: kept after a reload', async ({ page }) => {
    const main = await openCards(page, 'routes?q=apiaight.test');
    const byName = { column: t('column.name'), direction: t('table.sort.ascending') };
    await button(main, t('table.sort')).tap();
    await still(page);
    await expectFits(page, 'the Sort menu');
    await page.getByRole('menuitemradio', { name: t('column.name'), exact: true }).tap();
    const ascending = await names(main);
    expect(ascending).toEqual([...ascending].sort((a, b) => new Intl.Collator('en', { numeric: true }).compare(a, b)));
    await button(main, t('table.sort.by', byName)).tap();
    await page.getByRole('menuitemradio', { name: new RegExp(`^${t('column.name')}`) }).tap();
    await expect.poll(() => names(main)).toEqual([...ascending].reverse());

    await button(main, t('table.columns')).tap();
    const columns = page.getByRole('dialog', { name: t('table.columns.title') });
    await still(page);
    await expectFits(page, 'the Columns menu');
    await columns.getByRole('checkbox', { name: t('column.updated'), exact: true }).tap();
    await columns.getByRole('checkbox', { name: t('column.id'), exact: true }).tap();
    const up = button(columns, t('table.columns.up', { column: t('column.plugins') }));
    await up.tap();
    await up.tap();
    await page.keyboard.press('Escape');
    const shown = [t('column.hosts'), t('column.uris'), t('column.plugins'), t('column.methods'), t('column.upstream'), t('column.id')];
    const first = main.getByRole('listitem').first();
    await expect.poll(() => labels(first)).toEqual(shown);
    await page.reload();
    await expect.poll(() => labels(first)).toEqual(shown);
    expect(await names(main)).toEqual([...ascending].reverse());

    await button(main, t('table.columns')).tap();
    await button(columns, t('table.columns.reset')).tap();
    await expect.poll(() => labels(first)).not.toContain(t('column.id'));
  });

  test('the tap that closes what is open over the cards opens none; the next one does', async ({ page }) => {
    const open: [string, (main: Locator) => Promise<void>][] = [
      ['Sort', (main) => button(main, t('table.sort')).tap()],
      ['Columns', (main) => button(main, t('table.columns')).tap()],
      ['a filter', (main) => button(main, t('table.filter.label', { label: t('table.status') })).tap()],
      ['the fields to search by', (main) => button(main, t('table.suggest.help')).tap()],
      ['a card’s menu', (main) => main.getByRole('button', { name: /^Actions for/ }).first().tap()],
    ];
    for (const [what, show] of open) {
      const main = await openCards(page, 'routes');
      const list = page.url();
      const over = page.locator('[data-radix-popper-content-wrapper]');
      await show(main);
      await expect(over, what).toHaveCount(1);
      await still(page);
      const at = await besideIt(page);
      await page.touchscreen.tap(at.x, at.y);
      await expect(over, `${what} closes`).toHaveCount(0);
      expect(page.url(), `after ${what}, still on the list`).toBe(list);
      await page.touchscreen.tap(at.x, at.y);
      await expect(page, `after ${what}, the next tap is the card’s`).toHaveURL(/#\/routes\/./);
    }
  });
});

test('select some, disable them, then delete them: the bar stays in reach, and says what is going on', async ({ page, admin }) => {
  const ids = [`${PREFIX}bulk-a-${uid()}`, `${PREFIX}bulk-b-${uid()}`];
  for (const id of ids) await admin.put(`routes/${id}`, echoRoute(id, 'bulk.phone.e2e.test'));
  const main = await openCards(page, `routes?q=${PREFIX}bulk`);
  await main.getByRole('checkbox', { name: t('table.selectAll', { count: 2 }) }).tap();
  const bar = dock(main, 2);
  const onScreen = await bar.evaluate((el) => window.innerHeight - el.getBoundingClientRect().bottom);
  expect(onScreen, 'the bar is at the bottom of the screen').toBe(0);
  await expectFits(page, 'two selected');

  await button(bar, t('action.disable')).tap();
  const done = toast(page, t('bulk.done', { action: t('action.disable'), done: 2 }));
  await expect(done).toBeVisible();
  for (const id of ids) expect((await admin.raw(`routes/${id}`))?.status).toBe(0);
  await still(page);
  const [over, under] = [(await done.boundingBox())!, (await bar.boundingBox())!];
  expect(over.y + over.height, 'the message is above the bar').toBeLessThanOrEqual(under.y);

  await button(bar, t('action.delete')).tap();
  const question = page.getByRole('alertdialog', { name: t('bulk.delete.title', { count: 2, plural: t('kind.routes.plural') }) });
  await expect(question).toBeVisible();
  await still(page);
  await expectFits(page, 'the question before two are deleted');
  await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
  await expect(button(bar, t('action.delete'))).toBeFocused();
  await button(bar, t('action.delete')).tap();
  // The question's Delete is where the bar's was: at once, it would be the second tap of a double one (ui/doubleTap.ts).
  await page.waitForTimeout(600);
  await question.getByRole('button', { name: t('bulk.delete.confirm', { count: 2 }) }).tap();
  await expect(main.getByRole('listitem')).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  for (const id of ids) expect(await admin.raw(`routes/${id}`)).toBeUndefined();
});

test('what Tab reaches is never behind the bar of what is selected', async ({ page }) => {
  // A window zoomed in, or a phone on its side with a keyboard.
  await page.setViewportSize({ width: 640, height: 400 });
  const main = await openCards(page, 'routes');
  await main.getByRole('checkbox', { name: /^Select / }).nth(1).tap();
  const top = async () => (await dock(main, 1).boundingBox())!.y;
  await main.getByRole('listitem').first().getByRole('link').first().focus();
  for (let i = 0; i < 24; i++) {
    const at = await page.evaluate(() => [document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent, document.activeElement!.getBoundingClientRect().bottom] as const);
    expect(at[1], `${at[0]}`).toBeLessThanOrEqual(await top());
    await page.keyboard.press('Tab');
  }
});

test('a double tap on Delete only asks: its second tap, which lands on the question’s own Delete, deletes nothing', async ({ page, admin }) => {
  const id = `${PREFIX}double-${uid()}`;
  await admin.put(`routes/${id}`, echoRoute(id, 'double.phone.e2e.test'));
  const main = await openCards(page, `routes?q=${id}`);
  await select(main, id).tap();
  const question = page.getByRole('alertdialog');
  const sent: string[] = [];
  page.on('request', (r) => r.method() === 'DELETE' && sent.push(r.url()));
  await doubleTap(page, button(dock(main, 1), t('action.delete')));
  await expect(question).toBeVisible();
  expect(sent).toEqual([]);
  await question.getByRole('button', { name: t('bulk.delete.confirm', { count: 1 }) }).tap();
  await expect(main.getByRole('listitem')).toHaveCount(0);
  expect(await admin.raw(`routes/${id}`)).toBeUndefined();
});

test('on its side, a double tap on what opens over its own button only opens it', async ({ page }) => {
  await page.setViewportSize(ON_ITS_SIDE);
  const kept = () => page.evaluate(() => [window.location.hash, localStorage.getItem('apiaight.table.routes'), document.querySelector<HTMLInputElement>('input[type="search"]')?.value]);
  for (const name of [t('table.sort'), t('table.columns'), t('table.filter.label', { label: t('table.status') }), t('table.suggest.help')]) {
    // At the top of the page, where there is too little room below, and with nothing open.
    await page.goto(ELSEWHERE);
    const main = await openCards(page, 'routes');
    const before = await kept();
    const at = (await button(main, name).boundingBox())!;
    await doubleTap(page, button(main, name));
    await expect(page.locator('[data-radix-popper-content-wrapper]'), name).toHaveCount(1);
    const covered = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-radix-popper-content-wrapper]') !== null, [at.x + at.width / 2, at.y + at.height / 2] as const);
    expect(covered, `${name}: what opened is where the button was`).toBe(true);
    expect(await kept(), name).toEqual(before);
  }
});

test('what a card’s menu opens fits, and the focus is back on the menu after it', async ({ page }) => {
  await page.setViewportSize(NARROWEST);
  const main = await openCards(page, 'upstreams');
  const more = button(main, t('table.actionsFor', { name: 'web-pool' }));
  await more.tap();
  await still(page);
  await expectFits(page, 'a card’s menu');
  await page.getByRole('menuitem', { name: t('action.viewJson') }).tap();
  const json = page.getByRole('dialog');
  await expect(json.getByRole('textbox')).toBeVisible();
  await still(page);
  await expectFits(page, 'an object’s JSON');
  await json.getByRole('button', { name: t('ui.close') }).last().tap();
  await expect(more).toBeFocused();
  await more.tap();
  await page.getByRole('menuitem', { name: t('action.delete') }).tap();
  const question = page.getByRole('alertdialog');
  // What still uses it, each a link to go and look.
  await expect(question.getByRole('link').first()).toBeVisible();
  await still(page);
  await expectFits(page, 'the question before one is deleted');
  await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
  await expect(more).toBeFocused();
});

const fifth = (main: Locator) => main.getByRole('listitem').nth(4).getByRole('link').first();
/** Where on the screen it is, not how far the page is scrolled: a line over the cards may come and go meanwhile. */
const placeOf = (link: Locator) => link.evaluate((el) => Math.round(el.getBoundingClientRect().top));

/** Scrolls the fifth card to the middle of the screen: its name, and where that is then. */
async function toFifth(main: Locator): Promise<{ name: string; at: number }> {
  await fifth(main).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  return { name: (await fifth(main).textContent()) ?? '', at: await placeOf(fifth(main)) };
}

/** The second page of 25, scrolled to one of its cards. */
async function onPageTwo(page: Page, main: Locator): Promise<{ name: string; at: number }> {
  await main.getByRole('combobox', { name: t('table.page.size') }).tap();
  await page.getByRole('option', { name: '25', exact: true }).tap();
  await button(main, t('table.page.next')).tap();
  await expect(main.getByText(t('table.page.of', { page: 2, count: 2 }))).toBeVisible();
  return toFifth(main);
}

/** The list is as it was left: what it is narrowed to, its page, the place on it. */
async function expectAsLeft(main: Locator, { name, at }: { name: string; at: number }): Promise<void> {
  await expect(main.getByText(t('table.page.of', { page: 2, count: 2 }))).toBeVisible();
  await expect(searchBox(main)).toHaveValue(PREFIX);
  await expect(fifth(main)).toHaveText(name);
  await expect.poll(async () => Math.abs((await placeOf(fifth(main))) - at), 'px from its place').toBeLessThanOrEqual(1);
}

test.describe('pages', () => {
  test('the next one starts at its top; Back from an object returns to the same card, after a reload too', async ({ page }) => {
    const main = await openCards(page, `routes?q=${PREFIX}`);
    const left = await onPageTwo(page, main);
    await button(main, t('table.page.prev')).tap();
    await expect(main.getByText(t('table.page.of', { page: 1, count: 2 }))).toBeVisible();
    const top = await main.getByRole('listitem').first().evaluate((el) => el.getBoundingClientRect().top);
    expect(top, 'the first card is in view').toBeGreaterThan(0);
    expect(top).toBeLessThan(200);
    await button(main, t('table.page.next')).tap();
    await expect(main.getByText(t('table.page.of', { page: 2, count: 2 }))).toBeVisible();
    expect(await toFifth(main)).toEqual(left);

    const open = async () => {
      // Within half a second of the last tap there, which brought the page or the object up, it would be the second of a double one (ui/doubleTap.ts).
      await page.waitForTimeout(600);
      await main.getByRole('link', { name: left.name, exact: true }).tap();
      await expectObject(page, left.name);
    };
    await open();
    await expect.poll(() => scrolled(page), 'an object starts at its top').toBe(0);
    await page.goBack();
    await expectAsLeft(main, left);
    await open();
    await page.reload();
    await expectObject(page, left.name);
    await page.goBack();
    await expectAsLeft(main, left);
  });

  for (const [how, ms] of [
    ['gone in no time', 200],
    ['long enough to be said', 1200],
  ] as const) {
    test(`a wait for the plugins, ${how}, leaves the cards at the place they were put back to`, async ({ page }) => {
      const main = await openCards(page, `routes?q=${PREFIX}`);
      const left = await onPageTwo(page, main);
      await fifth(main).tap();
      await expectObject(page, left.name);
      // Loaded again, the app has no plugin list, which a search by word reads.
      let letGo = () => {};
      const held = new Promise<void>((resolve) => (letGo = resolve));
      await page.route(
        (url) => url.pathname.startsWith('/apisix/admin/plugins'),
        async (route) => {
          await held;
          await route.continue();
        },
      );
      await page.reload();
      await expect(main.getByRole('heading', { level: 1, name: left.name })).toHaveCount(1);
      await page.goBack();
      await expect(fifth(main)).toHaveText(left.name);
      await page.waitForTimeout(ms);
      const line = main.getByText(t('table.search.plugins'));
      await expect(line).toHaveCount(ms > 500 ? 1 : 0);
      letGo();
      await page.unrouteAll({ behavior: 'wait' });
      await expect(line).toHaveCount(0);
      await expectAsLeft(main, left);
    });
  }

  test('the app opened anew in the tab starts at the top of the first page, in any list; Back into the visit before finds its own', async ({ page }) => {
    const main = await openCards(page, 'routes');
    const pageIs = (n: number) => expect(main.getByText(t('table.page.of', { page: n, count: '\u0000' }).split('\u0000')[0]!)).toBeVisible();
    const asLeft = async (when: string) => {
      await pageIs(2);
      await expect.poll(() => scrolled(page), when).toBe(300);
    };
    await main.getByRole('combobox', { name: t('table.page.size') }).tap();
    await page.getByRole('option', { name: '25', exact: true }).tap();
    await button(main, t('table.page.next')).tap();
    await pageIs(2);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.reload();
    await asLeft('loaded again');
    for (const path of ['routes', `routes?q=${PREFIX}`, 'upstreams']) {
      await page.goto(ELSEWHERE);
      await openCards(page, path);
      await afterFrames(page);
      expect(await scrolled(page), path).toBe(0);
      if (path.startsWith('routes')) await pageIs(1);
    }
    // Each visit is two entries: the page elsewhere, and the list.
    for (let i = 0; i < 6; i++) await page.goBack();
    await asLeft('back in the first visit');
  });

  test('a list that loads is as high as it will be only where there is a place to put back, and never in an object’s page', async ({ page }) => {
    const height = () => page.evaluate(() => document.documentElement.scrollHeight);
    const loading = page.getByRole('main').getByRole('status', { name: t('table.loading', { plural: t('kind.routes.plural') }) });
    // The routes take their time, until they are let go.
    let letGo = () => {};
    const slow = async () => {
      const held = new Promise<void>((resolve) => (letGo = resolve));
      await page.route((url) => url.pathname.endsWith('/apisix/admin/routes'), async (route) => {
        await held;
        await route.continue();
      });
    };
    const done = async () => {
      letGo();
      await expect(loading).toHaveCount(0);
      await page.unrouteAll({ behavior: 'wait' });
    };

    await slow();
    await goto(page, 'routes');
    await expect(loading).toBeAttached();
    await afterFrames(page);
    expect(await height(), 'opened').toBeLessThan(3000);
    await done();
    await page.evaluate(() => window.scrollTo(0, 2500));

    await slow();
    await page.reload();
    await expect(loading).toBeAttached();
    await expect.poll(() => scrolled(page), 'loaded again, at its place already').toBe(2500);
    await done();
    expect(await scrolled(page)).toBe(2500);

    await page.goto(ELSEWHERE);
    await slow();
    await goto(page, `services/${PREFIX}svc?tab=routes`);
    const after = page.getByRole('main').getByRole('heading', { name: t('kind.stream_routes.plural') });
    for (const how of ['opened', 'loaded again']) {
      await expect(loading).toBeAttached();
      await expect(after).toBeVisible();
      await afterFrames(page);
      expect(await height(), `in an object’s page, ${how}`).toBeLessThan(3000);
      if (how === 'opened') {
        await page.evaluate(() => window.scrollTo(0, 300));
        await done();
        await slow();
        await page.reload();
      }
    }
    await done();
  });

  test('on a desktop the app opened anew starts there too, and so does a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const inFrame = () => page.locator('.tbl-scroll').evaluate((el) => el.scrollTop);
    const open = async () => {
      const main = await goto(page, `routes?q=${PREFIX}`);
      await expect(main.getByRole('link').first()).toBeVisible();
      return main;
    };
    const main = await open();
    await main.getByRole('combobox', { name: t('table.page.size') }).click();
    await page.getByRole('option', { name: '25', exact: true }).click();
    for (const how of ['opened anew', 'loaded again']) {
      await button(main, t('table.page.next')).click();
      await expect(main.getByText(t('table.page.of', { page: 2, count: 2 }))).toBeVisible();
      await page.locator('.tbl-scroll').evaluate((el) => (el.scrollTop = 60));
      if (how === 'loaded again') await page.reload();
      else {
        await page.goto(ELSEWHERE);
        await open();
      }
      await expect(main.getByText(t('table.page.of', { page: 1, count: 2 })), how).toBeVisible();
      expect(await inFrame(), how).toBe(0);
    }
  });

  const WAYS_BACK = [
    ['the bar’s link', (page: Page) => page.getByRole('navigation', { name: t('shell.breadcrumb') }).getByRole('link', { name: t('kind.routes.plural'), exact: true })],
    ['the arrow', (page: Page) => page.getByRole('main').getByRole('link', { name: t('editor.back', { plural: t('kind.routes.plural') }), exact: true })],
  ] as const;
  for (const [which, linkOn] of WAYS_BACK) {
    test(`${which} on an object’s page leads back to the same card; unsaved changes are asked about first`, async ({ page }) => {
      const link = linkOn(page);
      // Opened by its address, an object has no list to go back to: the link leads to the whole of it.
      await goto(page, `routes/${MANY[0]}`);
      await expectObject(page, MANY[0]!);
      await link.tap();
      await expect(page).toHaveURL(/#\/routes$/);

      const main = await openCards(page, `routes?q=${PREFIX}`);
      const left = await onPageTwo(page, main);
      const entry = () => page.evaluate(() => window.navigation.currentEntry?.index);
      const list = await entry();
      await main.getByRole('link', { name: left.name, exact: true }).tap();
      await unlock(page);
      await main.getByRole('textbox', { name: t('rt.general.desc') }).fill('typed on a phone');
      await page.evaluate(() => window.scrollTo(0, 0));
      const [object, at] = [page.url(), await entry()];
      await link.tap();
      const question = page.getByRole('alertdialog', { name: t('editor.leave.title') });
      await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
      await expect(question).toHaveCount(0);
      expect([page.url(), await entry()], 'Cancel leaves the address and the history as they were').toEqual([object, at]);
      await expect(main.getByRole('textbox', { name: t('rt.general.desc') })).toHaveValue('typed on a phone');
      await link.tap();
      await question.getByRole('button', { name: t('editor.leave.confirm'), exact: true }).tap();
      await expectAsLeft(main, left);
      expect(await entry(), 'no second entry for the list').toBe(list);
    });
  }
});

test('turning it, and a wider window: what was typed, selected and focused stays', async ({ page }) => {
  const main = await openCards(page, 'routes');
  await searchBox(main).tap();
  await page.keyboard.type('apiaight');
  await select(main, 'api-v1').tap();
  await searchBox(main).tap();
  const fields = card(main, 'api-v1').locator('dl > *');
  const beside = async () => {
    const [a, b] = [(await fields.nth(0).boundingBox())!, (await fields.nth(1).boundingBox())!];
    return a.y === b.y;
  };
  expect(await beside(), 'one column of values').toBe(false);
  await page.setViewportSize(ON_ITS_SIDE);
  await expect.poll(beside, 'two or more on its side').toBe(true);
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(main.getByRole('table')).toBeVisible();
  await expect(searchBox(main)).toBeFocused();
  await expect(searchBox(main)).toHaveValue('apiaight');
  await expect(select(main, 'api-v1')).toBeChecked();
  await page.setViewportSize(PHONE.viewport);
  await expect(main.getByRole('table')).toHaveCount(0);
  await expect(searchBox(main)).toHaveValue('apiaight');
  await expect(dock(main, 1)).toBeVisible();
});

// Upright it has the phone's layout, on its side the desktop's.
const SMALL_TABLET = { width: 744, height: 1133 } as const;
const TABLET_ON_ITS_SIDE = { width: 1133, height: 744 } as const;

test.describe('a small tablet, turned', () => {
  test.beforeEach(({ page }) => page.setViewportSize(SMALL_TABLET));
  const turned = async (page: Page, main: Locator, upright: boolean, lists = 1) => {
    await page.setViewportSize(upright ? SMALL_TABLET : TABLET_ON_ITS_SIDE);
    await expect(main.getByRole('table')).toHaveCount(upright ? 0 : lists);
    await afterFrames(page);
  };

  test('the focus stays on its row’s checkbox, and Space takes that row only', async ({ page }) => {
    const main = await openCards(page, 'routes');
    await select(main, 'api-v2').focus();
    for (const upright of [false, true]) {
      await turned(page, main, upright);
      await expect(select(main, 'api-v2')).toBeFocused();
      await page.keyboard.press('Space');
      // Taken on its side, and given back upright. "Select all" is half ticked meanwhile, which is not ticked.
      await expect(main.getByRole('checkbox', { checked: true })).toHaveCount(upright ? 0 : 1);
      await expect(select(main, 'api-v2')).toBeChecked({ checked: !upright });
    }
  });

  test.describe('in a long list', () => {
    const LONG_LIST = 'e2e-phone-turn-';
    const ROUTES = Array.from({ length: 20 }, (_, i) => `${LONG_LIST}${String(i).padStart(2, '0')}`);
    const OWNER = `${LONG_LIST}owner`.replace(/-/g, '_');
    test.beforeAll(async () => {
      const admin = new Admin();
      await admin.put(`services/${LONG_LIST}svc`, { name: `${LONG_LIST}svc` });
      for (const id of ROUTES) await admin.put(`routes/${id}`, { ...echoRoute(id, 'turn.phone.e2e.test'), service_id: `${LONG_LIST}svc` });
      await admin.put('consumers', { username: OWNER });
      for (const id of ROUTES) await admin.put(`consumers/${OWNER}/credentials/${id}`, { plugins: { 'key-auth': { key: id } } });
    });
    test.afterAll(() => new Admin().removePrefixed(LONG_LIST));

    /** The row right under the table's head, or whatever bar is over the rows. */
    const first = (main: Locator) =>
      main.evaluate(() => {
        const covered = [...document.querySelectorAll('header, thead th')].map((top) => top.getBoundingClientRect().bottom);
        return document.elementFromPoint(window.innerWidth / 2, Math.max(...covered) + 24)?.closest('tr, li')?.querySelector('a')?.textContent;
      });
    const scrollTo = async (main: Locator, name: string) => {
      await main.getByRole('link', { name, exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await afterFrames(main.page());
      return first(main);
    };

    for (const [what, path] of [
      ['a list', `routes?q=${LONG_LIST}`],
      ['a list in an object’s page', `services/${LONG_LIST}svc?tab=routes`],
    ] as const) {
      test(`${what} stays at the row that came first, there and back`, async ({ page }) => {
        const main = await openCards(page, path);
        expect(await scrollTo(main, ROUTES[6]!)).toBe(ROUTES[6]);
        for (const upright of [false, true, false]) {
          await turned(page, main, upright);
          await expect.poll(() => first(main), upright ? 'upright' : 'on its side').toBe(ROUTES[6]);
        }
        // In an object's page its head stays over the rows, and one or two after this one come first.
        const now = await scrollTo(main, ROUTES[3]!);
        expect(ROUTES.slice(3, 7)).toContain(now);
        for (const upright of [true, false]) {
          await turned(page, main, upright);
          await expect.poll(() => first(main), `scrolled on its side, then ${upright ? 'upright' : 'back'}`).toBe(now);
        }
      });
    }

    for (const [what, path] of [
      ['a service’s routes', `services/${LONG_LIST}svc?tab=routes`],
      ['a consumer’s credentials', `consumers/${OWNER}?tab=credentials`],
    ] as const) {
      test(`${what}: a row scrolled to after one turn, in the table’s own frame, is kept at the next ones`, async ({ page }) => {
        const main = await openCards(page, path);
        for (const from of [0, 60]) {
          await page.evaluate((y) => window.scrollTo(0, y), from);
          await afterFrames(page);
          await turned(page, main, false);
          // By the wheel, and not further than the table goes: the page around it stays.
          const frame = main.locator('.tbl-scroll').first();
          const at = (await frame.boundingBox())!;
          const around = await main.evaluate((el) => el.scrollTop);
          await page.mouse.move(at.x + at.width / 2, at.y + 100);
          await page.mouse.wheel(0, 300);
          await expect.poll(() => frame.evaluate((el) => el.scrollTop)).toBeGreaterThan(150);
          expect(await main.evaluate((el) => el.scrollTop)).toBe(around);
          await afterFrames(page);
          const now = await first(main);
          expect(ROUTES.slice(3)).toContain(now);
          for (const upright of [true, false, true]) {
            await turned(page, main, upright);
            await expect.poll(() => first(main), `from ${from}, ${upright ? 'upright' : 'on its side'}`).toBe(now);
          }
        }
      });
    }

    test('one at its beginning stays there, with the title in view', async ({ page }) => {
      const main = await openCards(page, `routes?q=${LONG_LIST}`);
      for (const upright of [false, true, false]) {
        await turned(page, main, upright);
        await expect(main.getByRole('heading', { level: 1 })).toBeInViewport();
        await expect(main.getByRole('link', { name: ROUTES[0]!, exact: true })).toBeInViewport();
      }
    });

    test('with other row heights, the row that comes first then is the one kept', async ({ page }) => {
      const main = await openCards(page, `routes?q=${LONG_LIST}`);
      await scrollTo(main, ROUTES[6]!);
      await turned(page, main, false);
      await button(main, t('table.density.compact')).click();
      await afterFrames(page);
      const now = await first(main);
      expect(now).not.toBe(ROUTES[6]);
      await turned(page, main, true);
      await expect.poll(() => first(main)).toBe(now);
    });
  });

  test.describe('a service’s page, with its routes and then its stream routes', () => {
    const TWO = 'e2e-phone-two-';
    const names = (kind: string, length: number) => Array.from({ length }, (_, i) => `${TWO}${kind}${String(i).padStart(2, '0')}`);
    const [ROUTES, STREAMS] = [names('r', 8), names('s', 30)];
    const PAGE = `services/${TWO}svc?tab=routes`;
    test.beforeAll(async () => {
      const admin = new Admin();
      for (const id of [`${TWO}svc`, `${TWO}none`]) await admin.put(`services/${id}`, { name: id });
      for (const id of ROUTES) await admin.put(`routes/${id}`, { ...echoRoute(id, 'two.phone.e2e.test'), service_id: `${TWO}svc` });
      for (const [i, id] of STREAMS.entries()) await admin.put(`stream_routes/${id}`, { name: id, remote_addr: `192.0.2.${i + 1}`, service_id: i < 20 ? `${TWO}svc` : `${TWO}none` });
    });
    test.afterAll(() => new Admin().removePrefixed(TWO));

    /** The rows in view, those at least half so: under the editor's bar, and in a table under its head. */
    const inView = (main: Locator) =>
      main.evaluate((el) => {
        const bar = el.querySelector('header')!.getBoundingClientRect().bottom;
        return [...el.querySelectorAll('.tbl-scroll')].flatMap((list) => {
          const top = Math.max(bar, list.querySelector('thead th')?.getBoundingClientRect().bottom ?? 0);
          const bottom = Math.min(window.innerHeight, list.getBoundingClientRect().bottom);
          const shown = [...list.querySelectorAll('[data-row]')].filter((row) => {
            const r = row.getBoundingClientRect();
            return r.top + r.height / 2 > top && r.top + r.height / 2 < bottom;
          });
          return shown.map((row) => row.querySelector('a')!.textContent);
        });
      });
    const underBar = (what: Locator) => what.evaluate((el) => el.getBoundingClientRect().top - el.closest('main')!.querySelector('header')!.getBoundingClientRect().bottom);
    /** Scrolls the page so that it is `to` px under the editor's bar; twice, as at the page's beginning the bar is further down. */
    const scrollTo = async (what: Locator, to: number) => {
      for (let i = 0; i < 2; i++) {
        const by = (await underBar(what)) - to;
        await what.evaluate((el, top) => (document.documentElement.dataset.layout === 'phone' ? window : el.closest('main')!).scrollBy(0, top), by);
        await afterFrames(what.page());
      }
      expect(Math.abs((await underBar(what)) - to)).toBeLessThan(2);
    };
    const frameOf = (main: Locator, n: number) => main.locator('.tbl-scroll').nth(n);
    const open = async (page: Page, path: string, upright: boolean) => {
      const main = await openCards(page, path);
      if (!upright) await turned(page, main, false, 2);
      return main;
    };

    for (const upright of [true, false]) {
      const begun = upright ? 'upright' : 'on its side';

      test(`stays at a row of the first list, with rows of the second in view, begun ${begun}`, async ({ page }) => {
        const main = await open(page, PAGE, upright);
        await scrollTo(main.locator('[data-row]').nth(5), 8);
        const before = await inView(main);
        expect(before[0]).toBe(ROUTES[5]);
        expect(before).toContain(STREAMS[0]);
        for (const way of [!upright, upright, !upright, upright]) {
          await turned(page, main, way, 2);
          expect((await inView(main))[0], way ? 'upright' : 'on its side').toBe(ROUTES[5]);
        }
      });

      test(`stays at a row of the second list, begun ${begun}`, async ({ page }) => {
        const main = await open(page, PAGE, upright);
        if (upright) await scrollTo(main.locator('[data-row]').nth(ROUTES.length + 6), 8);
        else {
          await main.evaluate((el) => (el.scrollTop = el.scrollHeight));
          await frameOf(main, 1).evaluate((el) => (el.scrollTop = 6 * el.querySelector('[data-row]')!.getBoundingClientRect().height));
          await afterFrames(page);
        }
        expect((await inView(main))[0]).toBe(STREAMS[6]);
        for (const way of [!upright, upright, !upright, upright]) {
          await turned(page, main, way, 2);
          expect((await inView(main))[0], way ? 'upright' : 'on its side').toBe(STREAMS[6]);
        }
      });

      test(`stays at what is between the two lists, and each table where it was, begun ${begun}`, async ({ page }) => {
        const main = await open(page, PAGE, upright);
        const heading = main.getByRole('heading', { name: t('kind.stream_routes.plural') });
        if (!upright) await frameOf(main, 1).evaluate((el) => (el.scrollTop = 200));
        await scrollTo(heading, 10);
        for (const way of [!upright, upright, !upright, upright]) {
          await turned(page, main, way, 2);
          expect(Math.abs((await underBar(heading)) - 10), way ? 'upright' : 'on its side').toBeLessThan(2);
          // The row that was cut off is whole again.
          if (!upright && !way) expect(Math.abs((await frameOf(main, 1).evaluate((el) => el.scrollTop)) - 200)).toBeLessThan(42);
        }
      });
    }

    test('stays at the last row of the first list, cut off by more than half', async ({ page }) => {
      const main = await open(page, PAGE, true);
      const last = main.locator('[data-row]').nth(ROUTES.length - 1);
      const height = await last.evaluate((el) => el.getBoundingClientRect().height);
      await scrollTo(last, 20 - height);
      expect((await inView(main))[0]).toBe(STREAMS[0]);
      await turned(page, main, false, 2);
      expect(await inView(main)).toContain(ROUTES.at(-1));
      await turned(page, main, true, 2);
      expect(await inView(main)).toContain(ROUTES.at(-1));
    });

    test('stays at a first list that is empty', async ({ page }) => {
      const main = await open(page, `services/${TWO}none?tab=routes`, true);
      const none = frameOf(main, 0);
      await scrollTo(none, -10);
      expect((await inView(main))[0]).toBe(STREAMS[20]);
      for (const way of [false, true]) {
        await turned(page, main, way, 1);
        expect(Math.abs(await underBar(none)), way ? 'upright' : 'on its side').toBeLessThan(way ? 20 : 400);
        await expect(none).toBeInViewport();
      }
    });
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`accessibility, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test('the cards, grouped and selected, and all that opens over them', async ({ page }) => {
      for (const kind of ['upstreams', 'ssls', 'consumers', 'plugin_metadata']) {
        await openCards(page, kind);
        await scan(page, kind);
      }
      const main = await openCards(page, 'routes?q=api');
      await scan(page, 'the routes');
      for (const [what, name] of [
        ['the Sort menu', t('table.sort')],
        ['the Columns menu', t('table.columns')],
        ['a filter', t('table.filter.label', { label: t('filter.host') })],
        ['a card’s menu', t('table.actionsFor', { name: 'api-v1' })],
      ] as const) {
        await button(main, name).tap();
        await expect(page.locator('[data-radix-popper-content-wrapper]')).toHaveCount(1);
        await scan(page, what);
        await page.keyboard.press('Escape');
      }
      await main.getByRole('switch', { name: t('group.byHost') }).tap();
      await expect(main.getByRole('heading', { level: 2 }).first()).toBeVisible();
      await select(main, 'api-v1').first().tap();
      await scan(page, 'the routes by host, one selected');
    });
  });
}
