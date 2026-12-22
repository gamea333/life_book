/** Set together with the API's GOOGLE_CLIENT_ID; without it nothing about Google is shown. */
const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
export const GOOGLE_SIGN_IN_ENABLED = Boolean(CLIENT_ID);

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** What this tab needs to finish the sign-in when Google sends the visitor back. */
const PENDING = 'lifebook:google-sign-in';

interface Pending {
  state: string;
  codeVerifier: string;
  next: string;
}

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const randomText = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

/** Goes to Google's sign-in page, which returns to `/auth/google` (AUTH-2). */
export async function goToGoogle(next: string): Promise<void> {
  const pending: Pending = { state: randomText(), codeVerifier: randomText(), next };
  sessionStorage.setItem(PENDING, JSON.stringify(pending));
  const challenge = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(pending.codeVerifier),
  );
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID ?? '',
    redirect_uri: new URL('/auth/google', window.location.origin).href,
    response_type: 'code',
    scope: 'openid email profile',
    state: pending.state,
    code_challenge: base64Url(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  window.location.assign(url);
}

/**
 * What this tab started, if Google's answer belongs to it. An answer nobody here asked for is
 * ignored: following it could sign the visitor in to someone else's account. Works once.
 */
export function takePendingSignIn(state: string | null): Omit<Pending, 'state'> | null {
  const stored = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  if (!stored) return null;
  const pending = JSON.parse(stored) as Pending;
  return pending.state === state ? pending : null;
}
