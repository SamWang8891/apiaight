import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { rowIn } from './rows';

/** Where the first row goes: under the table's head, whose cells are what is sticky of it, or the bar over the cards (shell.css). */
function topOf(list: HTMLElement, phone: boolean): number {
  if (phone) return parseFloat(getComputedStyle(list).scrollMarginTop) || 0;
  return (list.querySelector('thead th') ?? list).getBoundingClientRect().bottom;
}

/** How far what scrolls has been scrolled: the window under the cards, the table's frame and the page around it. */
const scrolled = (list: HTMLElement, phone: boolean): number[] =>
  phone ? [window.scrollY] : [list.scrollTop, list.closest('main')?.scrollTop ?? 0];

/** What covers a table's rows as the page around it scrolls: the page's upper edge, or an editor's head. */
function pageTop(list: HTMLElement): number {
  const main = list.closest('main');
  return (main?.querySelector('header')?.getBoundingClientRect().bottom ?? main?.getBoundingClientRect().top) ?? 0;
}

/** The key of the first row that is at least half in view. None at the very beginning, which any layout starts at. */
function firstIn(list: HTMLElement, phone: boolean): string | undefined {
  if (scrolled(list, phone).every((by) => by <= 0)) return undefined;
  const top = phone ? topOf(list, phone) : Math.max(topOf(list, phone), pageTop(list));
  const bottom = Math.min(window.innerHeight, list.getBoundingClientRect().bottom);
  for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) {
    const { top: from, height } = row.getBoundingClientRect();
    if (from + height / 2 > top) return from < bottom ? row.dataset.row : undefined;
  }
  return undefined;
}

/**
 * Keeps the first row in view when the layout changes (ui/phone.ts), as when a tablet is turned: the cards scroll
 * with the window and the table in its frame, so neither has the other's place. `shown` and `how` are the rows
 * and the settings they are shown by.
 *
 * By the time a component hears of the change the styles have switched, so the row is noted beforehand: in the
 * frame after a scroll, which comes after the layout's change if the window's new size caused both.
 */
export function usePlaceKept(list: RefObject<HTMLElement | null>, phone: boolean, shown: unknown, how: unknown): void {
  const first = useRef<string>(undefined);
  /** Where the change left it. Until someone scrolls on, turning back is to find the same row, even if it couldn't come first. */
  const left = useRef<number[]>(undefined);
  const was = useRef(phone);

  useLayoutEffect(() => {
    if (was.current === phone) return;
    was.current = phone;
    const el = list.current;
    const row = el && rowIn(el, first.current);
    if (!row) return;
    const by = row.getBoundingClientRect().top - topOf(el, phone);
    if (phone) window.scrollBy({ top: by, behavior: 'instant' });
    else {
      el.scrollBy({ top: by, behavior: 'instant' });
      // A table within a page: its frame too, and not behind what stays over the page.
      el.scrollIntoView({ block: 'nearest' });
      const behind = pageTop(el) - el.getBoundingClientRect().top;
      if (behind > 0) el.closest('main')?.scrollBy({ top: -behind, behavior: 'instant' });
    }
    left.current = scrolled(el, phone);
  }, [list, phone]);

  useEffect(() => {
    let frame = 0;
    const note = () => {
      frame = 0;
      const el = list.current;
      if (!el || left.current?.every((by, i) => by === scrolled(el, phone)[i])) return;
      left.current = undefined;
      first.current = firstIn(el, phone);
    };
    const soon = () => {
      frame ||= requestAnimationFrame(note);
    };
    // Whichever box it is that scrolls: their events don't bubble.
    document.addEventListener('scroll', soon, { capture: true, passive: true });
    return () => {
      document.removeEventListener('scroll', soon, { capture: true });
      cancelAnimationFrame(frame);
    };
  }, [list, phone]);

  // Other rows, or in another order, at the same place.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      left.current = undefined;
      if (list.current) first.current = firstIn(list.current, was.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [list, shown, how]);
}
