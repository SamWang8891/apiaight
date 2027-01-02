// The command palette: one search box over every list the app shows, and the app's actions. Loaded
// on first open (the shell keeps only the hotkey and the header button). It reads the lists the shell
// already holds (Ctx) and, while open, the ones it doesn't (plugin metadata, protos, secrets); a list
// still loading or that failed says so in its place. Results go through the router, so an editor's
// leave guard asks before they leave it. Nothing here writes to APISIX.
import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useList, useSupportsAll } from '../api/hooks';
import type { Item, Kind } from '../api/types';
import { t } from '../i18n';
import { useCtx, type Ctx, type CtxList } from '../resources/ctx';
import { kindFromSegment, pathFor } from '../router/paths';
import { Button, composing, Dialog } from '../ui';
import { isSecondTap } from '../ui/doubleTap';
import { AS_TYPED, usePhone } from '../ui/phone';
import { NAV_KINDS } from './nav';
import { usePaletteActions, type ActionGroup, type PaletteAction } from './paletteActions';
import { PaletteHints } from './PaletteHints';
import { PaletteRow, type Row } from './PaletteRow';
import { entriesOf, KIND_ORDER, search, searchActions, type Entry, type Hit } from './search';
import { modHeld, overlayOpen } from './usePaletteHotkey';
import type { PaletteExit } from './usePalette';
import './palette.css';

/** Rows per kind before "Show all N in <Kind>". */
const PER_GROUP = 6;

/** The lists the shell keeps (Ctx), by kind; the palette fetches the others while it is open. */
const CTX_LIST: Partial<Record<Kind, CtxList>> = {
  routes: 'routes',
  stream_routes: 'streamRoutes',
  services: 'services',
  upstreams: 'upstreams',
  consumers: 'consumers',
  consumer_groups: 'consumerGroups',
  ssls: 'ssls',
  global_rules: 'globalRules',
  plugin_configs: 'pluginConfigs',
};

/** A kind's list as the palette sees it. */
interface Source {
  kind: Kind;
  items: Item[];
  state: 'ready' | 'loading' | 'failed';
  error?: string;
}

interface Fetched {
  data?: Item[];
  failed: boolean;
  error?: string;
}

interface Indexed {
  entries: Entry[];
  byId: Map<string, Item>;
}

// The index of a list, kept per list (a list keeps its identity until its data changes) and across
// openings of the palette: never rebuilt per keystroke.
const indexes = new WeakMap<Item[], Partial<Record<Kind, Indexed>>>();

function indexOf(kind: Kind, items: Item[]): Indexed {
  let byKind = indexes.get(items);
  if (!byKind) {
    byKind = {};
    indexes.set(items, byKind);
  }
  let index = byKind[kind];
  if (!index) {
    index = { entries: entriesOf(kind, items), byId: new Map(items.map((item) => [item.id, item])) };
    byKind[kind] = index;
  }
  return index;
}

const NONE: Item[] = [];

/** A list the shell does not keep, asked for while the palette is open. */
function useFetched(kind: Kind): Fetched {
  const query = useList(kind);
  const { data, isError } = query;
  const error = query.error?.message;
  return useMemo(() => ({ data, failed: isError, error }), [data, isError, error]);
}

function sourceOf(kind: Kind, ctx: Ctx, fetched: Partial<Record<Kind, Fetched>>): Source {
  const list = CTX_LIST[kind];
  if (list) return { kind, items: ctx[list], state: ctx.loaded[list] ? 'ready' : ctx.failed[list] ? 'failed' : 'loading' };
  const own = fetched[kind];
  if (own?.data) return { kind, items: own.data, state: 'ready' };
  return { kind, items: NONE, state: own?.failed ? 'failed' : 'loading', error: own?.error };
}

/** Every list kind this APISIX has (or may have: the check still runs), with its list and its state. */
function useSources(): { kinds: Kind[]; sources: Source[] } {
  const ctx = useCtx();
  const metadata = useFetched('plugin_metadata');
  const protos = useFetched('protos');
  const secrets = useFetched('secrets');
  const supports = useSupportsAll(NAV_KINDS);
  const shown = NAV_KINDS.filter((kind) => supports[kind] !== false).join(',');
  return useMemo(() => {
    const kinds = NAV_KINDS.filter((kind) => shown.split(',').includes(kind));
    const fetched = { plugin_metadata: metadata, protos, secrets };
    return { kinds, sources: kinds.map((kind) => sourceOf(kind, ctx, fetched)) };
  }, [ctx, shown, metadata, protos, secrets]);
}

interface Group {
  key: string;
  label: string;
  rows: Row[];
}

const ACTION_GROUPS: ActionGroup[] = ['goTo', 'create', 'connections', 'theme'];

/**
 * What the list shows. An empty query: every action, by group. A query: the actions it matches,
 * then each kind's hits in sidebar order (at most PER_GROUP and "Show all N here", or every one once
 * the kind is `expanded`), or the kind's note while its list loads or failed.
 */
function groupsOf(query: string, hits: Hit[], actions: PaletteAction[], sources: Source[], expanded: readonly Kind[]): Group[] {
  if (query.trim() === '') {
    return ACTION_GROUPS.map((group) => ({
      key: group,
      label: t(`palette.group.${group}`),
      rows: actions.filter((a) => a.group === group).map((action): Row => ({ type: 'action', key: action.id, action, query })),
    })).filter((g) => g.rows.length > 0);
  }
  const groups: Group[] = [];
  const matched = searchActions(actions, query);
  if (matched.length > 0) {
    groups.push({ key: 'actions', label: t('palette.group.actions'), rows: matched.map((action): Row => ({ type: 'action', key: action.id, action, query })) });
  }
  for (const kind of KIND_ORDER) {
    const source = sources.find((s) => s.kind === kind);
    if (!source) continue;
    const label = t(`kind.${kind}.plural`);
    if (source.state !== 'ready') {
      groups.push({ key: kind, label, rows: [{ type: 'note', key: `note:${kind}`, kind, state: source.state, error: source.error }] });
      continue;
    }
    const own = hits.filter((hit) => hit.entry.kind === kind);
    if (own.length === 0) continue;
    const byId = indexOf(kind, source.items).byId;
    const all = expanded.includes(kind);
    const rows: Row[] = (all ? own : own.slice(0, PER_GROUP)).map((hit) => ({ type: 'hit', key: hitKey(hit), hit, item: byId.get(hit.entry.id) }));
    if (!all && own.length > PER_GROUP) rows.push({ type: 'more', key: `more:${kind}`, kind, count: own.length, next: hitKey(own[PER_GROUP] as Hit) });
    groups.push({ key: kind, label, rows });
  }
  return groups;
}

const hitKey = (hit: Hit): string => `hit:${hit.entry.kind}:${hit.entry.parent?.consumer ?? ''}:${hit.entry.id}`;

/** The page a row opens (a hash-route path): an object or an action that only navigates. */
function hrefOf(row: Row | undefined): string | undefined {
  if (row?.type === 'hit') return pathFor(row.hit.entry.kind, row.hit.entry.id, row.hit.entry.parent);
  if (row?.type === 'action') return row.action.href;
  return undefined;
}

const countText = (count: number): string =>
  count === 0 ? t('palette.count.none') : count === 1 ? t('palette.count.one') : t('palette.count.other', { count });

/** A count while some list is still loading or failed: what was found so far. */
const countSoFar = (count: number): string => (count === 1 ? t('palette.count.oneSoFar') : t('palette.count.otherSoFar', { count }));

/** A list page: there "/" focuses the list's own search box, not the palette (table/Toolbar.tsx). */
function onListPage(pathname: string): boolean {
  const segments = pathname.split('/').filter(Boolean);
  return segments.length === 1 && kindFromSegment(segments[0]) !== undefined;
}

export interface CommandPaletteProps {
  onClose: (how: PaletteExit) => void;
}

export default function CommandPalette({ onClose }: CommandPaletteProps) {
  // Read once, as the palette mounts and before it draws anything: another modal open now (opened
  // while this code was loading) means the palette must not open over it.
  const [blocked] = useState(() => overlayOpen());
  useEffect(() => {
    if (blocked) onClose('dismiss');
  }, [blocked, onClose]);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const phone = usePhone();
  const [query, setQuery] = useState('');
  const { kinds, sources } = useSources();
  const entries = useMemo(() => sources.flatMap((s) => (s.state === 'ready' ? indexOf(s.kind, s.items).entries : [])), [sources]);
  const hits = useMemo(() => search(entries, query), [entries, query]);

  const host = useMemo(
    () => ({
      go: (to: string, state?: unknown) => {
        onClose('navigate');
        void navigate(to, state === undefined ? undefined : { state });
      },
      dismiss: () => onClose('dismiss'),
    }),
    [onClose, navigate],
  );
  const actions = usePaletteActions(kinds, host);

  // The kinds shown in full ("Show all N here"), for this query.
  const [expansion, setExpansion] = useState<{ query: string; kinds: readonly Kind[] }>({ query, kinds: [] });
  const expanded = expansion.query === query ? expansion.kinds : NO_KINDS;
  const groups = useMemo(() => groupsOf(query, hits, actions, sources, expanded), [query, hits, actions, sources, expanded]);
  const choices = useMemo(() => groups.flatMap((g) => g.rows.filter((row) => row.type !== 'note')), [groups]);
  const positions = useMemo(() => new Map(choices.map((row, at) => [row.key, at])), [choices]);

  // The active choice, by its key: what Enter opens is the row highlighted when the user last looked.
  // A new query starts at its first row, and that row's key is kept from then on, so rows that arrive
  // later (a list loading, a refetch) never move the highlight to another object; if the object
  // goes, the highlight goes to the first row. A move by key scrolls it into view; one by the
  // pointer doesn't (the row is under it).
  const [cursor, setCursor] = useState<{ query: string; key?: string; byPointer: boolean }>({ query, byPointer: false });
  const kept = cursor.query === query && cursor.key !== undefined ? positions.get(cursor.key) : undefined;
  const first = choices[0]?.key;
  if (kept === undefined && first !== undefined) setCursor({ query, key: first, byPointer: false });
  const active = choices.length === 0 ? -1 : (kept ?? 0);
  const activeRow = choices[active];
  const moveTo = (index: number, byPointer = false) => setCursor({ query, key: choices[index]?.key, byPointer });
  const scrolls = !(cursor.byPointer && cursor.query === query);

  // Each option's id follows its row (not its position), so a new active row is a new descendant.
  const base = useId();
  const listId = `${base}-list`;
  const optionId = (key: string) => `${base}-${encodeURIComponent(key)}`;
  const activeId = activeRow ? optionId(activeRow.key) : undefined;
  // The highlighted row is in view whenever Enter would act on it: scrolled to when it changes (unless
  // the pointer chose it, under the pointer), and whenever rows arriving above or below move it.
  const shownAt = useRef<{ id?: string; index: number }>({ index: -1 });
  useEffect(() => {
    const last = shownAt.current;
    shownAt.current = { id: activeId, index: active };
    const moved = last.id === activeId ? last.index !== active : scrolls;
    if (activeId !== undefined && moved) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, active, scrolls]);

  function run(row: Row, newTab: boolean) {
    if (row.type === 'more') {
      // Every hit of the kind, here: the list page's own search may not match what the palette did.
      if (newTab) return;
      setExpansion({ query, kinds: [...expanded, row.kind] });
      setCursor({ query, key: row.next, byPointer: false });
      return;
    }
    const href = hrefOf(row);
    if (newTab) {
      // Offered only on a row that opens a page.
      if (href === undefined) return;
      window.open(new URL(`#${href}`, window.location.href).href, '_blank', 'noopener');
      onClose('dismiss');
    } else if (row.type === 'action') {
      row.action.run();
    } else if (href !== undefined) {
      host.go(href);
    }
  }

  // Stable handlers for the rows (a group shown in full can hold thousands): they read the latest
  // render. Only a pointer that moved picks a row: a browser reports a move when the list scrolls
  // under a resting pointer, which must not take the choice away from the keys.
  const latest = useRef({ choices, run, moveTo });
  useLayoutEffect(() => {
    latest.current = { choices, run, moveTo };
  });
  const pointer = useRef('');
  const onHover = useCallback((index: number, e: PointerEvent) => {
    // A finger that moves scrolls the list, or is on its way to choose: it points at nothing.
    if (phone && e.pointerType === 'touch') return;
    const at = `${e.clientX},${e.clientY}`;
    if (at === pointer.current) return;
    pointer.current = at;
    latest.current.moveTo(index, true);
  }, [phone]);
  const onChoose = useCallback((index: number, newTab: boolean) => {
    const row = latest.current.choices[index];
    if (row) latest.current.run(row, newTab);
  }, []);

  // The first choice of each group (PageUp / PageDown).
  const groupStarts = groups.flatMap((g) => {
    const first = g.rows.find((row) => row.type !== 'note');
    return first ? [positions.get(first.key) ?? 0] : [];
  });

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (composing(e) || choices.length === 0) return;
    const n = choices.length;
    const own = groupStarts.filter((start) => start <= active).at(-1) ?? 0;
    const next: Record<string, number | undefined> = {
      ArrowDown: (active + 1) % n,
      ArrowUp: (active - 1 + n) % n,
      Home: 0,
      End: n - 1,
      PageDown: groupStarts.find((start) => start > active) ?? n - 1,
      PageUp: own < active ? own : (groupStarts.filter((start) => start < active).at(-1) ?? 0),
    };
    const to = next[e.key];
    if (to !== undefined) {
      e.preventDefault();
      moveTo(to);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeRow) run(activeRow, modHeld(e));
    }
  }

  const typed = query.trim() !== '';
  const found = hits.length + (typed ? searchActions(actions, query).length : 0);
  const partial = sources.some((s) => s.state !== 'ready');
  // Nothing found, or a count, is never stated as complete while a list is missing: not in words,
  // not to a screen reader.
  const nothing = t(partial ? 'palette.noResultsPartial' : 'palette.noResults', { query: query.trim() });
  const announced = !typed ? '' : found === 0 ? nothing : partial ? countSoFar(found) : countText(found);

  // Opened over another modal (one that appeared while this code loaded): it owns the keyboard, and
  // a result chosen here would unmount it. Close without drawing anything.
  if (blocked) return null;

  return (
    <Dialog open onClose={() => onClose('dismiss')} title={t('palette.title')} fullScreen>
      <div className="cp">
        <div className="cp-search">
          <Search className="cp-search__icon" size={16} aria-hidden="true" />
          <input
            {...(phone ? { ...AS_TYPED, enterKeyHint: 'go' } : undefined)}
            className="ui-input cp-input"
            role="combobox"
            aria-label={t('palette.input')}
            aria-expanded={groups.length > 0}
            aria-controls={groups.length > 0 ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            placeholder={t(phone ? 'palette.placeholder.phone' : 'palette.placeholder')}
            autoComplete="off"
            spellCheck={false}
            // The dialog opens on the search box; the shell gives focus back when it closes.
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {phone && (
            // It comes up where the button that opened this is: the second tap of a double one is not for it, and leaves the focus in the box.
            <Button
              variant="ghost"
              icon={<X size={20} />}
              aria-label={t('ui.close')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => !isSecondTap(e) && onClose('dismiss')}
            />
          )}
        </div>
        {groups.length > 0 && (
          // The box keeps focus while a row is clicked.
          <div className="cp-list" role="listbox" id={listId} aria-label={t('palette.results')} onMouseDown={(e) => e.preventDefault()}>
            {groups.map((group) => (
              <div key={group.key} className="cp-group" role="group" aria-labelledby={`${base}-g-${group.key}`}>
                <div className="cp-group__heading" role="presentation" id={`${base}-g-${group.key}`}>
                  {group.label}
                </div>
                {group.rows.map((row) => {
                  const at = positions.get(row.key);
                  if (at === undefined) return <PaletteRow key={row.key} row={row} />;
                  return <PaletteRow key={row.key} row={row} index={at} id={optionId(row.key)} selected={at === active} onHover={onHover} onChoose={onChoose} />;
                })}
              </div>
            ))}
          </div>
        )}
        {typed && choices.length === 0 && <p className="cp-empty">{nothing}</p>}
        <div className="cp-sr-only" role="status">
          {announced}
        </div>
        {!phone && <PaletteHints row={activeRow} newTab={hrefOf(activeRow) !== undefined} slash={!onListPage(pathname)} />}
      </div>
    </Dialog>
  );
}

const NO_KINDS: readonly Kind[] = [];
