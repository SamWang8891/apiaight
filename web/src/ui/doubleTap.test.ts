import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { firstPressed, followTaps, isSecondTap, isSecondTouch, wasPressed } from './doubleTap';

beforeAll(followTaps);

/** Presses at a place and a time (ms), as a pointer of that kind. */
function press(pointerType: string, at: number, x = 300, y = 200, on: Element = document.body): void {
  const e = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: y });
  Object.defineProperties(e, { pointerType: { value: pointerType }, timeStamp: { value: at } });
  on.dispatchEvent(e);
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

describe('firstPressed: what the first of a quick row of presses was on', () => {
  afterEach(() => document.body.replaceChildren());

  /** Rows of 40px under each other, each with a switch, and a button below them. */
  function list(...names: string[]) {
    document.body.innerHTML = `<div class="tbl">${names.map((name) => `<div data-row="${name}"><button></button></div>`).join('')}<button class="below"></button></div>`;
    const all = [...document.querySelectorAll<HTMLElement>('[data-row], .below')];
    const place = () => all.filter((el) => el.isConnected).forEach((el, i) => (el.getBoundingClientRect = () => new DOMRect(0, i * 40, 800, 40)));
    place();
    return {
      row: (name: string) => all.find((el) => el.dataset.row === name)!,
      below: all.at(-1)!,
      /** What a press on the n-th of them is on: its switch. */
      at: (n: number) => all.filter((el) => el.isConnected)[n]!.querySelector('button') ?? all.at(-1)!,
      leaves: (name: string) => {
        all.find((el) => el.dataset.row === name)!.remove();
        place();
      },
    };
  }
  const CLICK = { detail: 1 };
  let now = 20_000;
  const later = (ms: number) => (now += ms);

  it.each(['mouse', 'touch'])('a row that has left since: of each press that follows soon, for a second at most, by a %s', (pointer) => {
    const { row, at, leaves } = list('a', 'b', 'c');
    press(pointer, later(1000), 300, 20, at(0));
    expect(firstPressed(CLICK)).toBeNull();
    leaves('a');
    for (let i = 0; i < 2; i++) {
      press(pointer, later(400), 303, 22, at(0));
      expect(firstPressed(CLICK)).toBe(row('a'));
    }
    // Whoever presses on and on means what is there by then. It is a first press again.
    press(pointer, later(400), 303, 22, at(0));
    expect(firstPressed(CLICK)).toBeNull();
    leaves('b');
    press(pointer, later(400), 303, 22, at(0));
    expect(firstPressed(CLICK)).toBe(row('b'));
    press(pointer, later(600), 303, 22, at(0));
    expect(firstPressed(CLICK)).toBeNull();
  });

  it('anywhere in what was its place, as a mouse may move on meanwhile', () => {
    const { row, at, leaves } = list('a', 'b', 'c');
    press('mouse', later(1000), 300, 20, at(0));
    leaves('a');
    press('mouse', later(200), 700, 5, at(0));
    expect(firstPressed(CLICK)).toBe(row('a'));
  });

  it('none for presses in different places, however quick: each row has its own', () => {
    const { at } = list('a', 'b', 'c');
    for (const pointer of ['mouse', 'touch']) {
      later(1000);
      for (const n of [0, 1, 2]) {
        press(pointer, later(60), 300, n * 40 + 20, at(n));
        expect(firstPressed(CLICK), `${pointer}, row ${n}`).toBeNull();
      }
    }
    // By a mouse also where two rows meet.
    press('mouse', later(1000), 300, 38, at(0));
    press('mouse', later(60), 300, 42, at(1));
    expect(firstPressed(CLICK)).toBeNull();
  });

  it('the row itself while it stays', () => {
    const { row, at } = list('a', 'b');
    press('mouse', later(1000), 300, 20, at(0));
    press('mouse', later(200), 300, 20, at(0));
    expect(firstPressed(CLICK)).toBe(row('a'));
  });

  it('a button around the rows, which goes as they are changed', () => {
    const { below, at } = list('a', 'b');
    press('mouse', later(1000), 300, 100, below);
    press('mouse', later(200), 300, 100, at(1));
    expect(firstPressed(CLICK)).toBe(below);
  });

  it('a dialog or the page beside it, for a second press in the same place only; not the layer under an open menu', () => {
    const { at } = list('a', 'b');
    for (const [html, found] of [
      ['<div class="ui-overlay"><div role="alertdialog"><button></button></div></div>', true],
      ['<div class="shell-scrim"></div>', true],
      ['<div class="ui-shield"></div>', false],
    ] as const) {
      document.body.insertAdjacentHTML('beforeend', html);
      const over = document.body.lastElementChild!;
      over.getBoundingClientRect = () => new DOMRect(0, 0, 800, 800);
      const pressed = over.querySelector('button') ?? over;
      press('touch', later(1000), 300, 20, pressed);
      over.remove();
      press('touch', later(200), 304, 22, at(0));
      expect(firstPressed(CLICK) !== null, html).toBe(found);
      press('touch', later(1000), 300, 20, pressed);
      press('touch', later(200), 300, 60, at(1));
      expect(firstPressed(CLICK), html).toBeNull();
    }
  });

  it('also of a double click that the system allows more time', () => {
    const { row, at, leaves } = list('a', 'b', 'c');
    press('mouse', later(1000), 300, 20, at(0));
    leaves('a');
    press('mouse', later(800), 300, 20, at(0));
    at(0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 2 }));
    expect(firstPressed({ detail: 2 })).toBe(row('a'));
    // It goes on counting, but not the row that long.
    press('mouse', later(800), 300, 20, at(0));
    at(0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 3 }));
    expect(firstPressed({ detail: 3 })).toBeNull();
  });

  it('none after the page was scrolled in between; a finger that only trembles on the wheel scrolls nothing', () => {
    const { row, at, leaves } = list('a', 'b', 'c');
    const again = (after: Event | undefined) => {
      press('mouse', later(1000), 300, 20, at(0));
      if (after) at(0).dispatchEvent(after);
      press('mouse', later(300), 300, 20, at(0));
      at(0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 2 }));
      return firstPressed({ detail: 2 });
    };
    expect(again(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }))).toBeNull();
    expect(again(new WheelEvent('wheel', { bubbles: true, deltaY: -3 }))).toBe(row('a'));
    // The browser takes a finger's press back as it begins to scroll by it.
    expect(again(new Event('pointercancel', { bubbles: true }))).toBeNull();
    leaves('a');
    expect(again(undefined)).toBe(row('b'));
  });

  it('none for a key', () => {
    const { at } = list('a', 'b');
    press('mouse', later(1000), 300, 20, at(0));
    press('mouse', later(100), 300, 20, at(0));
    expect(firstPressed({ detail: 0 })).toBeNull();
  });
});

describe('wasPressed: whether a click came from a press on the page', () => {
  /** A click at that time, and what is told of it, to everyone who asks. */
  function click(at: number, detail = 1): boolean {
    const e = new MouseEvent('click', { bubbles: true, detail });
    Object.defineProperty(e, 'timeStamp', { value: at });
    document.body.dispatchEvent(e);
    expect(wasPressed(e)).toBe(wasPressed(e));
    return wasPressed(e);
  }

  it('each press has one click: another one, as of assistive technology, has none, however soon', () => {
    press('mouse', 500_000);
    expect(click(500_080)).toBe(true);
    for (const at of [500_150, 500_300, 500_450]) expect(click(at)).toBe(false);
  });

  it('two presses before their clicks, as on a busy page: both', () => {
    press('touch', 510_000);
    press('touch', 510_200);
    expect([click(510_210), click(510_220), click(510_230)]).toEqual([true, true, false]);
  });

  it('a key’s click has none, and leaves a press its own', () => {
    press('mouse', 520_000);
    expect(click(520_050, 0)).toBe(false);
    expect(click(520_100)).toBe(true);
  });

  it('a press that no click came from is not taken for a later one’s: a finger that scrolled, or one long ago', () => {
    press('touch', 530_000);
    document.body.dispatchEvent(new Event('pointercancel', { bubbles: true }));
    expect(click(530_200)).toBe(false);
    press('mouse', 540_000);
    expect(click(541_000)).toBe(false);
    press('mouse', 541_100);
    expect([click(541_150), click(541_200)]).toEqual([true, false]);
  });

  it('a press is its click’s though the wheel was turned, or something typed, before it was let go', () => {
    press('mouse', 550_000);
    document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }));
    document.body.dispatchEvent(new Event('input', { bubbles: true }));
    expect(click(550_100)).toBe(true);
  });
});
