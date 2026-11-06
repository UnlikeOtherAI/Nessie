import type { Prisma } from '@prisma/client'
import { applyCommsMessageReceipt } from './comms-delivery-receipts.js'
import { settleCommsReply } from './comms-reply-settlement.js'

/** HTTP receipts and callbacks share one monotonic progression; a late queue report cannot undo delivery. */
export const settleTwilioProviderStatus = async (tx: Prisma.TransactionClient, input: {
  channel: 'sms' | 'whatsapp'; clientRequestId: string; accountSid: string; messageSid: string;
  status: string; errorCode?: string | null; at?: Date
}) => {
  const message = await tx.commsMessage.findUnique({ where: { clientRequestId: input.clientRequestId },
    include: { stream: true } })
  if (!message?.stream) return
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${message.stream.endpointId}))`
  const current = await tx.commsMessage.findUniqueOrThrow({ where: { id: message.id } })
  const failure = ['failed', 'undelivered', 'canceled'].includes(input.status)
  const where = { accountSid: input.accountSid, messageSid: input.messageSid, processedAt: { not: null },
    kind: { in: ['delivery:failed', 'delivery:undelivered', 'delivery:canceled'] } }
  const priorFailure = input.channel === 'sms'
    ? await tx.smsReceipt.findFirst({ where, select: { id: true } })
    : await tx.commsWhatsAppReceipt.findFirst({ where, select: { id: true } })
  if (!failure && (priorFailure || ['failed', 'undelivered', 'canceled'].includes(
    current.providerDeliveryStatus ?? ''))) return
  const finalSuccess = ['delivered', 'read'].includes(current.providerDeliveryStatus ?? '')
  if (finalSuccess && !['delivered', 'read'].includes(input.status)) return
  if (current.providerDeliveryStatus === 'read' && input.status === 'delivered') return
  await tx.commsMessage.update({ where: { id: message.id }, data: { providerDeliveryStatus: input.status } })
  await settleCommsReply(tx, { clientRequestId: input.clientRequestId, providerMessageId: input.messageSid,
    deliveryState: failure ? 'failed' : ['sent', 'delivered', 'read'].includes(input.status) ? 'sent' : 'dispatching',
    confirmedDeliveryFailure: failure,
    deliveryErrorCode: failure ? input.errorCode ?? `${input.channel.toUpperCase()}_DELIVERY_FAILED` : null,
  })
  if (input.status === 'delivered' || input.status === 'read') {
    await applyCommsMessageReceipt(tx, { messageId: message.id, kind: input.status, at: input.at ?? new Date() })
  }
}
