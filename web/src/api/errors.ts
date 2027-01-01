import { t } from '../i18n';

/**
 * Why an Admin API call failed:
 * - auth: 401/403, a missing or wrong key, a viewer key writing, or an address not in allow_admin
 * - network: no response at all (offline, refused, or blocked by CORS), or apiaight's server's
 *   502 saying it could not reach APISIX (`refusal.reason` upstream)
 * - http: any other error status with a JSON body
 * - parse: the response is not the JSON the Admin API sends (e.g. an HTML error page)
 * - refused: never sent, as the id would not stay one path segment (api/segments.ts; status 404), or
 *   as an SSL's certificate would go without its private key (editor/save.ts)
 * - server: apiaight's own server (Docker mode) refused the request itself (`refusal`); not APISIX,
 *   so never a key problem. When that server could not reach APISIX the kind is `network` instead.
 */
export type ApiErrorKind = 'auth' | 'network' | 'http' | 'parse' | 'refused' | 'server';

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

  constructor(kind: ApiErrorKind, message: string, opts: { status?: number; errorMsg?: string; refusal?: Refusal; v2Format?: boolean; cause?: unknown } = {}) {
    super(message, { cause: opts.cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = opts.status;
    this.errorMsg = opts.errorMsg;
    this.refusal = opts.refusal;
    this.v2Format = opts.v2Format;
  }
}

/** The heading for a refusal by apiaight's server: sign in again (its Basic auth), else that it refused. */
export function refusalTitle(refusal: Refusal): string {
  return refusal.reason === 'auth' ? t('api.server.signIn') : t('api.server.refused');
}
