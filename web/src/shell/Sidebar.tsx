import { useId } from 'react';
import { Link, NavLink } from 'react-router';
import { version } from '../../package.json';
import { useList, usePing, useSupports } from '../api/hooks';
import type { Kind } from '../api/types';
import logo from '../assets/logo.png';
import { t } from '../i18n';
import { pathFor } from '../router/paths';
import { Tooltip } from '../ui';
import { NAV_GROUPS } from './nav';

export function Sidebar() {
  return (
    <aside className="shell-sidebar">
      <Brand />
      <Kinds />
      <Versions />
    </aside>
  );
}

// The sidebar's parts, which a phone has in its menu (TopBar.tsx).

export function Brand() {
  return (
    <Link to={pathFor('routes')} className="shell-brand" aria-label={t('shell.home')}>
      <img className="shell-brand__logo" src={logo} width={22} height={22} alt="" />
      {t('app.name')}
    </Link>
  );
}

export function Kinds() {
  return (
    <nav className="shell-nav" aria-label={t('shell.nav')}>
      {NAV_GROUPS.map((group) => (
        <Group key={group.label} label={t(group.label)} kinds={group.kinds} />
      ))}
    </nav>
  );
}

/** This app's version (web/package.json, which names its releases) and the connected APISIX's, once it has answered. */
export function Versions() {
  const apisix = usePing().data?.version;
  return (
    <dl className="shell-versions">
      <div className="shell-versions__row">
        <dt>{t('app.name')}</dt>
        <dd className="mono">{version}</dd>
      </div>
      <div className="shell-versions__row">
        <dt>{t('shell.apisix')}</dt>
        <dd className="mono">{apisix ?? t('ui.empty')}</dd>
      </div>
    </dl>
  );
}

function Group({ label, kinds }: { label: string; kinds: Kind[] }) {
  const id = useId();
  return (
    <div className="shell-nav__group">
      <div className="shell-nav__heading" id={id}>
        {label}
      </div>
      <ul className="shell-nav__list" aria-labelledby={id}>
        {kinds.map((kind) => (
          <Entry key={kind} kind={kind} />
        ))}
      </ul>
    </div>
  );
}

/** Hidden once the connected APISIX turns out not to have the kind; shown while that is unknown. */
function Entry({ kind }: { kind: Kind }) {
  if (useSupports(kind) === false) return null;
  return (
    <li>
      <NavLink to={pathFor(kind)} className="shell-nav__link">
        <span className="shell-nav__label">{t(`kind.${kind}.plural`)}</span> <Count kind={kind} />
      </NavLink>
    </li>
  );
}

function Count({ kind }: { kind: Kind }) {
  const list = useList(kind);
  // An auth error is not shown here: it sends the whole app back to Connect.
  if (list.isError && list.error.kind !== 'auth') {
    return (
      <Tooltip content={list.error.message}>
        <span className="shell-nav__count shell-nav__count--error">
          <span aria-hidden="true">!</span>
          <span className="shell-sr-only">{t('shell.countFailed', { error: list.error.message })}</span>
        </span>
      </Tooltip>
    );
  }
  return <span className="shell-nav__count">{list.data ? list.data.length : '…'}</span>;
}
