// Picks a stored object to reference (`upstream_id`, `service_id`, `tls.client_cert_id`, …): a
// searchable select listing objects by name with the id beside it, and a link to the one chosen.
// An id that matches no object stays selected and is flagged (it may be a typo, or the object was
// deleted): it is never cleared behind the user's back. Locked, it reads as a link to the object.
// While the list is not there (`waiting`), an id it lacks is shown as it is, with a quiet note, never
// as "not found": that it is loading, or that it couldn't be checked once the list's read failed.
import { ExternalLink } from 'lucide-react';
import type { FC, ReactNode } from 'react';
import { Link } from 'react-router';
import type { Item, Kind } from '../api/types';
import { t } from '../i18n';
import { pathFor } from '../router/paths';
import { Field, Select, useLocked, type Option } from '../ui';
import { ReadOnlyValue } from '../ui/ReadOnly';
import type { Waiting } from './ctx';
import { nameOfValue } from './resolve';
import './resources.css';

export interface ResourcePickerProps {
  kind: Kind;
  items: Item[];
  value: string | undefined;
  onChange: (id: string | undefined) => void;
  label?: ReactNode;
  help?: ReactNode;
  error?: string;
  clearable?: boolean;
  /** Which items to offer (the chosen one is always shown, whether or not it passes). */
  filter?: (item: Item) => boolean;
  placeholder?: string;
  /** Why the list is not there (`waitingFor(ctx, '<list>')`): an id it lacks is not called "not found". */
  waiting?: Waiting;
}

const nameOf = (item: Item): string => nameOfValue(item.value) ?? item.id;

function optionOf(item: Item): Option {
  const name = nameOf(item);
  return name === item.id ? { value: item.id, label: name } : { value: item.id, label: name, description: item.id };
}

export const ResourcePicker: FC<ResourcePickerProps> = ({ kind, items, value, onChange, label, help, error, clearable, filter, placeholder, waiting }) => {
  const locked = useLocked();
  const chosen = value === undefined ? undefined : items.find((item) => String(item.id) === value);
  const unmatched = value !== undefined && !chosen;
  const missing = unmatched && !waiting ? t('picker.notFound', { id: value }) : undefined;
  const plural = t(`kind.${kind}.plural`);
  const unchecked = unmatched && waiting ? (waiting === 'loading' ? t('picker.loading') : t('cell.unchecked', { lists: plural })) : undefined;

  if (locked) {
    return (
      <Field label={label} help={help} error={error}>
        <ReadOnlyValue className="res-picker__ro">
          {value === undefined ? undefined : chosen ? (
            <>
              <Link className="res-picker__link" to={pathFor(kind, chosen.id)}>
                {nameOf(chosen)}
              </Link>
              {nameOf(chosen) !== chosen.id && <span className="res-picker__id mono">{chosen.id}</span>}
            </>
          ) : unchecked ? (
            <>
              <span className="mono">{value}</span>
              <span className="res-picker__unchecked">{unchecked}</span>
            </>
          ) : (
            <span className="res-picker__missing">{missing}</span>
          )}
        </ReadOnlyValue>
      </Field>
    );
  }

  const offered = items.filter((item) => item === chosen || !filter || filter(item));
  return (
    <div className={label === undefined ? 'res-picker res-picker--bare' : 'res-picker'}>
      <Select
        label={label}
        help={unchecked ?? (waiting === 'failed' ? t('picker.failed', { plural }) : help)}
        error={error ?? missing}
        value={value}
        onChange={onChange}
        options={offered.map(optionOf)}
        searchable
        clearable={clearable}
        monoDescription
        placeholder={placeholder}
        className="res-picker__select"
      />
      {chosen && (
        <Link className="res-picker__open" to={pathFor(kind, chosen.id)} aria-label={t('picker.open', { name: nameOf(chosen) })}>
          <ExternalLink size={13} aria-hidden="true" />
          {t('picker.openShort')}
        </Link>
      )}
    </div>
  );
};
