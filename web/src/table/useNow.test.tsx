import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNow } from './useNow';

const NOW = Date.UTC(2026, 10, 14, 12);
const MINUTE = 60_000;

afterEach(() => vi.useRealTimers());

describe('useNow', () => {
  it('keeps what it makes of the time current, with one timer for all, and none once nothing shows one', () => {
    vi.useFakeTimers({ now: NOW });
    let renders = 0;
    function Minutes({ since }: { since: number }) {
      renders++;
      return <p>{useNow((now) => Math.floor((now - since) / MINUTE))}</p>;
    }
    const { container, unmount } = render(
      <>
        <Minutes since={NOW} />
        <Minutes since={NOW - 5 * MINUTE} />
      </>,
    );
    const shown = () => [...container.querySelectorAll('p')].map((p) => p.textContent);
    expect(shown()).toEqual(['0', '5']);
    expect(vi.getTimerCount()).toBe(1);
    act(() => void vi.advanceTimersByTime(3 * MINUTE));
    expect(shown()).toEqual(['3', '8']);
    // Only when it reads something else is it shown anew.
    const before = renders;
    act(() => void vi.advanceTimersByTime(MINUTE / 2));
    expect(renders).toBe(before);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
