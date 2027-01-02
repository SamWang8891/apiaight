import type { EditorView } from '@codemirror/view';
import type { CodeLines } from '../codeLines';

export function linesOf(view: EditorView): CodeLines {
  return {
    cursor: () => (view.hasFocus ? view.state.selection.main.head : undefined),
    lineBelow: (y) => {
      const line = view.lineBlockAtHeight(y - view.documentTop);
      return view.documentTop + (line.top + line.bottom) / 2 >= y ? line.from : Math.min(line.to + 1, view.state.doc.length);
    },
    boxOf: (pos) => {
      // Another layout has lines of another height: they are measured at once, not in the next frame.
      view.requestMeasure();
      view.lineBlockAtHeight(0);
      const { top, bottom } = view.lineBlockAt(Math.min(pos, view.state.doc.length));
      return { top: view.documentTop + top, bottom: view.documentTop + bottom };
    },
  };
}
