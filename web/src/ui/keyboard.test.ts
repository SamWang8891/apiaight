import { afterEach, describe, expect, it, vi } from 'vitest';
import { followKeyboard } from './keyboard';

const root = document.documentElement;
const kept = () => [root.style.getPropertyValue('--seen-top'), root.style.getPropertyValue('--keyboard-h')];

/** A stand-in for what the browser says is seen of an 800px window; jsdom has none. */
function mockSeen() {
  const seen = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', seen);
  vi.stubGlobal('innerHeight', 800);
  return (height: number, offsetTop = 0, scale = 1, event = 'resize') => {
    Object.assign(seen, { height, offsetTop, scale });
    seen.dispatchEvent(new Event(event));
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  root.removeAttribute('style');
});

describe('what the on-screen keyboard covers', () => {
  it('is kept on <html> while it is up, and nothing is while it is down', () => {
    const see = mockSeen();
    followKeyboard();
    expect(kept()).toEqual(['', '']);
    see(470);
    expect(kept()).toEqual(['0px', '330px']);
    // iOS moves what is seen down to the field: less is covered below, and some is out of sight above.
    see(470, 120, 1, 'scroll');
    expect(kept()).toEqual(['120px', '210px']);
    see(800);
    expect(kept()).toEqual(['', '']);
  });

  it('leaves out a pinch: what is seen then is a part of the page, with nothing over the rest', () => {
    const see = mockSeen();
    followKeyboard();
    see(400, 100, 2);
    expect(kept()).toEqual(['', '']);
  });

  it('leaves out a few pixels (a browser’s bar on its way), and a window that is taller than it was', () => {
    const see = mockSeen();
    followKeyboard();
    see(780);
    expect(kept()).toEqual(['', '']);
    see(860);
    expect(kept()).toEqual(['', '']);
  });

  it('does nothing where the browser does not say', () => {
    expect(() => followKeyboard()).not.toThrow();
    expect(kept()).toEqual(['', '']);
  });
});
