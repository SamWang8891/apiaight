/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// Vitest blanks CSS imports, so the source is read from disk.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'base.css'), 'utf8');

// JetBrains Mono, used for hosts, URIs and code where it is installed, draws == ~~ // and :: as one
// sign each (EXPLORE-37). Set on body, controls take it too (`font: inherit`).
it('signs are drawn apart, in every font', () => {
  expect(/\}\s*body \{([^}]*)\}/.exec(css)?.[1]).toMatch(/font-variant-ligatures:\s*none/);
  expect(css).toMatch(/button,\s*input,\s*select,\s*textarea \{\s*font: inherit;/);
});
