import { LockKeyhole } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../../i18n';
import { TapTitle } from '../../table/TapTitle';
import { usePhone } from '../../ui/phone';

/**
 * A host's certificate in its group's header (grouping.tsx): its expiry (`children`), what else there is
 * to say as the title. On a phone, where the expiry has a tap of its own, that `others` have the same SNI
 * is behind their number beside it.
 */
export function HostCert({ title, others, children }: { title: string | undefined; others: number; children: ReactNode }) {
  const beside = usePhone() && others > 0;
  const cert = (
    <span className="cell-group__cert">
      <LockKeyhole size={13} aria-hidden="true" />
      <span className="ui-sr-only">{t('group.cert')}</span>
      {children}
    </span>
  );
  if (!beside) return <TapTitle title={title}>{cert}</TapTitle>;
  return (
    <>
      {cert}
      <TapTitle title={title}>
        <span>{t('cell.more', { count: others })}</span>
      </TapTitle>
    </>
  );
}
