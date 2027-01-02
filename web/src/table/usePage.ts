import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router';
import { usePhone } from '../ui/phone';

/** The last page a table was turned to (0-based), and what it listed then, and how. */
interface Turn {
  listed: string;
  page: number;
}

// The last turn of each table, by history entry. They live as long as the lists themselves do: each app
// (and each test) has its own.
const turns = new WeakMap<object, Map<string, Turn>>();

/**
 * Where a phone keeps them as well. Its browser drops a page one left for another app and loads it again on
 * return, and the router then puts back the place on a page of the list: it has to be the same page.
 */
const KEPT = 'apiaight.pages';

function kept(): [string, Turn][] {
  try {
    const found: unknown = JSON.parse(sessionStorage.getItem(KEPT) ?? '[]');
    return (Array.isArray(found) ? (found as unknown[]) : []).flatMap((entry) => {
      const [at, listed, page] = Array.isArray(entry) ? (entry as unknown[]) : [];
      return typeof at === 'string' && typeof listed === 'string' && typeof page === 'number' && Number.isInteger(page) && page > 0 ? [[at, { listed, page }]] : [];
    });
  } catch {
    return [];
  }
}

function keep(of: Map<string, Turn>): void {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify([...of].map(([at, { listed, page }]) => [at, listed, page])));
  } catch {
    // No room, or no storage: a list loaded again starts at its first page.
  }
}

function turnsOf(cache: object, phone: boolean): Map<string, Turn> {
  let found = turns.get(cache);
  if (!found) turns.set(cache, (found = new Map<string, Turn>(phone ? kept() : [])));
  return found;
}

/**
 * The page (0-based) a table shows, and how to turn it: the first, until it is turned, and wherever something
 * else is `listed` than when it was. Going back to a history entry shows the page it was left at; the router
 * puts back the place on that page (ScrollRestoration), the URL the search and filters.
 */
export function usePage(table: string, listed: string): [number, (page: number) => void] {
  const phone = usePhone();
  const all = turnsOf(useQueryClient(), phone);
  const back = useNavigationType() === NavigationType.Pop;
  const at = JSON.stringify([useLocation().key, table]);
  const [last, setLast] = useState<Turn & { at?: string }>({ listed, page: 0 });
  // On another entry: one gone back to has its own. A new one (a search, the list's own link in the sidebar)
  // leaves a table that stays as it is.
  const turn = last.at === at ? last : { ...(back ? (all.get(at) ?? { listed, page: 0 }) : last), at };
  if (turn !== last) setLast(turn);

  const { page, listed: then } = turn;
  useLayoutEffect(() => {
    if (page === 0 && !all.has(at)) return;
    if (page > 0) all.set(at, { listed: then, page });
    else all.delete(at);
    if (phone) keep(all);
  }, [all, at, then, page, phone]);

  return [then === listed ? page : 0, (next) => setLast({ at, listed, page: next })];
}
