import { AppError } from '@lifebook/shared';
import { decodeJwt } from 'jose';
import { z } from 'zod';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const TIMEOUT_MS = 10_000;

/** What Google says about the person signing in. */
export interface GoogleIdentity {
  /** Google's permanent id for the account; the email address can change. */
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

export interface GoogleSignIn {
  /** Trades the one-time code from Google's sign-in page for the person's identity. */
  identify(input: { code: string; codeVerifier: string }): Promise<GoogleIdentity>;
}

const claimsSchema = z.object({
  iss: z.string().refine((issuer) => ISSUERS.includes(issuer)),
  aud: z.string(),
  exp: z.number(),
  sub: z.string().min(1).max(255),
  email: z.email(),
  email_verified: z.boolean(),
  name: z.string().optional(),
});

export interface GoogleSignInOptions {
  clientId: string;
  clientSecret: string;
  /** The website's page Google returns to; must be registered with Google exactly like this. */
  redirectUri: string;
  fetch?: typeof fetch;
}

/** OAuth 2.0 authorization code flow with PKCE (AUTH-2, ADR 0025). */
export function createGoogleSignIn({
  clientId,
  clientSecret,
  redirectUri,
  fetch: send = fetch,
}: GoogleSignInOptions): GoogleSignIn {
  return {
    async identify({ code, codeVerifier }) {
      const response = await send(TOKEN_URL, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          code,
          code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // Used, expired or made-up codes. Anything else is a fault of ours or Google's (500).
      if (response.status === 400) {
        const { error } = (await response.json()) as { error?: string };
        if (error === 'invalid_grant') throw new AppError('AUTH_TOKEN_INVALID');
      }
      if (!response.ok) throw new Error(`Google sign-in answered ${String(response.status)}`);

      const { id_token: idToken } = z.object({ id_token: z.string() }).parse(await response.json());
      // It came straight from Google over TLS, so its signature needs no check (OpenID Connect
      // Core 3.1.3.7); who it was issued by and for does.
      const claims = claimsSchema.parse(decodeJwt(idToken));
      if (claims.aud !== clientId || claims.exp * 1000 <= Date.now())
        throw new AppError('AUTH_TOKEN_INVALID');
      return {
        subject: claims.sub,
        email: claims.email,
        emailVerified: claims.email_verified,
        name: claims.name ?? null,
      };
    },
  };
}
