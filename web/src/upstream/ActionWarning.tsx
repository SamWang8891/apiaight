// A consequence worth knowing that blocks nothing (.up-warn), with the button that ends it while editing.
import { useRef } from 'react';
import { Button, useLocked } from '../ui';

/** `focus`: the button goes with the warning, so the focus moves to this control of the block (`within`) around it. */
export function ActionWarning({ text, action, onAct, within, focus }: { text: string; action: string; onAct: () => void; within: string; focus: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const locked = useLocked();
  return (
    <div className="up-warn up-warn--act" ref={ref}>
      <span>{text}</span>
      {!locked && (
        <Button
          size="sm"
          onClick={() => {
            ref.current?.closest(within)?.querySelector<HTMLElement>(focus)?.focus();
            onAct();
          }}
        >
          {action}
        </Button>
      )}
    </div>
  );
}
