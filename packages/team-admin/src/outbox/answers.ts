import { OutboxChannelSchema } from '@nessie/schemas'
import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { OutboxItemSendBack, OutboxItemUpdate } from '@nessie/schemas'

import { OutboxError, type OutboxScope } from './errors.js'
import { outboxEmailAddressingFor } from './email-addressing.js'
import { outboxMessageFor } from './message.js'
import {
  lockOutboxItem, outboxAnswerableWhere, requireOutboxRevision, requireOutboxStatus, type OutboxItemRow,
} from './rows.js'

/**
 * A person's answers that send nothing (docs/standards/clients-outbox.md Ã¢â€ â€™
 * "The lists"): change the words, skip, take back, unschedule, or send back
 * to the agent with a note. Each is made against the revision the person
 * saw, with the item held, and moves it by exactly one step.
 */

type Tx = Prisma.TransactionClient

const requireStatus = requireOutboxStatus

const channelOf = (row: OutboxItemRow) => OutboxChannelSchema.parse(row.channel)

/** The words a person changed while it waits for review; nothing else moves. */
export const updateOutboxItemMessage = async (
  tx: Tx, scope: OutboxScope, id: string, input: OutboxItemUpdate,
): Promise<void> => {
  const row = await lockOutboxItem(tx, scope, id)
  const mutationKey = input.idempotencyKey ?? String(input.expectedRevision)
  const message = input.message
  const digest = createHash('sha256').update(JSON.stringify([input.expectedRevision, input.editSession,
    message.subject, message.body, message.to, message.cc, message.senderEndpointId, message.trackOpens])).digest('hex')
  const receiptKey = { itemId: id, actorId: scope.userId, mutationKey }
  const receipt = await tx.outboxEditReceipt.findUnique({ where: { itemId_actorId_mutationKey: receiptKey } })
  if (receipt) {
    if (receipt.digest === digest) return
    throw new OutboxError('OUTBOX_REVISION_CONFLICT', 'This edit key was used for another change',
      { revision: row.revision })
  }
  requireStatus(row, ['to_review'])
  requireOutboxRevision(row, input.expectedRevision)
  const words = outboxMessageFor(channelOf(row), input.message)
  const addressing = await outboxEmailAddressingFor(tx, scope, row, input.message)
  const updated = await tx.outboxItem.update({ where: { id }, data: { ...addressing,
    contentSession: input.editSession ?? null, contentAuthorId: scope.userId, contentAuthorKind: 'person',
    trackOpens: input.message.trackOpens ?? row.trackOpens, body: words.body, revision: { increment: 1 },
    subject: words.subject }, select: { contentVersion: true } })
  await tx.outboxItemSeen.upsert({
    where: { itemId_userId: { itemId: id, userId: scope.userId } },
    create: { itemId: id, userId: scope.userId, seenContentVersion: updated.contentVersion, seenAt: new Date() },
    update: { seenContentVersion: updated.contentVersion, seenAt: new Date() },
  })
  await tx.outboxEditReceipt.create({ data: { ...receiptKey, digest } })
}

export const skipOutboxItem = async (tx: Tx, scope: OutboxScope, id: string, expectedRevision: number) => {
  const row = await lockOutboxItem(tx, scope, id)
  requireStatus(row, ['to_review'])
  requireOutboxRevision(row, expectedRevision)
  await tx.outboxItem.update({ where: { id }, data: { failedAt: null, failureCode: null, revision: { increment: 1 },
    skippedAt: new Date(), skippedByUserId: scope.userId, status: 'skipped' } })
}

/** A skipped message, or one waiting on the agent, back in To review as it stands. */
export const restoreOutboxItem = async (tx: Tx, scope: OutboxScope, id: string, expectedRevision: number) => {
  const row = await lockOutboxItem(tx, scope, id)
  requireStatus(row, ['skipped', 'with_agent'])
  requireOutboxRevision(row, expectedRevision)
  await tx.outboxItem.update({ where: { id }, data: { revision: { increment: 1 }, skippedAt: null,
    skippedByUserId: null, status: 'to_review' } })
}

/** Clears a schedule: its time, its person and the authority captured for it. */
export const OUTBOX_UNSCHEDULED = { scheduleAuthority: Prisma.DbNull, scheduleId: null, scheduledByUserId: null,
  scheduledFor: null } as const

/** A scheduled message back in To review; the job already queued for it finds nothing to send. */
export const unscheduleOutboxItem = async (tx: Tx, scope: OutboxScope, id: string, expectedRevision: number) => {
  const row = await lockOutboxItem(tx, scope, id)
  requireStatus(row, ['scheduled'])
  requireOutboxRevision(row, expectedRevision)
  await tx.outboxItem.update({ where: { id }, data: { ...OUTBOX_UNSCHEDULED, revision: { increment: 1 },
    status: 'to_review' } })
}

/**
 * Back to the agent with a note: this message, and with `everyWaiting` the
 * request's other messages waiting for review that the person may read, so
 * one note is never typed four hundred times. Returns what was sent back.
 */
export const sendBackOutboxItems = async (
  tx: Tx, scope: OutboxScope, id: string, input: OutboxItemSendBack,
): Promise<{ request: OutboxItemRow['request']; itemIds: string[] }> => {
  const row = await lockOutboxItem(tx, scope, id)
  requireStatus(row, ['to_review'])
  requireOutboxRevision(row, input.expectedRevision)
  if (!row.requestId) throw new OutboxError('OUTBOX_NOT_ANSWERABLE', 'This follow-up has no preparing agent')
  const others = input.everyWaiting ? await tx.outboxItem.findMany({
    where: { AND: [outboxAnswerableWhere(scope), { requestId: row.requestId, status: 'to_review', id: { not: id } }] },
    select: { id: true },
  }) : []
  const itemIds = [id, ...others.map((other) => other.id)]
  await tx.outboxItem.updateMany({ where: { id: { in: itemIds }, status: 'to_review' }, data: {
    failedAt: null, failureCode: null, revision: { increment: 1 }, rewrittenAt: null, sentBackAt: new Date(),
    sentBackByUserId: scope.userId, sentBackNote: input.note, status: 'with_agent',
  } })
  return { itemIds, request: row.request }
}
