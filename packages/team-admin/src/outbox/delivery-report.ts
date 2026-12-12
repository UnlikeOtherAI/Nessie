import type { Prisma } from '@prisma/client'
import { normalizeOutboundAddress, statusNamesDeadAddress } from '@nessie/agent-mail'
import { parseOutboxEmailAddresses, type ConnectedMailMessage } from '@nessie/schemas'

/** Mailbox sync keeps the report itself. Only its structured recipient outcome reaches the Outbox. */
export const recordOutboxDeliveryReport = async (tx: Prisma.TransactionClient, input: {
  connectionId: string; endpointId: string; teamId: string; report: NonNullable<ConnectedMailMessage['deliveryReport']>
}) => {
  const { action, finalRecipient, originalMessageId, status } = input.report
  const address = normalizeOutboundAddress(finalRecipient)
  if (!originalMessageId || !address || !action || !status) return
  const valid = action === 'failed' ? /^[45]\./.test(status) : action === 'delayed' ? status.startsWith('4.')
    : ['delivered', 'relayed', 'expanded'].includes(action) && status.startsWith('2.')
  if (!valid) return
  const attempt = await tx.mailboxSendAction.findUnique({ where: { connectionId_messageId: {
    connectionId: input.connectionId, messageId: originalMessageId,
  } }, select: { clientRequestId: true } })
  if (!attempt) return
  const item = await tx.outboxItem.findUnique({ where: { sendKey: attempt.clientRequestId },
    select: { id: true, teamId: true, channel: true, endpointId: true, emailSenderEndpointId: true,
      recipientAddress: true, emailTo: true } })
  if (!item || item.teamId !== input.teamId || item.channel !== 'email'
    || (item.emailSenderEndpointId ?? item.endpointId) !== input.endpointId) return
  const reviewed = parseOutboxEmailAddresses(item.emailTo ?? item.recipientAddress, 'to')
  if (!reviewed.success || normalizeOutboundAddress(reviewed.data?.[0]) !== address) return
  const earlier = ['delivery_unknown', 'delayed', 'relayed', 'expanded']
  if (action === 'failed') earlier.push('delivered')
  let outcome = action
  if (action === 'failed') {
    if (statusNamesDeadAddress(status)) outcome = 'failed_address'
    else if (/^[45]\.2\.2$/.test(status)) outcome = 'failed_full'
    else if (/^[45]\.7\./.test(status)) outcome = 'failed_policy'
    else if (status.startsWith('4.')) outcome = 'failed_temporary'
  }
  await tx.outboxItem.updateMany({ where: { id: item.id, teamId: input.teamId,
    sendKey: attempt.clientRequestId,
    status: { in: ['sending', 'sent'] }, OR: [{ deliveryReport: null }, { deliveryReport: { in: earlier } }],
  }, data: { deliveryReport: outcome } })
}
