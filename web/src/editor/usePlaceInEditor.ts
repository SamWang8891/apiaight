import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { codeLines } from '../ui/codeLines';

/** What is one part of a page whatever it holds, as a text is. A code editor is one too, and tells of its lines itself (ui/codeLines.ts). */
const PARTS = 'a, button, input, select, svg, textarea';
/** A list keeps its own place, by its rows (table/usePlaceKept.ts). */
const LIST = '.tbl-scroll';
/** So many parts are noted: the first one may be a tool that the other layout has elsewhere, and builds anew. */
const ENOUGH = 8;
/** A few lines of text (px). */
const LINES = 48;
/** What is in use keeps so far (px) from the edges of what is seen: no more than a code editor keeps by itself. */
const AIR = 4;

interface Box {
  top: number;
  bottom: number;
}

/** A part of the page, or the line in a code editor that starts at `line`. */
interface Anchor {
  el: Element;
  line?: number;
  /** How far under the editor's bar it began, and a line under the top of its own frame. */
  from: number;
  within: number;
}

interface Place {
  phone: boolean;
  /** What came first and after it. None where a list did, or is what one scrolled. At the page's very beginning that is what stays. */
  first: Anchor[] | 'beginning';
  /** What was in use, if it was in sight. */
  inUse?: Element;
}

/** What scrolls: the window on a phone, else the area the page is in. */
const scrollerOf = (body: Element, phone: boolean): Element => (phone ? document.documentElement : (body.closest('main') ?? document.documentElement));

/** What one sees of the page: under the editor's bar, and above the keyboard. */
function seen(body: Element): Box {
  const bar = body.parentElement?.querySelector('.ed-head');
  const visual = window.visualViewport;
  return { top: bar?.getBoundingClientRect().bottom ?? 0, bottom: visual ? visual.offsetTop + visual.height : window.innerHeight };
}

const middle = ({ top, bottom }: Box): number => (top + bottom) / 2;
const isIn = (box: Box, view: Box): boolean => middle(box) > view.top && middle(box) < view.bottom;
const frameOf = (editor: Element): Element | null => editor.querySelector('.cm-scroller');
const boxOf = ({ el, line }: Pick<Anchor, 'el' | 'line'>): Box => (line === undefined ? undefined : codeLines.get(el)?.boxOf(line)) ?? el.getBoundingClientRect();

/** The first parts in view, in the page's order: each at least half, or a few lines of it. */
function partsIn(root: Element, view: Box, found: Element[] = []): Element[] {
  for (const el of root.children) {
    if (found.length >= ENOUGH) break;
    const box = el.getBoundingClientRect();
    const boxed = box.width > 1 && box.height > 1;
    if (boxed && (box.bottom <= view.top || box.top >= view.bottom)) continue;
    const scrolls = codeLines.has(el) || el.matches(LIST);
    const whole = scrolls || el.matches(PARTS) || [...el.childNodes].some((node) => node instanceof Text && node.data.trim() !== '');
    if (!whole) partsIn(el, view, found);
    else if (boxed && (scrolls || middle(box) > view.top || box.bottom > view.top + LINES)) found.push(el);
  }
  return found;
}

/** What has the focus in there: an element, or in a code editor the line with the cursor. */
function inUse(body: Element): Pick<Anchor, 'el' | 'line'> | undefined {
  const el = document.activeElement;
  if (!el || !body.contains(el) || el.closest(LIST)) return undefined;
  const editor = el.closest('.cm-editor');
  const line = editor ? codeLines.get(editor)?.cursor() : undefined;
  return editor && line !== undefined ? { el: editor, line } : { el };
}

/** `scrolled`: what was scrolled last. */
function placeIn(body: Element, phone: boolean, scrolled: Element | undefined): Place {
  const view = seen(body);
  const anchorAt = (el: Element): Anchor => {
    const frame = codeLines.has(el) ? frameOf(el) : null;
    if (!frame) return { el, from: el.getBoundingClientRect().top - view.top, within: 0 };
    const edge = frame.getBoundingClientRect().top;
    const line = codeLines.get(el)!.lineBelow(Math.max(view.top, edge));
    const { top } = boxOf({ el, line });
    return { el, line, from: top - view.top, within: top - edge };
  };
  const used = inUse(body);
  const frame = used?.line === undefined ? undefined : frameOf(used.el)?.getBoundingClientRect();
  const box = used && boxOf(used);
  const place: Place = { phone, first: [], inUse: box && isIn(box, view) && (!frame || isIn(box, frame)) ? used.el : undefined };
  const list = scrolled?.closest(LIST);
  if (list && body.contains(list)) return place;
  // One who scrolls in a code editor's own frame reads there, wherever the page is.
  const editor = scrolled?.closest('.cm-editor');
  const reading = editor && codeLines.has(editor) && body.contains(editor) && partsIn(editor.parentElement!, view).includes(editor) ? [editor] : [];
  if (reading.length === 0 && scrollerOf(body, phone).scrollTop <= 0) return { ...place, first: 'beginning' };
  const parts = [...reading, ...partsIn(body, view)];
  return parts[0]?.matches(LIST) ? place : { ...place, first: parts.filter((el) => !el.matches(LIST)).map(anchorAt) };
}

/** How far to scroll for a box to be in view: no further than needed, and its top rather than its bottom. */
function wayTo({ top, bottom }: Box, view: Box): number {
  const over = top - (view.top + AIR);
  if (over < 0) return over;
  return Math.max(0, Math.min(over, bottom - (view.bottom - AIR)));
}

const scrollOn = (el: Element, top: number): void => {
  // Less than that is rounding.
  if (Math.abs(top) >= 0.5) el.scrollTop += top;
};

/** Scrolls so that what came first does again, and what was in use is in sight. */
function goTo(place: Place, body: Element, phone: boolean): void {
  const page = scrollerOf(body, phone);
  if (place.first === 'beginning') page.scrollTop = 0;
  else {
    const anchor = place.first.find(({ el }) => el.isConnected && el.getClientRects().length > 0);
    if (anchor) {
      // Back in the layout it was noted in, to the pixel; in the other one not cut off, and a line right under the bar.
      const same = place.phone === phone;
      const from = same ? anchor.from : anchor.line === undefined ? Math.max(anchor.from, 0) : 0;
      const frame = anchor.line === undefined ? null : frameOf(anchor.el);
      if (frame) scrollOn(frame, boxOf(anchor).top - frame.getBoundingClientRect().top - (same ? anchor.within : 0));
      scrollOn(page, boxOf(anchor).top - seen(body).top - from);
    }
  }
  bringBack(place, body, phone);
}

/** Scrolls so that what was in use is in sight, if it is in use still. */
function bringBack(place: Place, body: Element, phone: boolean): void {
  const used = inUse(body);
  if (!used || used.el !== place.inUse) return;
  const frame = used.line === undefined ? null : frameOf(used.el);
  if (frame) scrollOn(frame, wayTo(boxOf(used), frame.getBoundingClientRect()));
  scrollOn(scrollerOf(body, phone), wayTo(boxOf(used), seen(body)));
}

/** How far everything is scrolled that a change of the layout scrolls. */
const offsets = (body: Element, phone: boolean): string => [scrollerOf(body, phone), ...body.querySelectorAll(`.cm-scroller, ${LIST}`)].map((el) => Math.round(el.scrollTop)).join();

/**
 * Keeps an editor's place when the layout changes (ui/phone.ts), as when a tablet is turned: the window scrolls
 * in one and an area of the page in the other, and the fields are in one column or two. What came first in view
 * does so again, and what is in use (the field with the focus, the line with the cursor) stays in sight.
 *
 * As for a list (table/usePlaceKept.ts) the place is noted beforehand, as the styles have switched by the time a
 * component hears of it; and until someone scrolls on, turning back finds the place there was. A list goes by its
 * rows, which the other layout builds anew; the parts of a form are the same elements in both.
 */
export function usePlaceInEditor(ref: RefObject<HTMLElement | null>, phone: boolean): void {
  const place = useRef<Place>(undefined);
  /** Where the change left it all; `'moving'` until it has. */
  const left = useRef<string>(undefined);
  const was = useRef(phone);
  const noteSoon = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    if (was.current === phone) return;
    was.current = phone;
    const body = ref.current;
    const kept = place.current;
    if (!body || !kept) return;
    left.current = 'moving';
    goTo(kept, body, phone);
    // Once more when all that follows the layout has: a code editor as high as the window lets it be.
    const frame = requestAnimationFrame(() => {
      goTo(kept, body, phone);
      left.current = offsets(body, phone);
    });
    return () => cancelAnimationFrame(frame);
  }, [ref, phone]);

  useEffect(() => {
    let frame = 0;
    let scrolled: Element | undefined;
    let width = document.documentElement.clientWidth;
    const note = () => {
      frame = 0;
      const body = ref.current;
      if (!body || left.current === 'moving') return;
      const now = placeIn(body, was.current, scrolled);
      const kept = place.current;
      const stands = kept && (typeof kept.first === 'string' || kept.first.length === 0 || kept.first.some(({ el }) => el.isConnected));
      if (stands && left.current === offsets(body, was.current)) place.current = { ...kept, inUse: now.inUse };
      else {
        left.current = undefined;
        place.current = now;
      }
    };
    const soon = () => {
      frame ||= requestAnimationFrame(note);
    };
    const onScroll = (e: Event) => {
      scrolled = e.target instanceof Element ? e.target : undefined;
      soon();
    };
    // A phone that is turned keeps the layout, and a browser what came first. What is in use may be too far down by then.
    // By the page's width: in WebKit the window's innerWidth changes with a zoom by two fingers as well.
    const onResize = () => {
      const kept = place.current;
      const now = document.documentElement.clientWidth;
      if (now === width) return;
      width = now;
      if (was.current && kept) requestAnimationFrame(() => was.current && ref.current && bringBack(kept, ref.current, true));
    };
    noteSoon.current = soon;
    // Whichever box it is that scrolls: their events don't bubble.
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('focusin', soon);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      document.removeEventListener('focusin', soon);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
    };
  }, [ref]);

  // Another tab, or the fields in place of the values they had while it was locked.
  useEffect(() => noteSoon.current?.());
}
