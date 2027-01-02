/// <reference types="node" />
// A long description is cut to two lines, and the rest of it must be there for a keyboard and for touch.
import { act, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { renderSchemaForm } from '../test/schemaForm';

const LONG = 'maximum request body size in bytes buffered and forwarded to the authorization service when request_method is POST';
const schema: Obj = {
  type: 'object',
  properties: {
    size: { type: 'integer', description: LONG },
    name: { type: 'string', description: 'A short one' },
    tls: { type: 'object', description: `${LONG}, in a group`, properties: { verify: { type: 'boolean' } } },
  },
};

const observed: (() => void)[] = [];
/** The full height of a description in this browser's stead: 20px a line, a line per `perLine` characters; two lines show. */
let perLine = 60;

beforeEach(() => {
  perLine = 60;
  const lines = (el: Element) => Math.ceil((el.textContent ?? '').length / perLine);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return 20 * lines(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return 20 * (this.classList.contains('sf-desc--all') ? lines(this) : Math.min(2, lines(this)));
  });
  observed.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        observed.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const more = () => screen.queryAllByRole('button', { name: t('sf.help.all') });

describe('a description cut to two lines', () => {
  it('has a button that shows all of it, by keyboard; one that fits has none', async () => {
    perLine = 40;
    const form = renderSchemaForm(schema, {});
    expect(more()).toHaveLength(2);
    const [button] = more();
    expect(button!.parentElement).toHaveTextContent(LONG);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    button!.focus();
    await form.user.keyboard('{Enter}');
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleName(t('sf.help.less'));
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await form.user.keyboard('{Enter}');
    expect(more()).toHaveLength(2);
  });

  it('as the form gets narrower, or wider, the button comes and goes', () => {
    perLine = 60;
    renderSchemaForm(schema, {});
    // 113 characters fit on two lines of 60; the group's 125 do not.
    expect(more()).toHaveLength(1);
    perLine = 40;
    act(() => observed.forEach((measure) => measure()));
    expect(more()).toHaveLength(2);
    perLine = 200;
    act(() => observed.forEach((measure) => measure()));
    expect(more()).toHaveLength(0);
  });

  it('on a locked form as well', () => {
    perLine = 40;
    renderSchemaForm(schema, {}, { locked: true });
    expect(more()).toHaveLength(2);
  });

  it('is not cut at all where there is no hover (touch)', () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'schema-form.css'), 'utf8');
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.sf-desc \{[^}]*display: block;[^}]*\}/);
  });
});
