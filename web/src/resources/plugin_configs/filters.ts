// Quick-filter chips of the plugin configs list: by plugin, and whether a route names it.
import { t } from '../../i18n';
import type { FilterDef } from '../../table/filter';
import { servicePlugins } from '../services/columns';
import { usageFilter } from '../usageFilter';

const collator = new Intl.Collator(undefined, { numeric: true });

export const pluginConfigFilters: FilterDef[] = [
  {
    id: 'plugin',
    get label() {
      return t('filter.plugin');
    },
    options: (items) => {
      const names = new Set(items.flatMap((item) => servicePlugins(item.value).map((p) => p.name)));
      return [...names].sort(collator.compare).map((name) => ({ value: name, label: name }));
    },
    matches: (item, selected) => servicePlugins(item.value).some((p) => selected.includes(p.name)),
  },
  usageFilter('plugin_configs'),
];
