import { schema, type Transaction } from '@lifebook/db';
import type { DeviceResponse } from '@lifebook/shared';
import { desc, isNull } from 'drizzle-orm';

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
