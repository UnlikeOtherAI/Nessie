import type { Prisma, PrismaClient } from '@prisma/client'
import type { MailDeliveryReason } from '@nessie/schemas'

import { ringMailDelivery, type MailDeliveryAction, type MailDeliveryNews } from './mail-delivery-alerts.js'

/**
 * How one attempt at an email ends on its row. Only the attempt that still
 * holds the claim writes it, and what its sender is told is written with it:
 * a settled email is never looked at again, so neither may happen alone.
 */

/** A new attempt starts with nothing said about the last one. */
export const NO_FAILURE = { failureReason: null, failureDetail: null, failedAt: null } as const

/** A message held for Undo exists only until it leaves; every ending but another try erases it. */
export const ERASED_HELD_MESSAGE = { heldCiphertext: null, sendAfter: null } as const

export type MailboxSendClaim = { action: MailDeliveryAction; claimedAt: Date }

export type MailboxSendFailure =
  /** The message certainly did not leave. `retryable`: nobody said no, so another try may succeed. */
  | { left: 'no'; retryable: boolean; reason: MailDeliveryReason | null; detail: string | null }
  /** It may have been delivered, so it is never sent again. */
  | { left: 'unknown' }

export type MailboxSendSettlement = {
  state: 'ready' | 'held' | 'delivery_unknown'
  data?: Prisma.MailboxSendActionUpdateManyMutationInput
  news?: readonly MailDeliveryNews[]
}

/** Decides what a failed attempt leaves behind; a held send, whose sender has gone, decides for itself. */
export type SettleMailboxFailure = (failure: MailboxSendFailure) => MailboxSendSettlement

export const failureOnRow = (
  failure: { reason: MailDeliveryReason | null; detail: string | null }, at: Date,
): Prisma.MailboxSendActionUpdateManyMutationInput =>
  failure.reason ? { failureReason: failure.reason, failureDetail: failure.detail, failedAt: at } : {}

/** While its sender waits for the answer, the answer itself is the news. */
export const settleForWaitingSender: SettleMailboxFailure = (failure) => failure.left === 'unknown'
  ? { state: 'delivery_unknown' } : { state: 'ready', data: failureOnRow(failure, new Date()) }

/** False when the claim was no longer this attempt's: whoever took it has settled the row. */
export const settleMailboxSend = (
  prisma: PrismaClient, { action, claimedAt }: MailboxSendClaim, { state, data, news = [] }: MailboxSendSettlement,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const { count } = await tx.mailboxSendAction.updateMany({
    where: { id: action.id, state: 'dispatching', claimedAt },
    data: { ...(state === 'held' ? {} : ERASED_HELD_MESSAGE), ...data, state, claimedAt: null },
  })
  if (count === 1) await ringMailDelivery(tx, action, news, { source: 'mailbox', attemptAt: claimedAt })
  return count === 1
})
