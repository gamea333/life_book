import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api-error';
import { Transport } from './transport';

const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });

const tokens = (n: number) => ({
  accessToken: `access-${String(n)}`,
  accessTokenExpiresAt: new Date().toISOString(),
});

function transportWith(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; auth: string | undefined }[] = [];
  const fetchMock = vi.fn((input: URL, init?: RequestInit) => {
    const url = input.pathname;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.authorization });
    return Promise.resolve(handler(url, init ?? {}));
  });
  const onSessionExpired = vi.fn();
  const transport = new Transport({
    baseUrl: 'http://api.test',
    client: 'web/0.0.0',
    fetch: fetchMock as unknown as typeof fetch,
    onSessionExpired,
  });
  return { transport, calls, onSessionExpired };
}

describe('Transport', () => {
  it('refreshes once on 401 and retries with the new token', async () => {
    let refreshed = false;
    const { transport, calls } = transportWith((url, init) => {
      if (url === '/v1/auth/refresh') {
        refreshed = true;
        return json(200, tokens(2));
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return refreshed && auth === 'Bearer access-2' ? json(200, { ok: true }) : json(401, {});
    });
    await transport.setTokens(tokens(1));

    await expect(transport.request('GET', '/v1/me')).resolves.toEqual({ ok: true });
    expect(calls.map((c) => c.url)).toEqual(['/v1/me', '/v1/auth/refresh', '/v1/me']);
  });

  it('shares one refresh between concurrent requests', async () => {
    let refreshes = 0;
    const { transport } = transportWith((url, init) => {
      if (url === '/v1/auth/refresh') {
        refreshes++;
        return json(200, tokens(2));
      }
      const auth = (init.headers as Record<string, string>).authorization;
      return auth === 'Bearer access-2' ? json(200, {}) : json(401, {});
    });
    await transport.setTokens(tokens(1));

    await Promise.all([1, 2, 3].map(() => transport.request('GET', '/v1/diaries')));
    expect(refreshes).toBe(1);
  });

  it('reports an expired session when refresh fails', async () => {
    const { transport, onSessionExpired } = transportWith(() =>
      json(401, { code: 'AUTH_REQUIRED' }, 'application/problem+json'),
    );
    await transport.setTokens(tokens(1));

    await expect(transport.request('GET', '/v1/me')).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).toHaveBeenCalledOnce();
    expect(transport.hasAccessToken).toBe(false);
  });

  it.each([429, 502, 503])('keeps the session when refresh answers %i', async (status) => {
    const { transport, onSessionExpired } = transportWith((url) =>
      url === '/v1/auth/refresh' ? json(status, {}) : json(401, {}),
    );
    await transport.setTokens(tokens(1));

    await expect(transport.request('GET', '/v1/me')).rejects.toMatchObject({ status });
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(transport.hasAccessToken).toBe(true);
  });

  it('sends only auth requests to the auth origin', async () => {
    const urls: string[] = [];
    const transport = new Transport({
      baseUrl: 'https://api.test',
      authBaseUrl: 'https://web.test',
      client: 'web/0.0.0',
      fetch: ((url: URL) => {
        urls.push(url.href);
        return Promise.resolve(json(200, tokens(1)));
      }) as unknown as typeof fetch,
    });
    await transport.refresh();
    await transport.request('GET', '/v1/me');
    expect(urls).toEqual(['https://web.test/v1/auth/refresh', 'https://api.test/v1/me']);
  });

  it('exposes problem codes and field errors', async () => {
    const { transport } = transportWith(() =>
      json(
        422,
        {
          code: 'VALIDATION_FAILED',
          errors: [{ path: 'body.email', message: 'Invalid email' }],
        },
        'application/problem+json',
      ),
    );
    const error = await transport
      .request('POST', '/v1/auth/register', { auth: false })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('VALIDATION_FAILED');
    expect((error as ApiError).fieldErrors()).toEqual({ email: 'Invalid email' });
  });
});
