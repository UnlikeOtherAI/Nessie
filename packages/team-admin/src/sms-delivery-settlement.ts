import type { Prisma } from '@prisma/client'
import { applyCommsMessageReceipt } from './comms-delivery-receipts.js'
import { settleCommsReply } from './comms-reply-settlement.js'

/**
 * One status progression invariant for both HTTP responses and asynchronous receipts.
 * `delivered`, and `read` where the channel reports it, settle the reply as sent and
 * stamp its receipt (`comms-delivery-receipts.ts`); a terminal failure stays terminal.
 */
export const settleSmsProviderStatus = async (tx: Prisma.TransactionClient, input: {
  clientRequestId: string; accountSid: string; messageSid: string; status: string; errorCode?: string | null
  /** When the provider reported this status; a receipt is stamped with it. */
  providerCreatedAt?: Date
  at?: Date
}) => {
  const message = await tx.commsMessage.findUnique({ where: { clientRequestId: input.clientRequestId },
    include: { stream: true } })
  if (!message?.stream) return
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${message.stream.endpointId}))`
  const current = await tx.commsMessage.findUniqueOrThrow({ where: { id: message.id } })
  const failure = ['failed', 'undelivered', 'canceled'].includes(input.status)
  const priorFailure = await tx.smsReceipt.findFirst({ where: { accountSid: input.accountSid,
    messageSid: input.messageSid, processedAt: { not: null },
    kind: { in: ['delivery:failed', 'delivery:undelivered', 'delivery:canceled'] },
  }, select: { id: true } })
  if (!failure && (priorFailure || ['failed', 'undelivered', 'canceled'].includes(
    current.providerDeliveryStatus ?? ''))) return
  const finalSuccess = ['delivered', 'read'].includes(current.providerDeliveryStatus ?? '')
  if (finalSuccess && !['delivered', 'read'].includes(input.status)) return
  // A late `delivered` never lowers a `read` the provider already reported.
  if (current.providerDeliveryStatus === 'read' && input.status === 'delivered') return
  // The provider SID acknowledges the accepted send even while Twilio queues it.
  // A recovery callback can arrive before the HTTP response with the provider clock.
  const acknowledged = ['accepted', 'queued', 'sending', 'sent', 'delivered', 'read'].includes(input.status)
  const transportAt = input.providerCreatedAt ?? input.at ?? new Date()
  await tx.commsMessage.update({ where: { id: message.id }, data: {
    providerDeliveryStatus: input.status,
    ...(acknowledged && (!current.salesTransportAt || transportAt < current.salesTransportAt)
      ? { salesTransportAt: transportAt } : {}),
  } })
  await settleCommsReply(tx, { clientRequestId: input.clientRequestId, providerMessageId: input.messageSid,
    deliveryState: failure ? 'failed' : ['sent', 'delivered', 'read'].includes(input.status) ? 'sent' : 'dispatching',
    confirmedDeliveryFailure: failure, deliveryErrorCode: failure ? input.errorCode ?? 'SMS_DELIVERY_FAILED' : null,
  })
  if (input.status === 'delivered' || input.status === 'read') {
    await applyCommsMessageReceipt(tx, { messageId: message.id, kind: input.status, at: input.at ?? new Date() })
  }
}
