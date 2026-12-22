import { UnsecuredJWT } from 'jose';
import { expect, it } from 'vitest';
import { createGoogleSignIn } from './google-sign-in';

const CLAIMS = { email: 'asha@example.com', email_verified: true, name: 'Asha' };

function signInAnswering(status: number, body: unknown) {
  const sent: URLSearchParams[] = [];
  const google = createGoogleSignIn({
    clientId: 'our-client',
    clientSecret: 'our-secret',
    redirectUri: 'https://lifebook.example/auth/google',
    fetch: (_url, init) => {
      sent.push(init?.body as URLSearchParams);
      return Promise.resolve(Response.json(body, { status }));
    },
  });
  return { sent, identify: () => google.identify({ code: 'code', codeVerifier: 'verifier' }) };
}

const idToken = (audience = 'our-client', issuer = 'https://accounts.google.com', expires = '1h') =>
  new UnsecuredJWT(CLAIMS)
    .setSubject('google-user')
    .setAudience(audience)
    .setIssuer(issuer)
    .setExpirationTime(expires)
    .encode();

it('trades a code for who the person is, proving the sign-in started here', async () => {
  const { identify, sent } = signInAnswering(200, { id_token: idToken() });
  await expect(identify()).resolves.toEqual({
    subject: 'google-user',
    email: 'asha@example.com',
    emailVerified: true,
    name: 'Asha',
  });
  expect(Object.fromEntries(sent[0] ?? [])).toMatchObject({
    code: 'code',
    code_verifier: 'verifier',
    redirect_uri: 'https://lifebook.example/auth/google',
  });
});

it('refuses used codes and tokens meant for someone else', async () => {
  const refused = { code: 'AUTH_TOKEN_INVALID' };
  await expect(signInAnswering(400, { error: 'invalid_grant' }).identify()).rejects.toMatchObject(
    refused,
  );
  await expect(
    signInAnswering(200, { id_token: idToken('another-client') }).identify(),
  ).rejects.toMatchObject(refused);
  await expect(
    signInAnswering(200, {
      id_token: idToken('our-client', 'https://accounts.google.com', '1h ago'),
    }).identify(),
  ).rejects.toMatchObject(refused);
  await expect(
    signInAnswering(200, { id_token: idToken('our-client', 'https://evil.example') }).identify(),
  ).rejects.toThrow();
});

it('reports a wrong setup as our fault, not the visitor’s', async () => {
  await expect(signInAnswering(401, { error: 'invalid_client' }).identify()).rejects.toThrow('401');
});
