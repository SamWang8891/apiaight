import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePlaceInEditor } from './usePlaceInEditor';

function Page() {
  const ref = useRef<HTMLDivElement>(null);
  usePlaceInEditor(ref, true);
  return (
    <div ref={ref}>
      <input aria-label="Host" />
    </div>
  );
}

/** Two frames: what follows a change is done in the next one. */
const frames = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** How wide the page is laid out, and how much of that one sees: less of it when zoomed in with two fingers. */
function widths(page: number, zoomedTo = page): void {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(page);
  vi.stubGlobal('innerWidth', zoomedTo);
  window.dispatchEvent(new Event('resize'));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.scrollTop = 0;
});

it('brings the field in use back in sight when the phone is turned, and leaves the page alone when it is zoomed', async () => {
  widths(390);
  render(<Page />);
  const host = screen.getByRole('textbox', { name: 'Host' });
  const at = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 300, 200, 32));
  act(() => host.focus());
  await frames();

  // Below what one sees, as after a turn: 768 px are seen in this test's window.
  at.mockReturnValue(new DOMRect(0, 2000, 200, 32));
  // WebKit's innerWidth follows the fingers.
  widths(390, 195);
  await frames();
  expect(document.documentElement.scrollTop).toBe(0);

  widths(844);
  await frames();
  expect(document.documentElement.scrollTop).toBeGreaterThan(1000);
});
