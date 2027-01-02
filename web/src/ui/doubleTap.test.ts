import { beforeAll, describe, expect, it } from 'vitest';
import { followTaps, isSecondTap, isSecondTouch } from './doubleTap';

beforeAll(followTaps);

/** Presses at a place and a time (ms), as a pointer of that kind. */
function press(pointerType: string, at: number, x = 300, y = 200): void {
  const e = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperties(e, { pointerType: { value: pointerType }, timeStamp: { value: at } });
  document.body.dispatchEvent(e);
}

describe('isSecondTouch: a finger’s second tap, for what may be clicked several times in a row', () => {
  it('two taps in one place within half a second, whether the browser counts them together or not', () => {
    press('touch', 1000);
    expect(isSecondTouch({ detail: 1 })).toBe(false);
    press('touch', 1130, 304);
    expect(isSecondTouch({ detail: 1 })).toBe(true);
    expect(isSecondTouch({ detail: 2 })).toBe(true);
  });

  it('not two further apart in time, though the browser counts them together', () => {
    press('touch', 5000);
    press('touch', 5600);
    expect(isSecondTouch({ detail: 1 })).toBe(false);
    expect(isSecondTouch({ detail: 2 })).toBe(false);
  });

  it('not two in different places', () => {
    press('touch', 8000);
    press('touch', 8130, 300, 260);
    expect(isSecondTouch({ detail: 1 })).toBe(false);
  });

  it('not a mouse’s clicks, however many and quick; isSecondTap counts those too', () => {
    press('mouse', 10000);
    press('mouse', 10100);
    expect(isSecondTouch({ detail: 2 })).toBe(false);
    expect(isSecondTouch({ detail: 3 })).toBe(false);
    expect(isSecondTap({ detail: 2 })).toBe(true);
  });

  it('not a key, right after a double tap as well', () => {
    press('touch', 12000);
    press('touch', 12100);
    expect(isSecondTouch({ detail: 0 })).toBe(false);
  });
});
