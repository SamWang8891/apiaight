/** Less than this is no keyboard: a browser's bar on its way, a rounded pixel. */
const LEAST = 40;

/**
 * What the on-screen keyboard covers, kept on <html> while it is up, for what stands still over a page: a
 * dialog fits itself between the two (ui/overlay.css), and a toast shows above the keyboard.
 *   --seen-top     how far what is seen has moved down from the window's top
 *   --keyboard-h   how much of the window's bottom is covered
 * Android makes the page itself smaller (interactive-widget in index.html), so there nothing is covered;
 * iOS leaves the page its size under the keyboard, and says so in visualViewport only.
 */
export function followKeyboard(): void {
  const seen = window.visualViewport;
  if (!seen) return;
  const { style } = document.documentElement;
  const measure = () => {
    // Zoomed in by a pinch, what is seen is a part of the page, and nothing lies over the rest.
    const up = seen.scale < 1.05 && window.innerHeight - seen.height >= LEAST;
    const keep = (name: string, px: number) => (up ? style.setProperty(name, `${Math.round(px)}px`) : style.removeProperty(name));
    keep('--seen-top', seen.offsetTop);
    keep('--keyboard-h', Math.max(0, window.innerHeight - seen.offsetTop - seen.height));
  };
  measure();
  seen.addEventListener('resize', measure);
  seen.addEventListener('scroll', measure);
}
