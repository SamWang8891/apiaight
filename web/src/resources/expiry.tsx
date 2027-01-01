import type { FC } from 'react';
import { t } from '../i18n';
import { Empty } from '../table/cells';
import { formatAbsolute } from '../table/format';
import { useNow } from '../table/useNow';
import { Badge } from '../ui';
import './cells.css';

/** How close a certificate is to expiring: `none` when its expiry is unknown. */
export type ExpiryTone = 'ok' | 'warn' | 'danger' | 'none';

const DAY_MS = 86_400_000;
/** With fewer days than this left, an expiry warns. */
const WARN_DAYS = 14;

/** Whole days from `nowMs` until `notAfterMs`; below 0 once it is reached. */
function daysLeft(notAfterMs: number, nowMs: number): number {
  return notAfterMs <= nowMs ? -1 : Math.floor((notAfterMs - nowMs) / DAY_MS);
}

const toneOf = (days: number): Exclude<ExpiryTone, 'none'> => (days < 0 ? 'danger' : days < WARN_DAYS ? 'warn' : 'ok');

/** `danger` once `notAfterMs` is reached, `warn` with less than 14 days left, else `ok`. */
// eslint-disable-next-line react-refresh/only-export-components -- the pinned API keeps the tone beside the badge that shows it
export function expiryTone(notAfterMs: number | undefined, nowMs = Date.now()): ExpiryTone {
  return notAfterMs === undefined ? 'none' : toneOf(daysLeft(notAfterMs, nowMs));
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local date, YYYY-MM-DD. */
function dateOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A certificate's expiry: `69d 2027-01-22` (amber under 14 days), `expired 2026-11-11` in red, or
 * a plain — when it is unknown. The exact time is in the title, which also says so when it is not the
 * main certificate's (`extra`: which additional one, from 1).
 */
export const ExpiryBadge: FC<{ notAfter: number | undefined; extra?: number; now?: number }> = ({ notAfter, extra, now }) => {
  // The tone comes from the same days: read apart, the clock could pass the expiry between the two.
  const days = useNow((clock) => (notAfter === undefined ? undefined : daysLeft(notAfter, now ?? clock)));
  if (notAfter === undefined || days === undefined) return <Empty />;
  const tone = toneOf(days);
  const date = dateOf(notAfter);
  const at = formatAbsolute(notAfter / 1000);
  return (
    <Badge tone={tone} className={`expiry--${tone}`} title={extra === undefined ? t('expiry.title', { date: at }) : t('expiry.titleExtra', { n: extra, date: at })}>
      {tone === 'danger' ? (
        t('expiry.expired', { date })
      ) : (
        <>
          {t('expiry.days', { days })} <span className="cell-expiry__date">{date}</span>
        </>
      )}
    </Badge>
  );
};
