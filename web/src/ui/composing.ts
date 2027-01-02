import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Whether a key belongs to an input method (Chinese, Japanese, Korean …): Enter accepts its candidate,
 * Escape cancels it, so neither is for the control the text is typed in, nor for the dialog around it.
 * Safari sends the key after the composition has ended, with key code 229.
 */
export function composing(e: KeyboardEvent | ReactKeyboardEvent): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  return native.isComposing || native.keyCode === 229;
}

/** An onEscapeKeyDown for a Radix layer: an Escape that belongs to an input method doesn't close it. */
export function keepWhileComposing(e: KeyboardEvent): void {
  if (composing(e)) e.preventDefault();
}
