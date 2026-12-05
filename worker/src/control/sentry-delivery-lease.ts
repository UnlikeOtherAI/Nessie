import { Prisma } from '@prisma/client'

/** A repair can retry an old receipt only while this attempt holds its lease and the receipt has no adopter. */
export const lockSentryDeliveryLease = async (
  tx: Prisma.TransactionClient,
  input: {
    id: string
    triggerId: string
    launchRevision: string
    visibilityRevision: string | null
    leaseUntil?: Date
    dedupeKey?: string
    source: 'webhook' | 'sentry:issue'
  },
): Promise<boolean> => {
  if (!input.leaseUntil) return false
  // Block new foreign-key adoption while checking the DB-owned adoption predicate.
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM agent_trigger_deliveries WHERE id = ${input.id}::uuid
      AND next_retry_at > statement_timestamp() AT TIME ZONE 'UTC'
    FOR UPDATE
  `)
  if (!rows.length) return false
  const where = { id: input.id, triggerId: input.triggerId, source: input.source, dedupeKey: input.dedupeKey,
    launchRevision: input.launchRevision, visibilityRevision: input.visibilityRevision, deliveredAt: null,
    status: 'failed' as const, nextRetryAt: input.leaseUntil }
  if (!await tx.agentTriggerDelivery.findFirst({ where, select: { id: true } })) return false

  const [adoption] = await tx.$queryRaw<{ unclaimed: boolean }[]>`
    SELECT sentry_delivery_is_unclaimed(${input.id}::uuid) AS unclaimed
  `
  if (adoption?.unclaimed) return true
  // Preserve the receipt and original execution. A later poll need not claim it again.
  await tx.agentTriggerDelivery.updateMany({ where, data: { nextRetryAt: null } })
  return false
}
