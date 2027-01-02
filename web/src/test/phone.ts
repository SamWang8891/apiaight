import { act } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';
import { followLayout } from '../ui/phone';

/**
 * Puts the page on a phone through the layout's own switch (ui/phone.ts), and returns what turns it to the
 * desktop layout and back. In afterEach: vi.unstubAllGlobals(), and delete <html>'s data-layout.
 */
export function onPhone(): (phone: boolean) => void {
  const listeners = new Set<() => void>();
  const query = { matches: true, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: () => {} };
  vi.stubGlobal('matchMedia', () => query);
  followLayout();
  return (phone) =>
    act(() => {
      query.matches = phone;
      for (const listener of listeners) listener();
    });
}

/**
 * A double tap in one place, each on what is there by then. What tells the second one apart listens for both
 * (ui/doubleTap.ts): a test file calls followTaps() once, in beforeAll. Another one at once needs a place of its own.
 */
export async function tapTwice(user: UserEvent, there: () => Element, clientY = 200): Promise<void> {
  for (let i = 0; i < 2; i++) await user.pointer({ keys: '[TouchA]', target: there(), coords: { clientX: 300, clientY } });
}
