// Health checks (`checks`, the schema's health_checker): active probes, and passive checks that
// watch real responses. Each is behind a switch that adds or removes its block; passive checks need
// active ones (the schema requires `active`, and only a probe can bring a node back), so turning
// active off removes `checks` altogether. A block is switched on as it was when it was switched off
// (useRemoved.ts), and with its `healthy` and `unhealthy` parts, and no edit takes one of those out:
// APISIX runs only a part that is stored (checkParts.ts). A stored block that lacks one is shown as it
// is, with a warning and a button that adds it. Fields that only apply to HTTP hide for TCP. Inside each block the groups are collapsible sections (resources/Section)
// with a one-line summary of what is set (hcSummary.ts): the probe opens by default, the "Mark … after"
// sections do not; a section with a problem inside opens, and one whose field holds unfinished input
// does not close.
import { useRef, type ReactNode } from 'react';
import type { Obj } from '../api/types';
import { getPath, setPath, setPathRaw } from '../editor/draft';
import { issueAt, type Issue } from '../editor/issues';
import { t } from '../i18n';
import { Section } from '../resources/Section';
import { Button, Switch, useLocked } from '../ui';
import { hasPart, lackOf, withParts, type CheckBlock, type CheckPart } from './checkParts';
import { ChoiceSelect, IssueLine, LinesInput, NumberField, StatusesInput, SwitchBlock, TextField } from './fields';
import { healthySummary, passiveHealthySummary, passiveUnhealthySummary, probeSummary, unhealthySummary } from './hcSummary';
import { hostUnused, rewrittenHost } from './probeHost';
import { useRemoved } from './useRemoved';
import { byDefault, num, obj, str, type SectionProps } from './values';

const PROTOCOLS = ['http', 'https', 'tcp'];
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE', 'PURGE'];

/** Where a value sits in a block: at a key of the block, or at one of a part. */
type Place = [key: string] | [part: CheckPart, key: string];

/** `conf` with one value set or cleared. A part that loses its last value stays, as {}: without it APISIX does not run it. */
function edited(conf: Obj, place: Place, v: unknown): Obj {
  if (place.length === 1 || !hasPart(conf, place[0])) return setPath(conf, place, v);
  const [part, key] = place;
  const before = obj(conf[part]);
  const after = setPath(before, [key], v);
  return after === before ? conf : setPathRaw(conf, [part], after);
}

/**
 * What only an active probe over http or https reads (`http`), and only one over https (`https`): hidden for
 * another type, and taken out of the block when the type becomes one that does not read it, until it is one
 * that does again. APISIX hands `checks` to lua-resty-healthcheck as it is (healthcheck_manager.lua 100–103),
 * whose tcp probes only connect; none of these is required, and each has a default (schema_def.lua 150–234).
 * The passive block has no such keys: on HTTP routes APISIX reports every response's status to the
 * checker whatever `passive.type` is (init.lua 1490–1548 `healthcheck_passive`; lua-resty-healthcheck
 * counts them against `unhealthy.http_failures`), so its statuses and HTTP failures always apply.
 */
const ONLY: Record<'http' | 'https', Place[]> = {
  http: [['http_method'], ['http_path'], ['http_req_body'], ['req_headers'], ['healthy', 'http_statuses'], ['unhealthy', 'http_failures'], ['unhealthy', 'http_statuses']],
  https: [['https_verify_certificate']],
};
const reads = (type: string | undefined, only: 'http' | 'https'): boolean => type !== 'tcp' && (only === 'http' || type === 'https');

/** The probe's own keys in `checks.active` (the rest of the block is `healthy` / `unhealthy`). */
const PROBE_KEYS = new Set(['type', 'http_method', 'http_path', 'host', 'port', 'timeout', 'concurrency', 'https_verify_certificate', 'http_req_body', 'req_headers']);

/** How many issues sit under `checks.<which>.<first>` for a first key `first` picks. */
function countUnder(issues: Issue[], which: string, first: (key: string) => boolean): number {
  const prefix = `checks.${which}.`;
  return issues.filter((i) => i.path.startsWith(prefix) && first(i.path.slice(prefix.length).split('.')[0] ?? '')).length;
}

/** A collapsible group of fields inside a block: its fields in the two-column grid (`three`: three to a row). */
function Part({ title, summary, issues, open, three, children }: { title: string; summary: string; issues: number; open?: boolean; three?: boolean; children: ReactNode }) {
  return (
    <Section title={title} summary={summary} issues={issues} defaultOpen={open}>
      <div className={three ? 'up-row3' : 'ed-grid'}>{children}</div>
    </Section>
  );
}

/** In a block that lacks a part: what APISIX does not do for it, and, while editing, the button that adds what is missing. */
function Lacking({ which, lack, onAdd }: { which: CheckBlock; lack: CheckPart | 'both'; onAdd: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const locked = useLocked();
  return (
    <div className="up-warn up-warn--act" ref={ref}>
      <span>{t(`up.hc.warn.${which}.${lack}`)}</span>
      {!locked && (
        <Button
          size="sm"
          onClick={() => {
            // The button goes with the warning: focus stays in the block, on its switch.
            ref.current?.closest('.up-block')?.querySelector<HTMLElement>('[role="switch"]')?.focus();
            onAdd();
          }}
        >
          {t(`up.hc.turnOn.${which}`)}
        </Button>
      )}
    </div>
  );
}

export function HealthChecks({ value, onChange, issues, subsystem }: SectionProps) {
  const checks = obj(value.checks);
  const active = checks.active === undefined ? undefined : obj(checks.active);
  const activeType = str(active?.type) ?? 'http';
  const passive = checks.passive === undefined ? undefined : obj(checks.passive);
  const { remove, putBack } = useRemoved('health');

  /** A check switched on: as it was when it was switched off, and with both its parts. */
  function turnOn(which: CheckBlock) {
    const up = putBack(value, which);
    const back = obj(up.checks);
    onChange(setPath(up, ['checks'], { ...back, [which]: withParts(obj(back[which])) }));
  }

  function setProbeType(type: string | undefined) {
    let up = setPath(value, ['checks'], { ...checks, active: setPath(obj(active), ['type'], type) });
    for (const only of ['http', 'https'] as const) {
      // A part emptied by this stays, as {} (edited).
      if (!reads(type, only)) up = remove(up, only, ONLY[only].map((place) => ['checks', 'active', ...place]), false);
      else if (!reads(activeType, only)) up = putBack(up, only);
    }
    onChange(up);
  }

  /** Reads and writes inside one block; an edit keeps the block and its parts, also when emptied (edited). */
  const block = (which: CheckBlock) => {
    const conf = obj(checks[which]);
    const write = (next: Obj) => onChange(setPath(value, ['checks'], { ...checks, [which]: next }));
    const lack = lackOf(which, conf, subsystem);
    return {
      get: (...path: string[]) => getPath(conf, path),
      set: (place: Place, v: unknown) => write(edited(conf, place, v)),
      issue: (...path: string[]) => issueAt(issues, ['checks', which, ...path].join('.')),
      /** `text` when APISIX does not run the part, as it is not stored: what then stands for the default of a value in it. */
      off: (part: CheckPart, text: string) => (lack === 'both' || lack === part ? text : undefined),
      lacking: lack && <Lacking which={which} lack={lack} onAdd={() => write(withParts(conf))} />,
    };
  };
  const a = block('active');
  const p = block('passive');
  type Bound = typeof a;

  const number = (b: Bound, place: Place, label: string, opts: { min?: number; max?: number; integer?: boolean; byDefault?: number | string; off?: string; help?: string }) => (
    <NumberField
      label={label}
      integer={opts.integer ?? true}
      min={opts.min}
      max={opts.max}
      byDefault={opts.byDefault}
      off={opts.off}
      help={opts.help}
      value={num(b.get(...place))}
      error={b.issue(...place)}
      onChange={(v) => b.set(place, v)}
    />
  );
  const statuses = (b: Bound, part: CheckPart, defaults: string, off?: string) => (
    <div className="ed-wide">
      <StatusesInput
        label={t('up.hc.statuses')}
        byDefault={defaults}
        off={off}
        value={b.get(part, 'http_statuses')}
        error={b.issue(part, 'http_statuses')}
        onChange={(v) => b.set([part, 'http_statuses'], v)}
      />
    </div>
  );
  const protocol = (b: Bound, setType: (type: string | undefined) => void) => (
    <ChoiceSelect
      label={t('up.hc.type')}
      mono
      value={str(b.get('type'))}
      defaultLabel={byDefault('http')}
      choices={PROTOCOLS.map((p) => ({ value: p, label: p }))}
      error={b.issue('type')}
      onChange={setType}
    />
  );

  const passiveType = str(passive?.type) ?? 'http';
  const http = activeType !== 'tcp';
  const rewritten = rewrittenHost(value);
  const unused = hostUnused(value);

  return (
    <div className="ed-stack up-hc">
      <SwitchBlock
        title={t('up.hc.active')}
        checked={active !== undefined}
        help={t('up.hc.activeHelp')}
        // Passive checks can't stay without active ones.
        onToggle={(on) => (on ? turnOn('active') : onChange(remove(value, 'active', [['checks', 'active'], ['checks', 'passive']])))}
      >
        <IssueLine message={issueAt(issues, 'checks') ?? issueAt(issues, 'checks.active')} />
        {active !== undefined && a.lacking}
        {active !== undefined && (
          <div className="up-sections">
            {/* Three to a row: the probe is open by default, and the tab stays about one screen. */}
            <Part title={t('up.hc.probe')} summary={probeSummary(active, unused !== undefined)} issues={countUnder(issues, 'active', (k) => PROBE_KEYS.has(k))} open three>
              {unused && <p className="up-warn ed-wide">{t(`up.hc.hostUnused.${unused}`, { host: rewritten ?? '' })}</p>}
              {protocol(a, setProbeType)}
              {http && (
                <ChoiceSelect
                  label={t('up.hc.method')}
                  mono
                  value={str(active.http_method)}
                  defaultLabel={byDefault('GET')}
                  choices={METHODS.map((m) => ({ value: m, label: m }))}
                  error={a.issue('http_method')}
                  onChange={(v) => a.set(['http_method'], v)}
                />
              )}
              {http && (
                <TextField label={t('up.hc.path')} mono byDefault="/" value={str(active.http_path) ?? ''} error={a.issue('http_path')} onChange={(e) => a.set(['http_path'], e.target.value)} />
              )}
              <TextField
                label={t('up.hc.host')}
                mono
                byDefault={rewritten ?? t('up.hc.hostDefault')}
                help={http ? t('up.hc.hostHelp') : undefined}
                value={str(active.host) ?? ''}
                error={a.issue('host')}
                onChange={(e) => a.set(['host'], e.target.value)}
              />
              {number(a, ['port'], t('up.hc.port'), { min: 1, max: 65535, byDefault: t('up.hc.portDefault') })}
              {number(a, ['timeout'], t('up.hc.timeout'), { integer: false, min: 0, byDefault: 1, help: t('up.conn.seconds') })}
              {number(a, ['concurrency'], t('up.hc.concurrency'), { byDefault: 10, help: t('up.hc.concurrencyHelp') })}
              {activeType === 'https' && (
                <Switch
                  label={t('up.hc.verifyCert')}
                  checked={active.https_verify_certificate !== false}
                  onLabel={t('up.tls.verifyOn')}
                  offLabel={t('up.tls.verifyOff')}
                  onChange={(on) => a.set(['https_verify_certificate'], on ? undefined : false)}
                />
              )}
              {http && (
                <div className="up-span2">
                  <TextField label={t('up.hc.body')} mono value={str(active.http_req_body) ?? ''} error={a.issue('http_req_body')} onChange={(e) => a.set(['http_req_body'], e.target.value)} />
                </div>
              )}
              {http && (
                <div className="ed-wide">
                  <LinesInput
                    label={t('up.hc.headers')}
                    help={t('up.hc.headersHelp')}
                    value={Array.isArray(active.req_headers) ? active.req_headers.filter((h): h is string => typeof h === 'string') : []}
                    error={a.issue('req_headers')}
                    onChange={(v) => a.set(['req_headers'], v)}
                  />
                </div>
              )}
            </Part>
            <Part title={t('up.hc.healthy')} summary={healthySummary(active)} issues={countUnder(issues, 'active', (k) => k === 'healthy')}>
              {number(a, ['healthy', 'interval'], t('up.hc.interval'), { min: 1, byDefault: 1, off: a.off('healthy', t('up.hc.off.interval')), help: t('up.hc.intervalHealthy') })}
              {number(a, ['healthy', 'successes'], t('up.hc.successes'), { min: 1, max: 254, byDefault: 2 })}
              {http && statuses(a, 'healthy', '200, 302')}
            </Part>
            <Part title={t('up.hc.unhealthy')} summary={unhealthySummary(active)} issues={countUnder(issues, 'active', (k) => k === 'unhealthy')}>
              {number(a, ['unhealthy', 'interval'], t('up.hc.interval'), { min: 1, byDefault: 1, off: a.off('unhealthy', t('up.hc.off.interval')), help: t('up.hc.intervalUnhealthy') })}
              {http && number(a, ['unhealthy', 'http_failures'], t('up.hc.httpFailures'), { min: 1, max: 254, byDefault: 5 })}
              {number(a, ['unhealthy', 'tcp_failures'], t('up.hc.tcpFailures'), { min: 1, max: 254, byDefault: 2 })}
              {number(a, ['unhealthy', 'timeouts'], t('up.hc.timeouts'), { min: 1, max: 254, byDefault: 3 })}
              {http && statuses(a, 'unhealthy', '429, 404, 500, 501, 502, 503, 504, 505')}
            </Part>
          </div>
        )}
      </SwitchBlock>

      <SwitchBlock
        title={t('up.hc.passive')}
        checked={passive !== undefined}
        disabled={active === undefined && passive === undefined}
        help={active === undefined ? t('up.hc.passiveNeedsActive') : t('up.hc.passiveHelp')}
        onToggle={(on) => (on ? turnOn('passive') : onChange(remove(value, 'passive', [['checks', 'passive']])))}
      >
        <IssueLine message={issueAt(issues, 'checks.passive')} />
        {passive !== undefined && (
          <>
            {p.lacking}
            <div className="ed-grid">{protocol(p, (type) => p.set(['type'], type))}</div>
            {/* init.lua 1490–1548: on HTTP routes the statuses and HTTP failures count whatever the type. */}
            {passiveType === 'tcp' && <p className="up-help">{t('up.hc.passiveTcpHttp')}</p>}
            <div className="up-sections">
              <Part title={t('up.hc.passiveHealthy')} summary={passiveHealthySummary(passive, subsystem)} issues={countUnder(issues, 'passive', (k) => k === 'healthy')}>
                {number(p, ['healthy', 'successes'], t('up.hc.successes'), { min: 0, max: 254, byDefault: 5 })}
                {statuses(p, 'healthy', '200–208, 226, 300–308', p.off('healthy', t('up.hc.off.statuses')))}
              </Part>
              <Part title={t('up.hc.passiveUnhealthy')} summary={passiveUnhealthySummary(passive, subsystem)} issues={countUnder(issues, 'passive', (k) => k === 'unhealthy')}>
                {number(p, ['unhealthy', 'http_failures'], t('up.hc.httpFailures'), { min: 0, max: 254, byDefault: 5 })}
                {number(p, ['unhealthy', 'tcp_failures'], t('up.hc.tcpFailures'), { min: 0, max: 254, byDefault: 2 })}
                {number(p, ['unhealthy', 'timeouts'], t('up.hc.timeouts'), { min: 0, max: 254, byDefault: 7 })}
                {statuses(p, 'unhealthy', '429, 500, 503', p.off('unhealthy', t('up.hc.off.statuses')))}
              </Part>
            </div>
          </>
        )}
      </SwitchBlock>
    </div>
  );
}
