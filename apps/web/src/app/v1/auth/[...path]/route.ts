import { API_URL } from '@/lib/api-url';

/**
 * Passes sign-in requests on to the API, so the refresh cookie belongs to this website (ADR 0022).
 * Only what those requests need is forwarded, in both directions.
 */

const REFRESH_COOKIE = 'lb_refresh';
const REQUEST_HEADERS = ['accept', 'authorization', 'content-type', 'user-agent', 'x-client'];
const RESPONSE_HEADERS = ['content-type', 'retry-after', 'x-request-id'];
/** Shorter than the host's limit for one request, so visitors get an answer rather than a cut. */
const TIMEOUT_MS = 25_000;

function forwardedHeaders(request: Request): Headers {
  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const cookie = request.headers
    .get('cookie')
    ?.split(/; */)
    .find((pair) => pair.startsWith(`${REFRESH_COOKIE}=`));
  if (cookie) headers.set('cookie', cookie);

  // Netlify sets this header itself. The API believes it only together with the secret.
  const secret = process.env.WEB_PROXY_SECRET;
  const visitorIp = request.headers.get('x-nf-client-connection-ip');
  if (secret && visitorIp) {
    headers.set('x-web-proxy-secret', secret);
    headers.set('x-visitor-ip', visitorIp);
  }
  return headers;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await params;
  // Plain names only: nothing may climb out of /v1/auth.
  if (!path.every((segment) => /^[a-z-]+$/.test(segment)))
    return new Response(null, { status: 404 });

  const body = await request.arrayBuffer();
  let answer: Response;
  try {
    answer = await fetch(new URL(`/v1/auth/${path.join('/')}`, API_URL), {
      method: 'POST',
      headers: forwardedHeaders(request),
      ...(body.byteLength > 0 && { body }),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // Unreachable or still waking up. The client keeps the session and may try again.
    return new Response(null, { status: 502 });
  }

  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const name of RESPONSE_HEADERS) {
    const value = answer.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  for (const cookie of answer.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(answer.body, { status: answer.status, headers });
}
