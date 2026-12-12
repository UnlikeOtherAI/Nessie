import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTACHMENT_SYNC_TOPIC,
  CommsStoredAttachmentsSchema,
  type CommsStoredAttachment,
} from '@nessie/schemas'

/**
 * Queue the job that settles a Clients message's files
 * (`COMMS_ATTACHMENT_SYNC_TOPIC`, run by the worker), inside the transaction
 * that stored or changed the message, so the two commit together. `arrival`
 * runs once per message; `retry` is a person asking again; `unsent` frees
 * what the customer took back.
 */
export const queueCommsAttachmentSync = async (
  tx: Prisma.TransactionClient,
  input: {
    messageId: string
    reason: 'arrival' | 'retry' | 'unsent'
    sources?: ReadonlyArray<string | null> | undefined
    /** An echo of a send from outside Nessie waits for a racing Nessie send to settle first. */
    delayMs?: number
  },
): Promise<void> => {
  await enqueueQueueJob(tx, {
    topic: COMMS_ATTACHMENT_SYNC_TOPIC,
    payload: {
      messageId: input.messageId,
      ...(input.sources && input.sources.some((source) => source !== null) ? { sources: [...input.sources] } : {}),
    },
    idempotencyKey: input.reason === 'retry'
      ? `comms-attachments:${input.messageId}:retry:${randomUUID()}`
      : `comms-attachments:${input.messageId}:${input.reason}`,
    maxAttempts: 4,
    ...(input.delayMs ? { delayMs: input.delayMs } : {}),
  })
}

/** Whether a stored summary still waits for a file. */
export const hasPendingCommsAttachment = (entries: readonly CommsStoredAttachment[]): boolean =>
  entries.some((entry) => entry.fetch === 'pending')

/**
 * Ask again for a message's files whose download was given up on: each
 * `failed` entry is pending again and one sync job is queued, under the
 * message's row lock so a running job's outcome and this never cross.
 * Answers how many entries were retried; none is a no-op.
 */
export const retryCommsMessageAttachments = (
  prisma: PrismaClient,
  messageId: string,
): Promise<number> => prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM comms_messages WHERE id = ${messageId}::uuid FOR UPDATE`
  const message = await tx.commsMessage.findUnique({
    where: { id: messageId }, select: { attachmentSummary: true, providerDeletedAt: true },
  })
  if (!message || message.providerDeletedAt) return 0
  const parsed = CommsStoredAttachmentsSchema.safeParse(message.attachmentSummary ?? [])
  if (!parsed.success) return 0
  const failed = parsed.data.filter((entry) => entry.fetch === 'failed').length
  if (failed === 0) return 0
  await tx.commsMessage.update({
    where: { id: messageId },
    data: { attachmentSummary: parsed.data.map((entry) =>
      entry.fetch === 'failed' ? { ...entry, fetch: 'pending' as const } : entry) },
  })
  await queueCommsAttachmentSync(tx, { messageId, reason: 'retry' })
  return failed
})
