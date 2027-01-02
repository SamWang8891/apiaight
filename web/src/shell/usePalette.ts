import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router';
import { isObj } from '../api/sanitize';
import { useConnections } from '../connection/store';
import { rebuilt } from '../ui/dialogFocus';
import { usePhone } from '../ui/phone';
import { overlayOpen, usePaletteHotkey } from './usePaletteHotkey';

/** How the palette was left: 'dismiss' (Esc, a theme, a new tab) gives focus back; 'navigate' leaves it to the page opened. */
export type PaletteExit = 'dismiss' | 'navigate';

const SWITCH = 'apiaight.switchConnection';

/**
 * The router state of a navigation that switches to connection `id` once it is through: a leave
 * guard that holds the navigation holds the switch with it, and Stay cancels both.
 */
export const switchState = (id: string): Record<string, string> => ({ [SWITCH]: id });

const switchTarget = (state: unknown): string | undefined => (isObj(state) && typeof state[SWITCH] === 'string' ? state[SWITCH] : undefined);

/**
 * The palette's host, in the shell: whether it is open (Cmd/Ctrl-K, "/", the header button), where
 * focus goes when it closes (back to where it was; after a navigation, to `main` when the page left
 * it nowhere; after a navigation an editor's leave question held and the user answered Stay, back to
 * where it was, or to `main` when that element is gone: Task 16b, item 136), and the connection
 * switch a palette navigation asked for.
 */
export function usePalette(main: RefObject<HTMLElement | null>) {
  const [open, setOpen] = useState(false);
  const shown = useRef(false);
  const returnTo = useRef<HTMLElement | null>(null);
  const after = useRef<'restore' | 'page' | undefined>(undefined);

  const show = useCallback(() => {
    // Never over another overlay: it owns the keyboard, and a result chosen here would unmount it.
    if (shown.current || overlayOpen()) return;
    shown.current = true;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    after.current = undefined;
    setOpen(true);
  }, []);

  const close = useCallback((how: PaletteExit) => {
    if (!shown.current) return;
    shown.current = false;
    after.current = how === 'dismiss' ? 'restore' : 'page';
    setOpen(false);
  }, []);

  const toggle = useCallback(() => (shown.current ? close('dismiss') : show()), [close, show]);
  const isOpen = useCallback(() => shown.current, []);
  usePaletteHotkey(toggle, show, isOpen);

  /**
   * Focus back where it was before the palette opened, or to `main` when that leaves nothing focused:
   * the element is gone, was `body` (nothing had focus), or can no longer take focus (Task 16b, item
   * 136; fix round 2, M3).
   */
  const restore = useCallback(() => {
    const el = returnTo.current;
    if (el?.isConnected && el !== document.body) el.focus();
    if (nothingFocused()) main.current?.focus({ preventScroll: true });
  }, [main]);

  // Closed without leaving: focus goes back where it was (the kit Dialog has no trigger to return to).
  useEffect(() => {
    if (open || after.current !== 'restore') return;
    after.current = undefined;
    if (nothingFocused()) restore();
  }, [open, restore]);

  // A palette navigation went through: the page it opened takes focus, unless something on it has.
  const location = useLocation();
  useEffect(() => {
    if (after.current !== 'page') return;
    after.current = undefined;
    if (nothingFocused()) main.current?.focus({ preventScroll: true });
  }, [location.key, main]);

  // The layout changes under the open palette: the button it was opened with is another element by now.
  const phone = usePhone();
  useLayoutEffect(() => {
    const from = returnTo.current;
    if (from && !from.isConnected) returnTo.current = rebuilt(from) ?? from;
  }, [phone]);

  // On a phone the palette covers the page: the browser's Back, which would change only what nobody sees,
  // closes the palette with it.
  const byHistory = useNavigationType() === NavigationType.Pop;
  const at = useRef(location);
  useEffect(() => {
    const moved = at.current !== location;
    at.current = location;
    if (moved && byHistory && phone) close('dismiss');
  }, [location, byHistory, phone, close]);

  // A palette navigation the leave guard held: its question (a modal, in a portal on body) opens, and
  // when it closes with the page unchanged (Stay), focus goes back where it was before the palette,
  // or to `main` when that is gone. The question opened with nothing focused (the palette had gone),
  // so the kit's ConfirmDialog returns focus to `main` when it closes, and keeps focus this put
  // elsewhere first; so this acts only while focus is on `body` or `main`, and moves nothing else.
  // Ends with the navigation, or with that answer.
  const sawQuestion = useRef(false);
  useEffect(() => {
    if (open || after.current !== 'page') return;
    sawQuestion.current = false;
    const settle = () => {
      if (after.current !== 'page') return observer.disconnect();
      if (overlayOpen()) {
        sawQuestion.current = true;
        return;
      }
      if (!sawQuestion.current) return;
      after.current = undefined;
      observer.disconnect();
      if (nothingFocused() || document.activeElement === main.current) restore();
    };
    const observer = new MutationObserver(settle);
    observer.observe(document.body, { childList: true });
    settle();
    return () => observer.disconnect();
  }, [open, main, restore]);

  // A connection switch rides on its navigation (switchState): done once that navigation is through.
  const navigate = useNavigate();
  const { setActive } = useConnections();
  const target = switchTarget(location.state);
  useEffect(() => {
    if (target === undefined) return;
    void navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    setActive(target);
  }, [target, location.pathname, location.search, navigate, setActive]);

  return { open, show, close };
}

const nothingFocused = (): boolean => document.activeElement === null || document.activeElement === document.body;
