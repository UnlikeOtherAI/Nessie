import type { Prisma, PrismaClient } from '@prisma/client'
import { mailDeliveryAlertKey, type MailDeliveryAlertMetadata } from '@nessie/schemas'

/**
 * The person who sent an email learns in their own bell that it came back or
 * did not leave (docs/standards/user-alerts.md). An email from the Outbox shows
 * its own report on its row there, and is not told twice.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type MailDeliveryNews = Pick<MailDeliveryAlertMetadata, 'outcome' | 'recipient' | 'reason'>

export type MailDeliveryAction = {
  id: string; organizationId: string; ownerUserId: string; connectionId: string; clientRequestId: string | null
}

type MailDeliveryAttempt = {
  source: MailDeliveryAlertMetadata['source']
  /** A draft or a request key may be sent again after it failed, and may fail again: that is news again. */
  attemptAt: Date
}

const accountAddress = async (
  db: Db, source: MailDeliveryAlertMetadata['source'], connectionId: string,
): Promise<string | undefined> => source === 'mailbox'
  ? (await db.mailboxConnection.findUnique({ where: { id: connectionId }, select: { address: true } }))?.address
  : (await db.commsConnection.findUnique({ where: { id: connectionId }, select: { externalUserId: true } }))
    ?.externalUserId

/** Of several recipients the bell names none: what happened to one would read as if it were about another. */
export const onlyRecipientOf = (
  mail: { to: readonly string[]; cc?: readonly string[]; bcc?: readonly string[] },
): string | null => {
  const all = [...mail.to, ...(mail.cc ?? []), ...(mail.bcc ?? [])]
  return all.length === 1 ? all[0]! : null
}

const newsKey = (actionId: string, item: Pick<MailDeliveryNews, 'outcome' | 'recipient'>, attemptAt: Date): string =>
  mailDeliveryAlertKey(actionId, item.outcome === 'bounced'
    ? item.recipient ?? 'bounced' : `${item.outcome}:${attemptAt.toISOString()}`)

/** The server's answer came after its sender was told that nobody knows: what is known now replaces that. */
export const withdrawUnknownDelivery = async (
  db: Db, action: Pick<MailDeliveryAction, 'id' | 'organizationId' | 'ownerUserId'>, attemptAt: Date,
): Promise<void> => {
  await db.userAlert.deleteMany({ where: {
    organizationId: action.organizationId, userId: action.ownerUserId, kind: 'mail_delivery',
    eventKey: newsKey(action.id, { outcome: 'unknown', recipient: null }, attemptAt),
  } })
}

export const ringMailDelivery = async (
  db: Db,
  action: MailDeliveryAction,
  news: readonly MailDeliveryNews[],
  { source, attemptAt }: MailDeliveryAttempt,
): Promise<void> => {
  const { clientRequestId, organizationId } = action
  if (news.length === 0) return
  if (clientRequestId && await db.outboxItem.count({ where: { sendKey: clientRequestId, organizationId } })) return
  const [address, person, customerMail] = await Promise.all([
    accountAddress(db, source, action.connectionId),
    db.user.count({ where: { id: action.ownerUserId } }),
    clientRequestId ? db.commsMessage.findFirst({
      where: { clientRequestId, conversation: { is: { organizationId } } }, select: { conversationId: true },
    }) : null,
  ])
  if (address === undefined || !person) return
  await db.userAlert.createMany({
    data: news.map((item) => ({
      organizationId,
      userId: action.ownerUserId,
      kind: 'mail_delivery' as const,
      ...(source === 'mailbox' ? { mailboxConnectionId: action.connectionId } : { commsConnectionId: action.connectionId }),
      // A reply to a customer opens their conversation rather than the mailbox.
      ...(customerMail ? { commsConversationId: customerMail.conversationId } : {}),
      eventKey: newsKey(action.id, item, attemptAt),
      metadata: {
        ...item, source, accountId: action.connectionId, account: address.slice(0, 320),
      } satisfies MailDeliveryAlertMetadata,
    })),
    skipDuplicates: true,
  })
}
