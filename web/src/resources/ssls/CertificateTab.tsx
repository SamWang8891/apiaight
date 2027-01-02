// The SSL editor's Certificate tab (fields cert, key, certs, keys). A stored SSL shows its
// certificate's details and "Private key: stored in APISIX, not shown" (a GET never returns it);
// Replace certificate (editing only) takes a new pair through ReplaceCertDialog and puts both in the
// draft; the save is a PATCH of the pair (editor/save.ts), which keeps the stored extra keys. A
// certificate changed in the JSON tab without its key says so; Enter key then takes the key alone, as it
// does where a key was refused. A new SSL takes the pair here, inline (a combined PEM given to either box
// offers to split it: PemBoxes).
// A private key is never shown once taken: not here (KeyBox), not
// in the JSON tab (a note stands for it), and after a save the draft holds none again (the item is
// read back with GET). A stored certificate whose text also holds a key, or a part of one, says so; one
// typed in the JSON tab is refused (validate.ts). Additional pairs: ExtraPairs.
import { useLayoutEffect, useRef } from 'react';
import type { Obj } from '../../api/types';
import { setPath } from '../../editor/draft';
import { issueAt } from '../../editor/issues';
import { t } from '../../i18n';
import { holdsKeyPart } from '../../schema/secrets';
import { Button, useEditingState, useLocked } from '../../ui';
import type { TabProps } from '../registry';
import { CertDetails, Row } from './CertDetails';
import { useKeyVerdict } from './keyMatch';
import { KeyMatchLine } from './KeyMatchLine';
import { ExtraPairs } from './ExtraPairs';
import { mainKeyStale } from './pairKeys';
import { isReference } from './pemBox';
import { usePairLink, type PairLink } from './pairLink';
import { CertBox, KeyBox } from './PemBoxes';
import { ReplaceCertDialog } from './ReplaceCertDialog';
import { typeOf } from './usage';

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * A new SSL's certificate: a CertBox over the draft's `cert` (the rule in pemBox.ts). A draft
 * certificate that holds a private key (typed into the JSON tab) is one the box cannot show: it is
 * fixed for this editing session, and an empty box keeps it.
 */
function CertField({ draft, write, error, pair }: { draft: Obj; write: (cert: string | undefined) => void; error?: string; pair: PairLink }) {
  // Editing state: the draft certificate the box cannot show, as it was when editing began.
  const [hidden] = useEditingState(() => (holdsKeyPart(draft.cert) ? str(draft.cert) : undefined));
  return <CertBox label={t('ssl.pem.cert')} help={t('ssl.pem.certHelp')} value={str(draft.cert)} hidden={hidden} details error={error} onValue={write} pair={pair} />;
}

/**
 * A new SSL's two fields, written so that both may change in one event (the split of a combined
 * PEM gives the certificate box and the key box their parts one after the other): each write builds
 * on the draft the one before it made.
 */
function useNewPair(draft: Obj, setDraft: TabProps['setDraft']) {
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  });
  return (field: 'cert' | 'key') => (value: string | undefined) => {
    const next = setPath(latest.current, [field], value);
    latest.current = next;
    setDraft(next);
  };
}

export function CertificateTab({ draft, setDraft, isNew, issues, original }: TabProps) {
  const locked = useLocked();
  // Editing state: which dialog is open, for a new pair or the key alone (it ends with the editing session).
  const [opened, setOpened] = useEditingState<'replace' | 'key' | undefined>(undefined);
  const certs = Array.isArray(draft.certs) ? draft.certs : [];
  const client = typeOf(draft) === 'client';
  const certError = issueAt(issues, 'cert');
  const keyError = issueAt(issues, 'key');
  const write = useNewPair(draft, setDraft);
  const pair = usePairLink({ cert: draft.cert !== undefined, key: draft.key !== undefined });
  // Whether the pair's key (a new SSL's, or one entered with Replace) belongs to its certificate:
  // a warning at most, never a reason to refuse Create or Save.
  const verdict = useKeyVerdict(str(draft.cert), str(draft.key));
  const stale = mainKeyStale(draft, original?.value);
  // Refused by a check, by an Overwrite that has no key to go with the certificate (editor/save.ts), or by APISIX.
  const keyRefused = keyError !== undefined && str(draft.cert) !== undefined;
  const key = str(draft.key);
  return (
    <div className="ed-stack ssl-tab">
      <section className="ssl-main" aria-label={t('ssl.cert.region')}>
        {isNew ? (
          <>
            {draft.cert !== undefined && draft.key === undefined && !pair.offered && <p className="ed-note">{t('ssl.key.needed')}</p>}
            <CertField draft={draft} write={write('cert')} error={certError} pair={pair} />
            <KeyBox label={t('ssl.pem.key')} help={t('ssl.pem.keyHelp')} error={keyError} value={str(draft.key)} onValue={write('key')} pair={pair} />
            <KeyMatchLine verdict={verdict} />
          </>
        ) : (
          <>
            {holdsKeyPart(draft.cert) && certError !== t('ssl.cert.holdsKey') && (
              <p className="ssl-warn" role="note">
                {t('ssl.cert.holdsKey')}
              </p>
            )}
            <CertDetails pem={draft.cert} />
            {certError && <p className="ssl-issue">{certError}</p>}
            <dl className="ssl-dl">
              <Row term={t('ssl.key.label')}>
                {draft.key === undefined ? t('ssl.key.stored') : key !== undefined && isReference(key) ? <span className="ssl-wrap">{t('ssl.key.replacedRef', { ref: key.trim() })}</span> : t('ssl.key.replaced')}
              </Row>
            </dl>
            {keyError && <p className="ssl-issue">{keyError}</p>}
            {draft.key !== undefined && verdict !== undefined && <KeyMatchLine verdict={verdict} />}
            {stale && (
              <p className="ssl-warn" role="note">
                {t('ssl.key.stale')}
              </p>
            )}
            {!locked && (
              <span className="ssl-keyline">
                {(stale || keyRefused) && <Button onClick={() => setOpened('key')}>{t('ssl.extra.enterKey')}</Button>}
                <Button onClick={() => setOpened('replace')}>{t('ssl.replace')}</Button>
              </span>
            )}
          </>
        )}
      </section>
      {(!client || certs.length > 0 || draft.keys !== undefined) && (
        <ExtraPairs draft={draft} setDraft={setDraft} isNew={isNew} original={original} issues={issues} client={client} />
      )}
      {opened && !locked && (
        <ReplaceCertDialog mode={opened} current={str(draft.cert)} onClose={() => setOpened(undefined)} onApply={({ cert, key }) => setDraft({ ...draft, cert, key })} />
      )}
    </div>
  );
}
