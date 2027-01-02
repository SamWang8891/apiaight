import { useEffect, useRef } from 'react';
import { usePhone } from '../ui/phone';

/**
 * On a phone, the tap that closes what is open over the cards only closes it: each card is one big link, and
 * would open its object. `spent` says, as a press begins, whether it is such a one; its click then reaches
 * nothing. For what can't have the kit's layer under it (ui/TapShield.tsx), which covers all of the page.
 */
export function useTapSpent(spent: (on: Element) => boolean): void {
  const phone = usePhone();
  const ask = useRef(spent);
  useEffect(() => {
    ask.current = spent;
  });
  useEffect(() => {
    if (!phone) return;
    const swallow = (click: Event) => {
      forget();
      click.preventDefault();
      click.stopPropagation();
    };
    const forget = () => document.removeEventListener('click', swallow, true);
    const onPress = (e: PointerEvent) => {
      // The press before this one had no click: it was held too long.
      forget();
      if (e.target instanceof Element && ask.current(e.target)) document.addEventListener('click', swallow, true);
    };
    document.addEventListener('pointerdown', onPress, true);
    // A scroll takes the press over, and no click follows.
    document.addEventListener('pointercancel', forget, true);
    return () => {
      forget();
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('pointercancel', forget, true);
    };
  }, [phone]);
}
