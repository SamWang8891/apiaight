// What the phone specs share: a phone's screen and touch, and the measures every page on it has to pass.
import type { Locator, Page } from '@playwright/test';
import { afterFrames, expect } from './fixtures';

/** An upright phone: `test.use(PHONE)`. */
export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
/** The narrowest screen the layout is made for, for `page.setViewportSize`. */
export const NARROWEST = { width: 320, height: 568 } as const;
/** The phone on its side. */
export const ON_ITS_SIDE = { width: 844, height: 390 } as const;

/** Two quick taps on the middle of `where`, the second on whatever is there by then. */
export async function doubleTap(page: Page, where: Locator): Promise<void> {
  const box = (await where.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(150);
  await page.touchscreen.tap(x, y);
  // What they open has come, and a tap after this is one of its own (ui/doubleTap.ts).
  await page.waitForTimeout(600);
}

/** What the measures below find, as lines naming the element. Runs in the page. */
function measure(): { wide: string[]; cut: string[]; small: string[] } {
  const width = document.documentElement.clientWidth;
  const name = (el: Element) => {
    const text = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> ${JSON.stringify(text)}`;
  };
  // Drawn: has a box, is not for screen readers only (1px, clipped), and no ancestor hides it.
  const drawn = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && (el as HTMLElement).checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert], [hidden]');
  };
  // What scrolls sideways on purpose: the tabs, the filters, code, a comparison, an error's details. Any other box
  // that does (a dialog, a menu: made to scroll up and down) holds something that is too wide for it.
  const onPurpose = '[role="tablist"], .tbl-toolbar__filters, .cm-scroller, .ui-code__fallback, .ed-diff, .shell-error__message';
  const overflows = (el: Element) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
  const scrollsSideways = (el: Element) => {
    const at = el.closest(onPurpose);
    return at !== null && overflows(at);
  };

  const wide: string[] = [];
  if (document.documentElement.scrollWidth > width) wide.push(`the page: ${document.documentElement.scrollWidth}px on a ${width}px screen`);
  const cut: string[] = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (overflows(el) && !scrollsSideways(el) && drawn(el)) wide.push(`${name(el)} holds ${el.scrollWidth}px in ${el.clientWidth}px`);
    const ownText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
    if (!(ownText || el.matches('button, a, input, select, textarea, img, svg')) || !drawn(el) || scrollsSideways(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > width + 1 || r.left < -1) wide.push(`${name(el)} reaches from ${Math.round(r.left)} to ${Math.round(r.right)}px`);
    if (ownText && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') cut.push(name(el));
  }

  // A control's target: its box, or as far as a finger beside it still lands on it (its padding, a label, ::before).
  const small: string[] = [];
  /** Where all that had to scroll was: what is open over the page goes with it. */
  const places = new Map<Element, [number, number]>();
  const controls = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="switch"], [role="checkbox"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"]';
  for (const el of document.body.querySelectorAll<HTMLElement>(controls)) {
    // Behind an open dialog (which hides the page from a screen reader too) nothing is a target until it closes.
    if (!drawn(el) || el.matches(':disabled') || el.closest('[aria-hidden="true"]')) continue;
    // In running text and among a card's values a link or a small button keeps to its line.
    const least = el.closest('p, dd, li li, .ui-tooltip') ? 24 : 44;
    const r = el.getBoundingClientRect();
    if (r.width >= least && r.height >= least) continue;
    for (let at = el.parentElement; at; at = at.parentElement) if (!places.has(at)) places.set(at, [at.scrollLeft, at.scrollTop]);
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const at = el.getBoundingClientRect();
    const [x, y, reach] = [at.left + at.width / 2, at.top + at.height / 2, least / 2 - 1];
    const lands = (dx: number, dy: number) => {
      const [px, py] = [x + dx, y + dy];
      if (px < 0 || px >= width || py < 0 || py >= window.innerHeight) return true;
      const hit = document.elementFromPoint(px, py);
      // What an open menu, list or tooltip covers, or the layer under it that takes the tap closing it
      // (ui/TapShield.tsx), is not judged: it is free again once that closes.
      const over = hit?.closest('[data-radix-popper-content-wrapper], .ui-shield');
      if (over && !over.contains(el)) return true;
      return hit !== null && (el.contains(hit) || hit.closest('label')?.control === el || hit.closest('label')?.contains(el) === true);
    };
    // As far apart as its size asks. WebKit has a target up to a pixel beside where it is drawn.
    const spans = (right: number, down: number) => [0, -1, 1].some((by) => [by - reach, by + reach].every((d) => lands(right * d, down * d)));
    const [wideEnough, highEnough] = [r.width >= least || spans(1, 0), r.height >= least || spans(0, 1)];
    if (!wideEnough || !highEnough) small.push(`${name(el)} is ${Math.round(r.width)} × ${Math.round(r.height)}px, wants ${least}`);
  }
  for (const [el, [x, y]] of places) el.scrollTo(x, y);
  return { wide, cut, small };
}

/**
 * The page as it stands passes a phone's measures: nothing is wider than the screen, no text is cut off,
 * and every control is big enough for a finger (44px; 24px for links and small buttons among text).
 * `cutOff` names texts that may end in an ellipsis because the whole of them is on the page as well.
 */
export async function expectFits(page: Page, what: string, { cutOff }: { cutOff?: RegExp } = {}): Promise<void> {
  await afterFrames(page);
  const found = await page.evaluate(measure);
  expect.soft(found.wide, `${what}: wider than the screen`).toEqual([]);
  expect.soft(found.cut.filter((line) => !cutOff?.test(line)), `${what}: cut off`).toEqual([]);
  expect.soft(found.small, `${what}: too small for a finger`).toEqual([]);
}
