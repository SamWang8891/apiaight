import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followLayout, usePhone } from './phone';

const root = document.documentElement;

type Size = [width: number, height: number];

/** A window to resize, on a screen of its own size, pointed at with a finger or a mouse: it answers the layout's media queries. */
function mockWindow(size: Size, { screen = size, touch = false }: { screen?: Size; touch?: boolean } = {}) {
  let [width, height] = size;
  const asked: { matches: boolean; media: string; listeners: Set<() => void> }[] = [];
  const holdsPart = (media: string) =>
    media.split(' and ').every((part) => {
      const [, feature, value = ''] = /^\((.+): (.+)\)$/.exec(part) ?? [];
      if (feature === 'max-width') return width <= parseInt(value);
      if (feature === 'max-height') return height <= parseInt(value);
      if (feature === 'pointer') return value === (touch ? 'coarse' : 'fine');
      throw new Error(`no stand-in for ${part}`);
    });
  const holds = (media: string) => media.split(', ').some(holdsPart);
  vi.stubGlobal('screen', { width: screen[0], height: screen[1] });
  vi.stubGlobal('matchMedia', (media: string) => {
    const query = { matches: holds(media), media, listeners: new Set<() => void>() };
    asked.push(query);
    return Object.assign(query, { addEventListener: (_type: 'change', listener: () => void) => query.listeners.add(listener) });
  });
  return (...next: Size) => {
    [width, height] = next;
    const changed = asked.filter((query) => query.matches !== holds(query.media));
    for (const query of changed) query.matches = !query.matches;
    for (const query of changed) for (const listener of query.listeners) listener();
  };
}

afterEach(() => {
  delete root.dataset.layout;
  vi.unstubAllGlobals();
});

describe('the phone layout', () => {
  it.each<[string, Size, Parameters<typeof mockWindow>[1]]>([
    ['in a narrow window', [768, 900], { screen: [1920, 1080] }],
    ['on a phone', [390, 844], { touch: true }],
    ['on a phone on its side', [956, 440], { touch: true }],
    ['on a phone on its side whose screen does not turn with it (iOS)', [956, 440], { screen: [440, 956], touch: true }],
    ['on a large phone set to small text, on its side', [1138, 432], { screen: [1138, 512], touch: true }],
  ])('is on %s', (_where, size, on) => {
    mockWindow(size, on);
    followLayout();
    expect(root.dataset.layout).toBe('phone');
    expect(renderHook(() => usePhone()).result.current).toBe(true);
  });

  it.each<[string, Size, Parameters<typeof mockWindow>[1]]>([
    ['in a wider window', [769, 900], { screen: [1920, 1080] }],
    ['in a low one on a computer', [1280, 400], { screen: [1920, 1080] }],
    ['on a tablet on its side', [1280, 740], { screen: [1280, 800], touch: true }],
    ['on a small tablet on its side with its keyboard up', [960, 300], { screen: [960, 600], touch: true }],
  ])('is off %s', (_where, size, on) => {
    mockWindow(size, on);
    followLayout();
    expect(root.dataset.layout).toBe('desktop');
    expect(renderHook(() => usePhone()).result.current).toBe(false);
  });

  it('follows the window: styles and components change together', () => {
    const resize = mockWindow([390, 844], { screen: [1920, 1080] });
    followLayout();
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const phone = usePhone();
      seen.push(`${phone} ${root.dataset.layout}`);
      return phone;
    });
    act(() => resize(1000, 844));
    expect(result.current).toBe(false);
    act(() => resize(390, 844));
    expect(result.current).toBe(true);
    expect(seen).toEqual(['true phone', 'false desktop', 'true phone']);
  });

  // On Android the page gets lower as the keyboard comes up (index.html: interactive-widget).
  it('an on-screen keyboard changes nothing: a tablet keeps the desktop layout, a phone its own', () => {
    const tablet = mockWindow([1280, 740], { screen: [1280, 800], touch: true });
    followLayout();
    tablet(1280, 400);
    expect(root.dataset.layout).toBe('desktop');
    tablet(1280, 740);
    expect(root.dataset.layout).toBe('desktop');

    const phone = mockWindow([844, 390], { touch: true });
    followLayout();
    phone(844, 150);
    expect(root.dataset.layout).toBe('phone');
  });

  it('follows a phone that is turned past the width of a narrow window, and back', () => {
    const turn = mockWindow([390, 844], { touch: true });
    followLayout();
    for (const size of [[844, 390], [390, 844], [844, 390]] as Size[]) {
      turn(...size);
      expect(root.dataset.layout).toBe('phone');
    }
  });
});
