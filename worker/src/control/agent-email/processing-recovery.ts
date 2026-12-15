import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'

export const emailAuthorizationHash = (origin: Prisma.JsonValue | null): string =>
  createHash('sha256').update(JSON.stringify(origin)).digest('hex')

/** Backfill/model changes and renewed mailbox consent are bounded and never visit Spam. */
export const recoverEmailProcessing = async (prisma: PrismaClient, embeddingModel: string): Promise<void> => {
  const ids = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT m.id FROM email_messages m JOIN agent_mailboxes b ON b.id = m.mailbox_id
      JOIN agents a ON a.id = b.agent_id
      LEFT JOIN email_message_processing p ON p.message_id = m.id
    WHERE m.direction = 'inbound' AND m.folder = 'inbox' AND m.deleted_at IS NULL
      AND (p.message_id IS NULL
        OR (p.index_state = 'failed' OR p.admission_state = 'failed')
          AND (p.authorization_origin IS DISTINCT FROM b.inference_origin OR p.next_attempt_at <= now())
        OR p.index_state = 'indexed' AND p.embedding_model IS DISTINCT FROM ${embeddingModel}
        OR p.admission_state = 'unavailable' AND a.execution_mode IN ('inference', 'external_mcp'))
    ORDER BY m.created_at, m.id LIMIT 20
  `)
  const candidates = await prisma.emailMessage.findMany({ where: { id: { in: ids.map((row) => row.id) } },
    include: { processing: true, mailbox: true } })
  for (const source of candidates) {
    await prisma.$transaction(async (tx) => {
      const live = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT id FROM email_messages WHERE id = ${source.id}::uuid AND deleted_at IS NULL
          AND folder = 'inbox' AND processing_version = ${source.processingVersion} FOR UPDATE
      `)
      if (!live.length) return
      const state = await tx.emailMessageProcessing.findUnique({ where: { messageId: source.id } })
      if (!state) {
        await tx.emailMessageProcessing.create({ data: {
          messageId: source.id, version: source.processingVersion, screenState: 'safe', admissionState: 'skipped',
          admissionDecision: { wake: false, reason: 'history_backfill_is_not_reply_authority' },
        } })
        return
      }
      if (state.leaseUntil && state.leaseUntil.getTime() > Date.now()) return
      const hash = emailAuthorizationHash(source.mailbox.inferenceOrigin)
      const renewed = state.authorizationHash !== hash
      const modelChanged = state.indexState === 'indexed' && state.embeddingModel !== embeddingModel
      const providerRecovery = state.nextAttemptAt.getTime() <= Date.now()
      const bridgeReady = state.admissionState === 'unavailable'
      if (!renewed && !modelChanged && !providerRecovery && !bridgeReady) return
      await tx.emailMessageProcessing.update({ where: { messageId: source.id }, data: {
        ...(modelChanged || (renewed || providerRecovery) && state.indexState === 'failed'
          ? { indexState: 'pending', indexAttempts: 0, ...(modelChanged ? { indexCursor: 0 } : {}) } : {}),
        ...(bridgeReady || (renewed || providerRecovery) && state.admissionState === 'failed'
          ? { admissionState: 'pending', admissionAttempts: 0 } : {}),
        authorizationHash: hash, authorizationOrigin: source.mailbox.inferenceOrigin ?? Prisma.DbNull,
        nextAttemptAt: new Date(), leaseUntil: null, leaseToken: null,
      } })
    })
  }
  // A screen that ran out of attempts retries on its own after the long backoff;
  // the message stays unread in screening meanwhile, never passed by default.
  await prisma.emailMessageProcessing.updateMany({ where: {
    screenState: 'pending', screenAttempts: { gte: 5 },
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
  }, data: { screenState: 'failed', lastError: 'screen_attempt_limit' } })
  await prisma.emailMessageProcessing.updateMany({ where: {
    screenState: 'failed', nextAttemptAt: { lte: new Date() },
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
  }, data: { screenState: 'pending', screenAttempts: 0 } })
  await prisma.emailMessageProcessing.updateMany({ where: {
    indexState: 'pending', indexAttempts: { gte: 5 },
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
  }, data: { indexState: 'failed', lastError: 'index_attempt_limit' } })
  await prisma.emailMessageProcessing.updateMany({ where: {
    admissionState: 'pending', admissionAttempts: { gte: 5 },
    OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
  }, data: { admissionState: 'failed', lastError: 'admission_attempt_limit' } })
}
