import { t } from '../i18n';

/**
 * Puts `text` on the clipboard; throws with the reason when it can't. Browsers offer navigator.clipboard
 * only on a secure page (https, localhost, a file). On plain http the text is selected and copied as Ctrl+C
 * would copy it, within this one task, so it never shows. Focus stays where it is: an open dialog would
 * take it back. Call it from the click itself: browsers let a page copy only then.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const selection = document.getSelection();
  const selected = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
  const source = document.createElement('pre');
  source.textContent = text;
  // The text itself, not how the selection reads, and with no formatted copy beside it.
  source.addEventListener('copy', (e) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
  });
  document.body.append(source);
  selection?.selectAllChildren(source);
  const copied = document.execCommand('copy');
  source.remove();
  selection?.removeAllRanges();
  if (selected) selection?.addRange(selected);
  if (!copied) throw new Error(t('ui.copy.refused'));
}
