// Quick-filter chips of the SSL list. Each says only what is true of APISIX: a client certificate's
// status does nothing (usage.ts statusApplies), and "no route host or SNI" is not "unused" for a server
// certificate that TLS clients still get for its SNIs, so the usage chip names what it checked.
import type { Obj } from '../../api/types';
import { t } from '../../i18n';
import type { FilterDef } from '../../table/filter';
import { expiryTone } from '../expiry';
import { isEnabled, sslNotAfter } from '../resolve';
import { statusApplies, typeOf, usageOf } from './usage';

const EXPIRY = ['expired', 'soon', 'ok', 'unknown'] as const;
const BUCKET = { danger: 'expired', warn: 'soon', ok: 'ok', none: 'unknown' } as const;

/** Which of the Expiry filter's values an SSL has. */
export const expiryOf = (ssl: Obj): (typeof EXPIRY)[number] => BUCKET[expiryTone(sslNotAfter(ssl))];

export const sslFilters: FilterDef[] = [
  {
    id: 'status',
    get label() {
      return t('table.status');
    },
    options: () => [
      { value: 'enabled', label: t('table.status.enabled') },
      { value: 'disabled', label: t('table.status.disabled') },
    ],
    // A client certificate is in neither: APISIX uses it whatever its status.
    matches: (item, selected) => statusApplies(item.value) && selected.includes(isEnabled(item.value) ? 'enabled' : 'disabled'),
  },
  {
    id: 'type',
    get label() {
      return t('filter.type');
    },
    options: () => [
      { value: 'server', label: t('ssl.type.server') },
      { value: 'client', label: t('ssl.type.client') },
    ],
    matches: (item, selected) => selected.includes(typeOf(item.value)),
  },
  {
    id: 'expiry',
    get label() {
      return t('filter.expiry');
    },
    options: () => EXPIRY.map((bucket) => ({ value: bucket, label: t(`filter.expiry.${bucket}`) })),
    matches: (item, selected) => selected.includes(expiryOf(item.value)),
  },
  {
    id: 'unused',
    get label() {
      return t('filter.unused');
    },
    options: (items, ctx) => [
      { value: 'unused', label: t('ssl.filter.none') },
      { value: 'used', label: t('ssl.filter.some') },
      ...(items.some((item) => usageOf(item, ctx)?.type === 'unknown') ? [{ value: 'unknown', label: t('filter.unused.unknown') }] : []),
    ],
    // Undecided until the lists it depends on are in, as the other lists' Usage chips (usageFilter.ts).
    matches: (item, selected, ctx) => {
      const usage = usageOf(item, ctx);
      if (!usage) return 'loading';
      if (usage.type === 'unknown') return selected.includes('unknown') || usage.failed;
      return selected.includes((usage.type === 'server' ? usage.hosts : usage.refs).length === 0 ? 'unused' : 'used');
    },
  },
];
