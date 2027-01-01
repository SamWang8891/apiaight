import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { Tooltip } from '../ui';
import { usePhone } from '../ui/phone';

/**
 * What a native title tells beyond the text it is on, for a finger too: on a phone a tap opens it (Tooltip
 * `tap`; a line of the title is a line there), elsewhere it is the element's title. One that only repeats
 * the text, for when that is cut off, is left out there: a phone cuts nothing off.
 */
export function TapTitle({ title, children }: { title: string | undefined; children: ReactElement<{ title?: string; className?: string; children?: ReactNode }> }) {
  const phone = usePhone();
  if (!title) return children;
  if (!phone) return cloneElement(children, { title });
  if (children.props.children === title) return children;
  return (
    <Tooltip
      tap
      content={
        <span className="tbl-tip-lines">
          {title.split('\n').map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </span>
      }
    >
      {cloneElement(children, { className: [children.props.className, 'tbl-tap'].filter(Boolean).join(' ') })}
    </Tooltip>
  );
}
