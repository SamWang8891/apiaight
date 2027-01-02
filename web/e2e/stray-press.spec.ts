// A list moves as soon as a switch in it is pressed: with a filter on the status its row leaves, and sorted by
// the last update it goes to the top. What is pressed again in the same place, as by a double click, is another
// object then. Every write here is counted.
import type { Locator, Page } from '@playwright/test';
import { afterFrames, echoRoute, expect, goto, recordWrites, settled, t, test, uid, type SentWrite } from './fixtures';
import { Admin } from './admin';
import { PHONE } from './phone';

const PREFIX = 'e2e-stray-';
const NAMES = ['a', 'b', 'c', 'd'];

/** Four enabled routes in a list of their own, in this order; the last one was written last. */
async function made(admin: Admin): Promise<{ of: string; ids: string[] }> {
  const of = `${PREFIX}${uid()}`;
  const ids = NAMES.map((name) => `${of}-${name}`);
  for (const id of ids) await admin.put(`routes/${id}`, { ...echoRoute(id, 'stray.e2e.test'), status: 1 });
  return { of, ids };
}

const switchOf = (main: Locator, id: string) => main.getByRole('switch', { name: t('table.status.toggle', { name: id }), exact: true });
const patched = (writes: SentWrite[]) => writes.map(({ method, path, body }) => `${method} ${path} ${JSON.stringify(body)}`);
const off = (id: string) => `PATCH routes/${id} {"status":0}`;

async function open(page: Page, path: string, first: string): Promise<Locator> {
  const main = await goto(page, path);
  await expect(switchOf(main, first)).toBeVisible();
  await settled(page);
  return main;
}

async function centre(what: Locator): Promise<[number, number]> {
  await what.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await afterFrames(what.page());
  const box = (await what.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** The row at a place of the screen: the object it links to. */
const rowAt = (page: Page, [x, y]: [number, number]) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-row]')?.querySelector('a')?.textContent, [x, y] as const);

test.afterAll(() => new Admin().removePrefixed(PREFIX));

const sorted = (by: string) => JSON.stringify({ sort: [{ id: by, desc: true }] });

for (const [layout, use] of [
  ['the table, by a mouse', { viewport: { width: 1280, height: 800 } }],
  ['the cards, by a finger', PHONE],
] as const) {
  test.describe(layout, () => {
    test.use(use);
    const finger = use === PHONE;
    /** `count`: how often the system says the mouse was clicked there. */
    const press = (page: Page, [x, y]: [number, number], count = 1) => (finger ? page.touchscreen.tap(x, y) : page.mouse.click(x, y, { clickCount: count }));

    for (const [how, query, prefs, group] of [
      ['a filter takes the row away', '&f.status=enabled', undefined, undefined],
      ['a filter takes it away from its group', '&f.status=enabled', undefined, 'host'],
      ['the order moves it', '', sorted('updated'), undefined],
    ] as const) {
      test(`pressed twice or three times, one switch changes its object only, though ${how}`, async ({ page, admin }) => {
        await page.addInitScript(
          ([prefs, group]) => {
            if (prefs) localStorage.setItem('apiaight.table.routes', prefs);
            if (group) localStorage.setItem('apiaight.table.routes.group', group);
          },
          [prefs, group] as const,
        );
        const writes = recordWrites(page);
        // A machine that is too slow for a double click (half a second) tries again.
        await expect(async () => {
          writes.length = 0;
          // The list as it is by then, not the one of the attempt before.
          await page.goto('/favicon-32x32.png');
          const { of, ids } = await made(admin);
          // Sorted by the last update the last one is at the top.
          const pressed = prefs ? ids[1]! : ids[0]!;
          const main = await open(page, `routes?q=${of}${query}`, pressed);
          const at = await centre(switchOf(main, pressed));
          // APISIX keeps the time of an update in whole seconds.
          if (prefs) await page.waitForTimeout(1100);
          const began = Date.now();
          await press(page, at);
          await expect.poll(() => rowAt(page, at), { intervals: [10], timeout: 400 }).not.toBe(pressed);
          await press(page, at, 2);
          const took = Date.now() - began;
          await page.waitForTimeout(100);
          await press(page, at, 3);
          expect(took).toBeLessThan(450);
          await page.waitForTimeout(700);
          expect.soft(patched(writes)).toEqual([off(pressed)]);
          expect.soft(page.url()).toContain('#/routes?');
          // Half a second on, a press there is for what is there.
          const next = (await rowAt(page, at))!;
          await press(page, at);
          await expect.poll(() => patched(writes)).toEqual([off(pressed), off(next)]);
        }).toPass({ timeout: 40_000 });
      });
    }

    test('several switched one after the other, quickly and each in its place, all count; so does one pressed twice that stays', async ({ page, admin }) => {
      const { of, ids } = await made(admin);
      const writes = recordWrites(page);
      const main = await open(page, `routes?q=${of}`, ids[0]!);
      // All in view, so that nothing scrolls in between.
      const places: [number, number][] = [];
      await centre(switchOf(main, ids[1]!));
      for (const id of ids.slice(0, 3)) {
        const box = (await switchOf(main, id).boundingBox())!;
        places.push([box.x + box.width / 2, box.y + box.height / 2]);
      }
      for (const at of places) await press(page, at);
      await expect.poll(() => patched(writes).sort()).toEqual(ids.slice(0, 3).map(off));
      for (const id of ids.slice(0, 3)) await expect(switchOf(main, id)).not.toHaveAttribute('aria-busy');

      writes.length = 0;
      await page.waitForTimeout(600);
      await press(page, places[0]!);
      await expect(switchOf(main, ids[0]!)).toBeChecked();
      await expect(switchOf(main, ids[0]!)).not.toHaveAttribute('aria-busy');
      await press(page, places[0]!, 2);
      await expect.poll(() => patched(writes)).toEqual([`PATCH routes/${ids[0]} {"status":1}`, off(ids[0]!)]);
    });
  });
}

test('Space twice on a switch whose row leaves reaches no other row: nothing else is written, or selected', async ({ page, admin }) => {
  const { of, ids } = await made(admin);
  const writes = recordWrites(page);
  const main = await open(page, `routes?q=${of}&f.status=enabled`, ids[0]!);
  await switchOf(main, ids[0]!).focus();
  await page.keyboard.press('Space');
  await expect(switchOf(main, ids[0]!)).toHaveCount(0);
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  expect(patched(writes)).toEqual([off(ids[0]!)]);
  await expect(main.getByRole('checkbox', { checked: true })).toHaveCount(0);
  // It is where one goes on from, and there a later Space is meant.
  const all = main.getByRole('checkbox', { name: t('table.selectAll', { count: 3 }), exact: true });
  await expect(all).toBeFocused();
  await page.keyboard.press('Space');
  await expect(all).toBeChecked();
});

// A card is one big link, and lies under most of what covers it.
test.describe('over the cards', () => {
  test.use(PHONE);

  for (const [what, show, closing] of [
    [
      'Cancel',
      async (main: Locator) => {
        await main.getByRole('button', { name: /^Actions for/ }).first().tap();
        await main.page().getByRole('menuitem', { name: t('action.delete') }).tap();
      },
      (page: Page) => centre(page.getByRole('alertdialog').getByRole('button', { name: t('ui.cancel'), exact: true })),
    ],
    ['the page beside the menu', async (main: Locator) => main.page().getByRole('button', { name: t('shell.menu'), exact: true }).tap(), (page: Page) => Promise.resolve<[number, number]>([page.viewportSize()!.width - 20, 420])],
  ] as const) {
    test(`${what} tapped twice only closes what is open; the next tap is the card’s`, async ({ page }) => {
      const main = await goto(page, 'routes');
      await expect(main.getByRole('listitem').first()).toBeVisible();
      await settled(page);
      const list = page.url();
      await show(main);
      const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'));
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(600);
      const at = await closing(page);
      await page.touchscreen.tap(...at);
      await expect(dialog).toHaveCount(0);
      expect(await rowAt(page, at), 'a card is there').toBeTruthy();
      await page.touchscreen.tap(...at);
      await page.waitForTimeout(600);
      expect(page.url()).toBe(list);
      await page.touchscreen.tap(...at);
      await expect(page).toHaveURL(/#\/routes\/./);
    });
  }
});
