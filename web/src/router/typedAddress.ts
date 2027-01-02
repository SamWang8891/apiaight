// An address typed in the address bar, or a bookmark of the app, changes the hash without the router: the
// browser adds a history entry of its own, without the index the router keeps in its entries (`idx` in
// history.state). By that index the router knows how far a move went, and it holds one for a question by
// going back as far. Without it a change is never held, so an editor's unsaved work went without a
// question, and Back from such an entry goes the wrong way. So the entry gets the index it would have had.
// It gets a key too, which the router makes for each of its own: without one they all go by "default", and
// each opens at the place, and on the page of its list, that the one before it was left at.

/** The entry of the browser's history it is on: its index, as the router counts, and its address. */
let at = { index: 0, href: '' };
let listening = false;

const indexNow = () => (window.history.state as { idx?: number | null } | null)?.idx;

/** To be called when the router may have moved to another entry, which the browser doesn't tell of. */
export function noteEntry(): void {
  at = { index: indexNow() ?? at.index, href: window.location.href };
}

/**
 * Numbers the history entries the router did not make. To be called before a router is created: Chromium
 * calls the window's listeners in the order they were added, capturing or not, and this one has to come
 * before the router's.
 */
export function numberTypedEntries(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('popstate', () => {
    if (indexNow() == null) {
      // The address the page has already (its bookmark) takes its entry's place; another one comes after it.
      const idx = window.location.href === at.href ? at.index : at.index + 1;
      window.history.replaceState({ ...window.history.state, idx, key: Math.random().toString(36).slice(2, 10) }, '');
    }
    noteEntry();
  });
}
