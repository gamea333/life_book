import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const post = (path: string[], headers: Record<string, string> = {}, body?: string) =>
  POST(
    new Request('https://web.test/v1/auth/x', { method: 'POST', headers, ...(body && { body }) }),
    { params: Promise.resolve({ path }) },
  );
const sentHeaders = () => Object.fromEntries(new Headers(fetchMock.mock.calls[0]?.[1].headers));

describe('sign-in proxy', () => {
  it('forwards what sign-in needs and nothing else', async () => {
    fetchMock.mockResolvedValue(new Response('{}'));
    await post(
      ['login'],
      {
        'content-type': 'application/json',
        'x-client': 'web/0.1.0',
        cookie: 'theme=dark; lb_refresh=abc; other=1',
        'x-web-proxy-secret': 'forged',
        'x-visitor-ip': '203.0.113.9',
        'x-forwarded-for': '203.0.113.9',
      },
      '{"email":"a"}',
    );
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url?.pathname).toBe('/v1/auth/login');
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('{"email":"a"}');
    expect(sentHeaders()).toEqual({
      'content-type': 'application/json',
      'x-client': 'web/0.1.0',
      cookie: 'lb_refresh=abc',
    });
  });

  it('names the visitor only when it can prove itself', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('{}')));
    await post(['guest'], { 'x-nf-client-connection-ip': '203.0.113.9' });
    expect(sentHeaders()).toEqual({});

    fetchMock.mockClear();
    vi.stubEnv('WEB_PROXY_SECRET', 'shared');
    await post(['guest'], { 'x-nf-client-connection-ip': '203.0.113.9' });
    expect(sentHeaders()).toEqual({
      'x-web-proxy-secret': 'shared',
      'x-visitor-ip': '203.0.113.9',
    });
  });

  it('passes back the status, the body and every cookie', async () => {
    const headers = new Headers({ 'retry-after': '60', server: 'hidden' });
    headers.append('set-cookie', 'lb_refresh=new; Path=/v1/auth; HttpOnly');
    headers.append('set-cookie', 'second=1');
    fetchMock.mockResolvedValue(new Response('{"code":"RATE_LIMITED"}', { status: 429, headers }));
    const res = await post(['refresh']);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: 'RATE_LIMITED' });
    expect(res.headers.getSetCookie()).toHaveLength(2);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('server')).toBeNull();
  });

  it('passes back answers without a body', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    expect((await post(['logout'])).status).toBe(204);
  });

  it('answers 502 when the API cannot be reached, and never leaves /v1/auth', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect((await post(['refresh'])).status).toBe(502);
    fetchMock.mockClear();
    expect((await post(['..', 'me'])).status).toBe(404);
    expect((await post(['..%2Fme'])).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
