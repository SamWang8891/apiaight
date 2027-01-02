// A list moves as soon as a switch in it is pressed: with a filter on the status its row leaves, and sorted by
// the last update it goes to the top. What is pressed again in the same place, as by a double click, is another
// object then. So is what is pressed just after the rows moved for any other reason. Every write here is counted.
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

/** Notes when a place of the screen gets another row, and when it is pressed next: both by the page's own clock. */
const follow = (page: Page, at: [number, number]) =>
  page.evaluate(([x, y]) => {
    const row = () => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-row]')?.dataset.row;
    const was = row();
    const times: { moved?: number; pressed?: number } = ((window as { times?: object }).times = {});
    new MutationObserver((_, all) => {
      if (row() === was) return;
      times.moved = performance.now();
      all.disconnect();
    }).observe(document.querySelector('main')!, { childList: true, subtree: true });
    addEventListener('pointerdown', (e) => times.moved && (times.pressed ??= e.timeStamp), true);
  }, at);
const moved = (page: Page) => page.waitForFunction(() => (window as { times?: { moved?: number } }).times?.moved, undefined, { polling: 5 });
/** How long after the move the press was. */
const waited = (page: Page) =>
  page.evaluate(() => {
    const { moved, pressed } = (window as unknown as { times: { moved: number; pressed: number } }).times;
    return pressed - moved;
  });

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
    const press = async (page: Page, [x, y]: [number, number], count = 1) => {
      if (finger) return page.touchscreen.tap(x, y);
      await page.mouse.move(x, y);
      // Not mouse.click: with a count it presses that many times.
      await page.mouse.down({ clickCount: count });
      await page.mouse.up({ clickCount: count });
    };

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

    test('with a filter on, the next one pressed as soon as the rows have moved up is left alone; pressed once they have been there for a moment, it is switched', async ({ page, admin }) => {
      const writes = recordWrites(page);
      // A machine that is too slow to press within 300 ms tries again.
      await expect(async () => {
        writes.length = 0;
        await page.goto('/favicon-32x32.png');
        const { of, ids } = await made(admin);
        const main = await open(page, `routes?q=${of}&f.status=enabled`, ids[0]!);
        const next = await centre(switchOf(main, ids[1]!));
        const box = (await switchOf(main, ids[0]!).boundingBox())!;
        await follow(page, next);
        await press(page, [box.x + box.width / 2, box.y + box.height / 2]);
        await moved(page);
        await press(page, next);
        expect(await waited(page)).toBeLessThan(290);
        await page.waitForTimeout(400);
        expect.soft(patched(writes)).toEqual([off(ids[0]!)]);
        expect.soft(await rowAt(page, next)).toBe(ids[2]);
        await page.waitForTimeout(200);
        await press(page, next);
        await expect.poll(() => patched(writes)).toEqual([off(ids[0]!), off(ids[2]!)]);
      }).toPass({ timeout: 40_000 });
    });

    test('a row that came with a reload is not switched by a press just after; one that kept its place is, and so is the new one 400 ms on', async ({ page, admin }) => {
      const writes = recordWrites(page);
      await expect(async () => {
        writes.length = 0;
        await page.goto('/favicon-32x32.png');
        const { of, ids } = await made(admin);
        const main = await open(page, `routes?q=${of}`, ids[0]!);
        const second = await centre(switchOf(main, ids[1]!));
        const first = (await switchOf(main, ids[0]!).boundingBox())!;
        const reloadWithout = async (id: string) => {
          await admin.del(`routes/${id}`);
          await follow(page, second);
          await main.getByRole('button', { name: t('table.refresh'), exact: true }).evaluate((el: HTMLElement) => el.click());
          await moved(page);
        };
        await reloadWithout(ids[1]!);
        await press(page, second);
        await press(page, [first.x + first.width / 2, first.y + first.height / 2]);
        expect(await waited(page)).toBeLessThan(250);
        await page.waitForTimeout(700);
        expect.soft(patched(writes)).toEqual([off(ids[0]!)]);

        writes.length = 0;
        await reloadWithout(ids[2]!);
        await page.waitForTimeout(400);
        // Two cards are no longer enough to scroll: it is not where the one before it was.
        const box = (await switchOf(main, ids[3]!).boundingBox())!;
        await press(page, [box.x + box.width / 2, box.y + box.height / 2]);
        await expect.poll(() => patched(writes)).toEqual([off(ids[3]!)]);
      }).toPass({ timeout: 40_000 });
    });

    test('pressed on and on, every 350 ms, the switch is not ignored without end: after a second it is for the one that is there', async ({ page, admin }) => {
      const { of, ids } = await made(admin);
      const writes = recordWrites(page);
      const main = await open(page, `routes?q=${of}&f.status=enabled`, ids[0]!);
      const at = await centre(switchOf(main, ids[0]!));
      for (let i = 1; i <= 4; i++) {
        await press(page, at, i);
        await page.waitForTimeout(350);
      }
      await expect.poll(() => patched(writes).slice(0, 2)).toEqual([off(ids[0]!), off(ids[1]!)]);
    });

    if (finger)
      test('a finger that was put down before the rows moved, and lifted after, switches neither the one that was there nor the one that came', async ({ page, admin }) => {
        const { of, ids } = await made(admin);
        const writes = recordWrites(page);
        const main = await open(page, `routes?q=${of}`, ids[0]!);
        const [x, y] = await centre(switchOf(main, ids[1]!));
        await admin.del(`routes/${ids[0]!}`);
        await follow(page, [x, y]);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await main.getByRole('button', { name: t('table.refresh'), exact: true }).evaluate((el: HTMLElement) => el.click());
        await moved(page);
        await page.waitForTimeout(400);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        await page.waitForTimeout(600);
        expect(patched(writes)).toEqual([]);
        expect(await rowAt(page, [x, y])).toBe(ids[2]);
      });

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

test('the note over a list that goes as the plugins have come moves the table: a press just then does not switch the next row', async ({ page, admin }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const writes = recordWrites(page);
  await expect(async () => {
    writes.length = 0;
    await page.goto('/favicon-32x32.png');
    const { of, ids } = await made(admin);
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    await page.route(
      (url) => url.pathname.startsWith('/apisix/admin/plugins'),
      async (route) => {
        await held;
        await route.continue();
      },
    );
    const main = await open(page, `routes?q=${of}`, ids[0]!);
    await expect(main.getByText(t('table.search.plugins'))).toBeVisible();
    // Whoever has not pressed anything yet may press at once.
    await main.getByRole('heading', { level: 1 }).click();
    const box = (await switchOf(main, ids[0]!).boundingBox())!;
    const low: [number, number] = [box.x + box.width / 2, box.y + box.height - 2];
    await follow(page, low);
    letGo();
    await moved(page);
    await page.mouse.click(...low);
    expect(await waited(page)).toBeLessThan(250);
    await page.unrouteAll({ behavior: 'wait' });
    await page.waitForTimeout(400);
    expect.soft(await rowAt(page, low), 'another row is there').toBe(ids[1]);
    expect.soft(patched(writes)).toEqual([]);
    await page.mouse.click(...low);
    await expect.poll(() => patched(writes)).toEqual([off(ids[1]!)]);
  }).toPass({ timeout: 40_000 });
});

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
