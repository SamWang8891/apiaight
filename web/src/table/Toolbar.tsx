import { ChevronLeft, ChevronRight, Plus, RefreshCw, Rows3, Rows4 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useRefresh } from '../api/hooks';
import { useReadOnlyKey } from '../api/write';
import type { Kind, Parent } from '../api/types';
import { t } from '../i18n';
import { newPathFor } from '../router/paths';
import { Button } from '../ui';
import { usePhone } from '../ui/phone';

/** Reloads the kind's list and those its rows read from; spins until they are back. */
export function RefreshButton({ kind, parent }: { kind: Kind; parent?: Parent }) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const variant = usePhone() ? 'ghost' : 'secondary';
  return (
    <Button
      variant={variant}
      icon={<RefreshCw size={15} />}
      aria-label={t('table.refresh')}
      title={t('table.refresh')}
      loading={busy}
      onClick={() => {
        setBusy(true);
        void refresh(kind, parent).finally(() => setBusy(false));
      }}
    />
  );
}

export function DensityButton({ compact, onChange }: { compact: boolean; onChange: (compact: boolean) => void }) {
  return (
    <Button
      icon={compact ? <Rows4 size={15} /> : <Rows3 size={15} />}
      aria-label={t('table.density.compact')}
      title={t('table.density.compact')}
      aria-pressed={compact}
      className={compact ? 'tbl-pressed' : undefined}
      onClick={() => onChange(!compact)}
    />
  );
}

/**
 * The primary "New <kind>" action, a link to the create page; `to` and `label` replace its target and
 * text (a table embedded in its owner's editor creates in that owner). Not there with a key that
 * turned out read-only: nothing it leads to could be saved. `short`: on a phone it reads "New", as not
 * every kind's name fits beside the title or the search it stands at.
 */
export function NewLink({ kind, parent, to, label, short }: { kind: Kind; parent?: Parent; to?: string; label?: string; short?: boolean }) {
  const brief = usePhone() && short === true;
  if (useReadOnlyKey()) return null;
  const text = label ?? t('page.new', { kind: t(`kind.${kind}.singular`) });
  return (
    <Link className="ui-btn ui-btn--primary ui-btn--md tbl-new" to={to ?? newPathFor(kind, parent)} aria-label={brief ? text : undefined}>
      <span className="ui-btn__icon" aria-hidden="true">
        <Plus size={15} />
      </span>
      <span className="ui-btn__label">{brief ? t('page.new.short') : text}</span>
    </Link>
  );
}

/** The width of the row's faded end (toolbar.css): a chip brought into view is clear of it. */
const FADE = 36;

/** Scrolls the row just enough that `chip` shows whole, clear of the faded ends. */
function reveal(row: HTMLElement, chip: HTMLElement): void {
  const r = row.getBoundingClientRect();
  const c = chip.getBoundingClientRect();
  if (c.right + FADE > r.right) row.scrollLeft += c.right + FADE - r.right;
  else if (c.left - FADE < r.left) row.scrollLeft -= r.left - (c.left - FADE);
}

/**
 * The filter chips in one row. When the window is too narrow for all of them the row scrolls
 * sideways: a chip that takes focus scrolls fully into view (scroll padding clears the fade), a
 * button at each end that hides chips scrolls to them (for the pointer: the keyboard reaches every
 * chip with Tab), the end fades while more follow, and a chip with an active filter is scrolled into
 * view when the list opens (until the user uses the row). Chips are watched too, so a count pill
 * appearing is taken into account.
 */
function Filters({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: false, after: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      const next = { before: el.scrollLeft > 1, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 };
      setEdges((now) => (now.before === next.before && now.after === next.after ? now : next));
    };
    // An active filter's chip is in view from the start, and stays so while the row changes size (the
    // "3 of 73" count appearing beside it narrows it once the list is in), until the user takes the row
    // over (a chip, a scroll, a key): then a change of width never moves the chip they are using.
    let following = true;
    const box = el.parentElement ?? el;
    const takeOver = () => {
      following = false;
    };
    const USER = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
    for (const type of USER) box.addEventListener(type, takeOver, { passive: true });
    const showActive = () => {
      const on = el.querySelector<HTMLElement>('.tbl-chip--on');
      if (on) reveal(el, on);
    };
    showActive();
    check();
    // A chip that takes focus shows whole (the browser leaves a half-shown one where it is).
    const onFocus = (e: FocusEvent) => {
      takeOver();
      const chip = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('.tbl-toolbar__filters > *') : null;
      if (chip) reveal(el, chip);
    };
    el.addEventListener('focusin', onFocus);
    let width = el.clientWidth;
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            if (el.clientWidth !== width) {
              width = el.clientWidth;
              if (following) showActive();
            }
            check();
          })
        : undefined;
    observer?.observe(el);
    const watch = () => {
      for (const chip of el.children) observer?.observe(chip);
    };
    watch();
    const added = typeof MutationObserver === 'function' ? new MutationObserver(() => (watch(), check())) : undefined;
    added?.observe(el, { childList: true });
    el.addEventListener('scroll', check, { passive: true });
    return () => {
      observer?.disconnect();
      added?.disconnect();
      el.removeEventListener('scroll', check);
      el.removeEventListener('focusin', onFocus);
      for (const type of USER) box.removeEventListener(type, takeOver);
    };
  }, []);
  // A view's width at a time, less the faded ends: what was half-shown at one end shows whole at the other.
  const scroll = (direction: 1 | -1) => {
    const el = ref.current;
    el?.scrollBy({ left: direction * Math.max(FADE, el.clientWidth - 2 * FADE), behavior: 'smooth' });
  };
  const fade = [edges.before && 'tbl-toolbar__filters--before', edges.after && 'tbl-toolbar__filters--more'].filter(Boolean).join(' ');
  return (
    <div className="tbl-toolbar__chips">
      {edges.before && (
        <Button size="sm" variant="ghost" className="tbl-toolbar__scroll tbl-toolbar__scroll--start" tabIndex={-1} icon={<ChevronLeft size={15} />} aria-label={t('table.filters.earlier')} onClick={() => scroll(-1)} />
      )}
      <div ref={ref} className={fade ? `tbl-toolbar__filters ${fade}` : 'tbl-toolbar__filters'}>
        {children}
      </div>
      {edges.after && (
        <Button size="sm" variant="ghost" className="tbl-toolbar__scroll tbl-toolbar__scroll--end" tabIndex={-1} icon={<ChevronRight size={15} />} aria-label={t('table.filters.more')} onClick={() => scroll(1)} />
      )}
    </div>
  );
}

/**
 * Left: search and filter chips. Right: the result count, then the table's own controls. They are
 * view controls (`data-view-control`): they change how the list is shown, never data. One row: the
 * chips give way (scrolling sideways) before anything wraps. On a phone: the search, the chips and the
 * controls in rows of their own (toolbar.css), the last one led by `lead`, "Select all".
 */
export function Toolbar({ search, filters, lead, count, end }: { search: ReactNode; filters: ReactNode; lead?: ReactNode; count: ReactNode; end: ReactNode }) {
  return (
    <div className="shell-toolbar tbl-toolbar" data-view-control="">
      <div className="tbl-toolbar__start">
        {search}
        <Filters>{filters}</Filters>
      </div>
      <div className="tbl-toolbar__end">
        {lead}
        <span className="tbl-toolbar__count" aria-live="polite">
          {count}
        </span>
        {end}
      </div>
    </div>
  );
}
