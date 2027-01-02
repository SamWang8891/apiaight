// What my pictures scripts share. Never committed.
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { en } from './src/i18n/en.ts';
import { rich } from './rich.rv.mjs';
export const { BASE, OUT, ADMIN } = process.env;
export const KEY = 'apiaight-dev-admin-key';
export const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, '').split(/=(.*)/s); return [k, v ?? true]; }));
export const t = (k, v = {}) => (en[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => v[n] ?? `{${n}}`);
export const api = async (method, path, body, key = KEY) => { const r = await fetch(`${ADMIN}/apisix/admin/${path}`, { method, headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { ok: r.ok, status: r.status, text: await r.text() }; };
const src = readFileSync('e2e/phone.ts', 'utf8');
const from = src.indexOf('function measure()'); const to = src.indexOf('\n}\n', from) + 3;
const measureSrc = ts.transpileModule(src.slice(from, to), { compilerOptions: { target: 'ES2022' } }).outputText;
await rich(ADMIN, KEY, args.seed === true);
export const br = await chromium.launch();
const found = new Map();
export const note = (kind, line, where) => { const k = `${kind} ${line}`; found.set(k, [...(found.get(k) ?? []), where]); };
const busy = '[role="status"][aria-busy="true"]';
export async function settled(p) {
  await p.waitForFunction((b) => document.querySelectorAll(`main ${b}`).length === 0 && !document.querySelector('.ui-code__fallback'), busy, { timeout: 12000 });
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}
/** A page at one size: w = 'desk' (1280 × deskH), 'side' (844 × 390) or a phone's width. */
export async function open(w, { key = KEY, deskH = 800, h } = {}) {
  const phone = w !== 'desk' && w !== 'mid';
  const size = w === 'mid' ? { width: 1000, height: 800 } : w === 'desk' ? { width: 1280, height: deskH } : w === 'side' ? { width: 844, height: 390 } : w === 'zoom' ? { width: 640, height: 400 } : { width: Number(w), height: Number(h ?? (Number(w) === 320 ? 568 : 844)) };
  const ctx = await br.newContext({ viewport: size, ...(phone && w !== 'zoom' ? { isMobile: true, hasTouch: true } : {}), deviceScaleFactor: Number(args.dpr ?? (phone ? 2 : 1)), colorScheme: args.scheme ?? 'light', reducedMotion: 'reduce' });
  await ctx.addInitScript((c) => { localStorage.setItem('apiaight.connections', JSON.stringify(c)); localStorage.setItem('apiaight.activeConnection', 'dev'); }, [{ id: 'dev', name: 'dev', baseUrl: ADMIN, key }]);
  // The sidebar's counts follow what the other pages of a run store and delete meanwhile.
  if (!phone) await ctx.addInitScript(() => addEventListener('DOMContentLoaded', () => { const e = document.createElement('style'); e.textContent = '.shell-nav__count { visibility: hidden; }'; document.head.append(e); }));
  const p = await ctx.newPage(); p.setDefaultTimeout(8000);
  // Times are relative to now, and APISIX answers maps in any order: fixed, so that two runs can be compared.
  if (!phone || args.fixed) await p.route('**/apisix/admin/**', async (r) => { if (r.request().method() !== 'GET') return r.fallback(); const res = await r.fetch(); let b = await res.text(); try { const s = (v) => Array.isArray(v) ? v.map(s) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, /^(create|update)_time$/.test(k) ? 1700000000 : s(v[k])])) : v; b = JSON.stringify(s(JSON.parse(b))); } catch { /* not JSON */ } await r.fulfill({ response: res, body: b }); });
  return { p, ctx };
}
export async function measure(p, where, cutOff) {
  const r = await p.evaluate(`(() => { ${measureSrc}\n return measure(); })()`);
  for (const k of ['wide', 'cut', 'small']) for (const line of r[k]) if (!(k === 'cut' && cutOff?.test(line))) note(k, line, where);
}
export async function pool(jobs, run, n = 6) { const q = [...jobs]; await Promise.all(Array.from({ length: n }, async () => { for (let j; (j = q.shift()); ) await run(j); })); }
/** Findings grouped by what they are (class), not by their words. */
export async function done(pages) {
  await br.close();
  const groups = new Map();
  for (const [k, wheres] of found) { const g = k.replace(/"(?:[^"\\]|\\.)*"$/, '').replace(/ "(?:[^"\\]|\\.)*"/, '').replace(/\d+(px)?/g, 'N'); const e = groups.get(g) ?? { n: 0, sample: k, wheres: new Set() }; e.n += wheres.length; wheres.forEach((w) => e.wheres.add(w)); groups.set(g, e); }
  for (const [, e] of [...groups].sort()) console.log(`${e.n}× ${e.sample}\n     in ${[...e.wheres].slice(0, 4).join(', ')}${e.wheres.size > 4 ? ` and ${e.wheres.size - 4} more` : ''}`);
  console.log(`${pages} pages; ${found.size} findings in ${groups.size} groups`);
}
