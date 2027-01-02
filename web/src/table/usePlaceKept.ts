import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { rowIn } from './rows';

/** What was in view of a list, as last noted. */
interface Seen {
  /** Whether any of it was: of several on a page, the first one that was keeps the page's place. */
  inView: boolean;
  /** The key of the row that came first. */
  row?: string;
  /** Nothing was scrolled: that is where any layout starts. */
  beginning?: boolean;
}

const seen = new WeakMap<Element, Seen>();

/** Where the first row goes: under the table's head, whose cells are what is sticky of it, or the bar over the cards (shell.css). */
function topOf(list: HTMLElement, phone: boolean): number {
  if (phone) return parseFloat(getComputedStyle(list).scrollMarginTop) || 0;
  return (list.querySelector('thead th') ?? list).getBoundingClientRect().bottom;
}

/** How far what scrolls has been scrolled: the window under the cards, the table's frame and the page around it. */
const scrolled = (list: HTMLElement, phone: boolean): number[] =>
  phone ? [window.scrollY] : [list.scrollTop, list.closest('main')?.scrollTop ?? 0];

/** The lower edge of what stays over the page as it scrolls: an editor's head, or the app's bar. */
const pageTop = (list: HTMLElement): number =>
  (list.closest('main')?.querySelector('header') ?? document.querySelector('header'))?.getBoundingClientRect().bottom ?? 0;

/** What is in view of it. Its first row there is at least half so, unless only one that is cut off more is left. */
function look(list: HTMLElement, phone: boolean): Seen {
  const over = pageTop(list);
  const box = list.getBoundingClientRect();
  const inView = box.bottom > over && box.top < window.innerHeight;
  if (!inView || scrolled(list, phone).every((by) => by <= 0)) return { inView, beginning: inView };
  const top = phone ? topOf(list, phone) : Math.max(topOf(list, phone), over);
  const bottom = Math.min(window.innerHeight, box.bottom);
  let cut: string | undefined;
  for (const row of list.querySelectorAll<HTMLElement>('[data-row]')) {
    const { top: from, bottom: to } = row.getBoundingClientRect();
    if (from >= bottom) break;
    if ((from + to) / 2 > top) return { inView, row: row.dataset.row };
    if (to > over) cut = row.dataset.row;
  }
  return { inView, row: cut };
}

/** Whether what came first on the page was this list's, not that of one above it. */
function cameFirst(list: HTMLElement): boolean {
  const lists = list.closest('main')?.querySelectorAll('.tbl-scroll') ?? [list];
  return [...lists].find((one) => seen.get(one)?.inView) === list;
}

/** Scrolls the list's own frame to the row that came first, and the page to the list if it is the one that keeps the page's place. */
function goTo(kept: Seen, list: HTMLElement, phone: boolean): void {
  const row = kept.row === undefined ? undefined : rowIn(list, kept.row);
  const way = (el: HTMLElement = list) => el.getBoundingClientRect().top - topOf(list, phone);
  if (row && !phone) list.scrollBy({ top: way(row), behavior: 'instant' });
  if (kept.beginning || !cameFirst(list)) return;
  if (phone) return window.scrollBy({ top: way(row), behavior: 'instant' });
  // A table within a page: its frame too, and not behind what stays over the page.
  const page = list.closest('main');
  const toTop = (el: HTMLElement) => page?.scrollBy({ top: el.getBoundingClientRect().top - pageTop(list), behavior: 'instant' });
  list.scrollIntoView({ block: 'nearest' });
  if (list.getBoundingClientRect().top < pageTop(list)) toTop(list);
  // Its last rows come first only as the page scrolls on, and so does a list without any.
  if (!row || way(row) >= 1) toTop(row ?? list);
}

/**
 * Keeps the first row in view when the layout changes (ui/phone.ts), as when a tablet is turned: the cards scroll
 * with the window and the table in its frame, so neither has the other's place. `shown` and `how` are the rows
 * and the settings they are shown by.
 *
 * In an editor's page the list that came first in view keeps the page's place, and the others only that in their
 * own frame. Where a part of the page came before any list, the editor has the last word (editor/usePlaceInEditor.ts).
 *
 * By the time a component hears of the change the styles have switched, so the row is noted beforehand: in the
 * frame after a scroll, which comes after the layout's change if the window's new size caused both.
 */
export function usePlaceKept(list: RefObject<HTMLElement | null>, phone: boolean, shown: unknown, how: unknown): void {
  /**
   * Where the change left it; `'moving'` until it has. Until someone scrolls on, turning back is to find the same
   * row, even if it couldn't come first.
   */
  const left = useRef<number[] | 'moving'>(undefined);
  const was = useRef(phone);

  useLayoutEffect(() => {
    if (was.current === phone) return;
    was.current = phone;
    const el = list.current;
    const kept = el && seen.get(el);
    if (!kept) return;
    left.current = 'moving';
    goTo(kept, el, phone);
    // Noted two frames on: in the next one the editor moves the page once more.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        left.current = scrolled(el, phone);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [list, phone]);

  useEffect(() => {
    let frame = 0;
    const note = () => {
      frame = 0;
      const el = list.current;
      if (!el || left.current === 'moving' || left.current?.every((by, i) => by === scrolled(el, phone)[i])) return;
      left.current = undefined;
      seen.set(el, look(el, phone));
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
      if (!list.current || left.current === 'moving') return;
      left.current = undefined;
      seen.set(list.current, look(list.current, was.current));
    });
    return () => cancelAnimationFrame(frame);
  }, [list, shown, how]);
}
