import { act } from '@testing-library/react';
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
