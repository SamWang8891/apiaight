/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Vitest blanks CSS imports, so the sources are read from disk.
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'));

/** The selectors of a file's rules, without those inside an at-rule (@media and the like), which are meant to come twice. */
function selectors(css: string): string[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{};]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  return [...plain.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => (m[1] ?? '').trim().replace(/\s+/g, ' '));
}

// A second rule for the same selector is nearly always two things that were given one name: each then
// gets the other's styles as well, as a note under a field and the help line of a page did (.res-note).
it('no style sheet has two rules for the same selector', () => {
  const twice: string[] = [];
  for (const file of files) {
    const all = selectors(readFileSync(join(src, file), 'utf8'));
    expect(all.length, file).toBeGreaterThan(0);
    all.forEach((selector, i) => all.indexOf(selector) < i && twice.push(`${file}: ${selector}`));
  }
  expect(files.length).toBeGreaterThan(10);
  expect(twice).toEqual([]);
});
