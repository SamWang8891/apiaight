/**
 * Where the lines of a code editor are, for whoever keeps the page's place (editor/usePlaceInEditor.ts): only
 * the lines in view are drawn, so the page's elements don't tell. By the element around the lines (.cm-editor);
 * the editor itself is loaded late (ui/CodeEditor.tsx), and puts itself in here.
 */
export interface CodeLines {
  /** Where in the text the cursor is, while the text has the focus. */
  cursor: () => number | undefined;
  /** Where the first line starts of which at least half is below `y`, a height in the window. */
  lineBelow: (y: number) => number;
  /** Where in the window the line is that holds that place in the text. */
  boxOf: (pos: number) => { top: number; bottom: number };
}

export const codeLines = new WeakMap<Element, CodeLines>();
