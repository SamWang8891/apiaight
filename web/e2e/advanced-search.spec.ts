// Searching a list by field (web/src/table/SearchBox.tsx), against the seeded objects (dev/seed.mjs).
import type { Locator, Page } from '@playwright/test';
import { expect, openList, t, test } from './fixtures';

const SEEDED = ['web-home', 'api-v1', 'api-v2', 'shop', 'old-wiki', 'healthz', 'admin-panel', 'grpc-greeter', 'billing-api', 'static-assets'];

const box = (main: Locator) => main.getByRole('searchbox');
const row = (main: Locator, name: string) => main.getByRole('row').filter({ has: main.page().getByRole('checkbox', { name: t('table.selectRow', { name }), exact: true }) });
const options = (page: Page) => page.getByRole('listbox').getByRole('option');

/** Of the seeded routes, exactly these are listed (other specs' own objects may be there too). */
async function shows(main: Locator, names: string[]): Promise<void> {
  for (const name of SEEDED) await expect(row(main, name), name).toHaveCount(names.includes(name) ? 1 : 0);
}

test('conditions find routes by host, plugin and what they inherit; the search survives a reload', async ({ page }) => {
  const main = await openList(page, 'routes');
  for (const [query, found] of [
    ['host=api.apiaight.test', ['api-v1', 'api-v2']],
    // From its service, which has the host.
    ['host=www.apiaight.test', ['web-home']],
    ['plugin=key-auth', ['api-v1']],
    // From the billing service.
    ['plugin=limit-req', ['billing-api']],
    // From the plugin config common-headers.
    ['plugin=response-rewrite', ['shop']],
    ['status=disabled', ['old-wiki']],
    ['service=web,billing', ['web-home', 'billing-api']],
    ['node:10.0.2', ['shop']],
    ['host:api -plugin=key-auth label=team:core', ['api-v2']],
  ] as const) {
    await box(main).fill(query);
    await shows(main, [...found]);
  }
  await expect(page).toHaveURL(/[?&]q=/);
  await page.reload();
  await expect(box(page.getByRole('main'))).toHaveValue('host:api -plugin=key-auth label=team:core');
  await shows(page.getByRole('main'), ['api-v2']);
});

test('a condition written from the suggestions, by keyboard and by mouse', async ({ page }) => {
  const main = await openList(page, 'routes');
  await page.keyboard.press('/');
  await expect(box(main)).toBeFocused();
  await page.keyboard.type('plugi');
  await expect(options(page).first()).toContainText('plugin');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(box(main)).toHaveValue('plugin=');
  await page.keyboard.type('key');
  await expect(options(page)).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await expect(box(main)).toHaveValue('plugin=key-auth ');
  await expect(box(main)).toBeFocused();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await shows(main, ['api-v1']);

  await page.keyboard.press('Escape');
  await expect(box(main)).toHaveValue('');
  await main.getByRole('button', { name: t('table.suggest.help') }).click();
  await options(page).getByText('status', { exact: true }).click();
  await options(page).getByText('disabled', { exact: true }).click();
  await expect(box(main)).toHaveValue('status=disabled ');
  await shows(main, ['old-wiki']);
});

test('a consumer’s key is neither found nor suggested', async ({ page }) => {
  const main = await openList(page, 'consumers');
  await box(main).fill('plugin:alice-dev-key');
  await expect(main.getByRole('heading', { name: t('table.empty.noMatch', { plural: t('kind.consumers.plural') }) })).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0);
});
