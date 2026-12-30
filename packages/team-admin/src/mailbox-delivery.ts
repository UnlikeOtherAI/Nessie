import type { MailboxSendAction, PrismaClient } from '@prisma/client'
import { MailBounceSchema, MailDeliveryReasonSchema, type MailBounce, type MailDelivery } from '@nessie/schemas'

import { ConnectedMailError, mailboxInReach, type Actor } from './connected-mail-core.js'

/** What became of an email sent from a connected mailbox (docs/standards/connected-mailboxes/delivery.md). */

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * When a sent email's mailbox is looked at again, counted from the send. Most
 * returns arrive within a minute; a server that keeps trying gives up after a
 * day or two, and RFC 5321 puts the last of them at about five.
 */
const FOLLOW_UPS = [
  20 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 4 * HOUR, 12 * HOUR,
  DAY, 2 * DAY, 3 * DAY, 5 * DAY, 6 * DAY,
]
const WATCHED_FOR = FOLLOW_UPS.at(-1)!

/** The next look, or null when there is none left. */
export const nextMailboxFollowUp = (sentAt: Date, now: Date): Date | null => {
  const elapsed = now.getTime() - sentAt.getTime()
  const next = FOLLOW_UPS.find((offset) => offset > elapsed)
  return next === undefined ? null : new Date(sentAt.getTime() + next)
}

export const mailBouncesOf = (stored: unknown): MailBounce[] => {
  const parsed = MailBounceSchema.array().safeParse(stored)
  return parsed.success ? parsed.data : []
}

type DeliveryRow = Pick<MailboxSendAction, 'state' | 'sendAfter' | 'sentAt' | 'failureReason' | 'failureDetail'
  | 'bounces' | 'followUpAt' | 'followedUpAt'>

const STATES = {
  ready: 'not_sent', held: 'held', dispatching: 'sending', sent: 'sent',
  cancelled: 'cancelled', delivery_unknown: 'unknown',
} as const satisfies Record<MailboxSendAction['state'], MailDelivery['state']>

export const mailboxDeliveryOf = (row: DeliveryRow): MailDelivery => {
  const bounces = row.state === 'sent' ? mailBouncesOf(row.bounces) : []
  const watched = row.state === 'sent' && row.sentAt !== null && (row.followUpAt !== null || row.followedUpAt !== null)
  const refused = row.state === 'ready'
  return {
    state: bounces.length > 0 ? 'bounced' : STATES[row.state],
    final: row.state !== 'held' && row.state !== 'dispatching' && row.followUpAt === null,
    reason: refused ? MailDeliveryReasonSchema.safeParse(row.failureReason).data ?? null : null,
    detail: refused ? row.failureDetail : null,
    bounces,
    sendAfter: row.state === 'held' ? row.sendAfter?.toISOString() ?? null : null,
    sentAt: row.sentAt?.toISOString() ?? null,
    watchedUntil: watched && row.sentAt ? new Date(row.sentAt.getTime() + WATCHED_FOR).toISOString() : null,
  }
}

/** An email is found by its send action, or by the key it was sent under. */
export type SentEmailRef = { actionId: string } | { clientRequestId: string }
export type SentEmailDelivery = { actionId: string; delivery: MailDelivery }

/** The sender's own email. A mailbox that has to sign in again still says why nothing left it. */
export const readMailboxDelivery = async (
  prisma: PrismaClient, actor: Actor, connectionId: string, email: SentEmailRef,
): Promise<SentEmailDelivery> => {
  await mailboxInReach(prisma, actor, connectionId)
  const row = await prisma.mailboxSendAction.findFirst({ where: {
    connectionId, organizationId: actor.organizationId, ownerUserId: actor.userId,
    ...('actionId' in email ? { id: email.actionId } : { clientRequestId: email.clientRequestId }),
  } })
  if (!row) throw new ConnectedMailError('NOT_FOUND')
  return { actionId: row.id, delivery: mailboxDeliveryOf(row) }
}
