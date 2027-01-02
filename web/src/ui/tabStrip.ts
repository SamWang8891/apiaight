import { useLayoutEffect, useRef, type RefObject } from 'react';
import { usePhone } from './phone';

/**
 * A strip of tabs on a phone, where it is wider than the screen: the active tab stays in view, in the middle
 * as far as the strip goes, and `data-before` and `data-more` on the strip say on which sides there is more
 * of it (tabs.css fades those).
 */
export function useTabStrip(active: string): RefObject<HTMLDivElement | null> {
  const phone = usePhone();
  const strip = useRef<HTMLDivElement>(null);
  const shown = useRef(false);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!phone || !el) return;
    const mark = () => {
      el.toggleAttribute('data-before', el.scrollLeft > 1);
      el.toggleAttribute('data-more', el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    mark();
    el.addEventListener('scroll', mark, { passive: true });
    // Turned upright, the strip may end before the active tab.
    const resized = () => {
      toActive(el, 'instant');
      mark();
    };
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : undefined;
    sizes?.observe(el);
    return () => {
      el.removeEventListener('scroll', mark);
      sizes?.disconnect();
      el.removeAttribute('data-before');
      el.removeAttribute('data-more');
    };
  }, [phone]);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!phone || !el) return;
    toActive(el, shown.current ? 'auto' : 'instant');
    shown.current = true;
  }, [phone, active]);

  return strip;
}

/** Scrolls the active tab to the middle. Only the strip: scrollIntoView would take the page along, and a change of tab leaves that where it is. */
function toActive(strip: HTMLElement, behavior: ScrollBehavior): void {
  const tab = strip.querySelector('[role="tab"][aria-selected="true"]');
  if (!tab) return;
  const [box, at] = [strip.getBoundingClientRect(), tab.getBoundingClientRect()];
  const left = strip.scrollLeft + (at.left + at.width / 2) - (box.left + box.width / 2);
  strip.scrollTo?.({ left: Math.max(0, left), behavior });
}
