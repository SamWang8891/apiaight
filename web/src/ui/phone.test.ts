import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followLayout, usePhone } from './phone';

const root = document.documentElement;

/** A controllable stand-in for the layout's media query. */
function mockWindow(phone: boolean) {
  const listeners = new Set<() => void>();
  const query = { matches: phone, addEventListener: (_type: 'change', listener: () => void) => listeners.add(listener) };
  const matchMedia = vi.fn<(media: string) => typeof query>(() => query);
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    asked: () => matchMedia.mock.calls.map(([media]) => media),
    turn(next: boolean) {
      query.matches = next;
      for (const listener of listeners) listener();
    },
  };
}

afterEach(() => {
  delete root.dataset.layout;
  vi.unstubAllGlobals();
});

describe('the phone layout', () => {
  it('is on in a narrow window and on a phone on its side', () => {
    const win = mockWindow(true);
    followLayout();
    expect(win.asked()).toEqual(['(max-width: 768px), (max-height: 500px) and (pointer: coarse)']);
    expect(root.dataset.layout).toBe('phone');
    expect(renderHook(() => usePhone()).result.current).toBe(true);
  });

  it('is off otherwise', () => {
    mockWindow(false);
    followLayout();
    expect(root.dataset.layout).toBe('desktop');
    expect(renderHook(() => usePhone()).result.current).toBe(false);
  });

  it('follows the window: styles and components change together', () => {
    const win = mockWindow(true);
    followLayout();
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const phone = usePhone();
      seen.push(`${phone} ${root.dataset.layout}`);
      return phone;
    });
    act(() => win.turn(false));
    expect(result.current).toBe(false);
    act(() => win.turn(true));
    expect(result.current).toBe(true);
    expect(seen).toEqual(['true phone', 'false desktop', 'true phone']);
  });
});
