import type { GmailDraftAction, Prisma, PrismaClient } from '@prisma/client'
import type { MailDeliveryReason } from '@nessie/schemas'

import { GmailDraftError } from './gmail-draft-errors.js'
import { ringMailDelivery, withdrawUnknownDelivery } from './mail-delivery-alerts.js'
import { MicrosoftDraftError } from './microsoft-draft-record.js'

/**
 * How a Gmail or Outlook send ends when it does not leave. It goes back to
 * being a draft, so the row says why; and a send that was held has no sender
 * waiting for the answer any more, so it is tried again for a while and then
 * told in their bell (docs/standards/connected-mailboxes/delivery.md). Only the
 * attempt that holds the claim writes either, and both together.
 */

export type DraftSource = 'gmail' | 'microsoft'

type DraftActions = Prisma.TransactionClient['gmailDraftAction']

/** One table per provider with the same columns, so one shape serves both. */
const draftActions = (db: PrismaClient | Prisma.TransactionClient, source: DraftSource): DraftActions =>
  source === 'gmail' ? db.gmailDraftAction : db.microsoftDraftAction as unknown as DraftActions

/** A new send starts with nothing said about the last one. */
export const NEW_DRAFT_SEND = { undoneAt: null, failureReason: null, failedAt: null } as const

export type DraftSendClaim = {
  source: DraftSource
  row: Pick<GmailDraftAction, 'id' | 'organizationId' | 'ownerUserId' | 'connectionId' | 'clientRequestId' | 'failedAt'>
  claimedAt: Date
  /** Someone is waiting for this very answer, so it is neither tried again nor repeated in their bell. */
  senderWaits: boolean
}

/** A provider that cannot be reached is asked again this long before the send is given up. */
const RETRY_WINDOW_MS = 2 * 60 * 1000
const RETRY_DELAY_MS = 30_000

/** Every one of these was decided before the provider was asked to send anything. */
const whyUnsent = (error: unknown): { reason: MailDeliveryReason; retryable: boolean } => {
  const final = (reason: MailDeliveryReason) => ({ reason, retryable: false })
  if (error instanceof GmailDraftError || error instanceof MicrosoftDraftError) {
    if (error.code === 'NEEDS_REAUTHORIZATION') return final('sign_in')
    if (error.code === 'DRAFT_CHANGED' || error.code === 'DRAFT_NOT_SENDABLE' || error.code === 'DRAFT_NOT_FOUND') {
      return final('draft_changed')
    }
    if (error.code !== 'PROVIDER_FAILED') return final('access_ended')
  }
  const cause = error instanceof GmailDraftError ? error.cause ?? {} : error
  const { status, retryable, needsReauthorization } = cause as {
    status?: number; retryable?: boolean; needsReauthorization?: boolean
  }
  if (needsReauthorization === true || status === 401) return final('sign_in')
  // Deleted in the mail app itself.
  if (status === 404) return final('draft_changed')
  if (status === 403 && retryable !== true) return final('access_ended')
  return { reason: 'server_unreachable', retryable: true }
}

/** False when the claim was no longer this attempt's: whoever took it has settled the row. */
const settle = (
  prisma: PrismaClient, { source, row, claimedAt, senderWaits }: DraftSendClaim,
  data: Prisma.GmailDraftActionUpdateManyMutationInput, news: Parameters<typeof ringMailDelivery>[2],
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const { count } = await draftActions(tx, source).updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt }, data: { ...data, claimedAt: null },
  })
  if (count === 1 && !senderWaits) await ringMailDelivery(tx, row, news, { source, attemptAt: claimedAt })
  return count === 1
})

/**
 * The provider said yes. A slow one may say so after the sweep has called this
 * attempt unknown; nothing is sent again after that, so the answer replaces it.
 */
export const settleSentDraft = (
  prisma: PrismaClient, { source, row, claimedAt }: DraftSendClaim, sentMessageId: string,
): Promise<boolean> => prisma.$transaction(async (tx) => {
  const data = { state: 'sent', sentAt: claimedAt, sentMessageId, sendAfter: null, claimedAt: null,
    ...NEW_DRAFT_SEND } as const
  const own = await draftActions(tx, source).updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt }, data,
  })
  if (own.count === 1) return true
  const late = await draftActions(tx, source).updateMany({ where: { id: row.id, state: 'delivery_unknown' }, data })
  if (late.count === 1) await withdrawUnknownDelivery(tx, row, claimedAt)
  return late.count === 1
})

export const settleUnsentDraft = (
  prisma: PrismaClient, claim: DraftSendClaim, error: unknown, recipient: string | null = null,
): Promise<boolean> => {
  const { reason, retryable } = whyUnsent(error)
  const { claimedAt, row, senderWaits } = claim
  const since = row.failedAt ?? claimedAt
  if (retryable && !senderWaits && claimedAt.getTime() - since.getTime() < RETRY_WINDOW_MS) {
    return settle(prisma, claim, {
      state: 'sending', sendAfter: new Date(claimedAt.getTime() + RETRY_DELAY_MS), failedAt: since,
    }, [])
  }
  return settle(prisma, claim, {
    state: 'draft', sendAfter: null, heldHumanSendFingerprint: null, failureReason: reason, failedAt: claimedAt,
  }, [{ outcome: 'not_sent', recipient, reason }])
}

/** The provider was asked and its answer is lost: never sent again, and never said to have failed. */
export const settleUnknownDraft = (
  prisma: PrismaClient, claim: DraftSendClaim, recipient: string | null = null,
): Promise<boolean> => settle(prisma, claim, { state: 'delivery_unknown', sendAfter: null },
  [{ outcome: 'unknown', recipient, reason: null }])

/**
 * Make abandoned create and send attempts visible without guessing what the
 * provider did with them: a terminal state, never another try. An abandoned
 * send tells its sender; a draft that may not exist was never sent by anyone.
 */
export const resolveStaleDraftSends = async (
  prisma: PrismaClient, source: DraftSource, staleAt: Date,
): Promise<Array<{ id: string; organizationId: string }>> => {
  const candidates = await draftActions(prisma, source).findMany({
    where: { state: { in: ['creating', 'dispatching'] }, claimedAt: { lt: staleAt } },
    orderBy: { claimedAt: 'asc' },
    select: { id: true, organizationId: true, ownerUserId: true, connectionId: true, clientRequestId: true,
      claimedAt: true, state: true },
    take: 50,
  })
  const resolved: Array<{ id: string; organizationId: string }> = []
  for (const { state, claimedAt, ...row } of candidates) {
    const moved = await prisma.$transaction(async (tx) => {
      const { count } = await draftActions(tx, source).updateMany({
        where: { id: row.id, state, claimedAt: { lt: staleAt } },
        data: { state: 'delivery_unknown', claimedAt: null, sendAfter: null },
      })
      if (count === 1 && state === 'dispatching') {
        await ringMailDelivery(tx, row, [{ outcome: 'unknown', recipient: null, reason: null }],
          { source, attemptAt: claimedAt ?? staleAt })
      }
      return count === 1
    })
    if (moved) resolved.push({ id: row.id, organizationId: row.organizationId })
  }
  return resolved
}
