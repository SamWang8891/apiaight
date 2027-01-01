// What a group of fields (an object, or a variant's object form) writes as one of them changes. An empty
// object can be the setting itself: kafka-logger's `tls: {}` turns TLS on, a health check's `healthy: {}`
// probes at its defaults. So emptying the fields of a group that was there leaves it, and only Remove
// takes it away; one that came by typing in it goes again with the last of what was typed.
import { useCallback } from 'react';
import type { Obj } from '../../api/types';
import { isObj } from '../../schema/refs';
import { useEditingState } from '../../ui';
import { useLatest } from '../context';
import { isEmpty } from '../model';
import type { FieldProps } from './types';

/** The `emit` of a group's fields: writes the group, or takes it away (see above). Stable. */
export function useGroupEmit({ name, value, onChange, required }: Pick<FieldProps, 'name' | 'value' | 'onChange' | 'required'>): (next: Obj) => void {
  const present = isObj(value);
  /** The group came by typing in it, in this editing session: once saved, it was there. */
  const [typed, setTyped] = useEditingState(false);
  if (typed && !present) setTyped(false);
  const latestRef = useLatest({ name, onChange, present, goes: !required && (typed || !present) });
  return useCallback(
    (next: Obj) => {
      const { name: key, onChange: change, present: was, goes } = latestRef.current;
      if (!was) setTyped(true);
      change(key, goes && isEmpty(next) ? undefined : next);
    },
    [latestRef, setTyped],
  );
}
