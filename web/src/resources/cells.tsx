// Cells for the resource lists, shared by every kind that shows the same kind of value: hosts,
// methods, plugins, upstreams, references, labels, times, ids. Columns compute the values (see
// routes/columns.tsx) and hand them in; these only present them. Each cell's first line is text (or
// a chip whose first item is text), so it shares the row's baseline (table.css).
import { Copy } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { Item, Kind, Parent } from '../api/types';
import { t } from '../i18n';
import { decryptsOnly } from '../plugins/auth';
import { noEffectNote } from '../plugins/signInText';
import { pathFor } from '../router/paths';
import { Empty, Lines, NameCell } from '../table/cells';
import { epochOf, formatAbsolute, formatRelative, formatWhen } from '../table/format';
import { TapTitle } from '../table/TapTitle';
import { useNow } from '../table/useNow';
import { Badge, copyText, toast, Tooltip } from '../ui';
import { LabelTip } from '../ui/Tooltip';
import { clipTitle } from '../ui/clipTitle';
import { usePhone } from '../ui/phone';
import type { Waiting } from './ctx';
import { nameOfValue, type CtxKind, type Reference, type ReferenceUse, type RefTarget, type UpstreamSummary } from './resolve';
import './cells.css';

/** Chips shown before `+N`. */
const SHOWN_CHIPS = 4;

/** The object's name linking to its editor, its description underneath when it has a name of its own; `mono` for a name that is an id (a username). */
export function NameDescCell({ kind, item, parent, mono }: { kind: Kind; item: Item; parent?: Parent; mono?: boolean }) {
  const name = nameOfValue(item.value) ?? item.id;
  const { desc } = item.value;
  return (
    <>
      <NameCell kind={kind} item={item} value={name} parent={parent} mono={mono} />
      {typeof desc === 'string' && desc !== '' && desc !== name && (
        <span className="cell-sub" {...clipTitle(desc)}>
          {desc}
        </span>
      )}
    </>
  );
}

/** The accent tag of a value a route takes from its service. */
export function ViaService() {
  return <Badge tone="accent">{t('cell.viaService')}</Badge>;
}

/**
 * Hosts one per line in monospace, tagged when they come from the service; "any host" with none;
 * "loading…" while they would come from a service list that has not loaded, "unknown" when it failed.
 */
export function HostsCell({ hosts, viaService, loading, unknown }: { hosts: string[]; viaService?: boolean; loading?: boolean; unknown?: boolean }) {
  if (loading) return <span className="cell-muted">{t('picker.loading')}</span>;
  if (unknown) return <span className="cell-muted">{t('cell.hostsUnknown')}</span>;
  if (hosts.length === 0) return <span className="cell-muted">{t('cell.anyHost')}</span>;
  return (
    <>
      <Lines lines={hosts} mono />
      {viaService && (
        <span className="cell-under">
          <ViaService />
        </span>
      )}
    </>
  );
}

/** Up to four chips, then `+N` with every item in a tooltip. */
function ChipList({ chips, all }: { chips: ReactNode[]; all: ReactNode[] }) {
  const hidden = chips.length - SHOWN_CHIPS;
  return (
    <span className="cell-chips">
      {chips.slice(0, SHOWN_CHIPS)}
      {hidden > 0 && (
        <Tooltip tap content={<span className="cell-tip-list">{all}</span>}>
          <button type="button" className="tbl-more">
            {t('cell.more', { count: hidden })}
          </button>
        </Tooltip>
      )}
    </span>
  );
}

/** Room kept for the `+N` button when some chips are left out (its width at 12px), and the gap (cells.css). */
const MORE_WIDTH = 15;
const CHIP_GAP = 3;

/**
 * Chips on one line: as many as the column has room for, then `+N` with all of them in a tooltip
 * (focusable). Widths are measured once with every chip shown, then the row is fitted again whenever
 * the column changes width. At least one chip shows.
 */
function FitChips({ chips, all, signature }: { chips: ReactNode[]; all: ReactNode[]; signature: string }) {
  const row = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState({ signature, count: chips.length });
  const count = fit.signature === signature ? fit.count : chips.length;

  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>(':scope > .cell-fit__item')];
    // Measured while all of them show (the first layout for this list of chips).
    const widths = items.map((item) => item.offsetWidth);
    const place = () => {
      const room = el.clientWidth;
      let used = 0;
      let n = 0;
      for (const [i, w] of widths.entries()) {
        const next = used + (i > 0 ? CHIP_GAP : 0) + w;
        const rest = i < widths.length - 1 ? CHIP_GAP + MORE_WIDTH : 0;
        if (next + rest > room) break;
        used = next;
        n = i + 1;
      }
      const count = Math.max(1, room > 0 ? n : widths.length);
      // The same fit as before (most resize callbacks, a column drag frame by frame): no re-render.
      setFit((now) => (now.signature === signature && now.count === count ? now : { signature, count }));
    };
    place();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [signature]);

  const hidden = chips.length - count;
  return (
    <span ref={row} className="cell-chips cell-chips--fit">
      {chips.map((chip, i) => (
        <span key={i} className="cell-fit__item" hidden={i >= count}>
          {chip}
        </span>
      ))}
      {hidden > 0 && (
        <Tooltip content={<span className="cell-tip-list">{all}</span>}>
          <button type="button" className="tbl-more cell-more">
            {t('cell.more', { count: hidden })}
          </button>
        </Tooltip>
      )}
    </span>
  );
}

/** HTTP methods as chips on one line (then `+N`), all of them on a phone; `ANY` (no restriction) quieter than a real list. */
export function MethodChips({ methods }: { methods: string[] }) {
  const phone = usePhone();
  const chips = methods.map((method) => (
    <span key={method} className={method === 'ANY' ? 'cell-chip cell-method cell-method--any' : 'cell-chip cell-method'}>
      {method}
    </span>
  ));
  if (phone) return <span className="cell-chips">{chips}</span>;
  return <FitChips chips={chips} all={methods.map((method) => <span key={method} className="mono">{method}</span>)} signature={methods.join(' ')} />;
}

export interface PluginChip {
  name: string;
  /** `_meta.disable`: configured but not running. */
  disabled?: boolean;
  /** Where an inherited plugin comes from ("From service web"); unset for the object's own. */
  from?: string;
  /** Configured where APISIX never runs it (an auth plugin in a consumer group: plugins/auth.ts). */
  notApplied?: boolean;
  /** Stored as off, but it still signs in (jwe-decrypt: is still used): a consumer's or credential's auth plugin (plugins/auth.ts signInOf). */
  stillSignsIn?: boolean;
  /** A consumer's or credential's plugin this APISIX doesn't know: it is not used. */
  notUsed?: boolean;
  /** Stored as off, which APISIX ignores for a consumer's or credential's auth plugin, and what it matches by is not known. */
  offIgnored?: boolean;
  /** Whether it is an auth plugin is not known (not built in, the plugin list not loaded): "off" is only what is stored. */
  unclassified?: boolean;
  /**
   * The plugin is not run: a script runs instead of every plugin, the route's own or its service's
   * (resolve.ts routeScript), or only the plugins of a stream route's superior do (superiorOf). 'http':
   * a service's own script, for a plugin its stream routes may still run (services/columns.tsx serviceChips).
   */
  notRun?: 'route' | 'service' | 'http' | 'superior';
  /** This entry does nothing here, on or off: a plugin APISIX runs for the whole instance (plugins/entryEffect.ts), or a consumer's or credential's multi-auth (plugins/auth.ts). */
  noEffect?: boolean;
}

const NOT_RUN_WHY = {
  route: 'cell.plugin.notRunRouteWhy',
  service: 'cell.plugin.notRunServiceWhy',
  http: 'cell.plugin.notRunHttpWhy',
  superior: 'cell.plugin.notRunSuperiorWhy',
} as const;

/**
 * One plugin chip. A name wider than the column ends in an ellipsis; the full name is in the chip's
 * title while it is cut off (always, with the reason, when it has one), or, for an inherited plugin,
 * in its tooltip above where it comes from.
 */
const why = (plugin: PluginChip): string | undefined =>
  plugin.noEffect
    ? noEffectNote(plugin.name)
    : plugin.notRun
    ? t(NOT_RUN_WHY[plugin.notRun])
    : plugin.notApplied
    ? t('cell.plugin.notAppliedWhy')
    : plugin.stillSignsIn
      ? t(decryptsOnly(plugin.name) ? 'cell.plugin.stillUsedWhy' : 'cell.plugin.stillSignsInWhy')
      : plugin.notUsed
        ? t('cell.plugin.notUsedWhy')
        : plugin.offIgnored
        ? t('cell.plugin.offIgnoredWhy')
        : plugin.unclassified
          ? t('cell.plugin.unclassifiedWhy')
          : undefined;

/** "still signs in", or for jwe-decrypt (which signs nobody in, it decrypts) "still used". */
const stillLabel = (name: string): string => t(decryptsOnly(name) ? 'cell.plugin.stillUsed' : 'cell.plugin.stillSignsIn');

/** What an "off" stored for the plugin is shown as: "off", or only "marked off" while its meaning is unknown. */
const offLabel = (plugin: PluginChip): string => t(plugin.unclassified ? 'cell.plugin.markedOff' : 'cell.plugin.off');

const notRunLabel = (plugin: PluginChip): string => t(plugin.notRun === 'http' ? 'cell.plugin.notRunHttp' : 'cell.plugin.notRun');

function pluginChip(plugin: PluginChip): ReactNode {
  const cls = ['cell-chip', 'cell-plugin', plugin.from && 'cell-plugin--inherited', (plugin.disabled || plugin.notApplied || plugin.notUsed || plugin.notRun) && 'cell-plugin--off'];
  const reason = why(plugin);
  // The reason is more than the visible text, so it is always the title (TapTitle); the bare name only when cut off.
  const title = plugin.from || reason ? {} : clipTitle(plugin.name);
  // An inherited chip takes focus, so its tooltip (where it comes from) opens from the keyboard too.
  const chip = (
    <span key={plugin.name} className={cls.filter(Boolean).join(' ')} tabIndex={plugin.from ? 0 : undefined} {...title}>
      <span className="cell-chip__text">{plugin.name}</span>
      {plugin.disabled && <span className="cell-plugin__off">{offLabel(plugin)}</span>}
      {plugin.notApplied && <span className="cell-plugin__off">{t('cell.plugin.notApplied')}</span>}
      {plugin.stillSignsIn && <span className="cell-plugin__danger">{stillLabel(plugin.name)}</span>}
      {plugin.notUsed && <span className="cell-plugin__off">{t('cell.plugin.notUsed')}</span>}
      {plugin.offIgnored && <span className="cell-plugin__off">{t('cell.plugin.offIgnored')}</span>}
      {plugin.notRun && <span className="cell-plugin__off">{notRunLabel(plugin)}</span>}
      {plugin.noEffect && <span className="cell-plugin__off">{t('cell.plugin.noEffect')}</span>}
      {plugin.from && <span className="ui-sr-only"> ({plugin.from})</span>}
    </span>
  );
  return plugin.from ? (
    <Tooltip
      key={plugin.name}
      tap
      content={
        <span className="cell-tip-list">
          <span>{plugin.name}</span>
          <span>{plugin.from}</span>
          {(plugin.notRun || plugin.noEffect) && <span>{reason}</span>}
        </span>
      }
    >
      {chip}
    </Tooltip>
  ) : (
    <TapTitle key={plugin.name} title={reason && `${plugin.name}: ${reason}`}>
      {chip}
    </TapTitle>
  );
}

/** One line per plugin for the `+N` tooltip, with where it comes from and whether it is off. */
function pluginLine(plugin: PluginChip): ReactNode {
  const notes = [
    plugin.disabled && offLabel(plugin),
    plugin.notApplied && t('cell.plugin.notApplied'),
    plugin.stillSignsIn && stillLabel(plugin.name),
    plugin.notUsed && t('cell.plugin.notUsed'),
    plugin.offIgnored && t('cell.plugin.offIgnored'),
    plugin.notRun && notRunLabel(plugin),
    plugin.noEffect && t('cell.plugin.noEffect'),
    plugin.from,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <span key={plugin.name}>
      {plugin.name}
      {notes && <span className="cell-tip-note"> ({notes})</span>}
    </span>
  );
}

/**
 * Plugin chips: the first four, then `+N` with the whole list in a tooltip. Inherited plugins have
 * a dashed outline and say where from (tooltip, and to screen readers); a disabled one says `off`.
 */
export function PluginChips({ plugins }: { plugins: PluginChip[] }) {
  if (plugins.length === 0) return <Empty />;
  return <ChipList chips={plugins.map(pluginChip)} all={plugins.map(pluginLine)} />;
}

/** `key:value` chips, the key quieter than the value; a long pair ends in an ellipsis, in full in the title (only then). */
export function LabelChips({ pairs }: { pairs: [string, string][] }) {
  if (pairs.length === 0) return <Empty />;
  const chip = ([key, value]: [string, string]) => (
    <span key={key} className="cell-chip cell-label" {...clipTitle(`${key}:${value}`)}>
      <span className="cell-chip__text">
        <span className="cell-label__key">{key}:</span>
        {value}
      </span>
    </span>
  );
  return <ChipList chips={pairs.map(chip)} all={pairs.map(([key, value]) => <span key={key}>{`${key}:${value}`}</span>)} />;
}

/** In place of a value that can't be told, as the `kind` list it comes from is not there: "loading…", then "unknown", naming the list, once it could not be read. */
export function NotKnown({ waiting, kind }: { waiting: Waiting; kind: CtxKind }) {
  return <span className="cell-muted">{waiting === 'loading' ? t('picker.loading') : t('cell.unknown', { lists: t(`kind.${kind}.plural`) })}</span>;
}

/** A dangling reference: the id the field holds, as a danger badge. */
export function MissingRef({ kind, id }: { kind: CtxKind; id: string }) {
  return <Badge tone="danger">{t(`cell.missing.${kind}`, { id })}</Badge>;
}

/**
 * A reference that can't be looked up, as its list is not there: the id as it is, which is all that is
 * known while the list loads; once its read failed, also that the id could not be checked.
 */
function UncheckedRef({ kind, id, waiting }: { kind: CtxKind; id: string; waiting: Waiting }) {
  const why = t('cell.unchecked', { lists: t(`kind.${kind}.plural`) });
  return (
    <>
      <span className="tbl-line mono" {...clipTitle(id)}>
        {id}
      </span>
      {waiting === 'failed' && (
        <span className="cell-sub" {...clipTitle(why)}>
          {why}
        </span>
      )}
    </>
  );
}

/**
 * A link to the referenced object by its name (else id), a danger badge when it is gone, — when unset;
 * the id alone while that can't be told (UncheckedRef).
 */
export function RefCell({ kind, target }: { kind: CtxKind; target: RefTarget | undefined }) {
  if (!target) return <Empty />;
  if (target.waiting) return <UncheckedRef kind={kind} id={target.id} waiting={target.waiting} />;
  if (!target.item) return <MissingRef kind={kind} id={target.id} />;
  const name = nameOfValue(target.item.value) ?? target.id;
  return (
    <Link className="cell-link" to={pathFor(kind, target.id)} {...clipTitle(name)}>
      {name}
    </Link>
  );
}

/** True when the summary's label is its node list (rather than a name or a discovery service). */
function labelIsNodes({ label, nodes }: UpstreamSummary): boolean {
  const [first] = nodes;
  return first !== undefined && label === (nodes.length > 1 ? `${first} +${nodes.length - 1}` : first);
}

/**
 * Where an object proxies to: a link to the upstream, or to the service it inherits from (tagged
 * "via service"), inline nodes one per line, a danger badge for an upstream or service id that points nowhere.
 * A name's nodes are in a tooltip; on a phone, where a tap on the link follows it, behind a count beside it.
 * While it can't be told: the upstream's id (UncheckedRef), or for one that would come from a service,
 * "loading…", then "unknown" when the services could not be read.
 */
export function UpstreamCell({ summary }: { summary: UpstreamSummary }) {
  const { source, refId, nodes } = summary;
  const phone = usePhone();
  if (source === 'none') return <Empty />;
  if (source === 'missing') return <MissingRef kind="upstreams" id={refId ?? ''} />;
  if (source === 'missing_service') return <MissingRef kind="services" id={refId ?? ''} />;
  if (source === 'loading' || source === 'failed') {
    return refId !== undefined ? <UncheckedRef kind="upstreams" id={refId} waiting={source} /> : <NotKnown waiting={source} kind="services" />;
  }
  const addresses = labelIsNodes(summary);
  if (source === 'inline') {
    return nodes.length > 0 ? <Lines lines={nodes} mono /> : <span className="tbl-line">{summary.label}</span>;
  }
  const kind = source === 'service' ? 'services' : 'upstreams';
  const link = (
    <Link className={addresses ? 'cell-link mono' : 'cell-link'} to={pathFor(kind, refId ?? '')}>
      {summary.label}
    </Link>
  );
  const withNodes =
    nodes.length > 0 && !(addresses && nodes.length === 1) ? (
      <Tooltip
        tap={phone}
        content={
          <span className="cell-tip-list">
            {nodes.map((node, i) => (
              <span key={i} className="mono">
                {node}
              </span>
            ))}
          </span>
        }
      >
        {phone ? (
          <button type="button" className="tbl-more">
            {nodes.length === 1 ? t('cell.nodesOne') : t('cell.nodes', { count: nodes.length })}
          </button>
        ) : (
          link
        )}
      </Tooltip>
    ) : undefined;
  return (
    <>
      {phone && withNodes && link}
      {withNodes ?? link}
      {source === 'service' && (
        <span className="cell-under">
          <ViaService />
        </span>
      )}
    </>
  );
}

/** Referrers listed in the "used by" tooltip before "and N more". */
const SHOWN_REFS = 8;

/**
 * How many objects point at this one (from referencesTo), the first of them in a tooltip as
 * "Route shop"; "unused" when none do.
 */
export function UsedByCell({ refs }: { refs: Reference[] }) {
  if (refs.length === 0) return <span className="cell-muted">{t('cell.unused')}</span>;
  const more = refs.length - SHOWN_REFS;
  return (
    <Tooltip
      tap
      content={
        <span className="cell-tip-list">
          {refs.slice(0, SHOWN_REFS).map((ref) => (
            <span key={`${ref.kind}/${ref.id}`}>{`${t(`kind.${ref.kind}.singular`)} ${ref.name}`}</span>
          ))}
          {more > 0 && <span className="cell-tip-note">{t('cell.usedByMore', { count: more })}</span>}
        </span>
      }
    >
      <button type="button" className="tbl-more cell-count" aria-label={t('cell.usedBy', { count: refs.length })}>
        {refs.length}
      </button>
    </Tooltip>
  );
}

/** What uses an object (referenceUse): how many; "loading…" while that can't be told yet, "unknown" when a list that would tell could not be read. */
export function UseCell({ use }: { use: ReferenceUse }) {
  if ('refs' in use) return <UsedByCell refs={use.refs} />;
  return <span className="cell-muted">{'failed' in use ? t('cell.usedBy.unknown') : t('picker.loading')}</span>;
}

/** An APISIX timestamp (epoch seconds) as how long ago, the date and time in a tooltip; `ahead`: or as how far ahead, when it may be. */
export function TimeCell({ epoch, ahead = false }: { epoch: unknown; ahead?: boolean }) {
  const at = epochOf(epoch);
  const age = useNow((now) => (ahead ? formatWhen : formatRelative)(at, now));
  if (at === undefined) return <Empty />;
  return (
    <Tooltip tap content={formatAbsolute(at)}>
      <time className="cell-time" dateTime={new Date(at * 1000).toISOString()}>
        {age}
      </time>
    </Tooltip>
  );
}

async function copy(text: string) {
  try {
    await copyText(text);
    toast.success(t('cell.copied', { text }));
  } catch (err) {
    toast.error(t('cell.copyFailed', { error: err instanceof Error ? err.message : String(err) }));
  }
}

/** An id in monospace with a button that copies it. */
export function IdCell({ id }: { id: string }) {
  return (
    <span className="cell-id">
      <span className="cell-id__text mono" {...clipTitle(id)}>
        {id}
      </span>
      <LabelTip label={t('cell.copyId', { id })}>
        <button type="button" className="cell-copy" aria-label={t('cell.copyId', { id })} onClick={() => void copy(id)}>
          <Copy size={13} aria-hidden="true" />
        </button>
      </LabelTip>
    </span>
  );
}
