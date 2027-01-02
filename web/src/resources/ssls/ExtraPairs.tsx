// The Certificate tab's additional pairs (`certs` / `keys`): each certificate's details in short, where
// its key stands (pairKeys.ts) and whether an entered one does not belong to it (keyMatch.ts), Remove,
// "Enter key" where one is needed or was refused, and "Add certificate pair" through the same dialog as
// Replace. Rows carry no text inputs; they are keyed by row ids that follow them through add and remove
// all the same.
import { Trash2 } from 'lucide-react';
import { useRef, type MouseEvent } from 'react';
import type { Item, Obj } from '../../api/types';
import { issueAt, issuesUnder, type Issue } from '../../editor/issues';
import { t } from '../../i18n';
import { holdsKeyPart } from '../../schema/secrets';
import { removeEntry } from '../../schema-form/fields/focus';
import { Button, useEditingState, useLocked } from '../../ui';
import { isSecondTouch } from '../../ui/doubleTap';
import { freshIds, useRowIds, withoutId } from '../../upstream/rowIds';
import { ExpiryBadge } from '../expiry';
import { Section } from '../Section';
import { useKeyVerdict } from './keyMatch';
import { keyStates, withKeyEntered, withPairAdded, withPairRemoved, type KeyState } from './pairKeys';
import { parseCert } from './parseCert';
import { isReference } from './pemBox';
import { ReplaceCertDialog } from './ReplaceCertDialog';
import { isSecretRef, referenceText } from './validate';

/** One line about a certificate: its subject and names, and its expiry; a reference (never a key after it) or an unreadable one says so. */
function CertLine({ pem }: { pem: unknown }) {
  if (typeof pem !== 'string') return <span className="ssl-warn">{t('ssl.cert.unreadable')}</span>;
  if (isSecretRef(pem.trim())) return <span className="mono ssl-wrap">{referenceText(pem)}</span>;
  const info = parseCert(pem);
  if (!info) return <span className="ssl-warn">{t('ssl.cert.unreadable')}</span>;
  return (
    <span className="ssl-pair__cert">
      <span>{info.subject}</span>
      {info.sans.length > 0 && <span className="mono ssl-muted ssl-wrap">{info.sans.join(', ')}</span>}
      <ExpiryBadge notAfter={info.notAfter} />
    </span>
  );
}

const TONE: Record<KeyState, string> = { stored: 'ssl-pair__key', entered: 'ssl-pair__key', needed: 'ssl-pair__key ssl-pair__key--needed', stale: 'ssl-pair__key ssl-pair__key--needed' };

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

interface PairRowProps {
  /** The pair's place, from 1. */
  n: number;
  cert: unknown;
  /** Its key in the draft, if any. */
  entered: string | undefined;
  state: KeyState;
  /** Offer to enter its key. */
  asksKey: boolean;
  problem: string | undefined;
  onEnterKey: () => void;
  onRemove: (click: MouseEvent) => void;
}

function PairRow({ n, cert, entered, state, asksKey, problem, onEnterKey, onRemove }: PairRowProps) {
  const locked = useLocked();
  // A pair typed in the JSON tab passes no key box that could say it: a warning at most, as for the main pair.
  const verdict = useKeyVerdict(str(cert), entered);
  return (
    <li className="ssl-pair" aria-label={t('ssl.extra.row', { n })}>
      <CertLine pem={cert} />
      <span className={TONE[state]}>{entered !== undefined && isReference(entered) ? t('ssl.extra.enteredRef', { ref: entered.trim() }) : t(`ssl.extra.${state}`)}</span>
      {holdsKeyPart(cert) && problem !== t('ssl.cert.holdsKey') && <span className="ssl-warn">{t('ssl.cert.holdsKey')}</span>}
      {verdict === 'mismatch' && <span className="ssl-warn">{t('ssl.pair.mismatch')}</span>}
      {problem && <span className="ssl-issue">{problem}</span>}
      {!locked && (
        <span className="ssl-pair__tools">
          {asksKey && (
            <Button size="sm" aria-label={t('ssl.extra.enterKeyFor', { n })} onClick={onEnterKey}>
              {t('ssl.extra.enterKey')}
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} className="ssl-pair__remove" aria-label={t('ssl.extra.remove', { n })} onClick={(e) => !isSecondTouch(e) && onRemove(e)} />
        </span>
      )}
    </li>
  );
}

export interface ExtraPairsProps {
  draft: Obj;
  setDraft: (next: Obj) => void;
  isNew: boolean;
  original?: Item;
  issues: Issue[];
  /** A client certificate: APISIX presents no extra pair for it (only a server one is presented). */
  client: boolean;
}

type Opened = { mode: 'add' } | { mode: 'key'; index: number };

export function ExtraPairs({ draft, setDraft, isNew, original, issues, client }: ExtraPairsProps) {
  const locked = useLocked();
  const certs: unknown[] = Array.isArray(draft.certs) ? draft.certs : [];
  const states = keyStates(draft, isNew, original?.value);
  const [ids, setIds] = useRowIds(certs.length);
  // Editing state: which dialog is open ends with the editing session.
  const [opened, setOpened] = useEditingState<Opened | undefined>(undefined);
  const listRef = useRef<HTMLOListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const problems = [...issuesUnder(issues, 'certs'), ...issuesUnder(issues, 'keys')];
  const whole = issueAt(issues, 'keys') ?? issueAt(issues, 'certs');
  /** A key refused by itself can be entered again; the keys refused as a whole (an Overwrite without them, editor/save.ts), each one not entered yet. */
  const refused = (state: KeyState, i: number) => issueAt(issues, `keys.${i}`) !== undefined || (state === 'stored' && issueAt(issues, 'keys') !== undefined);

  return (
    <>
      <Section
      title={t('ssl.extra.title')}
      summary={certs.length === 0 ? t('ssl.extra.none') : certs.length === 1 ? t('ssl.extra.summaryOne') : t('ssl.extra.summary', { count: certs.length })}
      issues={problems.length}
      defaultOpen={certs.length > 0}
    >
      <div className="ssl-pairs">
        <p className="ed-note">{client ? t('ssl.extra.clientNote') : t('ssl.extra.help')}</p>
        {whole && (
          <p className="ssl-issue" role="alert">
            {whole}
          </p>
        )}
        {certs.length === 0 && locked && <p className="ed-note">{t('ssl.extra.none')}</p>}
        {certs.length > 0 && (
          <ol className="ssl-pairs__list" ref={listRef}>
            {certs.map((cert, i) => {
              const state = states[i] ?? 'needed';
              const problem = issueAt(issues, `keys.${i}`) ?? issueAt(issues, `certs.${i}`);
              return (
                <PairRow
                  key={ids[i]}
                  n={i + 1}
                  cert={cert}
                  entered={Array.isArray(draft.keys) ? str(draft.keys[i]) : undefined}
                  state={state}
                  asksKey={state === 'needed' || state === 'stale' || refused(state, i)}
                  problem={problem === whole ? undefined : problem}
                  onEnterKey={() => setOpened({ mode: 'key', index: i })}
                  onRemove={(click) =>
                    removeEntry(click, i, {
                      edit: () => {
                        setIds(withoutId(ids, i));
                        setDraft(withPairRemoved(draft, i, isNew, original?.value));
                      },
                      removes: () => listRef.current?.querySelectorAll<HTMLElement>('.ssl-pair__remove') ?? [],
                      adds: () => addRef.current,
                    })
                  }
                />
              );
            })}
          </ol>
        )}
        {!locked && (
          <span>
            <Button ref={addRef} size="sm" onClick={() => setOpened({ mode: 'add' })}>
              {t('ssl.extra.add')}
            </Button>
          </span>
        )}
      </div>
      </Section>
      {opened && !locked && (
        <ReplaceCertDialog
          mode={opened.mode}
          current={opened.mode === 'key' && typeof certs[opened.index] === 'string' ? (certs[opened.index] as string) : undefined}
          onClose={() => setOpened(undefined)}
          onApply={({ cert, key }) => {
            if (opened.mode === 'key') return setDraft(withKeyEntered(draft, opened.index, key));
            setIds([...ids, ...freshIds(1)]);
            setDraft(withPairAdded(draft, cert, key));
          }}
        />
      )}
    </>
  );
}
