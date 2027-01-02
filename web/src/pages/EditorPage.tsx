import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { isAbsent } from '../api/errors';
import { useItem } from '../api/hooks';
import type { Item, Kind, Obj, Parent } from '../api/types';
import { EditorFrame } from '../editor/EditorFrame';
import { EditorSkeleton, LoadErrorState, NotFoundState } from '../editor/states';
import { pageSearch } from '../editor/useLeaveGuard';
import { registry } from '../resources/registry';

/** The search params the kind lets a create page start with (ResourceDef.prefill), as fields of the new object. */
function prefillOf(kind: Kind, params: URLSearchParams): Obj | undefined {
  const entries = (registry[kind].prefill ?? []).flatMap((key) => {
    const value = params.get(key);
    return value === null || value === '' ? [] : [[key, value] as const];
  });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * The route element of #/<kind>/<id>, #/<kind>/~new and the credential pages. `id` is decoded;
 * undefined on the create page, where `?from=<id>` starts from a copy of that object, and the
 * params the kind lists in `prefill` (`?service_id=s1`) are copied into the new object.
 */
export function EditorPage({ kind, id, parent }: { kind: Kind; id?: string; parent?: Parent }) {
  const [params] = useSearchParams();
  const from = id === undefined && !registry[kind].noDuplicate ? (params.get('from') ?? undefined) : undefined;
  // Keyed by what the leave guard tells pages apart by: opened again with another prefill, a create page starts over.
  const page = pageSearch(params);
  if (from === undefined) return <EditorFrame key={page} kind={kind} id={id} parent={parent} initial={id === undefined ? prefillOf(kind, params) : undefined} />;
  return <DuplicateEditor key={page} kind={kind} from={from} parent={parent} />;
}

/**
 * Loads the object to copy, then opens the create page from it. What another page read of it, even a
 * moment ago, may be out of date: it is asked for again and the copy waits. It is made once: a later read
 * (on window focus) changes nothing in it.
 */
function DuplicateEditor({ kind, from, parent }: { kind: Kind; from: string; parent?: Parent }) {
  const source = useItem(kind, from, parent, { refetchOnMount: 'always' });
  const [copied, setCopied] = useState<Item>();
  if (!copied && source.isSuccess && !source.isFetching) setCopied(source.data);
  if (copied) return <EditorFrame kind={kind} parent={parent} duplicateFrom={copied} />;
  if (isAbsent(source.error)) return <NotFoundState kind={kind} id={from} parent={parent} copying />;
  if (source.error) return <LoadErrorState kind={kind} id={from} error={source.error} retrying={source.isFetching} onRetry={() => void source.refetch()} copying />;
  return <EditorSkeleton kind={kind} />;
}
