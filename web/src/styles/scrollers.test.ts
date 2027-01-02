/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Vitest blanks CSS imports, so the sources are read from disk.
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.css'));

/** CodeMirror places its own scroller (its base theme: `.cm-scroller { position: relative }`). */
const PLACED_ELSEWHERE = ['.ui-code .cm-scroller'];

// Text for screen readers only is placed absolutely (.ui-sr-only). In a box that scrolls but is no
// containing block, it stays where the scrolled content would have put it, far below the window, and
// makes the whole document that high: the page then scrolls away with its header (EXPLORE-5).
it('every box that scrolls is the containing block of what it scrolls', () => {
  const placed = new Set<string>();
  const scrolls: string[] = [];
  for (const file of files) {
    const css = readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of selectors.split(',').map((s) => s.trim())) {
        if (/(?<![\w-])position:\s*(?!static)/.test(body)) placed.add(selector);
        if (/(?<![\w-])overflow(-x|-y)?:\s*(auto|scroll)/.test(body)) scrolls.push(selector);
      }
    }
  }
  expect(scrolls.length).toBeGreaterThan(10);
  expect(scrolls.filter((selector) => !placed.has(selector) && !PLACED_ELSEWHERE.includes(selector))).toEqual([]);
});
