import type { ReactNode } from 'react';
import { usePhone } from './phone';
import { Tooltip } from './Tooltip';
import { useTooltipsAvailable } from './tooltipContext';
import './badge.css';

export interface BadgeProps {
  tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'accent';
  /** Always text: colour never carries the state alone. */
  children: ReactNode;
  icon?: ReactNode;
  /** Extra classes, e.g. a hook for tests or a page's own styles. */
  className?: string;
  /** Why it says what it says. No touch screen shows a title, so on a phone a tap on the badge does (Tooltip `tap`). */
  title?: string;
}

export function Badge({ tone, children, icon, className, title }: BadgeProps) {
  const phone = usePhone();
  const byTap = useTooltipsAvailable() && phone && title !== undefined && title !== '';
  const badge = (
    <span className={['ui-badge', `ui-badge--${tone}`, byTap && 'ui-badge--tap', className].filter(Boolean).join(' ')} title={byTap ? undefined : title}>
      {icon && (
        <span className="ui-badge__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {children}
    </span>
  );
  return byTap ? (
    <Tooltip content={title} tap>
      {badge}
    </Tooltip>
  ) : (
    badge
  );
}
