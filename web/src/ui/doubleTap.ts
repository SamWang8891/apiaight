/** So soon after a press (ms), and so near to it (px), another one is the second of a double tap. */
const SOON = 500;
const NEAR = 24;

let before: PointerEvent | undefined;
let last: PointerEvent | undefined;

/** Called once, as the app starts (main.tsx): keeps when and where the page was pressed. */
export function followTaps(): void {
  document.addEventListener(
    'pointerdown',
    (e) => {
      before = last;
      last = e;
    },
    true,
  );
}

/**
 * Whether a click is the second of a double click or tap. For a button that comes up where the one pressed
 * before it was: it would be pressed without having been seen. The browser's own count (`detail`) is not
 * enough, for a finger: WebKit counts each tap as a first. A key's click has no count, and is never one.
 */
export function isSecondTap(click: { detail: number }): boolean {
  if (click.detail !== 1) return click.detail > 1;
  return !!before && !!last && last.timeStamp - before.timeStamp < SOON && Math.hypot(last.clientX - before.clientX, last.clientY - before.clientY) < NEAR;
}
