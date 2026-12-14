import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { AppError } from '@lifebook/shared';
import { errors, jwtVerify, SignJWT } from 'jose';

const ISSUER = 'lifebook';
/** Audiences differ from access tokens' (and each other's): one can never be used as another. */
export const MEDIA_AUDIENCE = 'lifebook-media';
export const EXPORT_AUDIENCE = 'lifebook-export';
const ALGORITHM = 'EdDSA';

export const PLAYBACK_TOKEN_TTL_SECONDS = 5 * 60;

export interface PlaybackClaims {
  userId: string;
  assetId: string;
}

/**
 * Short-lived tokens that let a `<video>` or `<audio>` tag stream one media file, or a download
 * link fetch one export, since those cannot send an Authorization header (docs/SPEC.md Section
 * 12.4). Signed with the same Ed25519 key as access tokens; the audience says which kind it is.
 */
export class PlaybackTokens {
  readonly #privateKey: KeyObject;
  readonly #publicKey: KeyObject;

  constructor(
    privateKeyPem: string,
    private readonly audience: string = MEDIA_AUDIENCE,
  ) {
    this.#privateKey = createPrivateKey(privateKeyPem);
    this.#publicKey = createPublicKey(this.#privateKey);
  }

  async sign(
    { userId, assetId }: PlaybackClaims,
    ttlSeconds = PLAYBACK_TOKEN_TTL_SECONDS,
  ): Promise<{ token: string; expiresAt: Date }> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + ttlSeconds;
    const token = await new SignJWT({ aid: assetId })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(this.audience)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(this.#privateKey);
    return { token, expiresAt: new Date(exp * 1000) };
  }

  /** Throws AUTH_TOKEN_EXPIRED for expired tokens and AUTH_REQUIRED for anything else invalid. */
  async verify(token: string): Promise<PlaybackClaims> {
    try {
      const { payload } = await jwtVerify(token, this.#publicKey, {
        issuer: ISSUER,
        audience: this.audience,
        algorithms: [ALGORITHM],
      });
      if (typeof payload.sub !== 'string' || typeof payload.aid !== 'string') {
        throw new AppError('AUTH_REQUIRED');
      }
      return { userId: payload.sub, assetId: payload.aid };
    } catch (error) {
      if (error instanceof errors.JWTExpired) throw new AppError('AUTH_TOKEN_EXPIRED');
      throw new AppError('AUTH_REQUIRED');
    }
  }
}
