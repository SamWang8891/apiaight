// What a group of fields (an object, or a variant's object form) writes as one of them changes. An empty
// object can be the setting itself: kafka-logger's `tls: {}` turns TLS on, a health check's `healthy: {}`
// probes at its defaults. So emptying the fields of a group that was there leaves it, and only Remove
// takes it away; one that came by typing in it goes again with the last of what was typed.
import { useCallback, useId } from 'react';
import type { Obj } from '../../api/types';
import { isObj, ownValue } from '../../schema/refs';
import { useSessionViewState } from '../../ui';
import type { VariantOption } from '../analyze';
import { useFieldId, useLatest, useStoredKnown } from '../context';
import { isEmpty } from '../model';
import type { FieldProps } from './types';

/**
 * The `emit` of a group's fields: writes the group, or takes it away (see above). Stable. `pinned` is the
 * key that tells the form shown from a variant's others: written with the first field, without which the
 * value would be of no form, and not counted as one that is left.
 */
export function useGroupEmit({ name, path, value, onChange, required }: Pick<FieldProps, 'name' | 'path' | 'value' | 'onChange' | 'required'>, pinned?: VariantOption['discriminant']): (next: Obj) => void {
  const fields = isObj(value) ? Object.keys(value).length : undefined;
  /**
   * The group came by typing in it, in this editing session: once saved, it was there. Known after a tab
   * switch too, except in the rows of a list or a map, whose places are not one item's for good.
   */
  const at = useFieldId(path);
  const here = useId();
  const [typed, setTyped] = useSessionViewState(`sf.typed.${useStoredKnown() ? at : here}`, false);
  if (typed && fields === undefined) setTyped(false);
  const latestRef = useLatest({ name, onChange, fields, pinned, goes: !required && (typed || fields === undefined) });
  return useCallback(
    (next: Obj) => {
      const { name: key, onChange: change, fields: had, pinned: pin, goes } = latestRef.current;
      if (had === undefined) setTyped(true);
      const keys = Object.keys(next);
      // Cleared down to the pinned key, which is not the same as that key set by hand.
      const nothingLeft = isEmpty(next) || (keys.length < (had ?? 0) && keys.every((k) => k === pin?.key));
      if (goes && nothingLeft) change(key, undefined);
      else change(key, pin && ownValue(next, pin.key) === undefined ? { [pin.key]: pin.value, ...next } : next);
    },
    [latestRef, setTyped],
  );
}
