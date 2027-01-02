// The app's frame on a phone, with real touch: the bar at the top, the menu, the questions and the lists
// that open over a page. What the pages themselves look like there is in the other phone specs.
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { scan, still } from './axe';
import { echoRoute, env, expect, goto, saveConnections, t, tabNamed, test, toast, uid, unlock } from './fixtures';
import { doubleTap, expectFits, NARROWEST, ON_ITS_SIDE, PHONE } from './phone';

test.use(PHONE);

const SIZES = [
  ['upright', PHONE.viewport],
  ['at its narrowest', NARROWEST],
  ['on its side', ON_ITS_SIDE],
] as const;

const bar = (page: Page) => page.getByRole('banner');
const menuButton = (page: Page) => bar(page).getByRole('button', { name: t('shell.menu'), exact: true });
const menu = (page: Page) => page.getByRole('dialog', { name: t('shell.menu'), exact: true });
const kind = (page: Page, name: string) => menu(page).getByRole('link', { name: new RegExp(`^${t(`kind.${name}.plural`)}( |$)`) });
const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** The frame with next to nothing in it: an address of this kind no page lives at. */
async function frame(page: Page, of: string): Promise<void> {
  const main = await goto(page, `${of}/no/such/page`);
  await expect(main.getByRole('heading', { level: 1, name: t('notFound.title') })).toBeVisible();
}

/** The same, longer than the screen and scrolled 200px down. */
async function scrolledFrame(page: Page, of: string): Promise<void> {
  await frame(page, of);
  await page.getByRole('main').evaluate((el) => (el.style.minHeight = '2000px'));
  await page.evaluate(() => window.scrollTo(0, 200));
  await expect.poll(() => scrolled(page)).toBe(200);
}

/** Nothing of a closed dialog is left on the page: it scrolls, takes touches, and is there for a screen reader. */
async function expectFree(page: Page, what: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => [getComputedStyle(document.body).pointerEvents, getComputedStyle(document.body).overflowY, document.getElementById('root')?.closest('[aria-hidden="true"]') === null]), { message: `${what}: the page is free` })
    .toEqual(['auto', 'visible', true]);
}

/** How high an on-screen keyboard is, of 844px. */
const KEYBOARD = 336;

/**
 * An on-screen keyboard as iOS has it: the page keeps its size under it, and only visualViewport tells how
 * much of it is still seen. A stand-in: no browser here has one. `keyboard(page, px)` raises it, 0 puts it away.
 */
async function standInKeyboard(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    class Seen extends EventTarget {
      covered = 0;
      readonly offsetTop = 0;
      readonly offsetLeft = 0;
      readonly scale = 1;
      get width() {
        return window.innerWidth;
      }
      get height() {
        return window.innerHeight - this.covered;
      }
    }
    Object.defineProperty(window, 'visualViewport', { value: new Seen() });
  });
}
async function keyboard(page: Page, px: number): Promise<void> {
  await page.evaluate((covered) => {
    Object.assign(window.visualViewport!, { covered });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, px);
}

const bottomOf = (el: Locator) => el.evaluate((e) => Math.round(e.getBoundingClientRect().bottom));

test.describe('the menu', () => {
  test('leads to a kind, from wherever the page was scrolled to', async ({ page }) => {
    await scrolledFrame(page, 'routes');
    await menuButton(page).tap();
    await expect(kind(page, 'routes')).toBeFocused();
    await kind(page, 'upstreams').tap();
    await expect(page.getByRole('main').getByRole('heading', { level: 1, name: t('kind.upstreams.plural') })).toBeVisible();
    await expect(menu(page)).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
    await expect.poll(() => scrolled(page), 'a new page starts at its top').toBe(0);
    await expectFree(page, 'after the menu');
  });

  test('a double tap on its button opens it, and no more: the logo that comes up there is not pressed', async ({ page }) => {
    await frame(page, 'upstreams');
    const at = page.url();
    await doubleTap(page, menuButton(page));
    await expect(menu(page)).toBeVisible();
    expect(page.url()).toBe(at);
  });

  test('an address typed by hand starts at its top as well, every time', async ({ page }) => {
    await scrolledFrame(page, 'routes');
    for (const of of ['upstreams', 'services', 'protos']) {
      await page.evaluate((hash) => void (window.location.hash = hash), `#/${of}/no/such/page`);
      await expect.poll(() => scrolled(page), of).toBe(0);
      await page.evaluate(() => window.scrollTo(0, 200));
      await expect.poll(() => scrolled(page)).toBe(200);
    }
  });

  test('a tap beside it only closes it: the page stays where it was, and what is under the finger is not pressed', async ({ page }) => {
    await scrolledFrame(page, 'routes');
    const search = (await bar(page).getByRole('button', { name: t('palette.open') }).boundingBox())!;
    await menuButton(page).tap();
    await expect(menu(page)).toBeVisible();
    // The page behind it keeps its place, and the bar too.
    expect(await scrolled(page)).toBe(200);
    expect(await page.locator('.shell-bar').evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
    await page.touchscreen.tap(search.x + search.width / 2, search.y + search.height / 2);
    await expect(menu(page)).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await scrolled(page)).toBe(200);
    await expectFree(page, 'after the menu');
  });

  test('a link out of an editor with unsaved changes asks first; Stay keeps them, Discard goes there, and the page is free after either', async ({ page, admin }) => {
    const id = `e2e-phone-${uid()}`;
    await admin.put(`routes/${id}`, echoRoute(id, `${id}.e2e.test`));
    try {
      const main = await goto(page, `routes/${id}`);
      await unlock(page);
      const description = main.getByRole('textbox', { name: t('rt.general.desc') });
      await description.fill('typed on a phone');

      await menuButton(page).tap();
      await kind(page, 'services').tap();
      const question = page.getByRole('alertdialog', { name: t('editor.leave.title') });
      await expect(question).toBeVisible();
      await expect(page.locator('.shell-drawer')).toHaveCount(0);
      await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
      await expect(question).toHaveCount(0);
      await expect(menuButton(page)).toBeFocused();
      await expectFree(page, 'after Stay');
      await description.tap();
      await page.keyboard.type('!');
      await expect(description).toHaveValue(/!/);

      await menuButton(page).tap();
      await kind(page, 'services').tap();
      await question.getByRole('button', { name: t('editor.leave.confirm'), exact: true }).tap();
      await expect(page.getByRole('main').getByRole('heading', { level: 1, name: t('kind.services.plural') })).toBeVisible();
      await expectFree(page, 'after Discard');
      await menuButton(page).tap();
      await expect(menu(page)).toBeVisible();
    } finally {
      await admin.del(`routes/${id}`);
    }
  });

  test('the theme changes in it, and the browser’s Back closes it', async ({ page }) => {
    await frame(page, 'routes');
    await frame(page, 'services');
    await menuButton(page).tap();
    await menu(page).getByRole('group', { name: t('theme.label') }).getByRole('button', { name: t('theme.dark'), exact: true }).tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(menu(page)).toBeVisible();
    await page.goBack();
    await expect(menu(page)).toHaveCount(0);
    await expect(bar(page).getByRole('link', { name: t('kind.routes.plural'), exact: true })).toBeVisible();
    await expectFree(page, 'after Back');
  });
});

test.describe('the frame fits', () => {
  test.beforeEach(async ({ context }) => {
    // The longest name of a kind beside a long name of a connection.
    await saveConnections(context, [{ id: 'long', name: 'production eu-west-1 gateway, blue', key: env.adminKey }]);
  });

  for (const [how, size] of SIZES) {
    test(how, async ({ page }) => {
      await page.setViewportSize(size);
      await frame(page, 'plugin_metadata');
      // The connection's whole name is in its menu.
      await expectFits(page, `the bar, ${how}`, { cutOff: /production eu-west-1/ });
      await menuButton(page).tap();
      await expect(menu(page)).toBeVisible();
      await still(page);
      await expectFits(page, `the menu, ${how}`, { cutOff: /production eu-west-1/ });
    });
  }
});

// How wide the names in the bar are goes by the system's font.
test('the bar fits at its narrowest in a wide font too', async ({ page }) => {
  await page.setViewportSize(NARROWEST);
  await frame(page, 'consumer_groups');
  for (const size of [112, 125, 140]) {
    // In some fonts the bold letters are wider than the others, the digits too.
    const face = (weight: string, adjust: number) =>
      `@font-face { font-family: wide${size}; font-weight: ${weight}; src: local('Liberation Sans'), local('Arial'), local('DejaVu Sans'); size-adjust: ${adjust}% }`;
    await page.addStyleTag({ content: `${face('100 500', size)} ${face('600 900', size + 10)} :root { --font-sans: wide${size}, system-ui }` });
    await page.evaluate((font) => Promise.all([document.fonts.load(`16px ${font}`), document.fonts.load(`600 16px ${font}`)]), `wide${size}`);
    for (const kind of ['consumer_groups', 'plugin_metadata', 'ssls'] as const) {
      await page.evaluate((to) => void (window.location.hash = to), `#/${kind}/no/such/page`);
      const where = bar(page).getByRole('link', { name: t(`kind.${kind}.plural`), exact: true });
      await expect(where).toBeVisible();
      const reach = await bar(page).evaluate((el) => Math.max(...[...el.querySelectorAll('*')].map((part) => part.getBoundingClientRect().right)));
      expect(Math.round(reach), `${kind}, ${size}%: to the end of the bar, and no further`).toBe(NARROWEST.width);
      expect(await bar(page).evaluate((el) => [...el.querySelectorAll('a, .shell-conn__name')].filter((part) => part.scrollWidth > part.clientWidth).map((part) => part.textContent)), `${kind}, ${size}%: cut off`).toEqual([]);
    }
  }
});

const searchButton = (page: Page) => bar(page).getByRole('button', { name: t('palette.open'), exact: true });
const search = (page: Page) => page.getByRole('dialog', { name: t('palette.title'), exact: true });
const searchBox = (page: Page) => search(page).getByRole('combobox', { name: t('palette.input') });

test.describe('the search', () => {
  for (const [how, size] of SIZES) {
    test(`takes the whole screen, ${how}: the box at its top, the results under it`, async ({ page }) => {
      await page.setViewportSize(size);
      await scrolledFrame(page, 'routes');
      const opener = (await searchButton(page).boundingBox())!;
      await searchButton(page).tap();
      await expect(searchBox(page)).toBeFocused();
      await still(page);
      expect(await search(page).boundingBox()).toEqual({ x: 0, y: 0, ...size });
      // The button that closes it is where the one was that opened it, to the pixel.
      const close = search(page).getByRole('button', { name: t('ui.close'), exact: true });
      const pixels = ({ x, y, width, height }: typeof opener) => [x, y, width, height].map(Math.round);
      expect(pixels((await close.boundingBox())!)).toEqual(pixels(opener));
      await expectFits(page, `the search, nothing typed, ${how}`);

      await searchBox(page).fill('apiaight.test');
      await expect(search(page).getByRole('option', { name: /^api-v1/ })).toBeVisible();
      await expectFits(page, `the search, results, ${how}`);
      await searchBox(page).fill('nothing that any object of this gateway has in it');
      await expect(search(page).getByText(t('palette.noResults', { query: 'nothing that any object of this gateway has in it' }), { exact: true }).first()).toBeVisible();
      await expectFits(page, `the search, nothing found, ${how}`);

      await close.tap();
      await expect(search(page)).toHaveCount(0);
      await expect(searchButton(page)).toBeFocused();
      expect(await scrolled(page), 'the page kept its place').toBe(200);
      await expectFree(page, 'after the search');
    });
  }

  test('a tap on a result opens it; the browser’s Back closes the search', async ({ page }) => {
    await frame(page, 'services');
    await searchButton(page).tap();
    await searchBox(page).fill('web-pool');
    await search(page).getByRole('option', { name: /^web-pool/ }).tap();
    await expect(page).toHaveURL(/#\/upstreams\/web-pool$/);
    await expect(search(page)).toHaveCount(0);
    await searchButton(page).tap();
    await expect(searchBox(page)).toBeFocused();
    await page.goBack();
    await expect(search(page)).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('heading', { level: 1, name: t('notFound.title') })).toBeVisible();
    await expectFree(page, 'after Back');
  });

  test('once its code is there, its box has focus while the tap is still handled: then iOS raises its keyboard', async ({ page }) => {
    // The code comes ahead, a moment after the page (Shell.tsx).
    const code = page.waitForResponse((r) => /CommandPalette.*\.js/.test(r.url()));
    await frame(page, 'routes');
    await code;
    await page.evaluate(() => window.addEventListener('click', () => document.documentElement.setAttribute('data-focus-at-tap', document.activeElement?.getAttribute('role') ?? '')));
    await expect(async () => {
      await searchButton(page).tap();
      await expect(searchBox(page)).toBeFocused();
      // At once, it would be the second tap of a double one (ui/doubleTap.ts).
      await page.waitForTimeout(600);
      await search(page).getByRole('button', { name: t('ui.close'), exact: true }).tap();
      await searchButton(page).tap();
      await expect(page.locator('html')).toHaveAttribute('data-focus-at-tap', 'combobox', { timeout: 500 });
    }).toPass();
  });

  test('its results reach down to the keyboard, and no further', async ({ page, context }) => {
    await standInKeyboard(context);
    await frame(page, 'routes');
    await searchButton(page).tap();
    await expect(searchBox(page)).toBeFocused();
    await still(page);
    await keyboard(page, KEYBOARD);
    const list = search(page).getByRole('listbox');
    expect(await bottomOf(list)).toBe(PHONE.viewport.height - KEYBOARD);
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await keyboard(page, 0);
    expect(await bottomOf(list)).toBe(PHONE.viewport.height);
  });
});

/** A list, once its objects are there. */
async function list(page: Page, kindName: string, known: string): Promise<Locator> {
  const main = await goto(page, kindName);
  await expect(main.getByRole('link', { name: known, exact: true })).toBeVisible();
  return main;
}

test.describe('what opens over a list', () => {
  const actionsFor = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name: t('table.actionsFor', { name }), exact: true });
  const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });

  for (const [how, size] of SIZES) {
    test(`a menu, a dialog and a question fit, ${how}`, async ({ page }) => {
      await page.setViewportSize(size);
      await list(page, 'upstreams', 'web-pool');
      await actionsFor(page, 'web-pool').tap();
      await expect(page.getByRole('menu')).toBeVisible();
      await expectFits(page, `a menu, ${how}`);

      await item(page, t('action.viewJson')).tap();
      const dialog = page.getByRole('dialog', { name: t('json.title', { kind: t('kind.upstreams.singular'), name: 'web-pool' }) });
      await expect(dialog.getByText('"roundrobin"')).toBeVisible();
      await still(page);
      await expectFits(page, `a dialog, ${how}`);
      const box = (await dialog.boundingBox())!;
      expect([box.x, box.width, box.y + box.height], 'the whole width, down to the bottom').toEqual([0, size.width, size.height]);
      await dialog.getByRole('button', { name: t('ui.close'), exact: true }).first().tap();
      await expect(dialog).toHaveCount(0);
      await expect(actionsFor(page, 'web-pool')).toBeFocused();
      await expectFree(page, 'after the dialog');

      await actionsFor(page, 'web-pool').tap();
      await item(page, t('action.delete')).tap();
      const question = page.getByRole('alertdialog');
      await expect(question.getByRole('button', { name: t('ui.cancel'), exact: true })).toBeFocused();
      await still(page);
      const buttons = await Promise.all([t('ui.cancel'), t('delete.confirm', { kind: t('kind.upstreams.singular') })].map((name) => question.getByRole('button', { name, exact: true }).boundingBox()));
      for (const b of buttons) expect(b!.y + b!.height, 'its buttons are on the screen').toBeLessThanOrEqual(size.height);
      await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
      await expect(question).toHaveCount(0);
      await expectFree(page, 'after the question');
    });
  }

  test('the tap that closes a menu presses nothing under it', async ({ page }) => {
    const link = (await list(page, 'upstreams', 'web-pool')).getByRole('link', { name: 'api-backend', exact: true });
    await actionsFor(page, 'web-pool').tap();
    await expect(page.getByRole('menu')).toBeVisible();
    const at = (await link.boundingBox())!;
    await page.touchscreen.tap(at.x + 5, at.y + at.height / 2);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(actionsFor(page, 'web-pool')).toBeFocused();
    await expect(page).toHaveURL(/#\/upstreams$/);
    // The next one counts.
    await link.tap();
    await expect(page).toHaveURL(/#\/upstreams\/api-backend$/);
  });
});

test.describe('with the keyboard up', () => {
  test.use({ allowConsole: /^500 PATCH .*\/apisix\/admin\/routes\/web-home$/ });

  test('a question stands above it', async ({ page, context }) => {
    await standInKeyboard(context);
    await page.goto('/#/connect');
    await page.getByRole('button', { name: t('connect.removeNamed', { name: 'e2e' }), exact: true }).tap();
    // Its title holds the address too: "Remove e2e (host:port)?".
    const question = page.getByRole('alertdialog', { name: /^Remove e2e \(/ });
    await expect(question).toBeVisible();
    await still(page);
    expect(await bottomOf(question)).toBe(PHONE.viewport.height);
    await keyboard(page, KEYBOARD);
    expect(await bottomOf(question)).toBe(PHONE.viewport.height - KEYBOARD);
  });

  test('a toast shows above it; over a dialog a toast is at the top, clear of its buttons', async ({ page, context }) => {
    await standInKeyboard(context);
    await page.route(/\/apisix\/admin\/routes\/web-home$/, (route) =>
      route.request().method() === 'PATCH' ? route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, json: { error_msg: 'etcd has no leader' } }) : route.continue(),
    );
    const main = await list(page, 'routes', 'web-home');
    await main.getByRole('switch', { name: t('table.status.toggle', { name: 'web-home' }) }).tap();
    const said = toast(page, /etcd has no leader/);
    await expect(said).toBeVisible();
    await still(page);
    await expectFits(page, 'a toast');
    expect(await bottomOf(said)).toBeLessThanOrEqual(PHONE.viewport.height);
    expect(await bottomOf(said)).toBeGreaterThan(PHONE.viewport.height - 20);
    await keyboard(page, KEYBOARD);
    expect(await bottomOf(said)).toBeLessThanOrEqual(PHONE.viewport.height - KEYBOARD);
    await keyboard(page, 0);

    await main.getByRole('button', { name: t('table.actionsFor', { name: 'web-home' }), exact: true }).tap();
    await page.getByRole('menuitem', { name: t('action.delete'), exact: true }).tap();
    const question = page.getByRole('alertdialog');
    await expect(question).toBeVisible();
    await still(page);
    expect(await bottomOf(said)).toBeLessThan(await question.evaluate((e) => e.getBoundingClientRect().top));
    await question.getByRole('button', { name: t('ui.cancel'), exact: true }).tap();
    await expect(question).toHaveCount(0);

    // One without buttons there has its search box at the top: the toast stays below, above the keyboard.
    await bar(page).getByRole('button', { name: t('palette.open') }).tap();
    await expect(page.getByRole('dialog', { name: t('palette.title') })).toBeVisible();
    await still(page);
    expect(await bottomOf(said)).toBeGreaterThan(PHONE.viewport.height - 20);
    await keyboard(page, KEYBOARD);
    expect(await bottomOf(said)).toBeLessThanOrEqual(PHONE.viewport.height - KEYBOARD);
  });
});

test.describe('the editor’s parts of the kit', () => {
  test('the tabs are one row: the chosen one is in view, more of it shows at the edges, and the page keeps its place', async ({ page }) => {
    await page.setViewportSize(NARROWEST);
    await goto(page, 'routes/web-home');
    const strip = page.getByRole('main').getByRole('tablist').first();
    const names = [t('rt.tab.general'), t('rt.tab.matching'), t('rt.tab.upstream'), t('pl.tab'), t('rt.tab.advanced'), t('editor.json.tab')];
    await expect(strip.getByRole('tab')).toHaveCount(names.length);
    const more = () => strip.evaluate((el) => [el.hasAttribute('data-before'), el.hasAttribute('data-more')]);
    await expect.poll(more, 'it goes on to the right').toEqual([false, true]);
    const heights = await strip.getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getBoundingClientRect()).map((r) => [Math.round(r.top), Math.round(r.height)]));
    expect(new Set(heights.map(([top]) => top)).size, 'one row').toBe(1);
    for (const [, height] of heights) expect(height).toBeGreaterThanOrEqual(44);

    await strip.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top - 120));
    const place = await scrolled(page);
    for (const name of names.slice(1)) {
      await tabNamed(page, name).tap();
      await expect(tabNamed(page, name)).toHaveAttribute('aria-selected', 'true');
      await expect.poll(() => tabNamed(page, name).evaluate((tab) => tab.getBoundingClientRect().left >= 0 && tab.getBoundingClientRect().right <= window.innerWidth), `${name} is in view`).toBe(true);
    }
    await expect.poll(more, 'its end is reached').toEqual([true, false]);
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
    // As far as the last tab's body lets it: a shorter page ends higher.
    expect(await scrolled(page)).toBeLessThanOrEqual(place);
    // Turned on its side all of them fit; upright again, the chosen one is still there to be seen.
    await page.setViewportSize(ON_ITS_SIDE);
    await expect.poll(more, 'all of it is seen').toEqual([false, false]);
    await page.setViewportSize(NARROWEST);
    await expect.poll(more, 'its end again').toEqual([true, false]);
    // An address that names a tab opens with that one in view.
    await goto(page, 'routes/api-v1?tab=advanced');
    await expect.poll(() => tabNamed(page, t('rt.tab.advanced')).evaluate((tab) => tab.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  });

  test('in a code editor the line one types in comes out from under the bar', async ({ page }) => {
    const main = await goto(page, 'routes/api-v1?tab=json');
    await unlock(page);
    const code = main.getByRole('textbox', { name: t('editor.json.label', { kind: t('kind.routes.singular') }) });
    await code.tap();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.insertText('\n'.repeat(80));
    // The caret at the 40th line, and that line scrolled up and away.
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowUp');
    const line = page.locator('.cm-activeLine, .cm-activeLineGutter').last();
    const top = () => line.evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await page.evaluate((by) => window.scrollBy(0, by), (await top()) + 100);
    await expect.poll(top).toBeLessThan(0);
    await page.keyboard.type('1');
    const under = await bar(page).evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
    await expect.poll(top, 'the line typed in is under the bar, not behind it').toBeGreaterThanOrEqual(under);
    expect(await top()).toBeLessThan(PHONE.viewport.height - 24);
  });

  test('a list one can search opens at the top of the screen, above the keyboard, and closes without a choice', async ({ page, context }) => {
    await standInKeyboard(context);
    const main = await goto(page, 'routes/~new?tab=upstream');
    const service = main.getByRole('combobox', { name: t('rt.up.service'), exact: true });
    await service.tap();
    const options = page.getByRole('listbox', { name: t('rt.up.service') });
    await expect(options).toBeFocused();
    const filter = page.getByRole('textbox', { name: t('ui.select.search') });
    expect((await filter.boundingBox())!.y).toBeLessThan(60);
    await filter.tap();
    await keyboard(page, KEYBOARD);
    expect(await bottomOf(options)).toBeLessThanOrEqual(PHONE.viewport.height - KEYBOARD);
    await filter.fill('web');
    await expect(page.getByRole('option')).toHaveCount(1);
    await page.getByRole('button', { name: t('ui.close'), exact: true }).tap();
    await expect(options).toHaveCount(0);
    await expect(service).toBeFocused();
    await service.tap();
    await page.getByRole('option', { name: /^web/ }).tap();
    await expect(service).toContainText('web');
  });
});

test.describe('the banners fit', () => {
  test.use({ allowConsole: /^(failed GET|40[13] PATCH) .*\/apisix\/admin\// });

  for (const [how, size] of SIZES) {
    test(`no answer from APISIX, ${how}`, async ({ page }) => {
      await page.setViewportSize(size);
      await frame(page, 'routes');
      await page.route(/\/apisix\/admin\//, (route) => route.abort());
      // The search asks for the lists the shell does not hold.
      await searchButton(page).tap();
      await searchBox(page).fill('web');
      const banner = page.locator('.shell-unreachable');
      await expect(banner).toContainText(t('unreachable.title'));
      await search(page).getByRole('button', { name: t('ui.close'), exact: true }).tap();
      await expectFits(page, `the banner, ${how}`);
      await page.unroute(/\/apisix\/admin\//);
      await banner.getByRole('button', { name: t('table.retry') }).tap();
      await expect(banner).toHaveCount(0);
    });
  }

  test.describe('a read-only key', () => {
    test.use({ connectAs: 'viewer' });
    for (const [how, size] of SIZES) {
      test(how, async ({ page, admin }) => {
        const id = `e2e-phone-${uid()}`;
        await admin.put(`routes/${id}`, echoRoute(id, `${id}.e2e.test`));
        try {
          await page.setViewportSize(size);
          const main = await list(page, 'routes', id);
          await main.getByRole('switch', { name: t('table.status.toggle', { name: id }) }).tap();
          await expect(page.getByRole('status').filter({ hasText: t('readOnly.banner') })).toBeVisible();
          await frame(page, 'routes');
          await expect(page.getByRole('status').filter({ hasText: t('readOnly.banner') })).toBeVisible();
          await still(page);
          await expectFits(page, `the read-only banner and what was refused, ${how}`);
        } finally {
          await admin.del(`routes/${id}`);
        }
      });
    }
  });
});

test.describe('the Connect page', () => {
  test.use({ connectAs: 'none', allowConsole: /^failed GET .*\/apisix\/admin\/routes/ });

  for (const [how, size] of SIZES) {
    test(`fits, ${how}: as it opens, with an address that does not answer, with saved connections`, async ({ page, context }) => {
      await page.setViewportSize(size);
      await page.goto('/#/connect');
      await expect(page.getByRole('heading', { level: 1, name: t('connect.title') })).toBeVisible();
      await expectFits(page, `Connect, ${how}`);
      await page.getByRole('textbox', { name: t('connect.url') }).fill('http://127.0.0.1:59180');
      await page.getByRole('button', { name: t('connect.submit'), exact: true }).tap();
      await expect(page.getByRole('alert')).toBeVisible();
      await expectFits(page, `Connect, no answer, ${how}`);

      await saveConnections(context, [
        { id: 'long', name: 'production eu-west-1 gateway, blue', key: env.adminKey },
        { id: 'other', name: 'staging', key: env.adminKey, baseUrl: 'https://apisix-admin.staging.eu-west-1.example.games:9180' },
      ]);
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await expect(page.getByRole('heading', { level: 2, name: t('connect.saved') })).toBeVisible();
      await expectFits(page, `Connect, saved connections, ${how}`);
    });
  }
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`read by a screen reader, ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test('the menu, the search, a menu, a dialog and a question', async ({ page }) => {
      await frame(page, 'routes');
      await scan(page, 'the frame');
      await menuButton(page).tap();
      await expect(menu(page)).toBeVisible();
      await scan(page, 'the menu');
      await page.keyboard.press('Escape');
      await searchButton(page).tap();
      await expect(searchBox(page)).toBeFocused();
      await scan(page, 'the search');
      await searchBox(page).fill('apiaight.test');
      await expect(search(page).getByRole('option', { name: /^api-v1/ })).toBeVisible();
      await scan(page, 'the search, results');
      await page.keyboard.press('Escape');

      const main = await list(page, 'upstreams', 'web-pool');
      const actions = main.getByRole('button', { name: t('table.actionsFor', { name: 'web-pool' }), exact: true });
      await actions.tap();
      await expect(page.getByRole('menu')).toBeVisible();
      await scan(page, 'a menu');
      await page.getByRole('menuitem', { name: t('action.viewJson'), exact: true }).tap();
      await expect(page.getByRole('dialog').getByText('"roundrobin"')).toBeVisible();
      await scan(page, 'a dialog');
      await page.keyboard.press('Escape');
      await actions.tap();
      await page.getByRole('menuitem', { name: t('action.delete'), exact: true }).tap();
      await expect(page.getByRole('alertdialog')).toBeVisible();
      await scan(page, 'a question');
    });

    test('Connect', async ({ page }) => {
      await page.goto('/#/connect');
      await expect(page.getByRole('heading', { level: 2, name: t('connect.saved') })).toBeVisible();
      await scan(page, 'Connect');
    });
  });
}
