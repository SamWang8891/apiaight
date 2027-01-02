// Phone-size screenshots and measurements of every kind of page. usage: node shots.rv.mjs <outdir> <baseURL> [width] [height]
import { chromium } from '@playwright/test';
const [out, base, W = '390', H = '844'] = process.argv.slice(2);
const conn = [{ id: 'dev', name: 'dev', baseUrl: 'http://127.0.0.1:19180', key: 'apiaight-dev-admin-key' }];
const browser = await chromium.launch();
const results = [];
async function shot(name, hash, act, { connected = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: +W, height: +H }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
  if (connected) await ctx.addInitScript((c) => { localStorage.setItem('apiaight.connections', JSON.stringify(c)); localStorage.setItem('apiaight.activeConnection', 'dev'); }, conn);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let note = '';
  try {
    await page.goto(`${base}/#${hash}`);
    await page.waitForLoadState('networkidle', { timeout: 15000 });
    if (act) await act(page);
    await page.waitForTimeout(250);
  } catch (e) { note = `ACT FAILED: ${e.message.split('\n')[0]}`; }
  await page.screenshot({ path: `${out}/${name}.png` });
  const m = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const scrollers = [...document.querySelectorAll('*')].filter((e) => shown(e) && e.scrollWidth > e.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} ${e.clientWidth}<${e.scrollWidth}`);
    const targets = [...document.querySelectorAll('a,button,input,select,textarea,[role=button],[role=tab],[role=menuitem],[role=switch],[role=checkbox]')].filter(shown).map((e) => e.getBoundingClientRect());
    const small = targets.filter((r) => Math.min(r.width, r.height) < 24).length; const under44 = targets.filter((r) => r.height < 44).length;
    const inputs = [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea,select,.cm-content')].filter(shown).map((e) => parseFloat(getComputedStyle(e).fontSize));
    return { page: `${document.documentElement.scrollWidth}/${vw}`, scrollers: scrollers.slice(0, 6), targets: targets.length, small, under44, inputFonts: [...new Set(inputs)] };
  }).catch((e) => ({ error: e.message }));
  results.push({ name, ...m, ...(errors.length ? { errors } : {}), ...(note ? { note } : {}) });
  await ctx.close();
}
const btn = (page, name) => page.getByRole('button', { name, exact: true }).first();
const jobs = [
  ...(process.env.ONLY_EXTRA ? [] : [['connect', '/connect', null, { connected: false }],
  ['routes', '/routes'],
  ['routes-search', '/routes', async (p) => { await p.getByRole('combobox').or(p.getByRole('searchbox')).first().click(); await p.keyboard.type('pl'); }],
  ['routes-columns', '/routes', async (p) => { await p.getByRole('button', { name: /Columns/ }).first().click(); }],
  ['routes-select', '/routes', async (p) => { await p.getByRole('checkbox').nth(1).click(); }],
  ['upstreams', '/upstreams'], ['ssls', '/ssls'], ['consumers', '/consumers'], ['global-rules', '/global_rules'],
  ['palette', '/routes', async (p) => { await p.locator('.shell-search').click(); await p.keyboard.type('web'); }],
  ['conn-menu', '/routes', async (p) => { await p.locator('.shell-conn').first().click(); }]]),
];
for (const j of (process.env.EXTRA ? JSON.parse(process.env.EXTRA) : [])) jobs.push([j[0], j[1], j[2] ? async (p) => { for (const s of j[2]) { if (s.click) await p.locator(s.click).first().click({ timeout: 6000 }); if (s.role) await p.getByRole(s.role, { name: s.name, exact: s.exact ?? false }).first().click({ timeout: 6000 }); if (s.wait) await p.waitForTimeout(s.wait); } } : null]);
const queue = [...jobs]; await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = queue.shift()); ) await shot(...j); }));
await browser.close();
results.sort((a, b) => a.name.localeCompare(b.name));
for (const r of results) console.log(JSON.stringify(r));
