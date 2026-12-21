import { OutboxChannelSchema } from '@nessie/schemas'
import { hasEmailBodyMedia } from '../email-body-media.js'
import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { captureSavedActorAuthority } from '@nessie/runtime'
import {
  OUTBOX_LIMITS,
  OUTBOX_SEND_TOPIC,
  type AuthorizedActionContext,
  type OutboxMessage,
  type OutboxSendJob,
} from '@nessie/schemas'

import { OutboxError, type OutboxScope } from './errors.js'
import { outboxEmailAddressingFor, outboxEmailRecipients } from './email-addressing.js'
import { outboxMessageFor } from './message.js'
import { checkReviewedRecipients } from './followup-transport.js'
import { lockOutboxItem, outboxSendableEndpoints, requireOutboxRevision, requireOutboxStatus } from './rows.js'

/**
 * Sending later (docs/standards/clients-outbox.md → "Scheduling"). A person
 * answers a message with a time: the words they saw are fixed, their original
 * authority is captured once — what the worker re-admits when the time comes,
 * so a person who has lost the team or the channel by then is not sent as —
 * and one job is queued for that moment. A reschedule is a new scheduling act
 * and an older job finds nothing to send.
 */

type Tx = Prisma.TransactionClient

export type OutboxAuthorityCapture = typeof captureSavedActorAuthority

export const enqueueOutboxSend = (
  db: Pick<PrismaClient, '$executeRaw'>, input: OutboxSendJob & { availableAt: Date; attempt: string },
): Promise<boolean> => enqueueQueueJob(db, {
  availableAt: input.availableAt,
  idempotencyKey: `outbox-send:${input.itemId}:${input.scheduleId}:${input.attempt}`,
  payload: { itemId: input.itemId, scheduleId: input.scheduleId } satisfies OutboxSendJob,
  topic: OUTBOX_SEND_TOPIC,
})

export const scheduleOutboxItem = async (
  tx: Tx,
  scope: OutboxScope,
  id: string,
  input: { actor: AuthorizedActionContext; expectedRevision: number; message: OutboxMessage; now: Date; sendAt: Date },
  capture: OutboxAuthorityCapture = captureSavedActorAuthority,
): Promise<{ scheduleId: string; sendAt: Date }> => {
  const row = await lockOutboxItem(tx, scope, id)
  requireOutboxStatus(row, ['to_review', 'scheduled'])
  requireOutboxRevision(row, input.expectedRevision)
  if (input.sendAt.getTime() <= input.now.getTime()) {
    throw new OutboxError('OUTBOX_SCHEDULE_IN_PAST', 'That time has passed')
  }
  if (input.sendAt.getTime() - input.now.getTime() > OUTBOX_LIMITS.scheduleAheadMs) {
    throw new OutboxError('OUTBOX_SCHEDULE_TOO_FAR', 'A message can be scheduled at most 90 days ahead')
  }
  const words = outboxMessageFor(OutboxChannelSchema.parse(row.channel), input.message)
  const addressing = await outboxEmailAddressingFor(tx, scope, row, input.message)
  const recipients = addressing && outboxEmailRecipients(addressing, row.recipientAddress)
  const endpointId = addressing?.emailSenderEndpointId ?? row.endpointId
  await checkReviewedRecipients(tx, row, scope.userId, endpointId, recipients)
  if (!(await outboxSendableEndpoints(tx, scope, [endpointId])).has(endpointId)) {
    throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'You cannot send from this channel')
  }
  const captured = await capture(tx, scope, input.actor)
  if (captured.decision.status !== 'allowed' || !captured.origin) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Your current sign-in could not authorize a later send')
  }
  const scheduleId = randomUUID()
  await tx.outboxItem.update({ where: { id }, data: {
    ...addressing,
    contentAuthorId: scope.userId, contentAuthorKind: 'person', contentSession: null,
    ...(recipients ? { emailTo: recipients.to.join(', '), emailCc: recipients.cc.join(', ') } : {}),
    emailMediaRequired: row.channel === 'email' && hasEmailBodyMedia(words.body),
    emailMediaClaimKey: null,
    trackOpens: input.message.trackOpens ?? row.trackOpens, body: words.body, failedAt: null, failureCode: null,
    revision: { increment: 1 }, scheduleAuthority: captured.origin,
    scheduleId, scheduledByUserId: scope.userId, scheduledFor: input.sendAt, status: 'scheduled',
    subject: words.subject,
  } })
  await enqueueOutboxSend(tx, { attempt: 'scheduled', availableAt: input.sendAt, itemId: id, scheduleId })
  return { scheduleId, sendAt: input.sendAt }
}
