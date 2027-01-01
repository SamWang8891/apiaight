import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/errors';
import { t } from '../i18n';
import { saveFailure } from './failure';

const http = (status: number, errorMsg?: string) => new ApiError('http', errorMsg ? `HTTP ${status}: ${errorMsg}` : `HTTP ${status}`, { status, errorMsg });
const page = (status?: number) => new ApiError('parse', `HTTP ${status}: not an APISIX Admin API response`, { status });

describe('saveFailure: what a failed save is called', () => {
  it('a refusal in the Admin API’s own words is APISIX’s, verbatim, on the field it names', () => {
    expect(saveFailure(http(400, 'bad uri'), { path: 'uri' })).toEqual({ message: 'bad uri', path: 'uri' });
    expect(saveFailure(new ApiError('auth', 'HTTP 401: failed to check token', { status: 401, errorMsg: 'failed to check token' }))).toEqual({ message: 'failed to check token' });
  });

  it.each([
    ['a proxy’s page with a 4xx', page(413)],
    ['a proxy’s JSON with a 4xx', http(429)],
    ['a 403 page (a proxy, or allow_admin)', new ApiError('blocked', 'HTTP 403. …', { status: 403 })],
  ])('%s: refused before the Admin API, which never saw it', (_what, error) => {
    expect(saveFailure(error)).toEqual({ title: t('editor.refusedInFront'), message: error.message });
  });

  it.each([
    ['a proxy’s page with a 5xx', page(504)],
    ['a page with a 200', page(200)],
    ['an answer in another format', page()],
    ['APISIX’s own 5xx, after which etcd may have the change', http(503, 'etcd: timeout')],
  ])('%s: not known whether it was stored', (_what, error) => {
    expect(saveFailure(error, { path: 'uri' })).toEqual({ title: t('editor.unclear'), message: error.message });
  });

  it('a create without an ID that may have been carried out says to look in the list first; one that was refused does not', () => {
    const advice = t('editor.lookInList');
    for (const error of [new ApiError('network', 'Network error: Failed to fetch'), page(504), http(503, 'etcd: timeout')]) {
      expect(saveFailure(error, { noId: true }), error.message).toMatchObject({ advice });
      expect(saveFailure(error).advice, error.message).toBeUndefined();
    }
    for (const error of [http(400, 'bad uri'), page(413), new ApiError('blocked', 'HTTP 403. …', { status: 403 })]) {
      expect(saveFailure(error, { noId: true }).advice, error.message).toBeUndefined();
    }
  });

  it.each([
    ['APISIX’s 5xx', http(503, 'etcd cluster is unavailable')],
    ['a page', page(502)],
    ['a 403 page', new ApiError('blocked', 'HTTP 403. …', { status: 403 })],
    ['no answer', new ApiError('network', 'Network error: Failed to fetch')],
  ])('%s to the read before the write: nothing was sent', (_what, error) => {
    expect(saveFailure(error, { read: true })).toEqual({ title: t('editor.readFailed'), message: error.message });
  });
});
