import { Check, ChevronDown, Search, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { t } from '../i18n';
import { composing, keepWhileComposing } from './composing';
import { Field, type FieldProps } from './Field';
import { byTouch } from './doubleTap';
import { escapeFallback } from './escape';
import { labelId, useFieldIds } from './fieldIds';
import { useLocked } from './LockContext';
import { AS_TYPED, usePhone } from './phone';
import { ReadOnlyValue } from './ReadOnly';
import { TapShield } from './TapShield';
import { LabelTip } from './Tooltip';
import './select.css';

export interface Option {
  value: string;
  label: string;
  description?: string;
}

export type SelectProps = FieldProps & {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  options: Option[];
  /** Adds a filter box above the options (matches label, value and description). */
  searchable?: boolean;
  /** Adds a button that clears the value (emits undefined). */
  clearable?: boolean;
  placeholder?: string;
  mono?: boolean;
  /** Option descriptions in monospace (ids, addresses). */
  monoDescription?: boolean;
  id?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
};

function matches(option: Option, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [option.label, option.value, option.description ?? ''].some((s) => s.toLowerCase().includes(q));
}

export function Select({
  label, help, error, required, htmlFor, value, onChange, options, searchable, clearable, placeholder, mono, monoDescription, id, disabled, className,
  'aria-label': ariaLabel,
}: SelectProps) {
  const locked = useLocked();
  const phone = usePhone();
  const ids = useFieldIds(id ?? htmlFor, { help, error });
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  /** Whether the list itself takes focus and keys: on a phone also beside a filter. */
  const listKeys = !searchable || phone;

  const selected = options.find((o) => o.value === value);
  const filtered = searchable ? options.filter((o) => matches(o, query)) : options;
  const optionId = (i: number) => `${listId}-${i}`;
  const activeId = open && filtered[active] ? optionId(active) : undefined;
  const field = { label, help, error, required, htmlFor: locked ? undefined : ids.id };

  const showActive = () => void (activeId && document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' }));
  useEffect(showActive, [activeId]);

  if (locked) {
    return (
      <Field {...field}>
        <ReadOnlyValue mono={mono}>{selected?.label ?? value}</ReadOnlyValue>
      </Field>
    );
  }

  function show() {
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  }

  const toggle = () => (open ? setOpen(false) : show());

  /**
   * Not left to the browser, which passes the click on to the trigger. WebKit focuses that after the click (Safari on a
   * Mac does not): the focus leaves the open list, which closes it. And where the press beside the open list has just
   * closed it, the click passed on opens it again.
   */
  function onLabelClick(e: MouseEvent) {
    e.preventDefault();
    if (disabled) return;
    triggerRef.current?.focus();
    toggle();
  }

  function choose(option: Option | undefined) {
    if (!option) return;
    onChange(option.value);
    setOpen(false);
  }

  function onTriggerKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      show();
    }
  }

  /** Keys in the filter, and on the list where that takes them. */
  function onListKey(e: KeyboardEvent) {
    if (composing(e)) return;
    const typing = e.target === searchRef.current;
    const last = filtered.length - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => Math.min(last, active + 1),
      ArrowUp: () => Math.max(0, active - 1),
      Home: () => 0,
      End: () => last,
      PageDown: () => Math.min(last, active + 8),
      PageUp: () => Math.max(0, active - 8),
    };
    const move = moves[e.key];
    if (move && !(typing && (e.key === 'Home' || e.key === 'End'))) {
      e.preventDefault();
      setActive(Math.max(0, move()));
    } else if (e.key === 'Enter' || (!typing && e.key === ' ')) {
      e.preventDefault();
      choose(filtered[active]);
    } else if (e.key === 'Tab') {
      // On a phone the filter, its close button and the list take turns (Radix keeps focus among them).
      if (!(searchable && phone)) setOpen(false);
    } else if (!typing && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // The filter has focus by the time the browser types it.
      searchRef.current?.focus();
    }
  }

  // An empty string that no option has is no selection: the placeholder, not an empty trigger.
  const display = selected?.label ?? (value === '' ? undefined : value);
  /** A label that is no plain text names the list by its element. */
  const labelledBy = label !== undefined && typeof label !== 'string' ? labelId(ids.id) : undefined;
  const classes = ['ui-select', error && 'ui-select--error', disabled && 'ui-select--disabled', className].filter(Boolean).join(' ');

  return (
    <Field {...field} onLabelClick={onLabelClick}>
      <Popover.Root open={open} onOpenChange={(next) => (next ? show() : setOpen(false))}>
        <Popover.Anchor asChild>
          <div className={classes}>
            <button
              ref={triggerRef}
              id={ids.id}
              type="button"
              role="combobox"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              aria-label={ariaLabel}
              aria-invalid={error ? true : undefined}
              aria-required={required || undefined}
              aria-describedby={ids.describedBy}
              disabled={disabled}
              className="ui-select__trigger"
              onClick={toggle}
              onKeyDown={onTriggerKey}
            >
              <span className={['ui-select__value', display === undefined && 'ui-select__value--placeholder', mono && display !== undefined && 'mono'].filter(Boolean).join(' ')}>
                {display ?? placeholder ?? t('ui.select.placeholder')}
              </span>
              <ChevronDown className="ui-select__chevron" aria-hidden="true" size={15} />
            </button>
            {clearable && value !== undefined && !disabled && (
              <LabelTip label={t('ui.select.clear')}>
                <button
                  type="button"
                  className="ui-select__clear"
                  aria-label={t('ui.select.clear')}
                  onClick={(e) => {
                    onChange(undefined);
                    // Unless the change put focus elsewhere (a refusal naming the field to fix).
                    if (document.activeElement === e.currentTarget) triggerRef.current?.focus();
                  }}
                >
                  <X aria-hidden="true" size={14} />
                </button>
              </LabelTip>
            )}
          </div>
        </Popover.Anchor>
        {phone && open && <TapShield dark={searchable} onTap={() => setOpen(false)} />}
        <Popover.Portal>
          <Popover.Content
            className={searchable ? 'ui-popover ui-select__popover ui-select__popover--search' : 'ui-popover ui-select__popover'}
            align="start"
            sideOffset={4}
            collisionPadding={8}
            aria-label={typeof label === 'string' ? label : ariaLabel}
            aria-labelledby={labelledBy}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              // Opened by touch on a phone, the filter waits: its keyboard would cover half the list before one asks for it.
              (searchable && !(phone && byTouch()) ? searchRef.current : listRef.current)?.focus();
              // The selected option, once Radix has placed the list: until then it is as tall as all its options.
              requestAnimationFrame(showActive);
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              // Back to the trigger, unless the choice put focus elsewhere on purpose (a refusal moves it to
              // the field to fix: schema-form ObjectBody): the list is gone by now, so focus that is not on
              // body was put there.
              const now = document.activeElement;
              if (now instanceof HTMLElement && now !== document.body && now.isConnected) return;
              triggerRef.current?.focus();
            }}
            onEscapeKeyDown={keepWhileComposing}
            onKeyDown={escapeFallback(() => setOpen(false))}
          >
            {searchable && (
              <div className="ui-select__search">
                <Search aria-hidden="true" size={14} />
                <input
                  {...(phone ? AS_TYPED : undefined)}
                  ref={searchRef}
                  type="text"
                  aria-label={t('ui.select.search')}
                  aria-controls={listId}
                  aria-activedescendant={activeId}
                  aria-autocomplete="list"
                  // Without the caret in it, it needs a word of its own.
                  placeholder={phone ? t('ui.select.search') : undefined}
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onListKey}
                />
                {phone && (
                  <button type="button" className="ui-select__close" aria-label={t('ui.close')} onClick={() => setOpen(false)}>
                    <X aria-hidden="true" size={20} />
                  </button>
                )}
              </div>
            )}
            <ul
              ref={listRef}
              aria-labelledby={labelledBy}
              id={listId}
              role="listbox"
              aria-label={typeof label === 'string' ? label : ariaLabel}
              tabIndex={listKeys ? 0 : -1}
              aria-activedescendant={listKeys ? activeId : undefined}
              onKeyDown={listKeys ? onListKey : undefined}
              className="ui-select__list"
            >
              {filtered.map((option, i) => (
                <li
                  key={option.value}
                  id={optionId(i)}
                  role="option"
                  aria-selected={option.value === value}
                  data-active={i === active || undefined}
                  className="ui-select__option"
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(option)}
                >
                  <span className="ui-select__check" aria-hidden="true">
                    {option.value === value && <Check size={14} strokeWidth={2.5} />}
                  </span>
                  <span className="ui-select__text">
                    <span className={mono ? 'ui-select__label mono' : 'ui-select__label'}>{option.label}</span>
                    {option.description && <span className={monoDescription ? 'ui-select__desc mono' : 'ui-select__desc'}>{option.description}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {filtered.length === 0 && <p className="ui-select__empty">{t('ui.select.noMatches')}</p>}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </Field>
  );
}
