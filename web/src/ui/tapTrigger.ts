import { useRef, type PointerEvent } from 'react';
import { usePhone } from './phone';

/**
 * What a menu's trigger (DropdownMenu.Trigger) needs on a phone. Radix opens the menu as the press begins,
 * and under a finger a scroll begins the same way; so there a finger opens it with the click that ends a
 * tap, which a scroll never makes. A mouse and the keyboard open it as elsewhere.
 */
export function useTapTrigger(toggle: () => void) {
  const phone = usePhone();
  /** The press that the next click ends was a mouse's: Radix has acted on it. */
  const byMouse = useRef(false);
  if (!phone) return {};
  return {
    onPointerDown: (e: PointerEvent) => {
      byMouse.current = e.pointerType === 'mouse';
      // Radix leaves a press alone that is prevented.
      if (!byMouse.current) e.preventDefault();
    },
    onClick: () => {
      if (!byMouse.current) toggle();
      byMouse.current = false;
    },
  };
}
