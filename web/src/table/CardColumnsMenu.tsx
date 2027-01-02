import { ArrowDown, ArrowUp, Columns3, RotateCcw } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { ColumnDef } from '../resources/registry';
import { Button, escapeFallback } from '../ui';
import { TapShield } from '../ui/TapShield';
import { SelectBox } from './cells';
import type { ColumnsMenuProps } from './ColumnsMenu';
import { useRoomBelow } from './useRoomBelow';

export interface CardColumnsMenuProps extends ColumnsMenuProps {
  /** The column that heads the cards (columns.ts titleColumn). */
  title: ColumnDef;
}

/**
 * ColumnsMenu on a phone, where nothing is dragged: a column shown has a button that moves it up and one
 * that moves it down, past those that are not shown. Two have their place on a card whatever the order: the
 * title, which is always there and so not listed, and the status under it.
 */
export function CardColumnsMenu({ title, columns, order, visible, onChange, onReset }: CardColumnsMenuProps) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstTap = useRoomBelow(trigger, open);
  const byId = new Map(columns.map((c) => [c.id, c]));
  const shown = new Set(visible);
  const moving = order.filter((id) => shown.has(id) && id !== title.id && id !== 'status');
  const list = useRef<HTMLUListElement>(null);
  /** The button pressed last, and where it was then. */
  const pressed = useRef<{ label: string; top: number }>(undefined);
  const [announcement, setAnnouncement] = useState('');

  // A row that moves goes from under the finger, and its button can lose the focus. Both are put right, so
  // that pressing on moves it on.
  useLayoutEffect(() => {
    const was = pressed.current;
    pressed.current = undefined;
    const button = was && [...(list.current?.querySelectorAll('button') ?? [])].find((el) => el.getAttribute('aria-label') === was.label);
    if (!button || !list.current) return;
    button.focus({ preventScroll: true });
    list.current.scrollTop += button.getBoundingClientRect().top - was.top;
  }, [order]);

  function toggle(id: string, show: boolean) {
    const next = show ? [...visible, id] : visible.filter((v) => v !== id);
    // Something is always remembered as shown, and on a card the title is.
    onChange({ order, visible: next.length > 0 ? next : [title.id] });
  }

  const mover = (column: ColumnDef, by: 1 | -1) => {
    const label = t(by < 0 ? 'table.columns.up' : 'table.columns.down', { column: column.header });
    const position = moving.indexOf(column.id) + by;
    const beside = moving[position];
    return (
      <Button
        variant="ghost"
        size="sm"
        icon={by < 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
        aria-label={label}
        // Not disabled: the press that brings it to the end leaves the focus here.
        aria-disabled={beside === undefined}
        onClick={(e) => {
          if (beside === undefined) return;
          pressed.current = { label, top: e.currentTarget.getBoundingClientRect().top };
          const next = order.filter((id) => id !== column.id);
          next.splice(order.indexOf(beside), 0, column.id);
          onChange({ order: next, visible });
          setAnnouncement(t('table.columns.moved', { column: column.header, position: position + 1, count: moving.length }));
        }}
      />
    );
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button ref={trigger} variant="ghost" icon={<Columns3 size={16} />} aria-label={t('table.columns')} />
      </Popover.Trigger>
      {open && <TapShield onTap={() => setOpen(false)} />}
      <Popover.Portal>
        <Popover.Content className="ui-popover tbl-menu tbl-menu--columns" align="end" sideOffset={4} collisionPadding={8} aria-labelledby={titleId} onKeyDown={escapeFallback(() => setOpen(false))} {...firstTap}>
          <h2 className="tbl-menu__title" id={titleId}>
            {t('table.columns.title')}
          </h2>
          <ul className="tbl-menu__list" ref={list}>
            {order.map((id) => {
              const column = byId.get(id);
              if (!column || id === title.id) return null;
              return (
                <li key={id} className="tbl-menu__item">
                  <label className="tbl-menu__label">
                    <SelectBox checked={shown.has(id)} onChange={(show) => toggle(id, show)} />
                    <span>{column.header}</span>
                  </label>
                  {moving.includes(id) && (
                    <>
                      {mover(column, -1)}
                      {mover(column, 1)}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="tbl-menu__foot">
            <Button size="sm" variant="ghost" icon={<RotateCcw size={16} />} onClick={onReset}>
              {t('table.columns.reset')}
            </Button>
          </div>
          <p className="ui-sr-only" role="status">
            {announcement}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
