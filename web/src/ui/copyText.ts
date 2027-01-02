import { t } from '../i18n';

/**
 * Puts `text` on the clipboard; throws with the reason when it can't. Browsers offer navigator.clipboard
 * only on a secure page (https, localhost, a file). On plain http the text is selected and copied as Ctrl+C
 * would copy it, within this one task, so it never shows. Focus stays where it is: an open dialog would
 * take it back. Browsers ask what has focus for the text, so the answer is given on the document, before a
 * focused field gives its own. Call it from the click itself: browsers let a page copy only then.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const selection = document.getSelection();
  const selected = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined;
  // A text field's caret is its own, and goes with the selection: without it, nothing can be typed on.
  const focused = document.activeElement;
  const field = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : undefined;
  const [from, to] = [field?.selectionStart ?? null, field?.selectionEnd ?? null];
  const source = document.createElement('pre');
  source.textContent = text;
  let asked = false;
  // The text itself, not how the selection reads, and with no formatted copy beside it.
  const answer = (e: ClipboardEvent) => {
    asked = true;
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener('copy', answer, true);
  document.body.append(source);
  selection?.selectAllChildren(source);
  const copied = document.execCommand('copy') && asked;
  document.removeEventListener('copy', answer, true);
  source.remove();
  selection?.removeAllRanges();
  if (selected) selection?.addRange(selected);
  if (from !== null) field?.setSelectionRange(from, to);
  if (!copied) throw new Error(t('ui.copy.refused'));
}
