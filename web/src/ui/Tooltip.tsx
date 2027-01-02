import { Tooltip as RadixTooltip } from 'radix-ui';
import { cloneElement, useContext, useEffect, useRef, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { usePhone } from './phone';
import { TapRegion, TooltipsProvided, useTooltipsAvailable } from './tooltipContext';
import './overlay.css';

export interface TooltipProps {
  content: ReactNode;
  /** The element described; it must forward its ref and props (a Button, a native element). */
  children: ReactElement;
  /**
   * The trigger does nothing of its own (a "+3", a count, a time, a badge with a reason), so on a phone,
   * where nothing hovers, a tap on it opens this; a second one, a tap elsewhere or scrolling closes it. One
   * that is no control (a `time`, a `span`) is a button there. Elsewhere it changes nothing.
   */
  tap?: boolean;
}

/**
 * Shares the hover delay between tooltips: once one is open, moving to the next shows it at once.
 * Mount one near the root (the Shell does); every Tooltip needs one above it. Tooltips take no
 * pointer (overlay.css), so none is hovered into: one closes as the pointer leaves its control,
 * never lingering over a neighbour with its label (disableHoverableContent).
 */
export function TooltipProvider({ children }: { children: ReactNode }) {
  const phone = usePhone();
  const [region, setRegion] = useState<HTMLElement | null>(null);
  return (
    <RadixTooltip.Provider delayDuration={350} skipDelayDuration={200} disableHoverableContent>
      <TooltipsProvided.Provider value>
        <TapRegion.Provider value={region}>{children}</TapRegion.Provider>
      </TooltipsProvided.Provider>
      {phone && <div ref={setRegion} aria-live="polite" />}
    </RadixTooltip.Provider>
  );
}

/**
 * The label of an icon-only control as its tooltip (same text as its aria-label), where a
 * TooltipProvider is above; elsewhere (the Connect page, a component on its own) its native title.
 */
export function LabelTip({ label, children }: { label: string; children: ReactElement<{ title?: string }> }) {
  return useTooltipsAvailable() ? <Tooltip content={label}>{children}</Tooltip> : cloneElement(children, { title: label });
}

/**
 * Whether the last thing the user did was a key press rather than a pointer press: focus that follows
 * a key (Tab, or Enter opening a dialog) is the keyboard's, as the browser's focus ring judges it.
 */
let keyboard = false;
let listening = false;
function listen(): void {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('keydown', () => (keyboard = true), true);
  document.addEventListener('pointerdown', () => (keyboard = false), true);
}

/** Whether a trigger is a control by itself; a component (the kit's Button) is taken for one. */
const isControl = (trigger: ReactElement): boolean => typeof trigger.type !== 'string' || ['button', 'a'].includes(trigger.type);

/** Enter and Space on a trigger made a button (`tap`) press it, as on a real one. */
function clickByKey(e: ReactKeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.currentTarget.click();
}

/**
 * A short hint on hover and keyboard focus. Not for anything the user must read to proceed. Focus
 * that follows a click (a dialog focusing its first button, a menu handing focus back to its
 * trigger) opens nothing.
 */
export function Tooltip({ content, children, tap }: TooltipProps) {
  listen();
  const [open, setOpen] = useState(false);
  const byTap = usePhone() && tap === true;
  const region = useContext(TapRegion);
  // How the press a click ends began. Radix closes an open tooltip as the press begins, so the click can't
  // tell a second tap from a first by what is open then.
  const press = useRef<{ mouse: boolean; open: boolean } | undefined>(undefined);
  // Set by the trigger's focus, read by the open request Radix makes right after it.
  const byFocus = useRef<boolean | undefined>(undefined);
  // While open, the first Escape closes it and nothing else. Radix closes it only while it is the
  // highest layer; a toast raised since is higher and leaves the key unhandled (Toaster), and a
  // tooltip holds no focus for an overlay's content-level fallback to tell (ui/escape.ts). So it takes
  // the key itself, before anything bubbles, and marks it handled.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open]);
  // A tap elsewhere closes it as it begins. Radix waits for that tap's click, and iOS sends none for one on
  // plain text. A tap on the tooltip itself is its own (onClick below).
  useEffect(() => {
    if (!open || !byTap) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.ui-tooltip'))) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, byTap]);
  return (
    <RadixTooltip.Root
      open={open}
      onOpenChange={(next) => {
        const quiet = next && byFocus.current === false;
        byFocus.current = undefined;
        if (!quiet) setOpen(next);
      }}
    >
      <RadixTooltip.Trigger
        asChild
        onFocus={() => {
          byFocus.current = keyboard;
          // Only for the request this focus makes (Radix asks at once, or not at all after a press).
          queueMicrotask(() => {
            byFocus.current = undefined;
          });
        }}
        {...(byTap && {
          ...(isControl(children) ? {} : { role: 'button', tabIndex: 0, onKeyDown: clickByKey }),
          onPointerDown: (e) => {
            press.current = { mouse: e.pointerType === 'mouse', open };
          },
          onPointerCancel: () => {
            press.current = undefined;
          },
          onClick: (e) => {
            const began = press.current;
            press.current = undefined;
            // A mouse (a narrow window) hovers: its click closes, as on a desktop.
            if (began?.mouse) return;
            // Keeps Radix from closing it again, and tells what the trigger sits in (a card) that the tap is taken.
            e.preventDefault();
            setOpen(!(began?.open ?? open));
          },
        } satisfies ComponentProps<typeof RadixTooltip.Trigger>)}
      >
        {children}
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal container={byTap ? region : undefined}>
        <RadixTooltip.Content
          className={byTap ? 'ui-tooltip ui-tooltip--tap' : 'ui-tooltip'}
          sideOffset={6}
          collisionPadding={8}
          onClick={byTap ? () => setOpen(false) : undefined}
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
