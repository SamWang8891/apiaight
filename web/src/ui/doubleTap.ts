/** So soon after a tap (ms), and so near to it (px), another one is the second of a double tap. */
export const SOON = 500;
const NEAR = 24;
/** How long (ms) the later ones of a quick row of presses go with the first: who presses on after that means what is there by then. */
const LONGEST = 1000;
/** How long (ms) a press may be held and still be the one a click came from. */
const HELD = 1000;

/**
 * What goes as it is pressed, and has a list under it: the buttons around the rows, a dialog and the page beside
 * it. Not the layer under an open menu (TapShield.tsx): one who closes that by a tap may go on at once.
 */
const COVERS = '.tbl button, [role="dialog"], [role="alertdialog"], .ui-overlay, .shell-scrim';

/** What a press was on: the row of a list, or one of these. And where that was, of a row or a button, and when. */
interface Start {
  on: Element | null;
  box: DOMRect | undefined;
  at: number;
}

let before: PointerEvent | undefined;
let last: PointerEvent | undefined;
/** The first of the presses that came quickly one after the other in one place, the one of those before them, and how many they are. */
let start: Start | undefined;
let startBefore: Start | undefined;
let run = 0;
let presses = 0;
let touched = false;
/** When the page was last pressed, how many presses no click has come from yet, and whether the click under way came from one. */
let pressedAt = -Infinity;
let unclicked = 0;
let ownPress = false;

function startOf({ target, timeStamp }: PointerEvent): Start {
  const on = target instanceof Element ? (target.closest('[data-row]') ?? target.closest(COVERS)) : null;
  return { on, box: on?.matches('[data-row], button') ? on.getBoundingClientRect() : undefined, at: timeStamp };
}

/** Whether a press goes on with the ones before it: soon after the last one, where a finger was, or where what the first was on was then. */
function goesOn(e: PointerEvent): boolean {
  if (!last || !start || e.timeStamp - last.timeStamp >= SOON || e.timeStamp - start.at >= LONGEST) return false;
  if (e.pointerType === 'touch' && last.pointerType === 'touch' && Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) < NEAR) return true;
  const { box } = start;
  return !!box && e.clientX >= box.left && e.clientX < box.right && e.clientY >= box.top && e.clientY < box.bottom;
}

/** Called once, as the app starts (main.tsx): keeps when, where and with what the page was pressed. */
export function followTaps(): void {
  const onPress = (e: PointerEvent) => {
    const on = goesOn(e);
    startBefore = start;
    if (!on) start = startOf(e);
    run = on ? run + 1 : 1;
    before = last;
    last = e;
    presses++;
    unclicked = e.timeStamp - pressedAt < HELD ? unclicked + 1 : 1;
    pressedAt = e.timeStamp;
    touched = e.pointerType !== 'mouse';
  };
  // The system may allow a mouse more time for a double click than half a second.
  const onMouse = (e: MouseEvent) => {
    if (e.detail < 2 || run > 1 || !before || !start || !startBefore || start.at - startBefore.at >= LONGEST) return;
    start = startBefore;
    run = 2;
  };
  // What is typed between two taps sets them apart, however quick. So does scrolling, by the wheel (not by the few
  // pixels of a finger that only rests on it) or by a finger, whose press the browser then takes back.
  const setApart = () => {
    last = undefined;
  };
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaY) >= NEAR) setApart();
  };
  const onCancel = () => {
    setApart();
    unclicked = 0;
  };
  // Before anyone asks about the click (wasPressed). A key's has no count, and leaves a press its own.
  const onClick = (e: MouseEvent) => {
    if (e.detail === 0) return;
    ownPress = unclicked > 0 && e.timeStamp - pressedAt < HELD;
    if (ownPress) unclicked--;
  };
  document.addEventListener('pointerdown', onPress, true);
  document.addEventListener('mousedown', onMouse, true);
  document.addEventListener('input', setApart, true);
  document.addEventListener('wheel', onWheel, { capture: true, passive: true });
  document.addEventListener('pointercancel', onCancel, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', () => (touched = false), true);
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

/**
 * Whether a click is the second of a finger's double tap. For a button that may well be clicked several times
 * in a row, as the Remove of a list, where the next entry comes up in place of the one removed: a mouse's
 * clicks all count there, however quick, and a finger's do from half a second on.
 */
export function isSecondTouch(click: { detail: number }): boolean {
  return last?.pointerType === 'touch' && !!before && last.timeStamp - before.timeStamp < SOON && isSecondTap(click);
}

/**
 * For a click that is not the first of a quick row of them in one place: what the first one was on, a row of a
 * list or what goes when it is pressed (COVERS). Rows move as soon as one of them is changed, and the next one comes up under the
 * pointer. A key's click is never one of these.
 */
export function firstPressed(click: { detail: number }): Element | null {
  return click.detail !== 0 && run > 1 ? (start?.on ?? null) : null;
}

/**
 * Whether the click under way came from a mouse or a finger that pressed the page. A key's has no count; a click by
 * assistive technology may have one, like a mouse's, but no press of its own: what was pressed earlier says nothing of it.
 */
export function wasPressed(click: { detail: number }): boolean {
  return click.detail !== 0 && ownPress;
}

/** How often the page has been pressed so far. What comes up keeps it, for `isStrayTap`. */
export function pressesSoFar(): number {
  return presses;
}

/** Whether a click is a second tap whose first came before what it lands on, which came up after `since` presses. */
export function isStrayTap(click: { detail: number }, since: number): boolean {
  return isSecondTap(click) && since >= presses - 1;
}

/** Whether the page was last used with a finger, not with a mouse or a key: a field given focus now brings up the on-screen keyboard. */
export function byTouch(): boolean {
  return touched;
}
