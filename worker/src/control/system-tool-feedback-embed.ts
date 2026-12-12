import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { attributionFromActorContext, systemToolFeedbackContent, type ModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC,
  AuthorizedActionContextSchema, SystemToolFeedbackEmbedPayloadSchema, redactDetectedSecrets } from '@nessie/schemas'
import type { z } from 'zod'

type Payload = z.infer<typeof SystemToolFeedbackEmbedPayloadSchema>
type Source = {
  id: string; title: string; expected: string; discovered: string; effort: string; tools: string[];
  suggestedFix: string | null; contentHash: string; agentId: string; runId: string | null;
  teamId: string | null; embeddingAttempts: number; embeddingStatus: string; embeddingModel: string | null;
  embeddingOrigin: unknown;
}

/** A persisted retry is committed with its visible failure state, surviving replica restarts. */
export const executeSystemToolFeedbackEmbed = async (
  deps: { prisma: PrismaClient; modelClient: Pick<ModelClient, 'embedMany' | 'embeddingModel'> },
  payload: Payload,
): Promise<void> => {
  if (payload.embeddingModel && payload.embeddingModel !== deps.modelClient.embeddingModel) return
  const rows = await deps.prisma.$queryRaw<Source[]>(Prisma.sql`
    SELECT id, title, expected, discovered, effort, tools, suggested_fix AS "suggestedFix",
      content_hash AS "contentHash", agent_id AS "agentId", run_id AS "runId", team_id AS "teamId",
      embedding_attempts AS "embeddingAttempts", embedding_status AS "embeddingStatus",
      embedding_model AS "embeddingModel", embedding_origin AS "embeddingOrigin"
    FROM system_tool_feedback WHERE id = ${payload.reportId}::uuid
  `)
  const row = rows[0]
  if (!row || (row.embeddingStatus === 'indexed' && row.embeddingModel === deps.modelClient.embeddingModel)) return
  if (row.embeddingModel && row.embeddingModel !== deps.modelClient.embeddingModel) return
  const content = redactDetectedSecrets(systemToolFeedbackContent({
    ...row, suggestedFix: row.suggestedFix ?? undefined,
  }))
  if (createHash('sha256').update(content).digest('hex') !== row.contentHash) {
    throw new Error('Feedback source hash changed unexpectedly.')
  }
  const claimed = await deps.prisma.$executeRaw(Prisma.sql`
    UPDATE system_tool_feedback SET embedding_model = ${deps.modelClient.embeddingModel},
      embedding_status = 'pending', embedding_attempts = embedding_attempts + 1,
      next_embedding_at = now() + interval '5 minutes'
    WHERE id = ${row.id}::uuid AND content_hash = ${row.contentHash}
      AND embedding_attempts = ${row.embeddingAttempts}
      AND (embedding_model IS NULL OR embedding_model = ${deps.modelClient.embeddingModel})
      AND next_embedding_at <= now()
  `)
  if (!claimed) return
  const attempt = row.embeddingAttempts + 1
  let vector: number[] | undefined
  try {
    [vector] = await deps.modelClient.embedMany([content], {
      usage: { ...attributionFromActorContext(AuthorizedActionContextSchema.parse(row.embeddingOrigin), {
        agentId: row.agentId, runId: row.runId, systemComponent: 'system-tool-feedback',
      }), teamId: row.teamId, requestId: `system-tool-feedback:${row.id}` },
    })
    if (!vector || vector.length !== EMBEDDING_DIMENSIONS || !vector.every(Number.isFinite)) {
      throw new Error('Feedback embedding returned an invalid vector.')
    }
  } catch {
    await deps.prisma.$transaction(async (tx) => {
      // Do not store provider exception text: it can include credentials or request bodies.
      const changed = await tx.$executeRaw(Prisma.sql`
        UPDATE system_tool_feedback SET embedding_status = 'failed', embedding_error = 'embedding_unavailable',
          next_embedding_at = now() + interval '15 minutes'
        WHERE id = ${row.id}::uuid AND content_hash = ${row.contentHash}
          AND embedding_attempts = ${attempt} AND embedding_model = ${deps.modelClient.embeddingModel}
      `)
      if (changed) await enqueueQueueJob(tx, {
        topic: SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC,
        idempotencyKey: `system-tool-feedback:${row.id}:retry:${attempt}`,
        delayMs: 15 * 60 * 1000, maxAttempts: 10,
        payload: { ...payload, embeddingModel: deps.modelClient.embeddingModel },
      })
    })
    return
  }
  await deps.prisma.$executeRaw(Prisma.sql`
    UPDATE system_tool_feedback SET embedding = ${`[${vector.join(',')}]`}::vector,
      embedding_model = ${deps.modelClient.embeddingModel}, embedding_status = 'indexed',
      embedding_error = NULL
    WHERE id = ${row.id}::uuid AND content_hash = ${row.contentHash}
      AND embedding_attempts = ${attempt} AND embedding_model = ${deps.modelClient.embeddingModel}
  `)
}

/** Recovers dead jobs and reindexes changed models under the caller's sweep lock. */
export const sweepSystemToolFeedbackEmbeddings = async (
  prisma: PrismaClient, embeddingModel: string,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; attempt: number }[]>(Prisma.sql`
      SELECT id, embedding_attempts AS attempt FROM system_tool_feedback
      WHERE ((embedding_status = 'indexed' AND embedding_model IS DISTINCT FROM ${embeddingModel})
        OR (embedding_status <> 'indexed' AND next_embedding_at < now() - interval '20 minutes'))
      ORDER BY next_embedding_at, id LIMIT 50 FOR UPDATE SKIP LOCKED
    `)
    for (const row of rows) {
      await recoverSystemToolFeedbackEmbedding(tx, row, embeddingModel)
    }
  })
}

/** One exact recovery claim shared by the global sweep and scoped verification. */
export const recoverSystemToolFeedbackEmbedding = async (
  tx: Prisma.TransactionClient, row: { id: string; attempt: number }, embeddingModel: string,
): Promise<void> => {
  const claimed = await tx.$executeRaw(Prisma.sql`
    UPDATE system_tool_feedback SET embedding_model = ${embeddingModel}, embedding_status = 'pending',
      embedding = NULL, next_embedding_at = now(), embedding_attempts = embedding_attempts + 1
    WHERE id = ${row.id}::uuid AND embedding_attempts = ${row.attempt}
  `)
  if (!claimed) return
  await enqueueQueueJob(tx, {
    topic: SYSTEM_TOOL_FEEDBACK_EMBED_TOPIC,
    idempotencyKey: `system-tool-feedback:${row.id}:recover:${row.attempt + 1}:${embeddingModel}`,
    maxAttempts: 10, payload: { reportId: row.id, embeddingModel },
  })
}
