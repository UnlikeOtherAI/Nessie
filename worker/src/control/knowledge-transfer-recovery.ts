import { Prisma, type PrismaClient } from '@prisma/client'
import { KNOWLEDGE_TRANSFER_TOPIC, LEGACY_KNOWLEDGE_TRANSFER_TOPIC } from '@nessie/schemas'

/** Release old split writes and terminal job stamps, without reconstructing a transfer
 * from incomplete metadata. Each execution still proves ownership of its roots. */
export const releaseAbandonedTransferStamps = (
  prisma: PrismaClient,
): Promise<number> => prisma.$transaction(async tx => {
  const unavailable = Prisma.sql`NOT EXISTS (SELECT 1 FROM queue_jobs j WHERE j.topic IN (
    ${KNOWLEDGE_TRANSFER_TOPIC}, ${LEGACY_KNOWLEDGE_TRANSFER_TOPIC})
    AND j.idempotency_key = 'kb-transfer:' || (p.metadata->'transfer'->>'transferId')
    AND j.status NOT IN ('dead', 'done'))`
  const roots = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT p.id FROM knowledge_pages p WHERE p.metadata->'transfer'->>'transferId' IS NOT NULL
      AND p.metadata->'transfer'->>'startedAt' < to_char(now() AT TIME ZONE 'UTC' - interval '1 hour',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      AND ${unavailable} ORDER BY p.id LIMIT 100 FOR UPDATE OF p SKIP LOCKED`)
  if (!roots.length) return 0
  // A later statement sees receipts committed after the initial scan.
  // A delivery arriving after release cannot pass the worker's root checks.
  return tx.$executeRaw(Prisma.sql`UPDATE knowledge_pages p SET metadata = metadata - 'transfer'
    WHERE p.id IN (${Prisma.join(roots.map(row => Prisma.sql`${row.id}::uuid`))}) AND ${unavailable}`)
})
