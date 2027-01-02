import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoomBelow } from './useRoomBelow';

// On a phone the page scrolls to make room for what opens under a control, when the phone lies on its
// side or the on-screen keyboard leaves too little.

const root = document.documentElement;
const scrolled = vi.fn();
let screen: EventTarget & { height: number; offsetTop: number };

/** A control whose lower edge is `bottom` px down the screen. */
function Control({ open, bottom }: { open: boolean; bottom: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useRoomBelow(ref, open);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        if (el) Object.assign(el, { scrollIntoView: scrolled, getBoundingClientRect: () => ({ bottom }) });
      }}
    />
  );
}

beforeEach(() => {
  root.dataset.layout = 'phone';
  screen = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 });
  vi.stubGlobal('visualViewport', screen);
});
afterEach(() => {
  delete root.dataset.layout;
  vi.unstubAllGlobals();
  scrolled.mockClear();
});

describe('room below a control on a phone', () => {
  it('is left as it is while there is enough, and made as the keyboard takes it', () => {
    render(<Control open bottom={170} />);
    expect(scrolled).not.toHaveBeenCalled();
    act(() => {
      screen.height = 380;
      screen.dispatchEvent(new Event('resize'));
    });
    expect(scrolled).toHaveBeenCalledExactlyOnceWith({ block: 'start' });
  });

  it('is made at once on a phone on its side, and only while something is open', () => {
    screen.height = 390;
    const { rerender } = render(<Control open={false} bottom={170} />);
    expect(scrolled).not.toHaveBeenCalled();
    rerender(<Control open bottom={170} />);
    expect(scrolled).toHaveBeenCalledTimes(1);
    rerender(<Control open={false} bottom={170} />);
    act(() => void screen.dispatchEvent(new Event('resize')));
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('is no matter on a desktop', () => {
    delete root.dataset.layout;
    screen.height = 300;
    render(<Control open bottom={170} />);
    expect(scrolled).not.toHaveBeenCalled();
  });
});
