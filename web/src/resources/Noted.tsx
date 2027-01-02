import type { ReactNode } from 'react';
import './resources.css';

/**
 * A field with notes under it about values APISIX takes that do not do what they look like (uriNotes,
 * hostNotes and sniNotes in routes/validate.ts): advice, which refuses nothing. One that comes up is read out.
 */
export function Noted({ notes, children }: { notes: string[]; children: ReactNode }) {
  return (
    <div className="res-noted">
      {children}
      <div aria-live="polite">
        {notes.map((note) => (
          <p key={note} className="res-warn">
            {note}
          </p>
        ))}
      </div>
    </div>
  );
}
