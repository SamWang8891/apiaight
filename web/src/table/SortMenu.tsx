import { ArrowDown, ArrowUp, ArrowUpDown, Check } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useRef, useState } from 'react';
import { t } from '../i18n';
import type { ColumnDef } from '../resources/registry';
import { Button, escapeFallback } from '../ui';
import { TapShield } from '../ui/TapShield';
import { useTapTrigger } from '../ui/tapTrigger';
import { turnSort, type SortRule } from './sort';
import { useRoomBelow } from './useRoomBelow';

export interface SortMenuProps {
  /** What the cards show, in their order; those that can't be sorted by are left out. */
  columns: ColumnDef[];
  sort: SortRule[];
  onSort: (next: SortRule[]) => void;
}

/** No column: the order APISIX lists them in. */
const DEFAULT_ORDER = '';

/**
 * Sorting on a phone, whose cards have no headers to press: one column at a time, and the one chosen turns
 * its direction when it is chosen again. The button says what the cards are sorted by.
 */
export function SortMenu({ columns, sort, onSort }: SortMenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const firstTap = useRoomBelow(button, open);
  const tap = useTapTrigger(() => setOpen(!open));
  const [rule] = sort;
  const by = rule && columns.find((column) => column.id === rule.id);
  const Arrow = rule?.desc ? ArrowDown : ArrowUp;
  const direction = t(rule?.desc ? 'table.sort.descending' : 'table.sort.ascending');
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild {...tap}>
        <Button ref={button} variant="ghost" className={by ? 'tbl-sortby tbl-sortby--on' : 'tbl-sortby'} icon={by ? <Arrow size={16} /> : <ArrowUpDown size={16} />} aria-label={by ? t('table.sort.by', { column: by.header, direction }) : undefined}>
          {by ? by.header : t('table.sort')}
        </Button>
      </DropdownMenu.Trigger>
      {open && <TapShield onTap={() => setOpen(false)} />}
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="ui-popover ui-menu tbl-sortmenu" align="end" sideOffset={4} collisionPadding={8} onKeyDown={escapeFallback(() => setOpen(false))} {...firstTap}>
          <DropdownMenu.RadioGroup value={by ? by.id : DEFAULT_ORDER} onValueChange={(id) => onSort(id === DEFAULT_ORDER ? [] : turnSort(sort, id))}>
            {columns.filter((column) => column.sortable !== false).map((column) => (
              <DropdownMenu.RadioItem key={column.id} className="ui-menu__item" value={column.id}>
                <span className="ui-menu__icon" aria-hidden="true">
                  {column === by && <Arrow size={16} />}
                </span>
                {column.header}
                {column === by && <span className="ui-sr-only"> {direction}</span>}
              </DropdownMenu.RadioItem>
            ))}
            <DropdownMenu.Separator className="ui-menu__separator" />
            <DropdownMenu.RadioItem className="ui-menu__item" value={DEFAULT_ORDER}>
              <span className="ui-menu__icon" aria-hidden="true">
                {!by && <Check size={16} />}
              </span>
              {t('table.sort.default')}
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
