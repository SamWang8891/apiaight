/** So soon after a tap (ms), and so near to it (px), another one is the second of a double tap. */
const SOON = 500;
const NEAR = 24;

let before: PointerEvent | undefined;
let last: PointerEvent | undefined;

/** Called once, as the app starts (main.tsx): keeps when and where the page was pressed. */
export function followTaps(): void {
  const onPress = (e: PointerEvent) => {
    before = last;
    last = e;
  };
  // What is typed between two taps sets them apart, however quick.
  const onInput = () => {
    last = undefined;
  };
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('input', onInput, true);
}

/**
 * Whether a click is the second of a double click or tap. For a button that comes up where the one pressed
 * before it was: it would be pressed without having been seen. A mouse's clicks are counted by the browser
 * (`detail`); a finger's are told by time and place as well, as WebKit counts each of them as a first. A
 * key's click has no count, and is never one.
 */
export function isSecondTap(click: { detail: number }): boolean {
  if (click.detail !== 1) return click.detail > 1;
  if (!before || last?.pointerType !== 'touch') return false;
  return last.timeStamp - before.timeStamp < SOON && Math.hypot(last.clientX - before.clientX, last.clientY - before.clientY) < NEAR;
}
