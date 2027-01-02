// Desktop screenshots of many pages, for comparing two builds. usage (browser.sh): desk.rv.mjs
import { chromium } from '@playwright/test';
const { BASE, OUT, ADMIN } = process.env;
const conn = [{ id: 'dev', name: 'dev', baseUrl: ADMIN, key: 'apiaight-dev-admin-key' }];
const btn = (n) => (p) => p.getByRole('button', { name: n, exact: true }).first().click();
const pages = [
  ['connect', '/connect', null, { connected: false }], ['routes', '/routes'], ['services', '/services'], ['upstreams', '/upstreams'], ['stream', '/stream_routes'], ['consumers', '/consumers'], ['groups', '/consumer_groups'],
  ['ssls', '/ssls'], ['rules', '/global_rules'], ['configs', '/plugin_configs'], ['meta', '/plugin_metadata'], ['protos', '/protos'], ['secrets', '/secrets'],
  ['r-general', '/routes/web-home'], ['r-match', '/routes/web-home?tab=matching'], ['r-up', '/routes/web-home?tab=upstream'], ['r-plug', '/routes/web-home?tab=plugins'], ['r-adv', '/routes/web-home?tab=advanced'], ['r-json', '/routes/web-home?tab=json'],
  ['r-edit', '/routes/web-home?tab=matching', btn('Edit')], ['r-json-edit', '/routes/web-home?tab=json', btn('Edit')], ['r-new', '/routes/~new'],
  ['u-nodes', '/upstreams/api-backend?tab=nodes', btn('Edit')], ['u-health', '/upstreams/api-backend?tab=health', btn('Edit')], ['columns', '/routes', async (p) => p.getByRole('button', { name: /Columns/ }).first().click()],
  ['palette', '/routes', async (p) => { await p.locator('.shell-search').click(); await p.keyboard.type('web'); }], ['menu', '/routes', (p) => p.locator('.shell-conn').first().click()],
  ['dark', '/routes', null, { scheme: 'dark' }], ['picker', '/routes/web-home?tab=plugins', async (p) => { await btn('Edit')(p); await p.getByRole('button', { name: /Add plugin/ }).first().click(); }], ['narrow', '/routes', null, { w: 1000 }],
];
const br = await chromium.launch(); const queue = [...pages];
await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = queue.shift()); ) {
  const [name, hash, act, o = {}] = j;
  const ctx = await br.newContext({ viewport: { width: o.w ?? 1280, height: 800 }, colorScheme: o.scheme ?? 'light', reducedMotion: 'reduce' });
  if (o.connected !== false) await ctx.addInitScript((c) => { localStorage.setItem('apiaight.connections', JSON.stringify(c)); localStorage.setItem('apiaight.activeConnection', 'dev'); }, conn);
  const p = await ctx.newPage();
  // Times are relative to now, and APISIX answers maps in any order: fixed, so that two runs can be compared.
  await p.route('**/apisix/admin/**', async (r) => { const res = await r.fetch(); let t = await res.text(); try { const s = (v) => Array.isArray(v) ? v.map(s) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, /^(create|update)_time$/.test(k) ? 1700000000 : s(v[k])])) : v; t = JSON.stringify(s(JSON.parse(t))); } catch { /* not JSON */ } await r.fulfill({ response: res, body: t }); });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  try { await p.goto(`${BASE}/#${hash}`); await p.waitForLoadState('networkidle'); if (act) await act(p); await p.waitForTimeout(400); } catch (e) { errs.push(e.message.split('\n')[0]); }
  await p.screenshot({ path: `${OUT}/${name}.png`, caret: 'hide' }); if (errs.length) console.log(name, errs); await ctx.close();
} })); await br.close();
