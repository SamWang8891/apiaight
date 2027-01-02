import { CircleAlert, Inbox, SearchX } from 'lucide-react';
import { useId } from 'react';
import { refusalTitle, type ApiError } from '../api/errors';
import type { Kind, Parent } from '../api/types';
import { t } from '../i18n';
import { registry } from '../resources/registry';
import { Button } from '../ui';
import type { SearchField } from './query';
import { NewLink } from './Toolbar';
import { useClient } from '../api/hooks';
import { useOwnUnreachable } from '../api/reachability';

/** "Can't reach the Admin API at <address>", for an error that got no answer at all. */
export function Unreached({ error, className = 'tbl-state__body' }: { error: ApiError; className?: string }) {
  const { conn } = useClient();
  if (error.kind !== 'network') return null;
  return (
    <p className={className}>
      {t('unreachable.title')} <span className="mono">{conn.baseUrl}</span>
    </p>
  );
}

/** No items at all: say so, say what the kind is for, and offer to create the first (not with a read-only key: NewLink). */
export function EmptyState({ kind, parent }: { kind: Kind; parent?: Parent }) {
  const id = useId();
  return (
    <section className="tbl-state" aria-labelledby={id}>
      <Inbox className="tbl-state__icon" size={28} strokeWidth={1.75} aria-hidden="true" />
      <h2 id={id}>{t('table.empty.title', { plural: registry[kind].plural })}</h2>
      <p className="tbl-state__body">{t(`kind.${kind}.about`)}</p>
      <NewLink kind={kind} parent={parent} />
    </section>
  );
}

/** Nothing matches yet, but what would tell is still loading (the plugin list, another kind's list): not "no match". */
export function SearchingState({ title }: { title: string }) {
  return (
    <section className="tbl-state" role="status">
      <SearchX className="tbl-state__icon" size={28} strokeWidth={1.75} aria-hidden="true" />
      <h2>{title}</h2>
    </section>
  );
}

export interface NoMatchStateProps {
  plural: string;
  onClear: () => void;
  /** Some could not be told, or not searched in full (a note above the list says why): then it is not said that nothing matches. */
  undecided?: boolean;
  /** What the search reads like a condition on and the kind doesn't have. */
  unknownFields?: string[];
  /** The fields it has. */
  fields?: SearchField[];
}

/** Items exist, but the search and filters hide them all. */
export function NoMatchState({ plural, onClear, undecided = false, unknownFields = [], fields = [] }: NoMatchStateProps) {
  const id = useId();
  return (
    <section className="tbl-state" aria-labelledby={id}>
      <SearchX className="tbl-state__icon" size={28} strokeWidth={1.75} aria-hidden="true" />
      <h2 id={id}>{t(undecided ? 'table.empty.noKnownMatch' : 'table.empty.noMatch', { plural })}</h2>
      {!undecided && <p className="tbl-state__body">{t('table.empty.noMatchBody')}</p>}
      {unknownFields.length > 0 && (
        <p className="tbl-state__body">{t('table.search.unknownField', { field: unknownFields[0] ?? '', fields: fields.map((f) => f.id).join(', ') })}</p>
      )}
      <Button onClick={onClear}>{t('table.clearFilters')}</Button>
    </section>
  );
}

/**
 * The list could not be loaded (auth errors excepted: they send the app to Connect). When no answer
 * came at all it names the address too, and the shell's banner stands down (api/reachability.ts).
 */
export function ErrorState({ plural, error, onRetry }: { plural: string; error: ApiError; onRetry?: () => void }) {
  useOwnUnreachable(error);
  // Refused by apiaight's own server: headed as that, with its sentence (which names the fix).
  const refused = error.kind === 'server' ? error.refusal : undefined;
  return (
    <div className="tbl-state tbl-state--error" role="alert">
      <CircleAlert className="tbl-state__icon" size={28} strokeWidth={1.75} aria-hidden="true" />
      <h2>{refused ? refusalTitle(refused) : t('table.error', { plural })}</h2>
      <Unreached error={error} />
      <p className="tbl-state__message mono">{refused ? refused.message : error.message}</p>
      {onRetry && <Button onClick={onRetry}>{t('table.retry')}</Button>}
    </div>
  );
}
