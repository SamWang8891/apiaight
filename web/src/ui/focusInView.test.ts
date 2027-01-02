import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { focusInView } from './focusInView';

// jsdom has no layout, and no scrollIntoView: what asks for it is recorded. Where a field stops is measured in e2e/phone-editors.spec.ts.
const scrolled = vi.fn<(this: Element, to?: ScrollIntoViewOptions) => void>(function () {
  expect(this).toHaveFocus();
});
beforeEach(() => {
  Element.prototype.scrollIntoView = scrolled;
  document.documentElement.dataset.layout = 'phone';
});
afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView;
  delete document.documentElement.dataset.layout;
  document.body.replaceChildren();
  scrolled.mockClear();
});

function shown(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body.firstElementChild as HTMLElement;
}

it.each(['<input />', '<textarea></textarea>'])('on a phone %s is focused, then brought clear of what covers the page', (html) => {
  const field = shown(html);
  focusInView(field);
  expect(scrolled.mock.contexts).toEqual([field]);
  expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
});

it('leaves the page to the browser for what takes no text, for what takes no focus, and for a code editor, which goes by its cursor', () => {
  for (const html of ['<button>Add</button>', '<input disabled />', '<div contenteditable="true" tabindex="0"></div>']) focusInView(shown(html));
  focusInView(undefined);
  expect(scrolled).not.toHaveBeenCalled();
});

it('leaves the page where it is when asked to', () => {
  const field = shown('<input />');
  focusInView(field, { preventScroll: true });
  expect(field).toHaveFocus();
  expect(scrolled).not.toHaveBeenCalled();
});

it('only focuses on a desktop', () => {
  document.documentElement.dataset.layout = 'desktop';
  const field = shown('<input />');
  focusInView(field);
  expect(field).toHaveFocus();
  expect(scrolled).not.toHaveBeenCalled();
});
