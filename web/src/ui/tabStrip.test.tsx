import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from './index';

// jsdom lays nothing out: a strip 300px wide with six tabs of 100px in it, which scrolls.

let width = 300;
/** By how much a badge makes the tabs wider. */
let wider = 0;
const TAB = 100;
const names = ['General', 'Matching', 'Upstream', 'Plugins', 'Advanced', 'JSON'];
let scrolled = 0;
let observers: { callback: ResizeObserverCallback; observed: Set<Element> }[] = [];
/** Tells those who watch `el` that its size has changed. */
const resized = (el: Element) => {
  for (const { callback, observed } of observers) if (observed.has(el)) callback([{ target: el } as ResizeObserverEntry], {} as ResizeObserver);
};
const asked = vi.fn<(to: ScrollToOptions) => void>();

const isStrip = (el: Element) => el.getAttribute('role') === 'tablist';

beforeEach(() => {
  scrolled = 0;
  width = 300;
  wider = 0;
  observers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observed = new Set<Element>();
      constructor(callback: ResizeObserverCallback) {
        observers.push({ callback, observed: this.observed });
      }
      observe(el: Element) {
        this.observed.add(el);
      }
      disconnect() {
        this.observed.clear();
      }
    },
  );
  document.documentElement.dataset.layout = 'phone';
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return isStrip(this) ? width : 0;
  });
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return isStrip(this) ? names.length * TAB + wider : 0;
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

const strip = (active: string, tabs = names) => <Tabs active={active} onChange={() => {}} tabs={tabs.map((name) => ({ id: name, label: name, content: name.toLowerCase() }))} />;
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
    act(() => resized(list()));
    expect(scrolled).toBe(300);
    expect(sides()).toEqual([true, false]);
  });

  it('says that more follow once a tab gets wider (a badge), and stays where it is', () => {
    width = 600;
    const { rerender } = render(strip('General'));
    expect(sides()).toEqual([false, false]);
    asked.mockClear();
    wider = 20;
    act(() => resized(screen.getByRole('tab', { name: 'Plugins' })));
    expect(sides()).toEqual([false, true]);
    expect(asked).not.toHaveBeenCalled();

    // So does a tab that came later.
    rerender(strip('General', [...names, 'Credentials']));
    wider = 0;
    act(() => resized(screen.getByRole('tab', { name: 'Credentials' })));
    expect(sides()).toEqual([false, false]);
  });

  it('on the desktop it is left alone', () => {
    document.documentElement.dataset.layout = 'desktop';
    render(strip('JSON'));
    expect(asked).not.toHaveBeenCalled();
    expect(sides()).toEqual([false, false]);
  });
});
