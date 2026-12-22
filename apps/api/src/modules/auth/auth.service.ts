import { UserCipher, type KeyService } from '@lifebook/crypto';
import {
  countDemoUsers,
  findEmailToken,
  findRefreshToken,
  findUserByEmail,
  findUserByGoogle,
  schema,
  withUser,
  type Database,
  type Transaction,
} from '@lifebook/db';
import {
  AppError,
  GUEST_LIMITS,
  putDiaryRequestSchema,
  type DeviceInput,
  type GoogleSignInRequest,
  type GuestRequest,
  type LoginRequest,
  type MeResponse,
  type RegisterRequest,
} from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { v7 as uuidv7 } from 'uuid';
import type { EmailMessage, Mailer } from '../../lib/mailer';
import { putDiary } from '../diaries/diaries.service';
import { getMe } from '../me/me.service';
import type { AccessTokens, SignedAccessToken } from './access-tokens';
import { passwordResetEmail, registrationAttemptEmail, verificationEmail } from './emails';
import type { GoogleIdentity, GoogleSignIn } from './google-sign-in';
import { generateOpaqueToken, hashOpaqueToken } from './opaque-tokens';
import { assertPasswordAllowed, hashPassword, verifyPassword } from './passwords';

const { auditLog, devices, emailTokens, oauthAccounts, refreshTokens, userKeys, users } = schema;

const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
/** Window in which the just-rotated refresh token is still honoured (two tabs refreshing at once; scenario A4). */
export const REFRESH_REUSE_GRACE_MS = 10_000;

export interface RequestMeta {
  ip: string;
  userAgent: string | null;
  appVersion: string | null;
}

export interface IssuedSession {
  access: SignedAccessToken;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface AuthServiceDeps {
  db: Database;
  keyService: KeyService;
  mailer: Mailer;
  accessTokens: AccessTokens;
  appUrl: string;
  refreshTokenTtlDays: number;
  /** Whether new accounts can be created with an email address and password. */
  signUp: boolean;
  /** Null where sign-in with Google is not set up. */
  google: GoogleSignIn | null;
  /** Guest accounts for the live demo (DEMO-1). */
  guests: { enabled: boolean; maxAccounts: number };
  logger: FastifyBaseLogger;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

function isUniqueViolation(error: unknown, constraint: string): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const pg = e as Error & { code?: string; constraint?: string };
    if (pg.code === '23505' && pg.constraint === constraint) return true;
  }
  return false;
}

export class AuthService {
  readonly #pendingEmails = new Set<Promise<void>>();

  constructor(private readonly deps: AuthServiceDeps) {}

  /** Always resolves the same way whether or not the email is taken (no enumeration; scenario A1). */
  async register(input: RegisterRequest, meta: RequestMeta): Promise<void> {
    if (!this.deps.signUp) throw new AppError('NOT_FOUND', 'New accounts are not available here');
    const email = normalizeEmail(input.email);
    assertPasswordAllowed(input.password, 'body.password', email);
    const passwordHash = await hashPassword(input.password);
    const userId = uuidv7();
    const verifyToken = generateOpaqueToken();

    try {
      await withUser(this.deps.db, userId, async (tx) => {
        await tx.insert(users).values({
          id: userId,
          email,
          passwordHash,
          displayName: input.displayName,
          timezone: input.timezone,
        });
        const { stored } = this.deps.keyService.createUserKey(userId);
        await tx.insert(userKeys).values({ userId, ...stored });
        await this.#insertEmailToken(tx, userId, 'verify', verifyToken, VERIFY_TOKEN_TTL_MS);
        await this.#audit(tx, userId, 'register', meta);
      });
    } catch (error) {
      if (!isUniqueViolation(error, 'users_email_unique')) throw error;
      this.deps.keyService.evict(userId);
      this.#sendInBackground(registrationAttemptEmail(email, this.deps.appUrl));
      return;
    }
    this.#sendInBackground(verificationEmail(email, this.deps.appUrl, verifyToken));
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    const record = await findEmailToken(this.deps.db, hashOpaqueToken(token), 'verify');
    if (!record || record.usedAt || record.expiresAt <= new Date())
      throw new AppError('AUTH_TOKEN_INVALID');

    await withUser(this.deps.db, record.userId, async (tx) => {
      await this.#claimEmailToken(tx, record.id);
      await tx
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(and(eq(users.id, record.userId), isNull(users.emailVerifiedAt)));
      await this.#audit(tx, record.userId, 'email_verified', meta);
    });
  }

  async resendVerification(userId: string): Promise<void> {
    const token = generateOpaqueToken();
    const email = await withUser(this.deps.db, userId, async (tx) => {
      const [user] = await tx
        .select({ email: users.email, verifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.id, userId));
      if (!user || user.verifiedAt) return null;
      // Only the newest link works.
      await tx
        .update(emailTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(emailTokens.purpose, 'verify'), isNull(emailTokens.usedAt)));
      await this.#insertEmailToken(tx, userId, 'verify', token, VERIFY_TOKEN_TTL_MS);
      return user.email;
    });
    if (email) this.#sendInBackground(verificationEmail(email, this.deps.appUrl, token));
  }

  async login(
    input: LoginRequest,
    meta: RequestMeta,
  ): Promise<IssuedSession & { user: MeResponse }> {
    const candidate = await findUserByEmail(this.deps.db, normalizeEmail(input.email));
    // Runs a full Argon2 verification even for unknown emails (constant-time path).
    const passwordOk = await verifyPassword(candidate?.passwordHash ?? null, input.password);

    if (!candidate || !passwordOk || candidate.status !== 'active') {
      await this.deps.db.insert(auditLog).values({
        userId: candidate?.id ?? null,
        actor: 'user',
        action: 'login_failed',
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      throw new AppError('AUTH_INVALID_CREDENTIALS');
    }

    return this.#startSession(candidate.id, input.device, 'login', meta);
  }

  /**
   * AUTH-2: signs in with a Google account, creating a Lifebook account the first time. Works where
   * SIGN_UP is off, because Google has already checked the email address.
   */
  async signInWithGoogle(
    input: GoogleSignInRequest,
    meta: RequestMeta,
  ): Promise<IssuedSession & { user: MeResponse }> {
    const { google } = this.deps;
    if (!google) throw new AppError('NOT_FOUND', 'Sign-in with Google is not available here');
    const identity = await google.identify(input);
    if (!identity.emailVerified) throw new AppError('EMAIL_NOT_VERIFIED');

    let userId: string;
    try {
      userId = await this.#userForGoogle(identity, input.timezone, meta);
    } catch (error) {
      // Two first sign-ins at once: the other one made the account, so now it is found.
      const lostRace =
        isUniqueViolation(error, 'users_email_unique') ||
        isUniqueViolation(error, 'oauth_accounts_provider_user_unique');
      if (!lostRace) throw error;
      userId = await this.#userForGoogle(identity, input.timezone, meta);
    }
    return this.#startSession(userId, input.device, 'login_google', meta);
  }

  /**
   * DEMO-1: signs a visitor in to a new, empty account of their own, without email or password.
   * It stops working and is deleted after a day. Refused while too many guests are stored.
   */
  async startGuest(
    input: GuestRequest,
    meta: RequestMeta,
  ): Promise<IssuedSession & { user: MeResponse }> {
    const { db, guests, keyService } = this.deps;
    if (!guests.enabled) throw new AppError('NOT_FOUND', 'The demo is not available here');
    if ((await countDemoUsers(db)) >= guests.maxAccounts) throw new AppError('DEMO_FULL');

    const userId = uuidv7();
    const now = new Date();
    const demoExpiresAt = new Date(now.getTime() + GUEST_LIMITS.lifetimeHours * 60 * 60 * 1000);
    const result = await withUser(db, userId, async (tx) => {
      await tx.insert(users).values({
        id: userId,
        // Never shown and never mailed: `.invalid` cannot exist (RFC 2606).
        email: `guest-${userId}@guest.lifebook.invalid`,
        emailVerifiedAt: now,
        displayName: 'Guest',
        timezone: input.timezone,
        aiConsent: input.aiConsent,
        aiConsentAt: input.aiConsent ? now : null,
        isDemo: true,
        demoExpiresAt,
      });
      const { stored, keys } = keyService.createUserKey(userId);
      await tx.insert(userKeys).values({ userId, ...stored });
      await putDiary(
        tx,
        new UserCipher(userId, keys),
        userId,
        uuidv7(),
        putDiaryRequestSchema.parse({ name: 'My diary', template: 'personal', aiEnabled: true }),
      );
      const deviceId = await this.#createDevice(tx, userId, input.device, meta);
      const refresh = await this.#insertRefreshToken(
        tx,
        { userId, deviceId, familyId: uuidv7(), parentId: null },
        meta,
        demoExpiresAt,
      );
      await this.#audit(tx, userId, 'guest_started', meta, {
        targetType: 'device',
        targetId: deviceId,
      });
      return { deviceId, refresh, user: await getMe(tx, userId) };
    });

    const access = await this.deps.accessTokens.sign({ userId, deviceId: result.deviceId });
    return { access, ...result.refresh, user: result.user };
  }

  /**
   * Rotates a refresh token. Presenting an already-rotated token outside the grace window is treated
   * as theft: the whole token family is revoked (docs/SPEC.md AUTH-4).
   */
  async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedSession> {
    const record = await findRefreshToken(this.deps.db, hashOpaqueToken(refreshToken));
    const now = new Date();
    if (!record || record.revokedAt || record.expiresAt <= now) throw new AppError('AUTH_REQUIRED');

    const outcome = await withUser(this.deps.db, record.userId, async (tx) => {
      const [session] = await tx
        .select({
          deviceRevokedAt: devices.revokedAt,
          status: users.status,
          demoExpiresAt: users.demoExpiresAt,
        })
        .from(devices)
        .innerJoin(users, eq(users.id, devices.userId))
        .where(eq(devices.id, record.deviceId));
      if (!session || session.deviceRevokedAt || session.status !== 'active')
        return { kind: 'denied' } as const;
      if (session.demoExpiresAt && session.demoExpiresAt <= now) return { kind: 'denied' } as const;

      const claimed = await tx
        .update(refreshTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(refreshTokens.id, record.id),
            isNull(refreshTokens.usedAt),
            isNull(refreshTokens.revokedAt),
          ),
        )
        .returning({ id: refreshTokens.id });

      if (claimed.length === 0) {
        const [current] = await tx
          .select({ usedAt: refreshTokens.usedAt, revokedAt: refreshTokens.revokedAt })
          .from(refreshTokens)
          .where(eq(refreshTokens.id, record.id));
        const withinGrace =
          current?.usedAt &&
          !current.revokedAt &&
          now.getTime() - current.usedAt.getTime() <= REFRESH_REUSE_GRACE_MS;
        if (!withinGrace) {
          await tx
            .update(refreshTokens)
            .set({ revokedAt: now })
            .where(
              and(eq(refreshTokens.familyId, record.familyId), isNull(refreshTokens.revokedAt)),
            );
          await this.#audit(tx, record.userId, 'refresh_reuse_detected', meta, {
            targetType: 'device',
            targetId: record.deviceId,
          });
          return { kind: 'reused' } as const;
        }
      }

      const refresh = await this.#insertRefreshToken(
        tx,
        {
          userId: record.userId,
          deviceId: record.deviceId,
          familyId: record.familyId,
          parentId: record.id,
        },
        meta,
        session.demoExpiresAt,
      );
      await tx.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, record.deviceId));
      return { kind: 'rotated', refresh } as const;
    });

    // Thrown after the transaction so the family revocation is committed.
    if (outcome.kind === 'reused') throw new AppError('AUTH_REFRESH_REUSED');
    if (outcome.kind === 'denied') throw new AppError('AUTH_REQUIRED');

    const access = await this.deps.accessTokens.sign({
      userId: record.userId,
      deviceId: record.deviceId,
    });
    return { access, ...outcome.refresh };
  }

  /** Revokes one device and all of its refresh tokens. Returns false if the device does not exist. */
  async revokeDevice(
    userId: string,
    deviceId: string,
    meta: RequestMeta,
    action = 'device_revoked',
  ): Promise<boolean> {
    return withUser(this.deps.db, userId, async (tx) => {
      const now = new Date();
      const revoked = await tx
        .update(devices)
        .set({ revokedAt: now })
        .where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)))
        .returning({ id: devices.id });
      if (revoked.length === 0) return false;
      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(and(eq(refreshTokens.deviceId, deviceId), isNull(refreshTokens.revokedAt)));
      await this.#audit(tx, userId, action, meta, { targetType: 'device', targetId: deviceId });
      return true;
    });
  }

  /** Always resolves; sends a link only if the account exists (docs/SPEC.md AUTH-5). */
  async forgotPassword(emailInput: string, meta: RequestMeta): Promise<void> {
    const email = normalizeEmail(emailInput);
    const candidate = await findUserByEmail(this.deps.db, email);
    if (!candidate || candidate.status !== 'active') return;

    const token = generateOpaqueToken();
    await withUser(this.deps.db, candidate.id, async (tx) => {
      await this.#insertEmailToken(tx, candidate.id, 'reset', token, RESET_TOKEN_TTL_MS);
      await this.#audit(tx, candidate.id, 'password_reset_requested', meta);
    });
    this.#sendInBackground(passwordResetEmail(email, this.deps.appUrl, token));
  }

  /** Sets a new password and signs the user out everywhere (scenario A6). */
  async resetPassword(token: string, newPassword: string, meta: RequestMeta): Promise<void> {
    const record = await findEmailToken(this.deps.db, hashOpaqueToken(token), 'reset');
    if (!record || record.usedAt || record.expiresAt <= new Date())
      throw new AppError('AUTH_TOKEN_INVALID');

    const [user] = await withUser(this.deps.db, record.userId, (tx) =>
      tx.select({ email: users.email }).from(users).where(eq(users.id, record.userId)),
    );
    if (!user) throw new AppError('AUTH_TOKEN_INVALID');
    assertPasswordAllowed(newPassword, 'body.newPassword', user.email);
    const passwordHash = await hashPassword(newPassword);

    await withUser(this.deps.db, record.userId, async (tx) => {
      const now = new Date();
      await this.#claimEmailToken(tx, record.id);
      await tx
        .update(emailTokens)
        .set({ usedAt: now })
        .where(and(eq(emailTokens.purpose, 'reset'), isNull(emailTokens.usedAt)));
      await tx.update(users).set({ passwordHash }).where(eq(users.id, record.userId));
      await tx.update(devices).set({ revokedAt: now }).where(isNull(devices.revokedAt));
      await tx.update(refreshTokens).set({ revokedAt: now }).where(isNull(refreshTokens.revokedAt));
      await this.#audit(tx, record.userId, 'password_reset', meta);
    });
  }

  /** Waits for queued emails (graceful shutdown and tests). */
  async drainEmails(): Promise<void> {
    await Promise.all([...this.#pendingEmails]);
  }

  async #userForGoogle(
    identity: GoogleIdentity,
    timezone: string,
    meta: RequestMeta,
  ): Promise<string> {
    const { db, keyService } = this.deps;
    const known = await findUserByGoogle(db, identity.subject);
    if (known) {
      if (known.status !== 'active') throw new AppError('AUTH_INVALID_CREDENTIALS');
      return known.id;
    }

    const email = normalizeEmail(identity.email);
    const link = { provider: 'google', providerUserId: identity.subject } as const;
    const existing = await findUserByEmail(db, email);
    if (existing) {
      if (existing.status !== 'active') throw new AppError('AUTH_INVALID_CREDENTIALS');
      // Someone else may have registered this address and be waiting for its owner (scenario A7).
      if (!existing.emailVerifiedAt) throw new AppError('EMAIL_NOT_VERIFIED');
      await withUser(db, existing.id, async (tx) => {
        await tx.insert(oauthAccounts).values({ userId: existing.id, ...link });
        await this.#audit(tx, existing.id, 'google_linked', meta);
      });
      return existing.id;
    }

    const userId = uuidv7();
    try {
      await withUser(db, userId, async (tx) => {
        await tx.insert(users).values({
          id: userId,
          email,
          emailVerifiedAt: new Date(),
          displayName: identity.name?.trim().slice(0, 80) || (email.split('@')[0] ?? email),
          timezone,
        });
        await tx.insert(userKeys).values({ userId, ...keyService.createUserKey(userId).stored });
        await tx.insert(oauthAccounts).values({ userId, ...link });
        await this.#audit(tx, userId, 'register_google', meta);
      });
    } catch (error) {
      keyService.evict(userId);
      throw error;
    }
    return userId;
  }

  async #startSession(
    userId: string,
    device: DeviceInput,
    action: string,
    meta: RequestMeta,
  ): Promise<IssuedSession & { user: MeResponse }> {
    const result = await withUser(this.deps.db, userId, async (tx) => {
      const deviceId = await this.#createDevice(tx, userId, device, meta);
      const refresh = await this.#insertRefreshToken(
        tx,
        { userId, deviceId, familyId: uuidv7(), parentId: null },
        meta,
      );
      await this.#audit(tx, userId, action, meta, { targetType: 'device', targetId: deviceId });
      return { deviceId, refresh, user: await getMe(tx, userId) };
    });
    const access = await this.deps.accessTokens.sign({ userId, deviceId: result.deviceId });
    return { access, ...result.refresh, user: result.user };
  }

  async #createDevice(
    tx: Transaction,
    userId: string,
    device: DeviceInput,
    meta: RequestMeta,
  ): Promise<string> {
    const [row] = await tx
      .insert(devices)
      .values({
        userId,
        name: device.name,
        platform: device.platform,
        appVersion: meta.appVersion,
        lastSeenAt: new Date(),
      })
      .returning({ id: devices.id });
    if (!row) throw new Error('device insert returned no row');
    return row.id;
  }

  async #insertRefreshToken(
    tx: Transaction,
    ids: { userId: string; deviceId: string; familyId: string; parentId: string | null },
    meta: RequestMeta,
    /** A guest's session never outlives the demo. */
    notAfter: Date | null = null,
  ): Promise<{ refreshToken: string; refreshExpiresAt: Date }> {
    const refreshToken = generateOpaqueToken();
    const ttlEnd = Date.now() + this.deps.refreshTokenTtlDays * 24 * 60 * 60 * 1000;
    const refreshExpiresAt = new Date(Math.min(ttlEnd, notAfter?.getTime() ?? ttlEnd));
    await tx.insert(refreshTokens).values({
      ...ids,
      tokenHash: hashOpaqueToken(refreshToken),
      expiresAt: refreshExpiresAt,
      createdIp: meta.ip,
      userAgent: meta.userAgent,
    });
    return { refreshToken, refreshExpiresAt };
  }

  async #insertEmailToken(
    tx: Transaction,
    userId: string,
    purpose: 'verify' | 'reset',
    token: string,
    ttlMs: number,
  ): Promise<void> {
    await tx.insert(emailTokens).values({
      userId,
      purpose,
      tokenHash: hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + ttlMs),
    });
  }

  /** Single use: the conditional update wins at most once even under concurrent requests. */
  async #claimEmailToken(tx: Transaction, tokenId: string): Promise<void> {
    const claimed = await tx
      .update(emailTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(emailTokens.id, tokenId), isNull(emailTokens.usedAt)))
      .returning({ id: emailTokens.id });
    if (claimed.length === 0) throw new AppError('AUTH_TOKEN_INVALID');
  }

  async #audit(
    tx: Transaction,
    userId: string,
    action: string,
    meta: RequestMeta,
    target: { targetType?: string; targetId?: string } = {},
  ): Promise<void> {
    await tx
      .insert(auditLog)
      .values({ userId, actor: 'user', action, ip: meta.ip, userAgent: meta.userAgent, ...target });
  }

  /** Emails go out after the response so their latency cannot reveal whether an account exists. */
  #sendInBackground(message: EmailMessage): void {
    const sending = this.deps.mailer.send(message).catch((err: unknown) => {
      this.deps.logger.error({ err, subject: message.subject }, 'email send failed');
    });
    this.#pendingEmails.add(sending);
    void sending.finally(() => this.#pendingEmails.delete(sending));
  }
}
