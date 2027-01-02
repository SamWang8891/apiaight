// The banner above the tabs saying why the last save didn't happen (failure.ts).
import { CircleAlert } from 'lucide-react';
import { Link } from 'react-router';
import type { Item } from '../api/types';
import { useConnections } from '../connection/store';
import { t } from '../i18n';
import { Button } from '../ui';
import type { Failure } from './failure';

export interface FailureBannerProps {
  failure: Failure;
  /** Shows what holds a refused create's id on this page (Failure.holder), dropping the draft. */
  onShow: (holder: Item) => void;
  /** Asks for another key for this connection (Failure.badKey). */
  onNewKey: () => void;
}

export function FailureBanner({ failure, onShow, onNewKey }: FailureBannerProps) {
  const { holder } = failure;
  return (
    <div className="ed-banner" role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <div className="ed-banner__text">
        <p className="ed-banner__title">{failure.title ?? t('editor.rejected')}</p>
        {/* APISIX's own message is shown verbatim, in mono; the editor's is a sentence. */}
        <p className={failure.title ? 'ed-banner__message' : 'ed-banner__message mono'}>{failure.message}</p>
        {failure.advice && <p className="ed-banner__message">{failure.advice}</p>}
        {failure.badKey && <BadKeyAdvice onNewKey={onNewKey} />}
        {failure.link && (
          <Link className="ed-banner__link" to={failure.link.to}>
            {failure.link.label}
          </Link>
        )}
        {holder && (
          <Button size="sm" onClick={() => onShow(holder)}>
            {t('editor.taken.show')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A key that was entered in this browser is entered anew; one that apiaight's server holds is changed there. */
function BadKeyAdvice({ onNewKey }: { onNewKey: () => void }) {
  const { serverManaged, keyRequired } = useConnections();
  if (serverManaged && !keyRequired) return <p className="ed-banner__message">{t('connect.serverKeyRejected.body')}</p>;
  return (
    <>
      <p className="ed-banner__message">{t('editor.keyRejected.advice')}</p>
      <Button size="sm" onClick={onNewKey}>
        {t('editor.keyRejected.enter')}
      </Button>
    </>
  );
}
