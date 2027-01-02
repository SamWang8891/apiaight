// Service discovery: which registry, which service, and the arguments the discovery module reads
// (nacos: namespace_id, group_name; kubernetes: cluster_ids). Any other argument with a text value
// is edited as a key-value pair; others are kept and named, for the JSON tab. A key typed there that
// is not the pairs' to write (it has a field of its own, or is one of those others) stays in its row, refused.
// With another discovery type a module's fields show for their values; emptied to be filled again, they stay
// until the editing session ends.
import { useId } from 'react';
import type { Obj } from '../api/types';
import { setPath } from '../editor/draft';
import { t } from '../i18n';
import { KeyValueInput, TagInput, useLocked, useSessionViewState } from '../ui';
import { TextField } from './fields';
import { bind, obj, str, type SectionProps } from './values';

/** The discovery modules APISIX 3.20 ships (apisix/discovery/*). */
const MODULES = ['dns', 'consul', 'consul_kv', 'nacos', 'eureka', 'kubernetes', 'tars'];
type Module = 'nacos' | 'kubernetes';
/** The arguments with a field of their own, and the module whose they are. */
const OWN_FIELDS = new Map<string, { module: Module; label: string }>([
  ['namespace_id', { module: 'nacos', label: 'up.discovery.namespace' }],
  ['group_name', { module: 'nacos', label: 'up.discovery.group' }],
  ['cluster_ids', { module: 'kubernetes', label: 'up.discovery.clusters' }],
]);
const isText = (v: unknown): v is string => typeof v === 'string';
/** Whether the form can show an argument's value: the IDs as tags, any other as text. */
const canShow = (key: string, v: unknown): boolean => (key === 'cluster_ids' ? Array.isArray(v) && v.every(isText) : isText(v));

export function Discovery(p: SectionProps) {
  const { value, onChange } = p;
  const { set, issue } = bind(p);
  const locked = useLocked();
  const listId = useId();
  const type = str(value.discovery_type);
  const args = obj(value.discovery_args);
  const setArgs = (next: Obj) => onChange(setPath(value, ['discovery_args'], next));
  const other = Object.fromEntries(Object.entries(args).filter((e): e is [string, string] => !OWN_FIELDS.has(e[0]) && isText(e[1])));
  const unshown = Object.keys(args).filter((key) => !canShow(key, args[key]));
  const [edited, setEdited] = useSessionViewState<readonly Module[]>('upstream.discovery.edited', []);
  const shows = (module: Module, ...keys: string[]) => type === module || (!locked && edited.includes(module)) || keys.some((key) => args[key] !== undefined);
  const nacos = shows('nacos', 'namespace_id', 'group_name');
  const kubernetes = shows('kubernetes', 'cluster_ids');
  const setOwn = (module: Module, key: string, v: unknown) => {
    if (type !== module && !edited.includes(module)) setEdited([...edited, module]);
    set(['discovery_args', key], v);
  };
  const clusters = Array.isArray(args.cluster_ids) ? args.cluster_ids.filter(isText) : [];
  const refuseKey = (key: string): string | undefined => {
    const own = OWN_FIELDS.get(key);
    if (!own) return unshown.includes(key) ? t('up.discovery.inJson', { key }) : undefined;
    return { nacos, kubernetes }[own.module] ? t('up.discovery.ownField', { key, field: t(own.label) }) : t('up.discovery.ofModule', { key, module: own.module });
  };

  return (
    <div className="ed-grid">
      <TextField
        label={t('up.discovery.type')}
        mono
        list={listId}
        autoComplete="off"
        value={type ?? ''}
        help={t('up.discovery.typeHelp')}
        error={issue('discovery_type')}
        onChange={(e) => set(['discovery_type'], e.target.value)}
      />
      {!locked && (
        <datalist id={listId}>
          {MODULES.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      )}
      <TextField
        label={t('up.discovery.service')}
        mono
        autoComplete="off"
        value={str(value.service_name) ?? ''}
        help={t('up.discovery.serviceHelp')}
        error={issue('service_name')}
        onChange={(e) => set(['service_name'], e.target.value)}
      />
      {nacos && (
        <>
          <TextField
            label={t('up.discovery.namespace')}
            mono
            byDefault="public"
            value={str(args.namespace_id) ?? ''}
            error={issue('discovery_args.namespace_id')}
            onChange={(e) => setOwn('nacos', 'namespace_id', e.target.value)}
          />
          <TextField
            label={t('up.discovery.group')}
            mono
            byDefault="DEFAULT_GROUP"
            value={str(args.group_name) ?? ''}
            error={issue('discovery_args.group_name')}
            onChange={(e) => setOwn('nacos', 'group_name', e.target.value)}
          />
        </>
      )}
      {kubernetes && (
        <div className="ed-wide">
          <TagInput
            label={t('up.discovery.clusters')}
            mono
            value={clusters}
            help={locked ? undefined : t('up.discovery.clustersHelp')}
            error={issue('discovery_args.cluster_ids')}
            onChange={(ids) => setOwn('kubernetes', 'cluster_ids', ids)}
          />
        </div>
      )}
      {(!locked || Object.keys(other).length > 0) && (
        <div className="ed-wide">
          <KeyValueInput
            label={t('up.discovery.other')}
            mono
            value={other}
            error={issue('discovery_args')}
            refuseKey={refuseKey}
            onChange={(map) => {
              // Rebuilt in place: the arguments with a field of their own and the ones not shown here stay.
              const kept = Object.fromEntries(Object.entries(args).filter(([key, v]) => OWN_FIELDS.has(key) || !isText(v)));
              setArgs({ ...kept, ...map });
            }}
          />
        </div>
      )}
      {unshown.length > 0 && <p className="ed-note ed-wide">{t('up.discovery.unshown', { keys: unshown.join(', ') })}</p>}
    </div>
  );
}
