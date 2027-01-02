import { redo, undo } from '@codemirror/commands';
import { gotoLine, openSearchPanel } from '@codemirror/search';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CodeEditor, Dialog, LockProvider } from './index';

// CodeMirror runs for real here; jsdom does no layout, so these tests stick to the document
// model: what is shown, and whether typing is let through.

async function editor(name: string): Promise<HTMLElement> {
  return screen.findByRole('textbox', { name });
}

describe('CodeEditor', () => {
  it('focus on the loading stand-in moves to the editor when it arrives, not to the page (fix round 1, R6.4)', async () => {
    render(<CodeEditor value="a: 1" language="yaml" onChange={() => {}} aria-label="While loading" />);
    const fallback = document.querySelector<HTMLElement>('.ui-code__fallback');
    // The first render of a test file shows the stand-in while CodeMirror's chunk loads.
    if (fallback) {
      fallback.focus();
      expect(fallback).toHaveFocus();
    }
    const content = await editor('While loading');
    if (fallback) expect(content).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('renders the value', async () => {
    render(<CodeEditor value={'{\n  "uri": "/v1/*"\n}'} language="json" onChange={() => {}} aria-label="Route JSON" />);
    const content = await editor('Route JSON');
    expect(content).toHaveTextContent('"uri": "/v1/*"');
  });

  it('emits the new text when typed into', async () => {
    const onChange = vi.fn<(v: string) => void>();
    const user = userEvent.setup();
    render(<CodeEditor value="" language="text" onChange={onChange} aria-label="Notes" />);
    await user.type(await editor('Notes'), 'hi');
    expect(onChange).toHaveBeenLastCalledWith('hi');
  });

  it('is described by the element aria-describedby names, while it names one', async () => {
    const shown = (describedBy?: string) => (
      <>
        <CodeEditor value="{" language="json" onChange={() => {}} aria-label="Body" aria-describedby={describedBy} />
        <p id="why">Not valid JSON</p>
      </>
    );
    const { rerender } = render(shown('why'));
    expect(await editor('Body')).toHaveAccessibleDescription('Not valid JSON');
    rerender(shown());
    expect(await editor('Body')).not.toHaveAccessibleDescription();
  });

  it('with readOnly, does not emit changes and says it is read-only', async () => {
    const onChange = vi.fn<(v: string) => void>();
    const user = userEvent.setup();
    render(<CodeEditor value="key: 1" language="yaml" readOnly onChange={onChange} aria-label="Config" />);
    const content = await editor('Config');
    expect(content).toHaveAttribute('aria-readonly', 'true');
    await user.type(content, 'zz');
    expect(onChange).not.toHaveBeenCalled();
    expect(content).toHaveTextContent('key: 1');
  });

  it('is read-only when locked', async () => {
    const onChange = vi.fn<(v: string) => void>();
    const user = userEvent.setup();
    render(
      <LockProvider locked>
        <CodeEditor value="return 1" language="lua" onChange={onChange} aria-label="Script" />
      </LockProvider>,
    );
    const content = await editor('Script');
    expect(content).toHaveAttribute('aria-readonly', 'true');
    await user.type(content, 'zz');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a new value from the parent without echoing it back', async () => {
    const onChange = vi.fn<(v: string) => void>();
    const { rerender } = render(<CodeEditor value="a" language="text" onChange={onChange} aria-label="Notes" />);
    await editor('Notes');
    rerender(<CodeEditor value="b" language="text" onChange={onChange} aria-label="Notes" />);
    expect(await editor('Notes')).toHaveTextContent(/^b$/);
    expect(onChange).not.toHaveBeenCalled();
  });

  // UI-16: a dialog takes Escape before anything in it does.
  describe('Escape in a dialog, with a panel of the editor open', () => {
    async function inDialog(open: (view: EditorView) => boolean) {
      const closed = vi.fn();
      const user = userEvent.setup();
      render(
        <Dialog open title="Route as JSON" onClose={closed}>
          <CodeEditor value="{}" language="json" readOnly onChange={() => {}} aria-label="JSON" />
        </Dialog>,
      );
      const content = await editor('JSON');
      const view = EditorView.findFromDOM(content);
      if (!view) throw new Error('no view');
      act(() => content.focus());
      act(() => void open(view));
      const panel = () => view.dom.querySelector<HTMLElement>('.cm-panel');
      expect(panel()).toBeInTheDocument();
      return { user, closed, content, panel };
    }

    it.each([
      ['search', openSearchPanel],
      ['go to line', gotoLine],
    ])('in %s: closes the panel and goes back to the text; the next one closes the dialog', async (_which, open) => {
      const { user, closed, content, panel } = await inDialog(open);
      const field = panel()?.querySelector('input') as HTMLInputElement;
      act(() => field.focus());
      // With its key code, as browsers send it (user-event does not): go to line looks at nothing else.
      fireEvent.keyDown(field, { key: 'Escape', keyCode: 27 });
      await waitFor(() => expect(panel()).not.toBeInTheDocument());
      expect(closed).not.toHaveBeenCalled();
      expect(content).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['while it composes', { isComposing: true }],
      ['in Safari, just after it (key code 229)', { keyCode: 229 }],
    ])('that an input method takes in the search field closes neither: %s', async (_when, its) => {
      const { closed, panel } = await inDialog(openSearchPanel);
      const field = panel()?.querySelector('input') as HTMLInputElement;
      act(() => field.focus());
      fireEvent.keyDown(field, { key: 'Escape', ...its });
      expect(panel()).toBeInTheDocument();
      expect(closed).not.toHaveBeenCalled();
    });

    it('in the text, with search open: closes search first', async () => {
      const { user, closed, content, panel } = await inDialog(openSearchPanel);
      act(() => content.focus());
      await user.keyboard('{Escape}');
      expect(panel()).not.toBeInTheDocument();
      expect(closed).not.toHaveBeenCalled();
    });
  });

  describe('a new value from the parent', () => {
    /** The editor with `value`, its CodeMirror view, and the same editor given another value. */
    async function edited(value: string) {
      const onChange = vi.fn<(v: string) => void>();
      const ui = (v: string) => <CodeEditor value={v} language="text" onChange={onChange} aria-label="Text" />;
      const { rerender } = render(ui(value));
      const view = EditorView.findFromDOM(await editor('Text'));
      if (!view) throw new Error('no view');
      const at = (text: string) => view.state.doc.toString().indexOf(text);
      return { onChange, view, at, text: () => view.state.doc.toString(), give: (v: string) => rerender(ui(v)) };
    }

    it('undo and redo never write pieces of the text that was there into the new one', async () => {
      const { onChange, view, text, at, give } = await edited('one\ntwo\nthree');
      // "two" is deleted, as with the keyboard; then the parent replaces the text (an upload, Format).
      act(() => view.dispatch({ changes: { from: at('two'), to: at('three') }, userEvent: 'delete' }));
      expect(onChange).toHaveBeenLastCalledWith('one\nthree');
      give('one\nthree');
      give('uno\ndue\ntre\nquattro');
      act(() => void undo(view));
      expect(text()).toBe('uno\ndue\ntre\nquattro');
      act(() => void redo(view));
      expect(text()).toBe('uno\ndue\ntre\nquattro');
      expect(onChange).toHaveBeenCalledTimes(1);
      // What is typed from here on can be undone.
      act(() => view.dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' }));
      act(() => void undo(view));
      expect(text()).toBe('uno\ndue\ntre\nquattro');
    });

    it('changes only the lines that differ: the cursor stays where it was in the others', async () => {
      const { view, text, at, give } = await edited('a: ••••\nb: 2\nc: ••••\nd: 4');
      act(() => view.dispatch({ selection: { anchor: at('b: 2') + 3 } }));
      give('a: a long secret\nb: 2\nc: another one\nd: 4');
      expect(text()).toBe('a: a long secret\nb: 2\nc: another one\nd: 4');
      expect(view.state.selection.main.head).toBe(at('b: 2') + 3);
    });

    it('with lines more or fewer, the text before and after the change is not touched', async () => {
      const { view, text, at, give } = await edited('{\n  "a": 1,\n  "b": 2\n}');
      act(() => view.dispatch({ selection: { anchor: at('"b"') } }));
      give('{\n  "a": 1,\n  "new": [\n    1\n  ],\n  "b": 2\n}');
      expect(text()).toBe('{\n  "a": 1,\n  "new": [\n    1\n  ],\n  "b": 2\n}');
      expect(view.state.selection.main.head).toBe(at('"b"'));
      give('{\n  "b": 2\n}');
      expect(text()).toBe('{\n  "b": 2\n}');
      expect(view.state.selection.main.head).toBe(at('"b"'));
      for (const next of ['', 'x', 'x\nx\nx', 'x\nx', '\n', '\n\n', 'x\n\nx', '']) {
        give(next);
        expect(text()).toBe(next);
      }
    });
  });
});
