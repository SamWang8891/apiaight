// The list behind a table inside an editor (the routes that use a service): the context's own, read
// already, so nothing is asked here but by Retry, which reads it again for everything that shows it.
import { useList } from '../api/hooks';
import type { Kind } from '../api/types';
import type { DataTableProps } from '../table/DataTable';
import type { Waiting } from './ctx';

/** What the table takes to say why its rows are not there (`waitingFor(ctx, …)`): loading, or the read's error with a Retry. */
export function useEmbeddedList(kind: Kind, waiting: Waiting | undefined): Pick<DataTableProps, 'loading' | 'error' | 'onRetry'> {
  const list = useList(kind, undefined, { enabled: false });
  const error = waiting === 'failed' ? (list.error ?? undefined) : undefined;
  return { loading: waiting !== undefined && !error, error, onRetry: () => void list.refetch() };
}
