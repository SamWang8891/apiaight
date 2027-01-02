import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from './index';

// jsdom lays nothing out: a strip 300px wide with six tabs of 100px in it, which scrolls.

let width = 300;
const TAB = 100;
const names = ['General', 'Matching', 'Upstream', 'Plugins', 'Advanced', 'JSON'];
let scrolled = 0;
let resized: () => void = () => {};
const asked = vi.fn<(to: ScrollToOptions) => void>();

const isStrip = (el: Element) => el.getAttribute('role') === 'tablist';

beforeEach(() => {
  scrolled = 0;
  width = 300;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  document.documentElement.dataset.layout = 'phone';
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return isStrip(this) ? width : 0;
  });
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return isStrip(this) ? names.length * TAB : 0;
  });
  vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(() => scrolled);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = names.indexOf(this.textContent ?? '');
    return isStrip(this) ? new DOMRect(0, 0, width, 44) : new DOMRect(at * TAB - scrolled, 0, TAB, 44);
  });
  // As a browser does it: no further than the strip goes, and a scroll event after it.
  Element.prototype.scrollTo = function (this: Element, to?: ScrollToOptions | number) {
    if (typeof to !== 'object') return;
    asked(to);
    scrolled = Math.min(Math.max(to.left ?? 0, 0), names.length * TAB - width);
    this.dispatchEvent(new Event('scroll'));
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  asked.mockClear();
  Reflect.deleteProperty(Element.prototype, 'scrollTo');
  delete document.documentElement.dataset.layout;
});

const strip = (active: string) => <Tabs active={active} onChange={() => {}} tabs={names.map((name) => ({ id: name, label: name, content: name.toLowerCase() }))} />;
const list = () => screen.getByRole('tablist');
const sides = () => [list().hasAttribute('data-before'), list().hasAttribute('data-more')];

describe('a strip of tabs wider than a phone', () => {
  it('opens with the active tab in view, at once, and says that more follow', () => {
    render(strip('General'));
    expect(scrolled).toBe(0);
    expect(sides()).toEqual([false, true]);
  });

  it('opens on a tab further on with that one in the middle', () => {
    render(strip('Plugins'));
    expect(scrolled).toBe(200);
    expect(asked).toHaveBeenLastCalledWith({ left: 200, behavior: 'instant' });
    expect(sides()).toEqual([true, true]);
  });

  it('goes along with the active tab, to the end of the strip', () => {
    const { rerender } = render(strip('General'));
    rerender(strip('JSON'));
    expect(scrolled).toBe(300);
    // As the styles say: gliding, or at once for someone who wants no motion (tabs.css).
    expect(asked).toHaveBeenLastCalledWith({ left: 400, behavior: 'auto' });
    expect(sides()).toEqual([true, false]);
  });

  it('follows a finger that scrolls it, and leaves it there while the tab stays', () => {
    const { rerender } = render(strip('General'));
    act(() => {
      scrolled = 120;
      list().dispatchEvent(new Event('scroll'));
    });
    expect(sides()).toEqual([true, true]);
    asked.mockClear();
    rerender(strip('General'));
    expect(asked).not.toHaveBeenCalled();
    expect(scrolled).toBe(120);
  });

  it('keeps the active tab in view as the phone is turned upright', () => {
    width = 600;
    render(strip('JSON'));
    expect(scrolled).toBe(0);
    width = 300;
    act(() => resized());
    expect(scrolled).toBe(300);
    expect(sides()).toEqual([true, false]);
  });

  it('on the desktop it is left alone', () => {
    document.documentElement.dataset.layout = 'desktop';
    render(strip('JSON'));
    expect(asked).not.toHaveBeenCalled();
    expect(sides()).toEqual([false, false]);
  });
});
