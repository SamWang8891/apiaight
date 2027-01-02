import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { readSelection, writeSelection, type FilterSelection } from './filter';

/** What narrows a table down: the search text and each filter's selected values. */
export interface View {
  query: string;
  selection: FilterSelection;
}

const EMPTY: View = { query: '', selection: {} };

function fromParams(params: URLSearchParams): View {
  return { query: params.get('q') ?? '', selection: readSelection(params) };
}

function toParams(params: URLSearchParams, view: View): URLSearchParams {
  const next = writeSelection(params, view.selection);
  if (view.query) next.set('q', view.query);
  else next.delete('q');
  return next;
}

/** The view as it reads in the URL: q and f.* only, so other params don't count as a change. */
function keyOf(view: View): string {
  return toParams(new URLSearchParams(), view).toString();
}

/**
 * The search text and filter selections. `inUrl`: kept in the hash route's search params
 * (`q`, `f.<id>=a,b`), so a filtered view can be bookmarked and survives a reload; otherwise in
 * memory. The view itself updates at once; the URL follows (router updates are asynchronous), and
 * a URL change that did not come from here (Back, a link to the bare list) replaces the view.
 *
 * Each URL written here carries an object of its own as the navigation's state, which tells it from
 * any other change. That is asked in an effect, of the location on screen: the router renders its
 * updates as transitions, and a key typed during one renders the location before it once more, which
 * compared in render looked like a change from elsewhere and took back what was typed.
 */
export function useView(inUrl: boolean): [View, (next: View) => void] {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [view, setView] = useState(() => (inUrl ? fromParams(params) : EMPTY));
  const written = useRef(new WeakSet<object>());
  const seen = useRef(location);

  useLayoutEffect(() => {
    if (!inUrl || seen.current === location) return;
    seen.current = location;
    // Once only: going Back to an entry written here is a change like any other.
    if (written.current.delete(location.state as object)) return;
    const next = fromParams(new URLSearchParams(location.search));
    setView((shown) => (keyOf(shown) === keyOf(next) ? shown : next));
  }, [inUrl, location]);

  const update = useCallback(
    (next: View) => {
      setView(next);
      if (!inUrl) return;
      const state = {};
      written.current.add(state);
      setParams((prev) => toParams(prev, next), { replace: true, state, preventScrollReset: true });
    },
    [inUrl, setParams],
  );

  return [view, update];
}
