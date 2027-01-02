import { t } from '../i18n';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A stored timestamp (epoch seconds) a Date can hold; undefined for anything else. One in microseconds,
 * say, is past the last date there is, and writing it as a date throws.
 */
export const epochOf = (value: unknown): number | undefined => (typeof value === 'number' && !Number.isNaN(new Date(value * 1000).getTime()) ? value : undefined);

/** A length of time in its largest unit (30-day months, 365-day years); undefined under a minute. */
function span(seconds: number): { unit: 'minutes' | 'hours' | 'days' | 'months' | 'years'; n: number } | undefined {
  if (seconds < MINUTE) return undefined;
  if (seconds < HOUR) return { unit: 'minutes', n: Math.floor(seconds / MINUTE) };
  if (seconds < DAY) return { unit: 'hours', n: Math.floor(seconds / HOUR) };
  const days = Math.floor(seconds / DAY);
  if (days < 30) return { unit: 'days', n: days };
  return days < 365 ? { unit: 'months', n: Math.floor(days / 30) } : { unit: 'years', n: Math.floor(days / 365) };
}

/**
 * How long ago an APISIX timestamp (`create_time` / `update_time`, epoch seconds) was: just now, 5m ago,
 * 3h ago, 2d ago, 4mo ago, 2y ago. One ahead of `nowMs` is just now: the server's clock is a little
 * ahead. On the screen `nowMs` comes from useNow, which keeps it current.
 */
export function formatRelative(epochSeconds: number | undefined, nowMs: number): string {
  if (epochSeconds === undefined || !Number.isFinite(epochSeconds)) return t('ui.empty');
  const ago = span(Math.floor(nowMs / 1000 - epochSeconds));
  return ago ? t(`time.${ago.unit}`, { n: ago.n }) : t('time.justNow');
}

/** The same of a time that may really lie ahead (when a certificate becomes valid): in 30d. */
export function formatWhen(epochSeconds: number | undefined, nowMs: number): string {
  const ahead = epochSeconds === undefined ? undefined : span(Math.floor(epochSeconds - nowMs / 1000));
  return ahead ? t(`time.in.${ahead.unit}`, { n: ahead.n }) : formatRelative(epochSeconds, nowMs);
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local date and time of an epoch-seconds timestamp: 2026-11-14 09:30:05. */
export function formatAbsolute(epochSeconds: number | undefined): string {
  if (epochSeconds === undefined || !Number.isFinite(epochSeconds)) return t('ui.empty');
  const d = new Date(epochSeconds * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
