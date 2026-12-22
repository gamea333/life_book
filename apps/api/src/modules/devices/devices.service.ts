import { DEVICE_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import { AppError, type DeviceResponse } from '@lifebook/shared';
import { desc, eq, isNull } from 'drizzle-orm';

const { devices } = schema;

/** Active (non-revoked) devices, most recently used first. Must run inside withUser. */
export async function listDevices(
  tx: Transaction,
  currentDeviceId: string,
): Promise<DeviceResponse[]> {
  const rows = await tx
    .select()
    .from(devices)
    .where(isNull(devices.revokedAt))
    .orderBy(desc(devices.lastSeenAt), desc(devices.createdAt));
  return rows.map((d) => ({
    id: d.id,
    name: d.name,
    platform: d.platform,
    lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    current: d.id === currentDeviceId,
  }));
}

/** Stores (encrypted) or, with null, forgets where this phone receives notifications. */
export async function setPushToken(
  tx: Transaction,
  cipher: UserCipher,
  deviceId: string,
  token: string | null,
): Promise<void> {
  const [device] = await tx.select().from(devices).where(eq(devices.id, deviceId));
  // Browsers get live events over GET /events instead.
  if (device?.platform === 'web') throw new AppError('BAD_REQUEST', 'Only phones take push tokens');
  await tx
    .update(devices)
    .set({
      pushTokenEnc: cipher.encryptNullable(DEVICE_FIELDS.pushToken, deviceId, token),
      keyVersion: cipher.keyVersion,
    })
    .where(eq(devices.id, deviceId));
}
