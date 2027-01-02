/**
 * Focuses what an action sends the focus to. On a phone a field stops clear of what covers the page's edges,
 * by its scroll margins (shell.css, editor.css), as everything else that takes focus does by itself: in a field
 * one types in, WebKit brings only the cursor into view, and the field may stay behind the bar or a toast.
 * With `preventScroll` the page stays where it is.
 */
export function focusInView(el: HTMLElement | null | undefined, options?: FocusOptions): void {
  el?.focus(options);
  if (options?.preventScroll || document.documentElement.dataset.layout !== 'phone' || !el?.matches('input, textarea') || document.activeElement !== el) return;
  el.scrollIntoView?.({ block: 'nearest' });
}
