import { useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router';

// The pages tables were turned to, by history entry, table and what it listed. They live as long as the
// lists themselves do: each app (and each test) has its own.
const turned = new WeakMap<object, Map<string, number>>();

function pagesOf(cache: object): Map<string, number> {
  let pages = turned.get(cache);
  if (!pages) turned.set(cache, (pages = new Map<string, number>()));
  return pages;
}

/**
 * The page (0-based) a table shows, and how to turn it. Back to the first whenever `listed` changes: what
 * is listed, and how. Going back to a history entry shows the page it was left at, where it still lists the
 * same; the router puts back the place on that page (ScrollRestoration), the URL the search and filters.
 */
export function usePage(table: string, listed: string): [number, (page: number) => void] {
  const pages = pagesOf(useQueryClient());
  const back = useNavigationType() === NavigationType.Pop;
  const here = JSON.stringify([useLocation().key, table, listed]);
  const [chosen, setChosen] = useState({ here: '', listed: '', page: 0 });
  // A new entry that lists the same while the table stays (the list's own link in the sidebar) leaves it as it is.
  const carried = !back && chosen.listed === listed ? chosen.page : 0;
  const page = chosen.here === here ? chosen.page : (pages.get(here) ?? carried);

  useLayoutEffect(() => {
    if (page > 0) pages.set(here, page);
    else pages.delete(here);
  }, [pages, here, page]);

  return [page, (next) => setChosen({ here, listed, page: next })];
}
