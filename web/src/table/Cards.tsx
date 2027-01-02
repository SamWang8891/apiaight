import { Ellipsis } from 'lucide-react';
import { useContext, useId, type MouseEvent, type ReactNode } from 'react';
import { UNSAFE_DataRouterStateContext as RouterState } from 'react-router';
import type { Item } from '../api/types';
import { t } from '../i18n';
import { registry, type ColumnDef } from '../resources/registry';
import { Button, Menu } from '../ui';
import { isStrayTap, pressesSoFar } from '../ui/doubleTap';
import { ColumnCell, SelectBox } from './cells';
import type { GridProps } from './Grid';
import type { TableRow } from './rows';
import { useTapSpent } from './useTapSpent';
import './cards.css';

const SKELETON_CARDS = 5;

type ItemRow = Extract<TableRow, { type: 'item' }>;
type GroupRow = Extract<TableRow, { type: 'group' }>;

export interface CardsProps extends Pick<GridProps, 'kind' | 'ctx' | 'parent' | 'rowActions' | 'groupHeader' | 'ungroupedLabel' | 'columns' | 'rows' | 'selectable' | 'selected' | 'onSelect'> {
  /** The column a card is headed by (columns.ts titleColumn), whether or not it is among the visible `columns`. */
  title: ColumnDef;
  /** In an object's page, with more of it below. */
  embedded: boolean;
}

/** What stands for the cards while they load: as high as any list where the router has a place on the page to put back (cards.css). */
function Loading({ embedded, children }: Pick<CardsProps, 'embedded'> & { children: ReactNode }) {
  const placeKept = Boolean(useContext(RouterState)?.restoreScrollPosition);
  return <div className={placeKept && !embedded ? 'tbl-cards tbl-cards--tall' : 'tbl-cards'}>{children}</div>;
}

/** After how many presses each card came up. */
const since = new WeakMap<Element, number>();
const cameUp = (card: HTMLLIElement | null) => void (card && since.set(card, pressesSoFar()));

/**
 * A card can come up where something else was just tapped: an editor's back arrow, as the list returns to its
 * place, or the button to the next page. The second tap of a double one on that is for nothing on the card.
 */
function dropStray(e: MouseEvent) {
  const card = (e.target as Element).closest('.tbl-card');
  if (!card || !isStrayTap(e, since.get(card) ?? 0)) return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * What the Grid's rows are on a phone: a list of cards. A card is headed by what names the object, a link
 * that takes a tap anywhere on the card (cards.css), with the status under it; the other visible columns
 * follow in their order, as label and value.
 */
export function Cards({ kind, ctx, parent, title, columns, rows, selectable, selected, onSelect, rowActions, groupHeader, ungroupedLabel, embedded }: CardsProps) {
  const headId = useId();
  const { plural } = registry[kind];
  const status = columns.find((column) => column.id === 'status');
  const fields = columns.filter((column) => column !== status && column.id !== title.id);
  const cell = (column: ColumnDef, item: Item) => <ColumnCell column={column} item={item} kind={kind} ctx={ctx} parent={parent} />;
  const cls = selectable ? 'tbl-card tbl-card--selectable' : 'tbl-card';
  // The tap that closes a tooltip opens no card. What has a place of its own on one still takes it: the next
  // card's count, its switch.
  useTapSpent((on) => document.querySelector('.ui-tooltip--tap') !== null && on.closest('.tbl-card__title a') !== null);

  if (!rows) {
    return (
      <Loading embedded={embedded}>
        <div className="tbl-cards__list" aria-hidden="true">
          {Array.from({ length: SKELETON_CARDS }, (_, i) => (
            <div key={i} className={cls}>
              <div className="tbl-card__title">
                <span className="tbl-skeleton tbl-card__bone" style={{ width: `${36 + ((i * 17) % 30)}%` }} />
              </div>
              {status && (
                <div className="tbl-card__status">
                  <span className="tbl-skeleton tbl-card__bone tbl-card__bone--status" />
                </div>
              )}
              <div className="tbl-card__fields">
                {fields.map((column) => (
                  <div key={column.id} className="tbl-card__field">
                    <span className="tbl-card__label">{column.header}</span>
                    <span className="tbl-skeleton tbl-card__value" style={{ width: `${30 + ((i * 7 + column.id.length * 13) % 45)}%` }} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="ui-sr-only" role="status" aria-label={t('table.loading', { plural })}>
          {t('table.loading', { plural })}
        </p>
      </Loading>
    );
  }

  function card({ key, item }: ItemRow) {
    const name = registry[kind].nameOf(item);
    const isSelected = selected.has(item.id);
    const actions = rowActions(item);
    return (
      <li key={key} ref={cameUp} data-row={key} className={isSelected ? `${cls} tbl-card--selected` : cls}>
        {selectable && (
          // The label makes the whole corner the checkbox's.
          <label className="tbl-card__check">
            <SelectBox checked={isSelected} onChange={(on) => onSelect(item.id, on)} label={t('table.selectRow', { name })} />
          </label>
        )}
        <div className="tbl-card__title">{cell(title, item)}</div>
        {actions.length > 0 && (
          // tbl-cell-actions: where focus goes once the card a dialog was opened from is gone (ui/dialogFocus.ts).
          <div className="tbl-card__actions tbl-cell-actions">
            <Menu trigger={<Button variant="ghost" size="sm" icon={<Ellipsis size={18} />} aria-label={t('table.actionsFor', { name })} />} items={actions} />
          </div>
        )}
        {status && <div className="tbl-card__status">{cell(status, item)}</div>}
        {fields.length > 0 && (
          <dl className="tbl-card__fields">
            {fields.map((column) => (
              <div key={column.id} className="tbl-card__field">
                <dt className="tbl-card__label">{column.header}</dt>
                <dd className={column.mono ? 'tbl-card__value mono' : 'tbl-card__value'}>{cell(column, item)}</dd>
              </div>
            ))}
          </dl>
        )}
      </li>
    );
  }

  /** The cards of a group under its heading, or all of them. (`role`: Safari takes a list without markers for none.) */
  const list = (items: ItemRow[], head?: GroupRow) => {
    const id = `${headId}-${head?.key ?? ''}`;
    const cards = (
      <ul key={head?.key ?? 'all'} className="tbl-cards__list" role="list" {...(head ? { 'aria-labelledby': id } : { 'aria-label': plural })}>
        {items.map(card)}
      </ul>
    );
    if (!head) return cards;
    return (
      <section key={head.key} className="tbl-cards__group" aria-labelledby={id}>
        <h2 className="tbl-cards__head" id={id} data-row={head.key}>
          {head.group !== null && groupHeader ? (
            groupHeader(head.group, head.items)
          ) : (
            <>
              <span className="tbl-group__name">{head.group ?? ungroupedLabel ?? t('table.ungrouped')}</span>
              <span className="tbl-group__count">{head.items.length}</span>
            </>
          )}
        </h2>
        {cards}
      </section>
    );
  };

  const groups: { head?: GroupRow; items: ItemRow[] }[] = [];
  for (const row of rows) {
    if (row.type === 'group') groups.push({ head: row, items: [] });
    else {
      if (groups.length === 0) groups.push({ items: [] });
      groups.at(-1)?.items.push(row);
    }
  }
  return (
    <div className="tbl-cards" onClickCapture={dropStray}>
      {groups.map(({ head, items }) => list(items, head))}
    </div>
  );
}
