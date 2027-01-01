import { cloneElement, type ReactElement } from 'react';
import { Tooltip } from '../ui';
import { usePhone } from '../ui/phone';

/**
 * What an element that does nothing of its own says in its title (an exact time, what a value means).
 * No touch screen shows a title, so on a phone a tap on the element opens it (Tooltip `tap`), and the
 * class it gets there (.ed-tap) says that it does.
 */
export function TapTitle({ title, children }: { title: string; children: ReactElement<{ title?: string; className?: string }> }) {
  const phone = usePhone();
  return phone ? (
    <Tooltip tap content={title}>
      {cloneElement(children, { className: [children.props.className, 'ed-tap'].filter(Boolean).join(' ') })}
    </Tooltip>
  ) : (
    cloneElement(children, { title })
  );
}
