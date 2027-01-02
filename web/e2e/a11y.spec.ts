// Accessibility scans with axe-core, in light and in dark: no colour-contrast violation, and no
// serious or critical violation of any rule, on the pages people spend their time in.
// The scan itself, and its one exclusion, are in axe.ts.
import { scan } from './axe';
import { env, expect, goto, openCard, openEditor, openList, openTab, t, test, unlock } from './fixtures';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test.describe('the Connect page', () => {
      test.use({ connectAs: 'none', allowConsole: /^401 GET .*\/apisix\/admin\/routes/ });
      test('Connect, empty and with a refused key', async ({ page }) => {
        await page.goto('/');
        await expect(page.getByRole('heading', { level: 1, name: t('connect.title') })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(scheme);
        await scan(page, 'Connect');
        await page.getByRole('textbox', { name: t('connect.url') }).fill(env.adminUrl);
        await page.getByRole('textbox', { name: t('connect.key') }).fill('not-the-key');
        await page.getByRole('button', { name: t('connect.submit') }).click();
        await expect(page.getByRole('alert')).toContainText(t('connect.badKey'));
        await scan(page, 'Connect with a refused key');
      });
    });

    test('the routes list, as it opens and grouped by host', async ({ page }) => {
      const main = await openList(page, 'routes');
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(scheme);
      await scan(page, 'the routes list');
      await main.getByRole('switch', { name: t('group.byHost') }).click();
      await expect(main.getByRole('rowheader').first()).toBeVisible();
      await scan(page, 'the routes list grouped by host');
      const search = main.getByRole('searchbox');
      await search.press('ArrowDown');
      await expect(page.getByRole('option').first()).toBeVisible();
      await scan(page, 'the search box, its fields listed');
      await search.fill('plugin=');
      await search.press('ArrowDown');
      await scan(page, 'the search box, a field’s values listed');
    });

    test('the route editor: every tab locked, then every tab in Edit', async ({ page }) => {
      test.setTimeout(180_000);
      const main = await openEditor(page, 'routes/api-v1');
      const tabs = main.getByRole('tablist').first().getByRole('tab');
      const labels = (await tabs.allTextContents()).map((l) => l.trim());
      expect(labels).toEqual([t('rt.tab.general'), t('rt.tab.matching'), t('rt.tab.upstream'), t('pl.tab'), t('rt.tab.advanced'), t('editor.json.tab')]);
      for (const label of labels) {
        await openTab(page, label);
        await scan(page, `api-v1, ${label}, locked`);
      }
      await unlock(page);
      for (const label of labels) {
        await openTab(page, label);
        await scan(page, `api-v1, ${label}, editing`);
      }
    });

    test('a plugin card open in its form', async ({ page }) => {
      await openEditor(page, 'routes/api-v1?tab=plugins');
      await unlock(page);
      const card = await openCard(page, 'limit-count');
      await expect(card.getByRole('textbox', { name: /^count\b/ })).toBeVisible();
      await scan(page, 'the limit-count card in Form');
    });

    test('an upstream editor, locked and in Edit', async ({ page }) => {
      const main = await openEditor(page, 'upstreams/api-backend');
      await scan(page, 'api-backend, General, locked');
      await openTab(page, t('up.section.nodes'));
      await unlock(page);
      await scan(page, 'api-backend, Nodes, editing');
      await openTab(page, t('up.section.health'));
      await main.getByRole('switch', { name: t('up.hc.active') }).click();
      await scan(page, 'api-backend, Health checks on, editing');
    });

    test('the SSL editor, locked and in Edit', async ({ page }) => {
      await openEditor(page, 'ssls/apiaight-test');
      await scan(page, 'the SSL certificate, Certificate, locked');
      await unlock(page);
      for (const label of [t('ssl.tab.certificate'), t('ssl.tab.snis'), t('ssl.tab.client'), t('ssl.tab.general')]) {
        await openTab(page, label);
        await scan(page, `the SSL certificate, ${label}, editing`);
      }
    });

    test('a new route (its required fields still empty)', async ({ page }) => {
      await goto(page, 'routes/~new');
      await expect(page.getByRole('main').getByRole('button', { name: t('editor.create'), exact: true })).toBeVisible();
      await scan(page, 'a new route');
    });
  });
}
