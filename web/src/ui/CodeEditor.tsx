import { CircleAlert } from 'lucide-react';
import { Component, lazy, Suspense, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { Obj } from '../api/types';
import { t } from '../i18n';
import { Button } from './Button';
import { useLocked } from './LockContext';
import './code.css';

export interface CodeEditorProps {
  value: string;
  onChange: (v: string) => void;
  language: 'json' | 'yaml' | 'lua' | 'pem' | 'proto' | 'text';
  /** For 'json': lint against this schema and complete its property names and enum values. */
  jsonSchema?: Obj;
  /** Selectable and copyable, not editable. Also implied by a locked LockProvider. */
  readOnly?: boolean;
  /** Height bounds in lines; it grows with the text between them, then scrolls. Default 4 and 30. */
  minLines?: number;
  maxLines?: number;
  'aria-label'?: string;
  /** The text is not accepted (it doesn't parse): marked for assistive tech, and found by a refused Save. */
  'aria-invalid'?: boolean;
  /** The id of what says more of the text, such as what is wrong with it. */
  'aria-describedby'?: string;
  /**
   * Each change empties the undo history (what undo and redo could bring back), the text staying as it
   * is: a JSON view drops it once a private key that was typed or pasted has left the page.
   */
  historyEpoch?: number;
}
// A file dropped on the editor is never read into its text (codemirror/CodeEditorImpl.tsx): the drop
// event goes on to the page, so a field that takes files listens around the editor.

// CodeMirror is fetched on first use; until then the text shows as a plain block of the same size. If it
// can't be fetched (a dropped connection, a deploy that removed the old file), that block stays, with the
// reason and a Retry, and so does the page around it, with any unsaved draft. React.lazy keeps a failed
// load forever, so a failed load is replaced by a new one (as shell/PaletteLoader.tsx does).
const start = () =>
  lazy(() =>
    import('./codemirror/CodeEditorImpl').catch((error: unknown) => {
      current = start();
      throw error;
    }),
  );
let current = start();

interface BoundaryProps {
  failed: (error: Error) => ReactNode;
  children: ReactNode;
}

/** Catches what the editor throws while loading or drawing, and shows `failed` in its place. */
class LoadBoundary extends Component<BoundaryProps, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  render() {
    const { error } = this.state;
    return error ? this.props.failed(error) : this.props.children;
  }
}

/** The text while there is no editor to show it in. It keeps `focusedRef`, and takes the focus of the one before it. */
function StandIn({ value, label, loading, focusedRef }: { value: string; label?: string; loading: boolean; focusedRef: RefObject<boolean> }) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    if (focusedRef.current) ref.current?.focus();
  }, [focusedRef]);
  return (
    <pre
      ref={ref}
      className="ui-code__fallback"
      tabIndex={0}
      aria-label={label}
      aria-busy={loading || undefined}
      title={loading ? t('ui.code.loading') : undefined}
      onFocus={() => (focusedRef.current = true)}
      onBlur={() => (focusedRef.current = false)}
    >
      {value}
    </pre>
  );
}

export function CodeEditor(props: CodeEditorProps) {
  const locked = useLocked();
  // Whether the stand-in had focus when CodeMirror arrived, or failed to: then what takes its place
  // takes the focus, not <body>.
  const standInFocused = useRef(false);
  // A new attempt remounts the boundary (clearing its error) around the load that replaced the failed one.
  const [attempt, setAttempt] = useState(0);
  const CodeEditorImpl = current;
  const readOnly = locked || props.readOnly === true;
  const { minLines = 4, maxLines = 30 } = props;
  const size = { '--code-min-lines': minLines, '--code-max-lines': Math.max(minLines, maxLines) } as CSSProperties;
  const standIn = (loading: boolean) => <StandIn value={props.value} label={props['aria-label']} loading={loading} focusedRef={standInFocused} />;
  return (
    <div className={readOnly ? 'ui-code ui-code--readonly' : 'ui-code'} style={size}>
      <LoadBoundary
        key={attempt}
        failed={(error) => (
          <>
            <div className="ui-code__failed" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <p>{t('ui.code.failed', { error: error.message })}</p>
              <Button
                size="sm"
                onClick={() => {
                  standInFocused.current = true;
                  setAttempt((n) => n + 1);
                }}
              >
                {t('ui.code.retry')}
              </Button>
            </div>
            {standIn(false)}
          </>
        )}
      >
        <Suspense fallback={standIn(true)}>
          <CodeEditorImpl
            {...props}
            readOnly={readOnly}
            takeFocus={() => {
              const had = standInFocused.current;
              standInFocused.current = false;
              return had;
            }}
          />
        </Suspense>
      </LoadBoundary>
    </div>
  );
}
