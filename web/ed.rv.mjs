// Every editor page: on a phone measured with e2e/phone.ts's own function, and photographed. Never committed.
// usage (browser.sh): ed.rv.mjs [--only=regex] [--tab=regex] [--w=390,320,side,desk] [--modes=locked,edit,new] [--shots] [--scheme=dark] [--open] [--seed]
import { OUT, args, done, measure, note, open, pool, settled, BASE } from './rig.rv.mjs';
const DESK = (w) => w === 'desk' || w === 'mid';
const objects = [
  ['route', 'routes/m-route'], ['route-service', 'routes/web-home'], ['route-script', 'routes/m-script'], ['route-json-vars', 'routes/m-vars'],
  ['service', 'services/m-service'], ['service-inline', 'services/billing'],
  ['upstream', 'upstreams/m-upstream'], ['upstream-map', 'upstreams/m-map'], ['upstream-discovery', 'upstreams/m-discovery'],
  ['consumer', 'consumers/m_consumer'], ['credential', 'consumers/m_consumer/credentials/m-cred'], ['group', 'consumer_groups/m-group'],
  ['ssl', 'ssls/m-ssl'], ['ssl-client', 'ssls/m-client'],
  ['rule', 'global_rules/m-rule'], ['config', 'plugin_configs/m-config'], ['meta', 'plugin_metadata/http-logger'],
  ['proto', 'protos/m-proto'], ['stream', 'stream_routes/m-stream'],
  ['secret-vault', 'secrets/vault%2Fm-secret'], ['secret-aws', 'secrets/aws%2Fm-secret'], ['secret-gcp', 'secrets/gcp%2Fm-secret'],
];
const fresh = ['routes', 'services', 'upstreams', 'consumers', 'consumer_groups', 'ssls', 'global_rules', 'plugin_configs', 'plugin_metadata', 'protos', 'stream_routes', 'secrets', 'consumers/m_consumer/credentials'];
const only = args.only ? new RegExp(args.only) : /./;
const tabOnly = args.tab ? new RegExp(args.tab) : /./;
const modes = (args.modes ?? 'locked,edit,new').split(',');
const jobs = [];
for (const w of String(args.w ?? '390').split(',')) {
  for (const m of modes.filter((m) => m !== 'new')) for (const [name, hash] of objects) if (only.test(name)) jobs.push({ w, m, name, hash });
  if (modes.includes('new')) for (const hash of fresh) if (only.test(`new-${hash}`)) jobs.push({ w, m: 'new', name: `new-${hash.split('/').pop()}`, hash: `${hash}/~new` });
}
async function look(p, w, where) {
  if (!DESK(w) && !args.nomeasure) await measure(p, where);
  if (args.shots || DESK(w)) { await p.evaluate(() => scrollTo(0, 0)); await p.screenshot({ path: `${OUT}/${where}.png`, fullPage: !DESK(w), caret: 'hide' }); }
}
const expand = (p) => p.evaluate(async () => {
  for (let i = 0; i < 40; i++) {
    const b = [...document.querySelectorAll('main [role="tabpanel"]:not([hidden]) button[aria-expanded="false"]')].filter((x) => x.getAttribute('role') !== 'combobox' && !x.getAttribute('aria-haspopup') && x.checkVisibility())[0];
    if (!b) return; b.click(); await new Promise((r) => setTimeout(r, 20));
  }
});
await pool(jobs, async (j) => {
  const { p, ctx } = await open(j.w, { deskH: 2400 }); const tag = `${j.w}-${j.name}-${j.m}`;
  const logs = []; p.on('pageerror', (e) => note('ERROR', e.message, tag)); p.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) logs.push(m.text().slice(0, 200)); });
  try {
    await p.goto(`${BASE}/#/${j.hash}`); await p.locator('main h1').first().waitFor({ state: 'attached' }); await settled(p);
    if (j.m === 'edit') { await p.locator('main').getByRole('button', { name: 'Edit', exact: true }).evaluate((b) => b.click()); await settled(p); }
    const tabs = p.locator('main [role="tablist"]').first().getByRole('tab');
    const n = await tabs.count();
    for (let i = 0; i < n; i++) {
      const label = (await tabs.nth(i).innerText()).split('\n')[0].trim().toLowerCase().replace(/\W+/g, '-');
      if (!tabOnly.test(label)) continue;
      await tabs.nth(i).evaluate((b) => { b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); b.focus({ preventScroll: true }); b.click(); });
      await settled(p); await p.waitForTimeout(80); await settled(p);
      if (DESK(j.w) && label === 'json') await p.waitForTimeout(600); // the colours come after the text
      await look(p, j.w, `${tag}-${label}`);
      if (args.open && label !== 'json') { await expand(p); await settled(p); await p.waitForTimeout(120); await settled(p); await look(p, j.w, `${tag}-${label}-open`); }
    }
  } catch (e) { note('FAILED', e.message.split('\n')[0], tag); await p.screenshot({ path: `${OUT}/FAILED-${tag}.png` }).catch(() => {}); }
  if (logs.length) note('CONSOLE', [...new Set(logs)].join(' | '), tag);
  await ctx.close();
});
await done(jobs.length);
