import { t } from '../i18n';

/**
 * Why an Admin API call failed:
 * - auth: APISIX refused the key, in its own JSON 401 (admin/init.lua 135): missing, wrong, or a viewer's writing
 * - blocked: a 401/403 made before the Admin API looked at the key: the address is not in allow_admin
 *   (APISIX's nginx refuses it with an HTML page, cli/ngx_tpl.lua 785-792), or a proxy in front refused
 * - network: no response at all (offline, refused, blocked by CORS, or none in time: `timedOut`), or
 *   apiaight's server's 502 saying it could not reach APISIX or got no answer (`refusal.reason` upstream)
 * - http: any other error status with a JSON body
 * - parse: the response is not the JSON the Admin API sends (e.g. an HTML error page)
 * - refused: never sent, as the id would not stay one path segment (api/segments.ts; status 404), or
 *   as an SSL's certificate would go without its private key (editor/save.ts)
 * - server: apiaight's own server (Docker mode) refused the request itself (`refusal`); not APISIX,
 *   so never a key problem. When that server could not reach APISIX the kind is `network` instead.
 */
export type ApiErrorKind = 'auth' | 'blocked' | 'network' | 'http' | 'parse' | 'refused' | 'server';

/** An answer apiaight's server made itself (X-Apiaight-Refusal): its reason word and its sentence. */
export interface Refusal {
  /** host, auth, header, origin, path, method, size, request or upstream (server/handler.go refusalHeader). */
  reason: string;
  message: string;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  /** APISIX's own message (`error_msg`, plus `description` when given), to show as it is: client.ts has taken out a private key it quoted. */
  readonly errorMsg?: string;
  /** Set when apiaight's own server made this answer, not APISIX. */
  readonly refusal?: Refusal;
  /** Set on a parse error whose answer is in the Admin API's v2 format (`admin_api_version` is not v3). */
  readonly v2Format?: boolean;
  /** Set when no answer came in time, or no more of one, and the request was given up (client.ts ANSWER_WITHIN_S). */
  readonly timedOut?: boolean;

  constructor(kind: ApiErrorKind, message: string, opts: { status?: number; errorMsg?: string; refusal?: Refusal; v2Format?: boolean; timedOut?: boolean; cause?: unknown } = {}) {
    super(message, { cause: opts.cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.errorMsg = opts.errorMsg;
    this.refusal = opts.refusal;
    this.v2Format = opts.v2Format;
    this.timedOut = opts.timedOut;
  }
}

/**
 * APISIX said that the object is not stored: its 404 with etcd's message (core/etcd.lua 259). Never a
 * proxy's 404 page, which says nothing about the object, nor the client's refusal of an id (`refused`).
 */
export function isAbsent(error: ApiError | null | undefined): boolean {
  return error?.kind === 'http' && error.status === 404 && error.errorMsg === 'Key not found';
}

/**
 * A refused write that says its key may not write (role viewer), so that the connection is read-only
 * from then on. Not a wrong or missing key (admin/init.lua 97-112): that one leads to Connect, as for a
 * read. A 401 without the description that tells them apart counts as the role's: the key did read.
 */
export function mayNotWrite(error: ApiError): boolean {
  return error.kind === 'auth' && !/(wrong|missing) apikey/.test(error.errorMsg ?? '');
}

/**
 * Whether a write that failed may have been carried out all the same: it got no answer, or one that is
 * neither the object nor a refusal (a 5xx: a proxy that gave up waiting, or APISIX that got no answer
 * from etcd; a page with a 2xx).
 */
export function maybeStored({ kind, status }: ApiError): boolean {
  if (kind === 'network') return true;
  return (kind === 'http' || kind === 'parse') && !(status !== undefined && status >= 400 && status < 500);
}

/** The heading for a refusal by apiaight's server: sign in again (its Basic auth), else that it refused. */
export function refusalTitle(refusal: Refusal): string {
  return refusal.reason === 'auth' ? t('api.server.signIn') : t('api.server.refused');
}
