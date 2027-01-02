// The CodeMirror 6 editor behind <CodeEditor>. Loaded lazily (see ../CodeEditor.tsx), so none of
// CodeMirror is in the initial bundle.
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, foldKeymap, indentOnInput } from '@codemirror/language';
import { lintKeymap } from '@codemirror/lint';
import { closeSearchPanel, highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CodeEditorProps } from '../CodeEditor';
import { codeLines } from '../codeLines';
import { composing } from '../composing';
import { changesTo } from './changes';
import { loadLanguage } from './languages';
import { linesOf } from './lines';
import { kitTheme } from './theme';

/** Marks a document change that came from the `value` prop, so it is not echoed to onChange. */
const FromProps = Annotation.define<boolean>();

// Compartments are identity markers, safe to share between editor instances.
const languageSlot = new Compartment();
const readOnlySlot = new Compartment();
const labelSlot = new Compartment();
const historySlot = new Compartment();

const base: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  drawSelection(),
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  autocompletion({ icons: false }),
  highlightSelectionMatches(),
  // Tab is left to move focus (keyboard users are never trapped); Mod-[ / Mod-] indent.
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap]),
  // A dropped file is never read into the text (CodeMirror's own drop reads any file whole, with no
  // size limit, and pastes it at the drop point): the drop is stopped here and goes on to the page,
  // where a field that takes files (a proto's content, a declared drop zone) handles it with its own
  // checks. Elsewhere the window's guard refuses a file dragged over the editor, so the pointer says
  // nothing will happen (shell/fileDrops.ts), and this stays the backstop. Dropped text is still a paste.
  EditorView.domEventHandlers({
    drop: (event) => {
      if (!event.dataTransfer?.files.length) return false;
      event.preventDefault();
      return true;
    },
  }),
  // On a phone the page scrolls, not the editor, and bars stay at the page's top: the caret keeps clear of
  // them as every field does, by the same measure (scroll-margin-top, shell.css). Elsewhere that is 0.
  EditorView.scrollMargins.of((view) => {
    const top = parseFloat(getComputedStyle(view.contentDOM).scrollMarginTop);
    return top > 0 ? { top } : null;
  }),
  kitTheme,
];

/** Empties the undo history: its field is taken out, then a fresh one put back. */
function dropHistory(view: EditorView) {
  view.dispatch({ effects: historySlot.reconfigure([]) });
  view.dispatch({ effects: historySlot.reconfigure(history()) });
}

export default function CodeEditorImpl({
  value,
  onChange,
  language,
  jsonSchema,
  readOnly = false,
  'aria-label': ariaLabel,
  'aria-invalid': invalid = false,
  'aria-describedby': describedBy,
  historyEpoch = 0,
  takeFocus,
}: CodeEditorProps & { takeFocus?: () => boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const takeFocusRef = useRef(takeFocus);

  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    takeFocusRef.current = takeFocus;
  }, [onChange, takeFocus]);

  // Create the view once; the effects below configure it and keep it in step with the props.
  useLayoutEffect(() => {
    const parent = hostRef.current;
    if (!parent) return;
    const view = new EditorView({
      parent,
      state: EditorState.create({
        extensions: [
          base,
          historySlot.of(history()),
          languageSlot.of([]),
          readOnlySlot.of([]),
          labelSlot.of([]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tr) => tr.annotation(FromProps))) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    codeLines.set(view.dom, linesOf(view));
    // The loading stand-in had focus: the editor that replaces it takes it.
    if (takeFocusRef.current?.()) view.focus();
    // While a panel is open (search, go to line), Escape is for the panel. A dialog around the editor looks
    // for it on the document before anything inside sees it, so this looks one step earlier. One that belongs to
    // an input method is for neither, and the panel does not ask; the text does (CodeMirror's own check).
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !(e.target instanceof Element) || !view.dom.contains(e.target)) return;
      const inPanel = e.target.closest('.cm-panel') !== null;
      if (composing(e)) {
        if (inPanel) e.stopPropagation();
      } else if (closeSearchPanel(view) || inPanel) e.preventDefault();
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || view.state.doc.toString() === value) return;
    view.dispatch({ changes: changesTo(view.state.doc, view.state.toText(value)), annotations: FromProps.of(true) });
    // What could be undone belongs to the text that was there: undone now, it would write pieces of that
    // text into this one.
    dropHistory(view);
  }, [value]);

  // A new history epoch: nothing typed before can be undone or redone back into the text.
  const epochSeen = useRef(historyEpoch);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || epochSeen.current === historyEpoch) return;
    epochSeen.current = historyEpoch;
    dropHistory(view);
  }, [historyEpoch]);

  // Language support arrives asynchronously (its own chunk); until then the text is plain.
  useEffect(() => {
    let current = true;
    loadLanguage(language, jsonSchema).then(
      (extension) => {
        if (current) viewRef.current?.dispatch({ effects: languageSlot.reconfigure(extension) });
      },
      () => {}, // a chunk that fails to load leaves a working plain-text editor
    );
    return () => {
      current = false;
    };
  }, [language, jsonSchema]);

  useLayoutEffect(() => {
    viewRef.current?.dispatch({ effects: readOnlySlot.reconfigure(readOnly ? EditorState.readOnly.of(true) : []) });
  }, [readOnly]);

  useLayoutEffect(() => {
    // In the tab order said outright (a contenteditable already is): the keyboard reaches, and so
    // scrolls, a long text, read-only ones included.
    const attributes: Record<string, string> = { tabindex: '0' };
    if (ariaLabel) attributes['aria-label'] = ariaLabel;
    if (invalid) attributes['aria-invalid'] = 'true';
    if (describedBy) attributes['aria-describedby'] = describedBy;
    viewRef.current?.dispatch({ effects: labelSlot.reconfigure(EditorView.contentAttributes.of(attributes)) });
  }, [ariaLabel, invalid, describedBy]);

  return <div ref={hostRef} className="ui-code__host" />;
}
