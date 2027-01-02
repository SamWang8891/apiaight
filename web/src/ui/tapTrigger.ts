import { useRef, type MouseEvent, type PointerEvent } from 'react';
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
    onClick: (e: MouseEvent) => {
      // One that no pointer made (voice control) always counts: a mouse's own may never have come, taken by what opened under it.
      if (!byMouse.current || e.detail === 0) toggle();
      byMouse.current = false;
    },
  };
}
