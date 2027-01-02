import type { MouseEvent } from 'react';
import { Link, useNavigate, type LinkProps } from 'react-router';
import { usePhone } from '../ui/phone';

/** Whether the entry before this one in the history is `to`, whatever search, filters or page it was left with. */
function shownBefore(to: string): boolean {
  // Browsers from before 2026 may not have it, and then can't tell.
  const history = (window as Partial<Window>).navigation;
  const [base, path] = (history?.entries()[(history.currentEntry?.index ?? 0) - 1]?.url ?? '').split('#');
  if (!path || base !== window.location.href.split('#')[0]) return false;
  const [was, wanted] = [new URL(path, window.location.origin), new URL(to, window.location.origin)];
  return was.pathname === wanted.pathname && [...wanted.searchParams].every(([name, value]) => was.searchParams.get(name) === value);
}

/**
 * The link from an object's page to the list it is in. On a phone, a tap on it goes back where that list is
 * what was shown before: to the same search, page and place, as the browser's Back does. Everywhere else it
 * is a link like any other, to the top of the whole list.
 */
export function BackLink({ to, ...props }: Omit<LinkProps, 'to' | 'onClick'> & { to: string }) {
  const navigate = useNavigate();
  const phone = usePhone();
  const goBack = (e: MouseEvent) => {
    if (!phone || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !shownBefore(to)) return;
    e.preventDefault();
    void navigate(-1);
  };
  return <Link {...props} to={to} onClick={goBack} />;
}
