import { Prisma, type PrismaClient } from '@prisma/client'
import { claimMessageEmbeddingInTransaction } from '@nessie/db'

type PendingMessage = { content: string; id: string; organizationId: string }

// The shared claim runs in the same pinned transaction as its enqueue. A send
// retains its human source; the fixed sweep retains only its exact mechanical
// projection target and cannot supply a replacement identity or team.
const claimMessageEmbedding = async (
  prisma: PrismaClient,
  input: PendingMessage & { embeddingModel: string },
): Promise<boolean> =>
  prisma.$transaction((tx) => claimMessageEmbeddingInTransaction(tx, input))

/**
 * One admitted-team pass; production supplies the exact leased message ID.
 * A durable pending row is the claim: after one
 * replica schedules the matching hash/model job, later passes skip it while the
 * queue owns bounded retries. Changed sources form a new claim and job key.
 */
export const sweepMessageEmbeddings = async (
  prisma: PrismaClient,
  input: { embeddingModel: string; limit?: number; messageId?: string },
): Promise<number> => {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500)
  const rows = await prisma.$queryRaw<PendingMessage[]>(Prisma.sql`
    SELECT m.id, m.content, c.organization_id AS "organizationId"
    FROM messages m
    JOIN threads t ON t.id = m.thread_id
    JOIN channels c ON c.id = t.channel_id
    LEFT JOIN message_embeddings me ON me.message_id = m.id
    WHERE m.deleted_at IS NULL
      ${input.messageId ? Prisma.sql`AND m.id = ${input.messageId}::uuid` : Prisma.empty}
      AND m.role IN ('user', 'assistant')
      AND (
        me.id IS NULL
        OR me.content_hash IS DISTINCT FROM encode(digest(m.content, 'sha256'), 'hex')
        OR me.embedding_model IS DISTINCT FROM ${input.embeddingModel}
      )
    ORDER BY m.created_at, m.id
    LIMIT ${limit}
  `)
  let queued = 0
  for (const row of rows) {
    if (await claimMessageEmbedding(prisma, { ...row, embeddingModel: input.embeddingModel })) {
      queued += 1
    }
  }
  return queued
}

/** Removes projections whose canonical source was tombstoned or removed. */
export const reapDeletedMessageEmbeddings = async (
  prisma: PrismaClient,
  limit = 100,
  embeddingId?: string,
): Promise<number> => {
  const boundedLimit = Math.min(Math.max(limit, 1), 500)
  return prisma.$executeRaw(Prisma.sql`
    WITH stale AS (
      SELECT me.id
      FROM message_embeddings me
      LEFT JOIN messages m ON m.id = me.message_id
      WHERE (m.id IS NULL OR m.deleted_at IS NOT NULL)
        ${embeddingId ? Prisma.sql`AND me.id = ${embeddingId}::uuid` : Prisma.empty}
      ORDER BY me.updated_at, me.id
      LIMIT ${boundedLimit}
    )
    DELETE FROM message_embeddings me
    USING stale
    WHERE me.id = stale.id
  `)
}

export { claimMessageEmbedding }
