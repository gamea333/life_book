import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';
import { AppError } from '@lifebook/shared';

const ISSUER = 'lifebook';
const AUDIENCE = 'lifebook-api';
const ALGORITHM = 'EdDSA';

export interface AccessTokenClaims {
  userId: string;
  deviceId: string;
}

export interface VerifiedAccessToken extends AccessTokenClaims {
  expiresAt: Date;
}

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
}

/** Short-lived EdDSA (Ed25519) JWTs: `sub` = user, `did` = device. */
export class AccessTokens {
  readonly #privateKey: KeyObject;
  readonly #publicKey: KeyObject;

  constructor(
    privateKeyPem: string,
    private readonly ttlSeconds: number,
  ) {
    this.#privateKey = createPrivateKey(privateKeyPem);
    if (this.#privateKey.asymmetricKeyType !== 'ed25519')
      throw new TypeError('JWT key must be Ed25519');
    this.#publicKey = createPublicKey(this.#privateKey);
  }

  async sign({ userId, deviceId }: AccessTokenClaims): Promise<SignedAccessToken> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.ttlSeconds;
    const token = await new SignJWT({ did: deviceId })
      .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .sign(this.#privateKey);
    return { token, expiresAt: new Date(exp * 1000) };
  }

  /** Throws AUTH_TOKEN_EXPIRED for expired tokens and AUTH_REQUIRED for anything else invalid. */
  async verify(token: string): Promise<VerifiedAccessToken> {
    try {
      const { payload } = await jwtVerify(token, this.#publicKey, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: [ALGORITHM],
      });
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.did !== 'string' ||
        payload.exp === undefined
      ) {
        throw new AppError('AUTH_REQUIRED');
      }
      return {
        userId: payload.sub,
        deviceId: payload.did,
        expiresAt: new Date(payload.exp * 1000),
      };
    } catch (error) {
      if (error instanceof errors.JWTExpired) throw new AppError('AUTH_TOKEN_EXPIRED');
      throw new AppError('AUTH_REQUIRED');
    }
  }
}
