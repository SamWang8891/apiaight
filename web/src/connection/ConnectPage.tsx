import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, CircleAlert, Server, Trash2, TriangleAlert } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, NavigationType, useLocation, useNavigate, useNavigationType } from 'react-router';
import { AdminClient } from '../api/client';
import { refusalTitle, type ApiError } from '../api/errors';
import type { Connection } from '../api/types';
import logo from '../assets/logo.png';
import { t } from '../i18n';
import { Badge, Button, Checkbox, ConfirmDialog, Input } from '../ui';
import { needsKey, useConnections, type SavedConnection } from './store';
import { connectionLabel, hostOf, mixedContent, normalizeAdminUrl, openedFromDisk } from './url';
import { pageTitle, useDocumentTitle } from '../shell/documentTitle';
import './connect.css';

/** Router state of a navigation here. */
export interface ConnectState {
  /** Why: a read failed with this auth error. */
  reason?: string;
  /** The connection whose key was rejected, or is not in this tab. */
  connId?: string;
  /** The page the user was on, or on the way to: where to go once connected. One of `connId`'s, when that is given. */
  to?: string;
  /** The user chose Disconnect. Done on arrival, so that an editor's leave guard holds it with the navigation, and Stay cancels both. */
  disconnect?: true;
}

/** Where a connection opens when no page was asked for. */
const HOME = '/routes';

/**
 * Where a connection is made: Admin API URL + key, checked with a ping before it is saved. Also
 * where the app lands when a key is missing or rejected. Server-managed mode asks only for the key,
 * or, when the server holds the key, has no form at all.
 */
export function ConnectPage() {
  const { serverManaged, keyRequired, disconnect } = useConnections();
  const navigate = useNavigate();
  const arrivedBy = useNavigationType();
  const state = useLocation().state as ConnectState | null;
  useDocumentTitle(pageTitle(t('connect.title')));
  const leaving = state?.disconnect === true;
  useLayoutEffect(() => {
    if (!leaving) return;
    // Once: coming Back to this page, or reloading it, must not end a later connection.
    void navigate('/connect', { replace: true, state: null });
    disconnect();
  }, [leaving, navigate, disconnect]);
  if (serverManaged && !keyRequired) {
    const to = state?.to ?? HOME;
    // After a reload, or Back, the key may have been corrected; if not, the app is sent here again.
    return state?.reason && arrivedBy !== NavigationType.Pop ? <ServerKeyRejected reason={state.reason} to={to} /> : <Navigate to={to} replace />;
  }
  return <ConnectScreen {...state} again={arrivedBy === NavigationType.Pop} />;
}

function ConnectScreen({ reason, connId, to, again }: ConnectState & { again: boolean }) {
  const { list, active, serverManaged, configError, add } = useConnections();
  const navigate = useNavigate();
  /** Where to go once connected to `id` (undefined: to a new one): an object's id means nothing on another connection. */
  const next = (id?: string) => (to !== undefined && (serverManaged || connId === undefined || id === connId) ? to : HOME);
  /** In place of this page: coming Back to it would ask for a key that the tab has by then. */
  const goOn = (id?: string) => void navigate(next(id), { replace: true });
  // Whose key this page asks for: first the rejected connection's, or the active one's when this tab has
  // no key for it; nobody's after "Use another connection"; then that of the one chosen from the list.
  const [asking, setAsking] = useState<'first' | 'nobody' | 'chosen'>('first');
  // This tab's own first: another tab may have removed it from the list, or something else changed its address there.
  const rejected = asking === 'first' && connId !== undefined ? [active, ...list].find((c) => c?.id === connId) : undefined;
  const target = serverManaged || asking === 'nobody' ? undefined : (rejected ?? (active && needsKey(active) ? active : undefined));
  const backTo = !serverManaged && !target && active && !needsKey(active) ? active : undefined;
  // What this page came up for: a key that was refused, or is missing. Another one, entered in another tab, is
  // enough to go on. After a reload, or Back, so is the same: it may have been corrected in APISIX. If it is
  // refused, the app is sent here again.
  const [cameFor] = useState(again ? undefined : active);
  const asked = asking === 'first' && connId !== undefined && (serverManaged || active?.id === connId);
  if (asked && active && !needsKey(active) && active !== cameFor) return <Navigate to={next(active.id)} replace />;

  return (
    <div className="connect">
      <div className="connect-column">
        <div className="connect-top">
          <Brand />
          {backTo && (
            <Button variant="ghost" size="sm" icon={<ArrowLeft size={14} />} onClick={() => goOn(backTo.id)}>
              {t('connect.back', { name: backTo.name })}
            </Button>
          )}
        </div>
        <h1 tabIndex={-1}>{t('connect.title')}</h1>
        <p className="connect-intro">
          {target ? t('connect.keyFor', { name: target.name }) : serverManaged ? t('connect.keyFor', { name: location.host }) : t('connect.intro')}
        </p>
        {/* Only while the rejected connection still exists: Back after a fix must not show a stale reason. */}
        {reason && rejected && <Alert title={t('connect.reason.auth')} detail={reason} />}
        {/* The form asks for an address, which apiaight's own server would have had: nobody should enter one for it here. */}
        {configError && !target && (
          <Alert title={t('connect.configError')} detail={`config.json: ${configError}`} hints={[t('connect.configErrorHint')]}>
            <Button size="sm" onClick={() => window.location.reload()}>
              {t('error.reload')}
            </Button>
          </Alert>
        )}
        <ConnectForm
          // Anew for another address too: a key typed for the one that was shown must not go there.
          key={target ? `${target.id} ${target.baseUrl}` : 'new'}
          target={target}
          onConnect={(conn, remember) => {
            add(conn, remember, target);
            goOn(target?.id);
          }}
          other={target && { label: t('connect.other'), onClick: () => setAsking('nobody') }}
        />
        {!serverManaged && !target && list.length > 0 && <SavedList onConnect={goOn} onNeedsKey={() => setAsking('chosen')} />}
        {!serverManaged && <p className="connect-note">{t('connect.note')}</p>}
      </div>
    </div>
  );
}

/** The app's name with the logo before it; the logo is decoration, the name is the text. */
function Brand() {
  return (
    <span className="connect-brand">
      <img className="connect-brand__logo" src={logo} width={44} height={44} alt="" />
      {t('app.name')}
    </span>
  );
}

function Alert({ title, detail, hints = [], children }: { title: string; detail?: string; hints?: string[]; children?: ReactNode }) {
  return (
    <div className="connect-alert" role="alert">
      <CircleAlert className="connect-alert__icon" aria-hidden="true" size={16} strokeWidth={2.25} />
      <div>
        <p className="connect-alert__title">{title}</p>
        {detail && <p className="connect-alert__detail mono">{detail}</p>}
        {hints.map((hint) => (
          <p key={hint} className="connect-alert__hint">
            {hint}
          </p>
        ))}
        {children && <div className="connect-alert__action">{children}</div>}
      </div>
    </div>
  );
}

function SubmitError({ error, baseUrl }: { error: ApiError; baseUrl: string }) {
  const mixed = mixedContent(baseUrl);
  switch (error.kind) {
    case 'auth':
      return <Alert title={t('connect.badKey')} detail={error.errorMsg} />;
    case 'blocked':
      return <Alert title={t('connect.blocked')} hints={[error.message]} />;
    case 'server':
      return <Alert title={error.refusal ? refusalTitle(error.refusal) : t('api.server.refused')} detail={error.refusal?.message} />;
    case 'network':
      // apiaight's server could not reach APISIX: this browser's address and CORS do not matter.
      if (error.refusal) return <Alert title={t('api.server.upstream')} detail={error.refusal.message} />;
      // Nor do they when nothing came at all: a refusal by either arrives at once.
      if (error.timedOut) return <Alert title={t('connect.network', { url: `${baseUrl}/apisix/admin` })} detail={error.message} />;
      return (
        <Alert
          title={t('connect.network', { url: `${baseUrl}/apisix/admin` })}
          hints={mixed ? [t(mixed === 'blocked' ? 'connect.mixedContent' : 'connect.mixedContentLocal'), t('connect.networkHint')] : [t('connect.networkHint')]}
        />
      );
    default:
      if (error.v2Format) return <Alert title={t('connect.adminApiV2')} hints={[t('connect.adminApiV2Hint')]} />;
      // A parse error without a status was a 200 whose body wasn't a list.
      return <Alert title={t('connect.notAdmin', { status: `HTTP ${error.status ?? 200}` })} detail={error.errorMsg} />;
  }
}

/** Why an Admin API URL is refused, by normalizeAdminUrl's error. */
const URL_ERRORS = {
  required: 'connect.urlRequired',
  invalid: 'connect.urlInvalid',
  query: 'connect.urlQuery',
  credentials: 'connect.urlCredentials',
};

/**
 * The first character of a key that can't reach APISIX as it is, by position and code point: a header
 * carries ASCII. A browser refuses to send some (a smart quote, a zero-width space) without naming
 * them, and sends others as another byte; many of them can't be seen in the field.
 */
function oddCharacter(key: string): { position: number; code: string } | undefined {
  const at = key.search(/[^\x20-\x7e]/);
  if (at < 0) return undefined;
  return { position: at + 1, code: `U+${(key.codePointAt(at) ?? 0).toString(16).toUpperCase().padStart(4, '0')}` };
}

interface ConnectFormProps {
  /** The connection whose key is asked for, and nothing else. */
  target?: SavedConnection;
  /** What was entered, once APISIX has answered to it. */
  onConnect: (conn: Omit<Connection, 'id'>, remember: boolean) => void;
  submitLabel?: string;
  /** The way out, beside the submit button. */
  other?: { label: string; onClick: () => void };
}

/** The form that makes a connection, or (with a `target`) asks for its key only. */
export function ConnectForm({ target, onConnect, submitLabel = t('connect.submit'), other }: ConnectFormProps) {
  const { serverManaged, keyRequired, serverBaseUrl } = useConnections();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const fromDisk = openedFromDisk();
  // Asking again for a key that was kept for one tab only keeps that choice.
  const [remember, setRemember] = useState(!fromDisk && !target?.sessionOnly);
  // The choice as it is when the check answers, not as it was on submit (it may change meanwhile).
  const rememberNow = useRef(remember);
  const [urlError, setUrlError] = useState<string>();
  const [keyError, setKeyError] = useState<string>();
  const check = useMutation<{ version?: string }, ApiError, Omit<Connection, 'id'>>({
    mutationFn: (conn) => new AdminClient({ id: 'connect-check', ...conn }).ping(),
  });

  /** A check still running is about the fields as submitted: a change to one drops it, and its answer is ignored. */
  const fieldChanged = () => {
    if (check.isPending) check.reset();
  };

  const normalized = normalizeAdminUrl(url);
  const typedUrl = 'url' in normalized ? normalized.url : undefined;
  const askUrl = !serverManaged && !target;
  const shownTarget = target ?? (serverManaged ? { name: location.host, baseUrl: `${serverBaseUrl ?? ''}/apisix/admin` } : undefined);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    let conn: Omit<Connection, 'id'>;
    if (askUrl) {
      if ('error' in normalized) {
        setUrlError(t(URL_ERRORS[normalized.error]));
        return;
      }
      conn = { name: name.trim() || hostOf(normalized.url), baseUrl: normalized.url };
    } else {
      conn = target ? { name: target.name, baseUrl: target.baseUrl } : { name: location.host, baseUrl: serverBaseUrl ?? '' };
    }
    const trimmedKey = key.trim();
    if (!askUrl && trimmedKey === '') {
      setKeyError(t('connect.keyRequired'));
      return;
    }
    const odd = oddCharacter(trimmedKey);
    if (odd) {
      setKeyError(t('connect.keyCharacter', odd));
      return;
    }
    if (trimmedKey !== '') conn.key = trimmedKey;
    check.mutate(conn, {
      onSuccess: () => {
        onConnect(conn, rememberNow.current);
      },
    });
  };

  return (
    <form className="connect-form" noValidate onSubmit={submit}>
      {shownTarget && (
        <div className="connect-target">
          {serverManaged && <Server aria-hidden="true" size={14} className="connect-target__icon" />}
          <span className="connect-target__name">{shownTarget.name}</span>
          <span className="connect-target__url mono">{shownTarget.baseUrl}</span>
        </div>
      )}
      {askUrl && (
        <>
          <Input
            label={t('connect.url')}
            mono
            value={url}
            placeholder={t('connect.urlPlaceholder')}
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            autoFocus
            error={urlError}
            help={
              typedUrl ? (
                <>
                  {t('connect.urlHelp')}{' '}
                  <span className="connect-request">{t('connect.request', { url: `${typedUrl}/apisix/admin/routes` })}</span>
                </>
              ) : (
                t('connect.urlHelpEmpty')
              )
            }
            onChange={(e) => {
              fieldChanged();
              setUrl(e.target.value);
              setUrlError(undefined);
            }}
          />
          {typedUrl && mixedContent(typedUrl) === 'blocked' && (
            <p className="connect-warn">
              <TriangleAlert aria-hidden="true" size={14} strokeWidth={2.25} />
              {t('connect.mixedContent')}
            </p>
          )}
          <Input
            label={t('connect.name')}
            value={name}
            placeholder={typedUrl ? hostOf(typedUrl) : undefined}
            help={t('connect.nameHelp')}
            autoComplete="off"
            onChange={(e) => {
              fieldChanged();
              setName(e.target.value);
            }}
          />
        </>
      )}
      <Input
        label={t('connect.key')}
        secret
        mono
        autoComplete="off"
        value={key}
        required={!askUrl || keyRequired}
        autoFocus={!askUrl}
        error={keyError}
        help={t('connect.keyHelp')}
        onChange={(e) => {
          fieldChanged();
          setKey(e.target.value);
          setKeyError(undefined);
        }}
      />
      <Checkbox
        checked={remember}
        onChange={(on) => {
          rememberNow.current = on;
          setRemember(on);
        }}
        help={fromDisk ? `${t('connect.rememberHelp')} ${t('connect.rememberFromDisk')}` : t('connect.rememberHelp')}
      >
        {t('connect.remember')}
      </Checkbox>
      {check.error && <SubmitError error={check.error} baseUrl={check.variables?.baseUrl ?? ''} />}
      <div className="connect-actions">
        <Button type="submit" variant="primary" loading={check.isPending}>
          {submitLabel}
        </Button>
        {other && (
          <Button variant="ghost" onClick={other.onClick}>
            {other.label}
          </Button>
        )}
      </div>
    </form>
  );
}

function SavedList({ onConnect, onNeedsKey }: { onConnect: (id: string) => void; onNeedsKey: () => void }) {
  const { list, active, setActive, remove } = useConnections();
  const [removing, setRemoving] = useState<SavedConnection>();
  const headingId = useId();

  return (
    <section className="connect-saved" aria-labelledby={headingId}>
      <h2 id={headingId}>{t('connect.saved')}</h2>
      <ul className="connect-saved__list" aria-labelledby={headingId}>
        {list.map((c) => (
          <li key={c.id} className="connect-saved__item">
            <div className="connect-saved__main">
              <div className="connect-saved__title">
                <span className="connect-saved__name">{c.name}</span>
                {c.id === active?.id && <Badge tone="accent">{t('connect.active')}</Badge>}
                {needsKey(c) ? (
                  <Badge tone="warn">{t('connect.keyNeeded')}</Badge>
                ) : (
                  c.sessionOnly && <Badge tone="neutral">{t('connect.thisTab')}</Badge>
                )}
              </div>
              <span className="connect-saved__url mono">{c.baseUrl}</span>
            </div>
            <div className="connect-saved__actions">
              <Button
                size="sm"
                aria-label={t('connect.useNamed', { name: c.name })}
                onClick={() => {
                  const conn = setActive(c.id);
                  // Removed in another tab meanwhile: the list shows that now.
                  if (!conn) return;
                  if (needsKey(conn)) onNeedsKey();
                  else onConnect(conn.id);
                }}
              >
                {t('connect.use')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 size={13} />}
                aria-label={t('connect.removeNamed', { name: c.name })}
                onClick={() => setRemoving(c)}
              >
                {t('connect.remove')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={removing !== undefined}
        title={t('connect.removeTitle', { name: removing ? connectionLabel(removing) : '' })}
        body={t('connect.removeBody')}
        confirmLabel={t('connect.remove')}
        danger
        onConfirm={() => {
          if (removing) remove(removing.id);
          setRemoving(undefined);
        }}
        onCancel={() => setRemoving(undefined)}
      />
    </section>
  );
}

/** Server-managed mode without a key to ask for: the server's own key is wrong, and only its operator can fix it. */
function ServerKeyRejected({ reason, to }: { reason: string; to: string }) {
  const navigate = useNavigate();
  return (
    <div className="connect">
      <div className="connect-column">
        <div className="connect-top">
          <Brand />
        </div>
        <h1 tabIndex={-1}>{t('connect.serverKeyRejected.title')}</h1>
        <p className="connect-intro">{t('connect.serverKeyRejected.body')}</p>
        <p className="connect-alert__detail connect-reason mono">{reason}</p>
        <div className="connect-actions">
          <Button variant="primary" onClick={() => void navigate(to, { replace: true })}>
            {t('connect.retry')}
          </Button>
        </div>
      </div>
    </div>
  );
}
