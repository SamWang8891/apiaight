// How APISIX talks to the nodes: scheme, timeouts, retries, the keepalive pool and the Host header.
// APISIX takes `timeout` only with all three of connect/send/read, so filling one fills the empty
// others with nginx's defaults and clearing all three removes it. `upstream_host` belongs to
// pass_host "rewrite": it goes when pass_host changes to anything else, and comes back with "rewrite"
// (useRemoved.ts).
// For a stream upstream: the L4 schemes, tcp by default (an upstream object, which has an L4 scheme
// then, keeps the choice of all); no Host header (pass_host is read on the
// http path only) and no keepalive pool (apisix/balancer.lua 26: http only) — offered only when one
// is stored, with a note, so it shows and can be removed.
import { useMemo } from 'react';
import { setPath } from '../editor/draft';
import { t } from '../i18n';
import { useEditingState, useLocked } from '../ui';
import { ChoiceSelect, Group, KafkaNote, NumberField, StreamNote, TextField } from './fields';
import { bind, byDefault, num, obj, str, type SectionProps } from './values';
import { DEFAULT_SCHEME, DEFAULT_STREAM_SCHEME, isKafka, servesStream, STREAM_SCHEMES } from './meta';
import { servedBy } from './servedBy';
import { useRemoved } from './useRemoved';

/** The schema's `scheme` enum, the HTTP ones first. */
const SCHEMES = ['http', 'https', 'grpc', 'grpcs', 'ws', 'wss', 'tcp', 'tls', 'udp', 'kafka'];
const PASS_HOST = ['pass', 'node', 'rewrite'];
const TIMEOUTS = ['connect', 'send', 'read'] as const;
/** nginx's defaults, which APISIX keeps when `timeout` is unset: proxy_*_timeout. */
const HTTP_DEFAULTS = { connect: 60, send: 60, read: 60 };
/**
 * Those of a stream: proxy_connect_timeout, and proxy_timeout (10 minutes), one limit on how long a
 * connection is idle both ways, which ngx.balancer sets to the longer of send and read.
 */
const STREAM_DEFAULTS = { connect: 60, send: 600, read: 600 };

export function ConnectionSection(p: SectionProps) {
  const { value, onChange } = p;
  const { get, set, issue } = bind(p);
  const timeout = obj(value.timeout);
  const pool = obj(value.keepalive_pool);
  const pass = str(value.pass_host);
  const stream = p.subsystem === 'stream';
  const scheme = str(value.scheme);
  const schemes = stream ? STREAM_SCHEMES : SCHEMES;
  const l4 = servesStream(scheme, p.subsystem);
  // Used by both kinds of route, the defaults are HTTP's, where 600 would hold a request to a dead node that long.
  const { kind, id } = p.owner ?? {};
  const use = useMemo(() => (kind && id !== undefined ? servedBy({ kind, id }, p.ctx) : undefined), [kind, id, p.ctx]);
  const streamOnly = l4 || (use !== undefined && use.stream && !use.http);
  const defaults = streamOnly ? STREAM_DEFAULTS : HTTP_DEFAULTS;
  const timeoutsHelp = streamOnly ? 'up.conn.timeoutsHelpStream' : use?.stream ? 'up.conn.timeoutsHelpBoth' : 'up.conn.timeoutsHelp';
  // In stream, the http-only parts are there only while stored.
  const showPass = !l4 || value.pass_host !== undefined || value.upstream_host !== undefined;
  // A pool stored when editing began stays for the editing session (editing state): clearing a field
  // to retype it, or while another of its fields holds input, never takes the group away (addendum
  // rule 9). Removed, it is gone from the next session on, and while locked only what is stored counts.
  const locked = useLocked();
  const [poolKept] = useEditingState(() => value.keepalive_pool !== undefined);
  const showPool = !l4 || value.keepalive_pool !== undefined || (poolKept && !locked);
  const { remove, putBack } = useRemoved('connection');

  function setTimeoutField(key: (typeof TIMEOUTS)[number], v: number | undefined) {
    if (v === undefined) {
      onChange(setPath(value, ['timeout', key], undefined));
      return;
    }
    const filled = Object.fromEntries(TIMEOUTS.map((k) => [k, timeout[k] ?? defaults[k]]));
    onChange(setPath(value, ['timeout'], { ...timeout, ...filled, [key]: v }));
  }

  return (
    <div className="ed-stack">
      {isKafka(scheme, p.subsystem) && <KafkaNote />}
      <div className="ed-grid">
        <div className="up-noted">
          <ChoiceSelect
            label={t('up.conn.scheme')}
            mono
            value={scheme}
            defaultLabel={byDefault(stream ? DEFAULT_STREAM_SCHEME : DEFAULT_SCHEME)}
            choices={schemes.map((s) => ({ value: s, label: s }))}
            error={issue('scheme')}
            onChange={(v) => set(['scheme'], v)}
          />
          {stream && scheme !== undefined && !STREAM_SCHEMES.includes(scheme) && <StreamNote />}
        </div>
        {showPass && (
          <div className="up-noted">
            <ChoiceSelect
              label={t('up.conn.passHost')}
              value={pass}
              defaultLabel={byDefault('pass')}
              choices={PASS_HOST.map((v) => ({ value: v, label: t(`up.conn.pass.${v}`) }))}
              error={issue('pass_host')}
              onChange={(v) => onChange(setPath(v === 'rewrite' ? putBack(value, 'rewrite') : remove(value, 'rewrite', [['upstream_host']]), ['pass_host'], v))}
            />
            {l4 && <StreamNote />}
          </div>
        )}
        {showPass && pass === 'rewrite' && (
          <>
            <span aria-hidden="true" />
            <TextField
              label={t('up.conn.upstreamHost')}
              mono
              required
              autoComplete="off"
              value={str(value.upstream_host) ?? ''}
              help={t('up.conn.upstreamHostHelp')}
              error={issue('upstream_host')}
              onChange={(e) => set(['upstream_host'], e.target.value)}
            />
          </>
        )}
      </div>

      <Group title={t('up.conn.timeouts')} three after={<p className="up-help">{t(timeoutsHelp)}</p>}>
          {TIMEOUTS.map((key) => (
            <NumberField
              key={key}
              label={t(`up.conn.${key}`)}
              min={0}
              byDefault={defaults[key]}
              help={key === 'send' && (scheme === 'ws' || scheme === 'wss') ? t('up.conn.sendWs') : undefined}
              value={num(timeout[key])}
              error={issue(`timeout.${key}`)}
              onChange={(v) => setTimeoutField(key, v)}
            />
          ))}
      </Group>

      <div className="ed-grid">
        <NumberField label={t('up.conn.retries')} integer min={0} byDefault={t('up.conn.retriesDefault')} value={num(get(['retries']))} help={t('up.conn.retriesHelp')} error={issue('retries')} onChange={(v) => set(['retries'], v)} />
        <NumberField label={t('up.conn.retryTimeout')} min={0} byDefault={t('up.conn.retryTimeoutDefault')} value={num(get(['retry_timeout']))} help={t('up.conn.retryTimeoutHelp')} error={issue('retry_timeout')} onChange={(v) => set(['retry_timeout'], v)} />
      </div>

      {showPool && (
        <div className="up-noted">
          <Group title={t('up.conn.pool')} three>
              <NumberField label={t('up.conn.poolSize')} integer min={1} byDefault={320} value={num(pool.size)} help={t('up.conn.poolSizeHelp')} error={issue('keepalive_pool.size')} onChange={(v) => set(['keepalive_pool', 'size'], v)} />
              <NumberField label={t('up.conn.poolIdle')} min={0} byDefault={60} value={num(pool.idle_timeout)} help={t('up.conn.seconds')} error={issue('keepalive_pool.idle_timeout')} onChange={(v) => set(['keepalive_pool', 'idle_timeout'], v)} />
              <NumberField label={t('up.conn.poolRequests')} integer min={1} byDefault={1000} value={num(pool.requests)} error={issue('keepalive_pool.requests')} onChange={(v) => set(['keepalive_pool', 'requests'], v)} />
          </Group>
          {l4 && <StreamNote />}
        </div>
      )}
    </div>
  );
}
