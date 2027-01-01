// The app's frame on a phone, with real touch: the bar at the top, the menu, the questions and the lists
// that open over a page. What the pages themselves look like there is in the other phone specs.
import type { Page } from '@playwright/test';
import { echoRoute, env, expect, goto, saveConnections, t, test, uid, unlock } from './fixtures';
import { expectFits, NARROWEST, ON_ITS_SIDE, PHONE } from './phone';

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

/** Waits for what is sliding in. */
async function still(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

/** Nothing of a closed dialog is left on the page: it scrolls, takes touches, and is there for a screen reader. */
async function expectFree(page: Page, what: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => [getComputedStyle(document.body).pointerEvents, getComputedStyle(document.body).overflowY, document.getElementById('root')?.closest('[aria-hidden="true"]') === null]), { message: `${what}: the page is free` })
    .toEqual(['auto', 'visible', true]);
}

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
