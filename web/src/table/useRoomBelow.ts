import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { isSecondTap } from '../ui/doubleTap';
import { usePhone } from '../ui/phone';

/** What a list under a control wants: five rows of 44px and its edges. */
const ENOUGH = 240;

/**
 * Makes room for what is `open` under a control, on a phone: with less than that left below it (the phone
 * on its side, or once the on-screen keyboard is up), the page scrolls until the control is under the top
 * bar (its scroll-margin-top, shell.css).
 *
 * What opened is then where the control was. The props returned are for it: the second tap of the double one
 * that opened it does nothing there.
 */
export function useRoomBelow(control: RefObject<HTMLElement | null>, open: boolean): { onClickCapture: (e: MouseEvent) => void } {
  const phone = usePhone();
  /** Nothing in it has been tapped yet: later ones may follow each other as quickly as they like. */
  const untouched = useRef(false);
  useLayoutEffect(() => {
    untouched.current = open;
  }, [open]);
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
  return {
    onClickCapture: (e) => {
      const first = untouched.current;
      untouched.current = false;
      if (!first || !isSecondTap(e)) return;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
