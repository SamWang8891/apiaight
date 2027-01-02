// The Plugins tab: one card per configured plugin (sorted by name, collapsed until opened), an
// "Add plugin" picker of what this APISIX has loaded, and the plugins inherited from elsewhere.
// It edits the whole `plugins` object: every change emits the complete next value, `{}` configs
// (a plugin on with its defaults) are kept as they are, and removing the last plugin emits
// undefined, or {} where APISIX requires `plugins`.
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FC, type MouseEvent } from 'react';
import { useAllPlugins } from '../api/hooks';
import { isObj } from '../api/sanitize';
import type { Obj, PluginInfo } from '../api/types';
import { setPathRaw } from '../editor/draft';
import { issuesUnder, withinPath, type Issue } from '../editor/issues';
import { t } from '../i18n';
import type { Waiting } from '../resources/ctx';
import type { TabProps } from '../resources/registry';
import { useLatest } from '../schema-form/context';
import { ErrorLine } from '../schema-form/fields/chrome';
import { removeEntry } from '../schema-form/fields/focus';
import { Button, useLocked, useViewState } from '../ui';
import { asStreamRoute, resolveRef, superiorOf } from '../resources/resolve';
import { caveatOf, consumerGroupWaiting, consumerInheritedPlugins, inheritedPlugins, streamInheritedPlugins } from './inherited';
import { PluginCard } from './PluginCard';
import { PluginPicker } from './PluginPicker';
import { emptyPlugins, infoOf, subsystemOf, type Scope } from './scope';
import { isAuthPlugin } from './auth';
import './plugins.css';

export interface InheritedPlugin {
  name: string;
  from: 'service' | 'plugin_config' | 'consumer_group';
  disabled: boolean;
  /** Merged in, but APISIX never runs it here (an auth plugin from a consumer group: plugins/auth.ts). */
  notApplied?: boolean;
  /** From a consumer group, on, and whether it is an auth plugin is not known (not built in, the plugin list not loaded). */
  unclassified?: boolean;
  /** A plugin APISIX runs for the whole instance: the entry does nothing, on or off (entryEffect); never `disabled`. */
  noEffect?: boolean;
}

const FROM = {
  service: 'pl.inherited.fromService',
  plugin_config: 'pl.inherited.fromPluginConfig',
  consumer_group: 'pl.inherited.fromConsumerGroup',
} as const satisfies Record<InheritedPlugin['from'], string>;

export interface PluginsTabProps {
  value: Record<string, Obj> | undefined;
  onChange: (v: Record<string, Obj> | undefined) => void;
  scope: Scope;
  /** Issues whose path starts with `plugins.` (paths as in the draft: `plugins.<name>.<field>`). */
  issues?: Issue[];
  /** Plugins that also run here from other objects: listed read-only under the cards. */
  inherited?: InheritedPlugin[];
  /** A script runs instead of every plugin (resolve.ts routeScript): the inherited ones are listed as not running. */
  scripted?: boolean;
  /** Blocked Save attempts since editing began: each one opens the cards that have issues. */
  saveAttempts?: number;
  /** The plugins as the editor last loaded them from APISIX (TabProps.original); undefined for a new object. */
  stored?: Record<string, unknown>;
}

const NO_ISSUES: Issue[] = [];
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const PluginsTab: FC<PluginsTabProps> = ({ value, onChange, scope, issues = NO_ISSUES, inherited, scripted = false, saveAttempts = 0, stored }) => {
  const locked = useLocked();
  const query = useAllPlugins(subsystemOf(scope));
  const all = query.data;
  const list = all ? 'loaded' : query.isError ? 'failed' : 'loading';
  const names = useMemo(() => Object.keys(value ?? {}).sort(byName), [value]);

  // Each card's issues, paths relative to its config; the rest (about `plugins` itself, or about a
  // plugin with no card) shows above the cards.
  const { perPlugin, stray } = useMemo(() => {
    const per = new Map<string, Issue[]>();
    for (const name of names) per.set(name, withinPath(issues, `plugins.${name}`));
    const placed = new Set(names.flatMap((name) => issuesUnder(issues, `plugins.${name}`)));
    return { perPlugin: per, stray: issues.filter((issue) => !placed.has(issue)) };
  }, [names, issues]);

  // Which cards are open is kept for the page (a tab switch remounts this tab).
  const [open, setOpen] = useViewState<ReadonlySet<string>>('plugins.open', () => new Set());
  const [picking, setPicking] = useState(false);
  /** A card to bring into view once rendered (and focus, for one just added); a new object each time. */
  const [reveal, setReveal] = useState<{ name: string; focus: boolean }>();
  const cards = useRef(new Map<string, HTMLDivElement>());
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  // A blocked Save opens every card that has issues (also when the tab mounts after one).
  const [seenAttempts, setSeenAttempts] = useState(0);
  if (saveAttempts !== seenAttempts) {
    setSeenAttempts(saveAttempts);
    const failing = names.filter((name) => (perPlugin.get(name)?.length ?? 0) > 0);
    if (saveAttempts > seenAttempts && failing.length > 0) {
      setOpen((prev) => new Set([...prev, ...failing]));
      setReveal({ name: failing[0] ?? '', focus: false });
    }
  }

  useEffect(() => {
    if (!reveal) return;
    const el = cards.current.get(reveal.name);
    el?.scrollIntoView?.({ block: 'nearest' });
    if (reveal.focus) el?.querySelector<HTMLButtonElement>('.pl-card__toggle')?.focus({ preventScroll: true });
  }, [reveal]);

  function add(name: string) {
    setPicking(false);
    onChange({ ...(value ?? {}), [name]: {} });
    setOpen((prev) => new Set(prev).add(name));
    setReveal({ name, focus: true });
  }

  // Stable per-name handlers for the memoised cards; each builds the next value from the latest one.
  const latest = useLatest({ value, onChange, scope });
  const change = useCallback(
    (name: string, conf: unknown) => {
      const { value: now, onChange: emit } = latest.current;
      emit({ ...(now ?? {}), [name]: conf as Obj });
    },
    [latest],
  );
  const remove = useCallback(
    (name: string, click: MouseEvent) => {
      const { value: now, onChange: emit, scope: where } = latest.current;
      const rest = { ...(now ?? {}) };
      const at = Object.keys(rest).sort(byName).indexOf(name);
      delete rest[name];
      removeEntry(click, at, {
        edit: () => emit(Object.keys(rest).length > 0 ? rest : emptyPlugins(where)),
        removes: () => listRef.current?.querySelectorAll<HTMLElement>('.pl-card__remove') ?? [],
        adds: () => addRef.current,
      });
    },
    [latest],
  );
  const toggle = useCallback(
    (name: string) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (!next.delete(name)) next.add(name);
        return next;
      }),
    [setOpen],
  );
  const refs = useCallback((name: string, el: HTMLDivElement | null) => {
    if (el) cards.current.set(name, el);
    else cards.current.delete(name);
  }, []);

  // A credential holds one plugin (schema_def.lua: plugins maxProperties 1).
  const full = scope === 'credential' && names.length >= 1;
  const canAdd = !locked && !full;

  return (
    <div className="pl">
      {list === 'loading' && <p className="pl-note">{t('pl.loading')}</p>}
      {query.isError && (
        <p className="pl-note pl-note--warn" role="status">
          {t('pl.loadFailed', { error: query.error.message })}
        </p>
      )}
      {stray.length > 0 && (
        <div className="pl-alert" role="alert" aria-label={t('pl.issues')}>
          {stray.map((issue, i) => (
            <ErrorLine key={i} message={issue.path === 'plugins' ? issue.message : `${issue.path.replace(/^plugins\./, '')}: ${issue.message}`} />
          ))}
        </div>
      )}
      <div className="pl-bar">
        <p className="pl-bar__count">
          {names.length === 0 ? (locked ? t('pl.emptyLocked') : t('pl.empty')) : names.length === 1 ? t('pl.count.one') : t('pl.count.many', { count: names.length })}
        </p>
        {canAdd && (
          <Button ref={addRef} variant={names.length === 0 ? 'primary' : 'secondary'} icon={<Plus size={15} />} disabled={!all} onClick={() => setPicking(true)}>
            {t('pl.add')}
          </Button>
        )}
      </div>
      {full && !locked && <p className="pl-note">{t('pl.credentialOne')}</p>}
      {/* APISIX stores a credential without a plugin, but nobody can sign in with it. */}
      {scope === 'credential' && names.length === 0 && <p className="pl-note pl-note--warn">{t('pl.credentialNone')}</p>}
      {names.length > 0 && (
        <div className="pl-list" ref={listRef}>
          {names.map((name) => (
            <PluginCard
              key={name}
              name={name}
              conf={value?.[name]}
              stored={stored?.[name]}
              info={infoOf(all, name)}
              list={list}
              scope={scope}
              issues={perPlugin.get(name) ?? NO_ISSUES}
              open={open.has(name)}
              onToggle={toggle}
              onChange={change}
              onRemove={remove}
              cardRef={refs}
            />
          ))}
        </div>
      )}
      {inherited && inherited.length > 0 && <Inherited rows={inherited} local={value ?? {}} scripted={scripted} all={all} scope={scope} />}
      {picking && all && <PluginPicker open onClose={() => setPicking(false)} onPick={add} all={all} scope={scope} configured={names} />}
    </div>
  );
};

/**
 * The plugins that run here from other objects, read-only, each with what keeps it from simply running
 * (caveatOf). `local`: the plugins set here, by name; `all`: the plugin list of `scope`, when it has loaded.
 */
function Inherited({ rows, local, scripted, all, scope }: {
  rows: InheritedPlugin[];
  local: Record<string, unknown>;
  scripted: boolean;
  all: Record<string, PluginInfo> | undefined;
  scope: Scope;
}) {
  const titleId = useId();
  const caveat = (row: InheritedPlugin) => {
    const says = caveatOf(row, local, all);
    if (!says) return null;
    if (says === 'overridden') return <span className="pl-inherited__tag pl-inherited__tag--over">{t('pl.inherited.overridden')}</span>;
    return (
      <>
        <span className="pl-inherited__tag">{t(`pl.inherited.${says}`)}</span>
        <span className="pl-inherited__why">{t(says === 'notUsed' && subsystemOf(scope) === 'stream' ? 'pl.inherited.notUsedStreamWhy' : `pl.inherited.${says}Why`)}</span>
      </>
    );
  };
  return (
    <section className="pl-inherited">
      <h3 id={titleId} className="pl-inherited__title">
        {t(scripted ? 'pl.inherited.titleScript' : 'pl.inherited.title')}
      </h3>
      <p className="pl-inherited__help">{t('pl.inherited.help')}</p>
      <ul className="pl-inherited__list" aria-labelledby={titleId}>
        {rows.map((row) => (
          <li key={`${row.from}:${row.name}`} className="pl-inherited__row">
            <span className="pl-inherited__name mono">{row.name}</span>
            <span className="pl-inherited__from">{t(FROM[row.from])}</span>
            {row.disabled && <span className="pl-inherited__tag">{t('pl.inherited.off')}</span>}
            {row.noEffect && <span className="pl-inherited__tag">{t('pl.card.instance')}</span>}
            {caveat(row)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What an object of `scope` inherits, and why that is not known (a service, a consumer group): still loading, or that list could not be read. */
function inheritance(scope: Scope, draft: Obj, ctx: TabProps['ctx'], all: Record<string, PluginInfo> | undefined): { inherited?: InheritedPlugin[]; waiting?: Waiting } {
  switch (scope) {
    case 'route':
      return { inherited: inheritedPlugins(draft, ctx) };
    case 'stream_route':
      return { inherited: streamInheritedPlugins(draft, ctx), waiting: resolveRef('services', asStreamRoute(draft).service_id, ctx)?.waiting };
    case 'consumer':
      return { inherited: consumerInheritedPlugins(draft, ctx, all), waiting: consumerGroupWaiting(draft, ctx) };
    default:
      return {};
  }
}

/** That what is inherited from a consumer's group, or from a service, is not known, and why. */
function InheritedWaiting({ scope, waiting }: { scope: Scope; waiting: Waiting }) {
  const group = scope === 'consumer';
  if (waiting === 'loading') return <p className="pl-note">{t(group ? 'pl.inherited.groupLoading' : 'pl.inherited.loading')}</p>;
  const lists = t(group ? 'kind.consumer_groups.plural' : 'kind.services.plural');
  return <p className="pl-note pl-note--warn">{t(group ? 'pl.inherited.groupUnknown' : 'pl.inherited.unknown', { lists })}</p>;
}

/**
 * PluginsTab bound to an editor draft's `plugins` (what makePluginsTab renders). A route lists what it
 * inherits from its service and plugin config; a stream route what it takes from a service it merges
 * with (streamInheritedPlugins); a consumer its group's (consumerInheritedPlugins). Each says so while
 * the object it inherits from is still loading. A consumer group that holds an auth plugin is told
 * that APISIX never runs it from there (plugins/auth.ts); APISIX stores it, so Save is not refused. A
 * service that stores a script is told that its HTTP routes run that instead (resolve.ts routeScript).
 */
export function DraftPluginsTab({ draft, setDraft, issues, ctx, saveAttempts, scope, original }: TabProps & { scope: Scope }) {
  const value = isObj(draft.plugins) ? (draft.plugins as Record<string, Obj>) : undefined;
  const all = useAllPlugins(subsystemOf(scope)).data;
  const { inherited, waiting } = inheritance(scope, draft, ctx, all);
  const groupAuth = scope === 'consumer_group' ? Object.keys(value ?? {}).filter((name) => isAuthPlugin(name, all)).sort(byName) : [];
  return (
    <div className="ed-stack">
      {scope === 'service' && draft.script !== undefined && (
        <p className="pl-note pl-note--warn" role="note">
          {t('pl.serviceScript')}
        </p>
      )}
      {scope === 'stream_route' && superiorOf(draft) !== undefined && (
        <p className="pl-note pl-note--warn" role="note">
          {t('sr.pl.subordinate')}
        </p>
      )}
      <PluginsTab
        value={value}
        // Raw: `{}` (a plugin on with its defaults, or the empty list APISIX requires) is kept as it is.
        onChange={(next) => setDraft(setPathRaw(draft, ['plugins'], next))}
        scope={scope}
        issues={issues}
        inherited={inherited}
        saveAttempts={saveAttempts}
        stored={isObj(original?.value.plugins) ? original.value.plugins : undefined}
      />
      {waiting && <InheritedWaiting scope={scope} waiting={waiting} />}
      {groupAuth.length > 0 && (
        <p className="pl-note pl-note--warn" role="note">
          {t('pl.groupAuth', { names: groupAuth.join(', ') })}
        </p>
      )}
    </div>
  );
}
