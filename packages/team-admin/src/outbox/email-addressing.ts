import { commsHumanResponderWhere } from '../comms-human-reply.js'
import type { Prisma } from '@prisma/client'
import { parseOutboxEmailAddresses, type OutboxMessage } from '@nessie/schemas'

import { OutboxError, type OutboxDb, type OutboxScope } from './errors.js'
import type { OutboxItemRow } from './rows.js'

type EmailAddressing = Pick<OutboxItemRow, 'emailSenderEndpointId' | 'emailSenderAddress' | 'emailTo' | 'emailCc'>

const emailSenderWhere = (scope: OutboxScope): Prisma.CommsEndpointWhereInput => ({
  organizationId: scope.organizationId, teamId: scope.teamId, provider: 'email',
  grantRequired: false,
  status: 'active', AND: [commsHumanResponderWhere(scope.userId), { OR: [
    { mailboxConnection: { status: 'active', teamId: scope.teamId } },
    { audience: 'team', gmailConnection: { status: 'active', teamId: scope.teamId } }] }],
})

export const listOutboxEmailSenders = (db: OutboxDb, scope: OutboxScope) => db.commsEndpoint.findMany({
  where: emailSenderWhere(scope),
  select: { id: true, address: true, label: true },
  orderBy: [{ address: 'asc' }, { id: 'asc' }],
})

/** A scheduled item retains the mailbox and recipients that the scheduler reviewed. */
export const outboxSenderIdFor = (row: OutboxItemRow, message?: OutboxMessage): string =>
  (row.channel === 'email' && row.status === 'to_review' ? message?.senderEndpointId : undefined)
    ?? row.emailSenderEndpointId ?? row.endpointId

export const outboxEmailAddressingFor = async (
  tx: Prisma.TransactionClient, scope: OutboxScope, row: OutboxItemRow, message: OutboxMessage,
): Promise<EmailAddressing | undefined> => {
  if (row.channel !== 'email') {
    if (message.senderEndpointId !== undefined || message.to !== undefined || message.cc !== undefined) {
      throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'Email addressing is available on email drafts')
    }
    return undefined
  }
  const endpointId = outboxSenderIdFor(row, message)
  let emailSenderAddress = row.emailSenderAddress
  if (endpointId !== outboxSenderIdFor(row)) {
    const sender = await tx.commsEndpoint.findFirst({
      where: { ...emailSenderWhere(scope), id: endpointId },
      select: { address: true },
    })
    if (!sender) throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'You cannot send from this channel')
    emailSenderAddress = sender.address
  }
  return {
    emailSenderEndpointId: endpointId === row.endpointId ? null : endpointId,
    emailSenderAddress: endpointId === row.endpointId ? null : emailSenderAddress,
    emailTo: (row.status === 'to_review' ? message.to : undefined) ?? row.emailTo,
    emailCc: (row.status === 'to_review' ? message.cc : undefined) ?? row.emailCc,
  }
}

export const outboxEmailRecipients = (addressing: Pick<EmailAddressing, 'emailTo' | 'emailCc'>, fallback: string) => {
  const to = parseOutboxEmailAddresses(addressing.emailTo ?? fallback, 'to')
  const cc = parseOutboxEmailAddresses(addressing.emailCc ?? '', 'cc')
  if (!to.success || !cc.success || !to.data?.length) {
    throw new OutboxError('OUTBOX_RECIPIENTS_INVALID', 'Enter valid email addresses in To and Cc')
  }
  const recipients = [...new Set(to.data)]
  return { to: recipients, cc: [...new Set(cc.data)].filter((address) => !recipients.includes(address)) }
}
