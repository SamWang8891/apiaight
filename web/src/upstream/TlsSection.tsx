// TLS towards the nodes: whether to verify their certificate, which CA certificates to trust, and
// the client certificate APISIX presents (mTLS): none, a PEM pair pasted or uploaded here, or a
// stored SSL object of type client. Choosing one removes the other's fields, as APISIX allows only
// one of them, and puts back what was removed from its own before (useRemoved.ts). For a stream
// upstream only the client certificate applies (set_stream_upstream_client_cert, apisix/upstream.lua
// 284–326; verify and ca_certs are read by set_upstream_ssl_opts on the http path only): verification
// and CA certificates show only when stored, with a note.
import { Plus, X } from 'lucide-react';
import { useRef, type MouseEvent } from 'react';
import type { Obj } from '../api/types';
import { removeAt, setPath, setPathRaw } from '../editor/draft';
import { issueAt } from '../editor/issues';
import { t } from '../i18n';
import { waitingFor } from '../resources/ctx';
import { ResourcePicker } from '../resources/ResourcePicker';
import { removeEntry } from '../schema-form/fields/focus';
import { Button, Field, Segmented, useLocked, useSessionViewState } from '../ui';
import { isSecondTouch } from '../ui/doubleTap';
import { ReadOnlyValue } from '../ui/ReadOnly';
import { ChoiceSelect, IssueLine, KafkaNote, PemField, StreamNote } from './fields';
import { isKafka, servesStream } from './meta';
import { useRowIds, withoutId } from './rowIds';
import { useRemoved } from './useRemoved';
import { obj, str, type SectionProps } from './values';

type Mode = 'none' | 'inline' | 'ssl';
/** What each source of the client certificate is stored in. */
const FIELDS = { inline: [['tls', 'client_cert'], ['tls', 'client_key']], ssl: [['tls', 'client_cert_id']] };

function modeOf(tls: Obj): Mode | undefined {
  if (tls.client_cert_id !== undefined) return 'ssl';
  if (tls.client_cert !== undefined || tls.client_key !== undefined) return 'inline';
  return undefined;
}

export function TlsSection({ value, onChange, issues, ctx, subsystem, stored }: SectionProps) {
  const locked = useLocked();
  const tls = obj(value.tls);
  // A mode with nothing in its fields, yet or any more, is editing state: kept through a tab switch (a
  // remount) until the editing session ends; never read while locked, where only what is stored decides.
  const [chosen, setChosen] = useSessionViewState<Mode | undefined>('upstream.tls.mode', undefined);
  const mode = modeOf(tls) ?? (locked ? undefined : chosen) ?? 'none';
  const { remove, putBack } = useRemoved('tls');
  const issue = (path: string) => issueAt(issues, `tls.${path}`);
  const set = (path: (string | number)[], v: unknown) => onChange(setPath(value, ['tls', ...path], v));
  /** A field of the source shown, which stays the one chosen also when this empties it. */
  const setOwn = (key: string, v: unknown) => {
    setChosen(mode);
    set([key], v);
  };
  const verify = tls.verify === true ? 'true' : tls.verify === false ? 'false' : undefined;
  const certId = typeof tls.client_cert_id === 'number' ? String(tls.client_cert_id) : str(tls.client_cert_id);
  const cas: unknown[] = Array.isArray(tls.ca_certs) ? tls.ca_certs : [];
  // One id per CA row, following it through removals (an added row gets a new one at the end).
  const [caIds, setCaIds] = useRowIds(cas.length);
  const casRef = useRef<HTMLDivElement>(null);
  const addCaRef = useRef<HTMLButtonElement>(null);
  const removeCa = (i: number, click: MouseEvent) =>
    removeEntry(click, i, {
      edit: () => {
        setCaIds((prev) => withoutId(prev, i));
        onChange(removeAt(value, ['tls', 'ca_certs'], i));
      },
      removes: () => casRef.current?.querySelectorAll<HTMLElement>('.up-cas__remove') ?? [],
      adds: () => addCaRef.current,
    });
  const stream = servesStream(value.scheme, subsystem);
  const showVerify = !stream || tls.verify !== undefined;
  const showCas = !stream || tls.ca_certs !== undefined;

  function switchTo(next: string) {
    if (next === mode) return;
    setChosen(next as Mode);
    let up = value;
    for (const source of ['inline', 'ssl'] as const) if (source !== next) up = remove(up, source, FIELDS[source]);
    onChange(putBack(up, next));
  }

  return (
    <div className="ed-stack">
      {/* A refusal that does not tell which certificate it is about (pathOfError). */}
      <IssueLine message={issueAt(issues, 'tls')} />
      {isKafka(value.scheme, subsystem) && <KafkaNote text={t('up.kafka.tls')} />}
      {showVerify && (
        <div className="ed-grid">
          {/* `verify` unset means the gateway's own setting, so it is a three-way choice. */}
          <div className="up-noted">
            <ChoiceSelect
              label={t('up.tls.verify')}
              value={verify}
              defaultLabel={t('up.tls.verifyDefault')}
              choices={[
                { value: 'true', label: t('up.tls.verifyOn') },
                { value: 'false', label: t('up.tls.verifyOff') },
              ]}
              error={issue('verify')}
              onChange={(v) => set(['verify'], v === undefined ? undefined : v === 'true')}
            />
            {stream && <StreamNote />}
          </div>
        </div>
      )}

      <Segmented
        label={t('up.tls.mode')}
        value={mode}
        onChange={switchTo}
        options={[
          { value: 'none', label: t('up.tls.mode.none') },
          { value: 'inline', label: t('up.tls.mode.inline') },
          { value: 'ssl', label: t('up.tls.mode.ssl') },
        ]}
      />
      {mode === 'inline' && (
        <div className="ed-grid up-indent">
          <PemField
            label={t('up.tls.cert')}
            value={str(tls.client_cert)}
            stored={str(obj(stored?.tls).client_cert)}
            error={issue('client_cert')}
            onChange={(v) => setOwn('client_cert', v)}
          />
          <PemField
            label={t('up.tls.key')}
            secret
            value={str(tls.client_key)}
            stored={str(obj(stored?.tls).client_key)}
            error={issue('client_key')}
            onChange={(v) => setOwn('client_key', v)}
          />
        </div>
      )}
      {mode === 'ssl' && (
        <div className="ed-grid up-indent">
          <ResourcePicker
            kind="ssls"
            items={ctx.ssls}
            waiting={waitingFor(ctx, 'ssls')}
            filter={(item) => item.value.type === 'client'}
            label={t('up.tls.ssl')}
            help={locked ? undefined : t('up.tls.sslHelp')}
            value={certId}
            error={issue('client_cert_id')}
            onChange={(id) => setOwn('client_cert_id', id)}
          />
        </div>
      )}

      {showCas && (
        <Field
          label={t('up.tls.ca')}
          help={locked ? undefined : t('up.tls.caHelp')}
          error={issue('ca_certs')}
          action={
            locked ? undefined : (
              <Button ref={addCaRef} variant="ghost" size="sm" icon={<Plus size={13} />} onClick={() => onChange(setPathRaw(value, ['tls', 'ca_certs'], [...cas, '']))}>
                {t('up.tls.addCa')}
              </Button>
            )
          }
        >
          {cas.length === 0 ? (
            locked && <ReadOnlyValue>{t('up.default', { value: t('up.tls.caDefault') })}</ReadOnlyValue>
          ) : (
            <div className="up-cas" ref={casRef}>
              {cas.map((pem, i) => (
                <PemField
                  key={caIds[i] ?? i}
                  label={t('up.tls.caN', { n: i + 1 })}
                  value={str(pem)}
                  error={issue(`ca_certs.${i}`)}
                  // An emptied entry stays (as '') until removed, so the list keeps its rows.
                  onChange={(v) => onChange(setPathRaw(value, ['tls', 'ca_certs', i], v ?? ''))}
                  extra={
                    <Button
                      variant="ghost"
                      size="sm"
                      className="up-cas__remove"
                      icon={<X size={14} />}
                      aria-label={t('up.tls.removeCa', { n: i + 1 })}
                      onClick={(e) => !isSecondTouch(e) && removeCa(i, e)}
                    />
                  }
                />
              ))}
            </div>
          )}
          {stream ? (
            <StreamNote />
          ) : (
            // Only nginx's own verification reads them (set_upstream_ssl_opts), off unless its configuration turns it on.
            cas.length > 0 && tls.verify !== true && <p className="up-warn">{t(tls.verify === false ? 'up.tls.caUnused.off' : 'up.tls.caUnused.default')}</p>
          )}
        </Field>
      )}
    </div>
  );
}

