// The Usage chip of the services, upstreams and plugin configs lists: whether something uses the object
// (referenceUse, as their Used by columns). Until the lists that tell are in, a row is undecided, which
// the list says, never "unused" or "in use".
import type { Kind } from '../api/types';
import { t } from '../i18n';
import type { FilterDef } from '../table/filter';
import { referenceLists, referenceUse } from './resolve';

export const usageFilter = (kind: Kind): FilterDef => ({
  id: 'unused',
  get label() {
    return t('filter.unused');
  },
  // After one of those lists failed to load, the usage is unknown: an option of its own.
  options: (_items, ctx) => [
    { value: 'unused', label: t('filter.unused.yes') },
    { value: 'used', label: t('filter.unused.no') },
    ...(referenceLists(kind).some((list) => ctx.failed[list]) ? [{ value: 'unknown', label: t('filter.unused.unknown') }] : []),
  ],
  matches: (item, selected, ctx) => {
    const use = referenceUse(kind, item.id, ctx);
    if ('refs' in use) return selected.includes(use.refs.length === 0 ? 'unused' : 'used');
    return 'failed' in use ? selected.includes('unknown') || use.failed : 'loading';
  },
});
