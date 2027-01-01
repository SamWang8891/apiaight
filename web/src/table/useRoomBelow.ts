import { useLayoutEffect, type RefObject } from 'react';
import { usePhone } from '../ui/phone';

/** What a list under a control wants: five rows of 44px and its edges. */
const ENOUGH = 240;

/**
 * Makes room for what is `open` under a control, on a phone: with less than that left below it (the phone
 * on its side, or once the on-screen keyboard is up), the page scrolls until the control is under the top
 * bar (its scroll-margin-top, toolbar.css).
 */
export function useRoomBelow(control: RefObject<HTMLElement | null>, open: boolean): void {
  const phone = usePhone();
  useLayoutEffect(() => {
    const screen = window.visualViewport;
    if (!phone || !open || !screen) return;
    const make = () => {
      const el = control.current;
      if (el && screen.offsetTop + screen.height - el.getBoundingClientRect().bottom < ENOUGH) el.scrollIntoView({ block: 'start' });
    };
    make();
    screen.addEventListener('resize', make);
    return () => screen.removeEventListener('resize', make);
  }, [phone, open, control]);
}
