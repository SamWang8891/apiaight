import { describe, expect, it } from 'vitest';
import { ApiError, isAbsent, mayNotWrite } from './errors';

it('is an Error that carries kind, status and errorMsg', () => {
  const cause = new Error('inner');
  const err = new ApiError('http', 'HTTP 400: bad', { status: 400, errorMsg: 'bad', cause });
  expect(err).toBeInstanceOf(Error);
  expect(err.name).toBe('ApiError');
  expect(err.message).toBe('HTTP 400: bad');
  expect([err.kind, err.status, err.errorMsg, err.cause]).toEqual(['http', 400, 'bad', cause]);
});

it('leaves status and errorMsg undefined when not given', () => {
  const err = new ApiError('network', 'offline');
  expect(err.status).toBeUndefined();
  expect(err.errorMsg).toBeUndefined();
});

describe('isAbsent: only APISIX says that an object is not stored', () => {
  it('its 404 with "Key not found" (core/etcd.lua 259)', () => {
    expect(isAbsent(new ApiError('http', 'HTTP 404: Key not found', { status: 404, errorMsg: 'Key not found' }))).toBe(true);
  });

  it.each([
    ["a proxy's 404 page", new ApiError('parse', 'HTTP 404: not an APISIX Admin API response', { status: 404 })],
    ["a proxy's JSON 404", new ApiError('http', 'HTTP 404: no Route matched', { status: 404, errorMsg: 'no Route matched' })],
    ['a kind this APISIX lacks', new ApiError('http', 'HTTP 404: …', { status: 404, errorMsg: 'Unsupported resource type: secrets' })],
    ['an id that was never sent', new ApiError('refused', 'nothing sent', { status: 404, errorMsg: 'nothing sent' })],
    ['no error', null],
  ])('not %s', (_, error) => {
    expect(isAbsent(error)).toBe(false);
  });
});

describe('mayNotWrite: a refused write that says the key is read-only', () => {
  const auth = (errorMsg: string) => new ApiError('auth', `HTTP 401: ${errorMsg}`, { status: 401, errorMsg });

  it("the viewer role's refusal, with or without the description that names it", () => {
    expect(mayNotWrite(auth('failed to check token: invalid method for role viewer'))).toBe(true);
    expect(mayNotWrite(auth('failed to check token'))).toBe(true);
  });

  it('not a wrong or missing key, nor a refusal made before the Admin API', () => {
    expect(mayNotWrite(auth('failed to check token: wrong apikey'))).toBe(false);
    expect(mayNotWrite(auth('failed to check token: missing apikey'))).toBe(false);
    expect(mayNotWrite(new ApiError('blocked', 'HTTP 403', { status: 403 }))).toBe(false);
    expect(mayNotWrite(new ApiError('http', 'HTTP 400: bad', { status: 400, errorMsg: 'bad' }))).toBe(false);
  });
});
