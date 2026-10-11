import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KELPIE_LIVENESS_MS, KelpieAccountDeviceSchema, KelpieHelloSchema,
  type KelpieAccountDevice, type KelpieHello, type KelpieOwner } from '@nessie/schemas'
import { kelpieNotFound, type KelpieStore } from './kelpie-records.js'

type DeviceRecord = { id: string; installation_id: string; label: string; platform: string;
  capabilities: string[]; lifecycle: 'ready' | 'paused' | 'signed_out'; model_ready: boolean;
  last_seen_at: Date; revoked_at: Date | null; generation: string;
  model_installed: boolean; model_capabilities: string[] }
const deviceView = (row: DeviceRecord, now: Date): KelpieAccountDevice => KelpieAccountDeviceSchema.parse({
  id: row.id, installationId: row.installation_id, label: row.label, platform: row.platform,
  capabilities: row.capabilities, modelReady: row.model_ready,
  modelInstalled: row.model_installed, modelCapabilities: row.model_capabilities, delegatedBrowsing: false,
  status: row.revoked_at ? 'revoked' : row.lifecycle === 'signed_out' ? 'signed_out'
    : now.getTime() - row.last_seen_at.getTime() > KELPIE_LIVENESS_MS ? 'offline' : row.lifecycle,
  lastSeenAt: row.last_seen_at.toISOString(),
})
export const listKelpieDevices = async (
  db: KelpieStore, owner: KelpieOwner, now = new Date(),
): Promise<KelpieAccountDevice[]> => {
  const rows = await db.$queryRaw<DeviceRecord[]>(Prisma.sql`SELECT * FROM kelpie_devices
    WHERE owner_issuer = ${owner.issuer} AND owner_subject = ${owner.subject}
    ORDER BY last_seen_at DESC LIMIT 100`)
  return rows.map(row => deviceView(row, now))
}
export const claimKelpieConnection = async (prisma: PrismaClient, owner: KelpieOwner, input: KelpieHello) => {
  const hello = KelpieHelloSchema.parse(input)
  const generation = randomUUID()
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(
      ${`kelpie-owner:${owner.issuer}:${owner.subject}`}, 0))`)
    const existing = await tx.$queryRaw<DeviceRecord[]>(Prisma.sql`SELECT * FROM kelpie_devices
      WHERE owner_issuer = ${owner.issuer} AND owner_subject = ${owner.subject}
        AND installation_id = ${hello.installationId}::uuid FOR UPDATE`)
    if (existing[0]?.revoked_at) kelpieNotFound()
    if (!existing.length) {
      const count = await tx.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*) FROM kelpie_devices
        WHERE owner_issuer = ${owner.issuer} AND owner_subject = ${owner.subject}`)
      if (Number(count[0]?.count) >= 100) throw new Error('Kelpie account device limit reached.')
    }
    const rows = await tx.$queryRaw<DeviceRecord[]>(Prisma.sql`INSERT INTO kelpie_devices
      (id, owner_issuer, owner_subject, installation_id, label, platform, capabilities, lifecycle, model_ready, generation,
        model_installed, model_capabilities)
      VALUES (${randomUUID()}::uuid, ${owner.issuer}, ${owner.subject}, ${hello.installationId}::uuid,
        ${hello.label}, ${hello.platform}, ${hello.capabilities}::text[], ${hello.lifecycle}, ${hello.modelReady},
        ${generation}::uuid, ${hello.modelInstalled}, ${hello.modelCapabilities}::text[])
      ON CONFLICT (owner_issuer, owner_subject, installation_id) DO UPDATE SET label = EXCLUDED.label,
        platform = EXCLUDED.platform, capabilities = EXCLUDED.capabilities, lifecycle = EXCLUDED.lifecycle,
        model_ready = EXCLUDED.model_ready, generation = EXCLUDED.generation, last_seen_at = now(),
        model_installed = EXCLUDED.model_installed, model_capabilities = EXCLUDED.model_capabilities
      RETURNING *`)
    return { deviceId: rows[0]!.id, generation }
  })
}
export const touchKelpieConnection = async (db: KelpieStore, input: {
  deviceId: string; generation: string; lifecycle: KelpieHello['lifecycle']; modelReady: boolean;
  modelInstalled: boolean; modelCapabilities: string[];
}): Promise<boolean> => Number(await db.$executeRaw(Prisma.sql`UPDATE kelpie_devices SET last_seen_at = now(),
    lifecycle = ${input.lifecycle}, model_ready = ${input.modelReady}, model_installed = ${input.modelInstalled},
    model_capabilities = ${input.modelCapabilities}::text[]
    WHERE id = ${input.deviceId}::uuid AND generation = ${input.generation}::uuid AND revoked_at IS NULL`)) === 1
export const disconnectKelpieConnection = async (
  db: KelpieStore, deviceId: string, generation: string,
): Promise<void> => {
  await db.$executeRaw(Prisma.sql`UPDATE kelpie_devices SET last_seen_at = now() - interval '36 seconds'
    WHERE id = ${deviceId}::uuid AND generation = ${generation}::uuid`)
}
export const revokeKelpieDevice = async (db: KelpieStore, owner: KelpieOwner, deviceId: string): Promise<void> => {
  const changed = await db.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`WITH device AS (UPDATE kelpie_devices
    SET revoked_at = now(), generation = ${randomUUID()}::uuid
    WHERE id = ${deviceId}::uuid AND owner_issuer = ${owner.issuer} AND owner_subject = ${owner.subject}
    RETURNING id), cancelled AS (UPDATE kelpie_jobs j SET cancel_requested_at = COALESCE(cancel_requested_at, now())
      FROM device d WHERE j.device_id = d.id AND j.state IN ('queued', 'accepted', 'progress') RETURNING j.id)
    SELECT count(*) FROM device`)
  if (!Number(changed[0]?.count)) kelpieNotFound()
}
/** Explicit owner action only. Fences the old socket; a new verified hello must
 * restore presence before this installation can accept any work. */
export const allowKelpieDevice = async (db: KelpieStore, owner: KelpieOwner, deviceId: string): Promise<void> => {
  const changed = await db.$executeRaw(Prisma.sql`UPDATE kelpie_devices
    SET revoked_at = NULL, generation = ${randomUUID()}::uuid, lifecycle = 'ready', model_ready = false,
      last_seen_at = now() - interval '36 seconds'
    WHERE id = ${deviceId}::uuid AND owner_issuer = ${owner.issuer} AND owner_subject = ${owner.subject}
      AND revoked_at IS NOT NULL`)
  if (!Number(changed)) kelpieNotFound()
}
