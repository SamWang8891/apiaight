import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router';
import { usePhone } from '../ui/phone';

// The pages tables were turned to, by history entry, table and what it listed. They live as long as the
// lists themselves do: each app (and each test) has its own.
const turned = new WeakMap<object, Map<string, number>>();

/**
 * Where a phone keeps them as well. Its browser drops a page one left for another app and loads it again on
 * return, and the router then puts back the place on a page of the list: it has to be the same page.
 */
const KEPT = 'apiaight.pages';

function kept(): [string, number][] {
  try {
    const found: unknown = JSON.parse(sessionStorage.getItem(KEPT) ?? '[]');
    return (Array.isArray(found) ? found : []).filter((entry): entry is [string, number] => Array.isArray(entry) && typeof entry[0] === 'string' && Number.isInteger(entry[1]) && entry[1] > 0);
  } catch {
    return [];
  }
}

function keep(pages: Map<string, number>): void {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify([...pages]));
  } catch {
    // No room, or no storage: a list loaded again starts at its first page.
  }
}

function pagesOf(cache: object, phone: boolean): Map<string, number> {
  let pages = turned.get(cache);
  if (!pages) turned.set(cache, (pages = new Map<string, number>(phone ? kept() : [])));
  return pages;
}

/**
 * The page (0-based) a table shows, and how to turn it. Back to the first whenever `listed` changes: what
 * is listed, and how. Going back to a history entry shows the page it was left at, where it still lists the
 * same; the router puts back the place on that page (ScrollRestoration), the URL the search and filters.
 */
export function usePage(table: string, listed: string): [number, (page: number) => void] {
  const phone = usePhone();
  const pages = pagesOf(useQueryClient(), phone);
  const back = useNavigationType() === NavigationType.Pop;
  const here = JSON.stringify([useLocation().key, table, listed]);
  const [chosen, setChosen] = useState({ here: '', listed: '', page: 0 });
  // A new entry that lists the same while the table stays (the list's own link in the sidebar) leaves it as it is.
  const carried = !back && chosen.listed === listed ? chosen.page : 0;
  const page = chosen.here === here ? chosen.page : (pages.get(here) ?? carried);

  useLayoutEffect(() => {
    if ((pages.get(here) ?? 0) === page) return;
    if (page > 0) pages.set(here, page);
    else pages.delete(here);
    if (phone) keep(pages);
  }, [pages, here, page, phone]);

  return [page, (next) => setChosen({ here, listed, page: next })];
}
