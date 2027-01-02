// Copy where the browser has no navigator.clipboard: a page served over plain http on a name other than
// localhost, as the container is out of the box (UI-12).
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { copyText } from './index';

const TEXT = '{\n  "uri": "/a  b",\n  "name": "<b>&amp;</b>"\n}\n';
/** What the browser's own copy puts on the clipboard: what a listener sets, else the selection as it reads. */
let copied: string | undefined;
let allowed = true;

beforeEach(() => {
  copied = undefined;
  allowed = true;
  vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
  // jsdom has none: this one does what browsers do for a copy, where the page may.
  document.execCommand = (command) => {
    if (command !== 'copy' || !allowed) return false;
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { setData: (_type: string, text: string) => (copied = text) } });
    const selection = document.getSelection();
    const focused = document.activeElement;
    // A text field with focus has a selection of its own, and is asked instead.
    const field = focused instanceof HTMLTextAreaElement ? focused : undefined;
    if ((field ?? selection?.anchorNode)?.dispatchEvent(event) && !field) copied = selection?.toString();
    return true;
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('copyText without navigator.clipboard', () => {
  it('copies the text as it is; focus, the selection and the page stay as they were', async () => {
    render(
      <>
        <p>some words</p>
        <button type="button">Copy</button>
      </>,
    );
    screen.getByRole('button').focus();
    document.getSelection()?.selectAllChildren(screen.getByText('some words'));
    const before = document.body.innerHTML;
    await copyText(TEXT);
    expect(copied).toBe(TEXT);
    expect(screen.getByRole('button')).toHaveFocus();
    expect(document.getSelection()?.toString()).toBe('some words');
    expect(document.body.innerHTML).toBe(before);
  });

  it('copies the text, and nothing else, while a text field has focus that answers a copy itself (a code editor does)', async () => {
    render(<textarea aria-label="field" onCopy={(e) => e.clipboardData.setData('text/plain', 'its own')} />);
    const field = screen.getByRole('textbox');
    field.focus();
    await copyText(TEXT);
    expect(copied).toBe(TEXT);
    expect(field).toHaveFocus();
  });

  it('says so when nothing was asked for a text to copy, whatever the browser answers', async () => {
    document.execCommand = () => true;
    await expect(copyText(TEXT)).rejects.toThrow(t('ui.copy.refused'));
  });

  it('says so when the browser refuses', async () => {
    allowed = false;
    const before = document.body.innerHTML;
    await expect(copyText(TEXT)).rejects.toThrow(t('ui.copy.refused'));
    expect(document.body.innerHTML).toBe(before);
  });
});
