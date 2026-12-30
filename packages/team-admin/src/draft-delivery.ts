import type { GmailDraftAction, Prisma, PrismaClient } from '@prisma/client'
import { MailDeliveryReasonSchema, type MailDelivery } from '@nessie/schemas'

import { ConnectedMailError, type Actor } from './connected-mail-core.js'
import type { SentEmailDelivery, SentEmailRef } from './mailbox-delivery.js'

/**
 * What became of an email sent from a Gmail or Microsoft 365 account. The
 * provider keeps the message and its Sent copy; Nessie does not read these
 * accounts for returned mail (docs/standards/connected-mailboxes/delivery.md).
 */

const STATES = {
  creating: 'not_sent', draft: 'not_sent', updating: 'not_sent', update_unknown: 'not_sent',
  sending: 'held', dispatching: 'sending', sent: 'sent', delivery_unknown: 'unknown', discarded: 'cancelled',
} as const satisfies Record<GmailDraftAction['state'], MailDelivery['state']>

const DELIVERY = {
  state: true, providerDraftId: true, sendAfter: true, sentAt: true, undoneAt: true, failureReason: true,
} as const satisfies Prisma.GmailDraftActionSelect

type DraftDeliveryRow = Prisma.GmailDraftActionGetPayload<{ select: typeof DELIVERY }>

const stateOf = (row: DraftDeliveryRow): MailDelivery['state'] => {
  // Nothing sends a draft the provider never confirmed.
  if (row.state === 'delivery_unknown' && row.providerDraftId === null) return 'not_sent'
  const state = STATES[row.state]
  return state === 'not_sent' && row.undoneAt !== null ? 'cancelled' : state
}

/**
 * Whether a repeated idempotency key is answered with the draft it names. A
 * program's send names the email, so once that has left, is leaving or was
 * undone the same key still means it; anything else asks for an open draft.
 */
export const answersReplay = (
  known: { state: string; providerDraftId: string | null }, replaySend: boolean | undefined,
): boolean => known.providerDraftId !== null && (known.state === 'draft'
  || (replaySend === true && ['sending', 'dispatching', 'sent', 'discarded'].includes(known.state)))

export const draftDeliveryOf = (row: DraftDeliveryRow): MailDelivery => {
  const state = stateOf(row)
  return {
    state,
    final: state !== 'held' && state !== 'sending',
    reason: state === 'not_sent' ? MailDeliveryReasonSchema.safeParse(row.failureReason).data ?? null : null,
    detail: null,
    bounces: [],
    sendAfter: row.state === 'sending' ? row.sendAfter?.toISOString() ?? null : null,
    sentAt: row.sentAt?.toISOString() ?? null,
    watchedUntil: null,
  }
}

export const readDraftDelivery = async (
  prisma: PrismaClient, actor: Actor, source: 'gmail' | 'microsoft', connectionId: string, email: SentEmailRef,
): Promise<SentEmailDelivery> => {
  const query = {
    where: {
      connectionId, organizationId: actor.organizationId, ownerUserId: actor.userId,
      ...('actionId' in email ? { id: email.actionId } : { clientRequestId: email.clientRequestId }),
    },
    select: { id: true, ...DELIVERY },
  }
  const row = source === 'gmail'
    ? await prisma.gmailDraftAction.findFirst(query)
    : await prisma.microsoftDraftAction.findFirst(query)
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  return { actionId: row.id, delivery: draftDeliveryOf(row) }
}
