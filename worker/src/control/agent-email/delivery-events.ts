import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { bounceIsPermanent, type SesDeliveryEvent } from '@nessie/agent-mail'

/**
 * Bounce / complaint / delivery events from the SES configuration set.
 *
 * This consumer is P1, not P2: without it the suppression list stays empty and
 * the send path's refusal floor is inert — the deployment would keep mailing
 * addresses that already hard-bounced and burn its own sending reputation.
 *
 * Suppression is deployment-wide because reputation is per SES account. Only a
 * *permanent* bounce suppresses: a transient one is a full mailbox or a
 * greylist, and retiring that correspondent would be wrong tomorrow.
 */

export const applySesDeliveryEvent = async (
  prisma: PrismaClient,
  event: SesDeliveryEvent,
): Promise<{ updated: number; suppressed: number }> => {
  const deliveryState =
    event.kind === 'bounce' ? 'bounced' : event.kind === 'complaint' ? 'complained' : 'sent'

  // Match on the SES message id we recorded at dispatch. A message we never
  // sent (another product on the same account) simply matches nothing.
  const updated = await prisma.emailMessage.updateMany({
    data: { deliveryState },
    where: { direction: 'outbound', sesMessageId: event.sesMessageId },
  })

  let suppressed = 0
  const shouldSuppress = event.kind === 'complaint' || bounceIsPermanent(event)
  if (shouldSuppress) {
    for (const address of event.recipients) {
      try {
        await prisma.operationReceipt.create({
          data: {
            id: randomUUID(),
            scopeKind: OPERATION_RECEIPT_SCOPE.EMAIL_SUPPRESSION,
            scopeId: 'global',
            operationKey: address.toLowerCase(),
            inputHash: event.bounceSubType ?? event.complaintType ?? null,
            expiresAt: new Date(event.occurredAt),
            status: event.kind === 'complaint' ? 'complaint' : 'permanent_bounce',
          },
        })
        suppressed += 1
      } catch (error) {
        // Already suppressed — the earliest reason is the one worth keeping.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError
          && error.code === 'P2002'
        ) {
          continue
        }
        throw error
      }
    }
  }

  return { suppressed, updated: updated.count }
}

/**
 * Retention: raw MIME in the inbound staging bucket is transport, not storage.
 * Objects are deleted once the message has been imported and the retention
 * window has passed; the parsed message and its FileService-stored attachments
 * are what persist.
 */
export const sweepInboundRetention = async (
  deps: {
    prisma: PrismaClient
    transport: { deleteInboundObject(key: string): Promise<void> }
    retentionDays: number
  },
  limit = 200,
): Promise<number> => {
  if (deps.retentionDays <= 0) return 0
  const cutoff = new Date(Date.now() - deps.retentionDays * 24 * 60 * 60 * 1000)
  const stale = await deps.prisma.emailMessage.findMany({
    orderBy: { createdAt: 'asc' },
    select: { id: true, s3ObjectKey: true },
    take: limit,
    where: { createdAt: { lt: cutoff }, direction: 'inbound', s3ObjectKey: { not: null } },
  })

  let deleted = 0
  for (const message of stale) {
    if (!message.s3ObjectKey) continue
    const younger = await deps.prisma.emailMessage.count({ where: {
      s3ObjectKey: message.s3ObjectKey, createdAt: { gte: cutoff },
    } })
    if (younger) continue
    try {
      await deps.transport.deleteInboundObject(message.s3ObjectKey)
    } catch (error) {
      // A missing object is the expected steady state after a retry; anything
      // else is logged and retried on the next sweep.
      console.error('[agent-email.retention] object delete failed', {
        error,
        key: message.s3ObjectKey,
      })
      continue
    }
    // Clearing the key is what marks the object reclaimed, so the sweep is
    // idempotent and never re-walks the same rows forever.
    await deps.prisma.emailMessage.updateMany({
      data: { s3ObjectKey: null },
      where: { s3ObjectKey: message.s3ObjectKey, createdAt: { lt: cutoff } },
    })
    deleted += 1
  }
  return deleted
}

/**
 * A send that never came back.
 *
 * `sending` is a claim, held only for the moment between the conditional
 * update and SES answering. A worker killed inside that window leaves the row
 * claimed forever: the mailbox shows a message stuck mid-flight, and nothing
 * tells a person whether it went. The catch path can only resolve outcomes it
 * lived to see, so a sweep resolves the rest.
 *
 * It resolves to `delivery_unknown`, never back to `queued`: re-queuing would
 * re-dispatch a message SES may already have delivered, which is the duplicate
 * this whole state machine exists to prevent. Somebody reads the state and
 * decides.
 */
export const SEND_CLAIM_TIMEOUT_MS = 10 * 60 * 1000

export const sweepStuckSends = async (
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<number> => {
  const cutoff = new Date(now.getTime() - SEND_CLAIM_TIMEOUT_MS)
  const stuck = await prisma.emailMessage.updateMany({
    data: { deliveryState: 'delivery_unknown' },
    where: {
      deliveryState: 'sending',
      direction: 'outbound',
      // `occurredAt` is set when the row is queued, so this is "claimed long
      // enough ago that no live dispatch can still be holding it".
      occurredAt: { lt: cutoff },
    },
  })
  return stuck.count
}
