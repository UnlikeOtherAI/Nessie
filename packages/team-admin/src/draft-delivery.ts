import type { GmailDraftAction, PrismaClient } from '@prisma/client'
import type { MailDelivery } from '@nessie/schemas'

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

export const draftDeliveryOf = (row: Pick<GmailDraftAction, 'state' | 'sendAfter' | 'sentAt'>): MailDelivery => ({
  state: STATES[row.state],
  final: row.state !== 'sending' && row.state !== 'dispatching',
  reason: null,
  detail: null,
  bounces: [],
  sendAfter: row.state === 'sending' ? row.sendAfter?.toISOString() ?? null : null,
  sentAt: row.sentAt?.toISOString() ?? null,
  watchedUntil: null,
})

export const readDraftDelivery = async (
  prisma: PrismaClient, actor: Actor, source: 'gmail' | 'microsoft', connectionId: string, email: SentEmailRef,
): Promise<SentEmailDelivery> => {
  const query = {
    where: {
      connectionId, organizationId: actor.organizationId, ownerUserId: actor.userId,
      ...('actionId' in email ? { id: email.actionId } : { clientRequestId: email.clientRequestId }),
    },
    select: { id: true, state: true, sendAfter: true, sentAt: true },
  }
  const row = source === 'gmail'
    ? await prisma.gmailDraftAction.findFirst(query)
    : await prisma.microsoftDraftAction.findFirst(query)
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  return { actionId: row.id, delivery: draftDeliveryOf(row) }
}
