import { ListFilter, Search, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Item } from '../api/types';
import { t } from '../i18n';
import { overlayOpen } from '../shell/usePaletteHotkey';
import { usePhone } from '../ui/phone';
import type { SearchEnv } from './filter';
import type { SearchField } from './query';
import { countValues, suggest, type Suggestion, type Suggestions } from './suggest';
import { useRoomBelow } from './useRoomBelow';
import { useTapSpent } from './useTapSpent';

/** True while the user types into a field, where "/" is a character, not a shortcut. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('[role="textbox"]') !== null;
}

export interface SearchBoxProps {
  value: string;
  onChange: (v: string) => void;
  label: string;
  /** "/" focuses it, while no dialog, menu or filter is open. */
  shortcut: boolean;
  /** The fields a condition can name. */
  fields: SearchField[];
  /** All items (not just the matching ones): the values suggested come from the data. */
  items: Item[];
  env: SearchEnv;
}

/**
 * The search box: words match any field, conditions one (`host=…`, query.ts). While a field's name or
 * value is typed it suggests what fits; ↓ or its button lists every field. The input stays a
 * searchbox (HTML allows a search input no combobox role) with a listbox its active option is in.
 * Escape closes the suggestions, then clears the box.
 */
export function SearchBox({ value, onChange, label, shortcut, fields, items, env }: SearchBoxProps) {
  const ids = useId();
  const phone = usePhone();
  const input = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(value.length);
  /** Closed; open for what is being typed; or asked for (every field, when there is nothing to complete). */
  const [open, setOpen] = useState<false | 'typing' | 'asked'>(false);
  const [active, setActive] = useState(-1);
  /** Where the caret goes once the text a suggestion wrote is in the input. */
  const placeCaret = useRef<number>(undefined);

  const suggestions = useMemo(
    () => (open ? suggest(value, Math.min(caret, value.length), fields, (field) => countValues(field, items, env), open === 'asked') : undefined),
    [open, value, caret, fields, items, env],
  );
  const options = suggestions?.options ?? [];
  const current = active < options.length ? active : -1;
  const firstTap = useRoomBelow(input, suggestions !== undefined);
  // The box itself, with the caret and its buttons, and the list are still there to be tapped.
  useTapSpent((on) => suggestions !== undefined && !input.current?.parentElement?.contains(on) && !on.closest('.tbl-suggest'));

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
      // An open filter, menu or dialog has the keyboard: focus leaving it would close it.
      if (overlayOpen()) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);

  useLayoutEffect(() => {
    if (placeCaret.current === undefined) return;
    input.current?.setSelectionRange(placeCaret.current, placeCaret.current);
    placeCaret.current = undefined;
  }, [value]);

  const show = (how: false | 'typing' | 'asked', option = -1) => {
    setOpen(how);
    setActive(option);
  };

  const listId = `${ids}-list`;
  const optionId = (index: number) => `${ids}-${index}`;

  function accept({ from, to }: Suggestions, option: Suggestion) {
    const at = from + option.insert.length;
    const next = value.slice(0, from) + option.insert + value.slice(to);
    // Text that is there already renders nothing: the caret goes there now.
    if (next === value) input.current?.setSelectionRange(at, at);
    else placeCaret.current = at;
    setCaret(at);
    onChange(next);
    // After a field its values follow; after a value there is nothing more to complete.
    show('typing');
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // An input method's own keys. Safari sends the one that ends a composition after it, as key code 229.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const move = (to: number) => {
      e.preventDefault();
      setActive(to);
      document.getElementById(optionId(to))?.scrollIntoView?.({ block: 'nearest' });
    };
    // The on-screen keyboard's own key for "done": it goes, and what was found is seen.
    if (phone && e.key === 'Enter' && !options[current]) {
      e.preventDefault();
      e.currentTarget.blur();
      return;
    }
    if (!suggestions) {
      if (e.key === 'ArrowDown' && fields.length > 0) {
        e.preventDefault();
        setCaret(e.currentTarget.selectionStart ?? value.length);
        show('asked', 0);
      } else if (e.key === 'Escape' && value !== '') {
        e.preventDefault();
        show(false);
        onChange('');
      }
      return;
    }
    const chosen = options[current];
    if (e.key === 'ArrowDown') move((current + 1) % options.length);
    else if (e.key === 'ArrowUp') move(current <= 0 ? options.length - 1 : current - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      show(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (chosen) accept(suggestions, chosen);
      else show(false);
    } else if (e.key === 'Tab' && !e.shiftKey && chosen) {
      e.preventDefault();
      accept(suggestions, chosen);
    }
  }

  return (
    <Popover.Root open={suggestions !== undefined}>
      <Popover.Anchor className="tbl-search">
        <Search className="tbl-search__icon" size={15} aria-hidden="true" />
        <input
          ref={input}
          type="search"
          className="ui-input tbl-search__input"
          value={value}
          placeholder={t('table.search.placeholder')}
          aria-label={label}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls={suggestions ? listId : undefined}
          aria-activedescendant={suggestions && current >= 0 ? optionId(current) : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setCaret(e.target.selectionStart ?? e.target.value.length);
            show('typing');
            onChange(e.target.value);
          }}
          onSelect={(e) => {
            const at = e.currentTarget.selectionStart ?? value.length;
            if (at === caret) return;
            // Other suggestions, maybe: the one chosen among the last ones is not chosen among these.
            setCaret(at);
            setActive(-1);
          }}
          onBlur={() => show(false)}
          onKeyDown={onKeyDown}
        />
        {shortcut && value === '' && (
          <span className="tbl-search__hint" aria-hidden="true">
            <kbd className="tbl-search__key" title={t('table.search.hint')}>
              /
            </kbd>
          </span>
        )}
        {phone && value !== '' && (
          // In place of the browser's own, which is too small for a finger (toolbar.css).
          <button
            type="button"
            className="tbl-search__clear"
            aria-label={t('table.search.clear')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              input.current?.focus();
              show(false);
              onChange('');
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        )}
        {fields.length > 0 && (
          <button
            type="button"
            className="tbl-search__help"
            aria-label={t('table.suggest.help')}
            title={t('table.suggest.help')}
            aria-haspopup="listbox"
            aria-expanded={suggestions !== undefined}
            // The input keeps the focus (and its suggestions, for the click that closes them).
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const closing = suggestions !== undefined;
              input.current?.focus();
              show(closing ? false : 'asked');
            }}
          >
            <ListFilter size={15} aria-hidden="true" />
          </button>
        )}
        <span className="ui-sr-only" aria-live="polite">
          {suggestions && t(options.length === 1 ? 'table.suggest.count.one' : 'table.suggest.count', { count: options.length })}
        </span>
        {suggestions && (
          <Popover.Content
            // Not a dialog: a listbox the input drives, which never takes the focus.
            role="presentation"
            className="ui-popover tbl-suggest"
            align="start"
            sideOffset={4}
            collisionPadding={8}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            // Escape is the input's (onKeyDown).
            onEscapeKeyDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            {...firstTap}
          >
            <div
              id={listId}
              role="listbox"
              aria-label={suggestions.field ? t('table.suggest.values', { field: suggestions.field.id }) : t('table.suggest.fields')}
              className="tbl-suggest__list"
            >
              {options.map((option, i) => (
                <div
                  key={`${option.type}:${option.text}`}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === current}
                  // Reached with the arrow keys in the input; never a stop of Tab's.
                  tabIndex={-1}
                  className={`tbl-suggest__option tbl-suggest__option--${option.type}`}
                  onClick={() => accept(suggestions, option)}
                >
                  <span className={option.type === 'unset' ? 'tbl-suggest__text' : 'tbl-suggest__text mono'}>
                    {option.type === 'unset' ? t('table.suggest.unset') : option.text}
                  </span>{' '}
                  <span className="tbl-suggest__hint">{option.hint ?? option.count}</span>
                </div>
              ))}
            </div>
            {!suggestions.field && <Legend field={options[0]?.text ?? ''} />}
          </Popover.Content>
        )}
      </Popover.Anchor>
    </Popover.Root>
  );
}

/** How a condition is written, on the first field listed. */
function Legend({ field }: { field: string }) {
  return (
    <p className="tbl-suggest__legend">
      <span>
        <span className="mono">{field}=a,b</span> {t('table.suggest.exact')}
      </span>
      <span>
        <span className="mono">{field}:a</span> {t('table.suggest.contains')}
      </span>
      <span>
        <span className="mono">-{field}=a</span> {t('table.suggest.not')}
      </span>
    </p>
  );
}
