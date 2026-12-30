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
  id: string; organizationId: string; ownerUserId: string; connectionId: string; clientRequestId: string
}

export const ringMailDelivery = async (
  db: Db,
  action: MailDeliveryAction,
  news: readonly MailDeliveryNews[],
): Promise<void> => {
  if (news.length === 0 || await db.outboxItem.count({ where: { sendKey: action.clientRequestId } })) return
  const [connection, person, customerMail] = await Promise.all([
    db.mailboxConnection.findUnique({ where: { id: action.connectionId }, select: { address: true } }),
    db.user.count({ where: { id: action.ownerUserId } }),
    db.commsMessage.findUnique({
      where: { clientRequestId: action.clientRequestId }, select: { conversationId: true },
    }),
  ])
  if (!connection || !person) return
  await db.userAlert.createMany({
    data: news.map((item) => ({
      organizationId: action.organizationId,
      userId: action.ownerUserId,
      kind: 'mail_delivery' as const,
      mailboxConnectionId: action.connectionId,
      // A reply to a customer opens their conversation rather than the mailbox.
      ...(customerMail ? { commsConversationId: customerMail.conversationId } : {}),
      eventKey: mailDeliveryAlertKey(action.id,
        item.outcome === 'bounced' ? item.recipient ?? 'bounced' : item.outcome),
      metadata: {
        ...item, source: 'mailbox', accountId: action.connectionId, account: connection.address.slice(0, 320),
      } satisfies MailDeliveryAlertMetadata,
    })),
    skipDuplicates: true,
  })
}
