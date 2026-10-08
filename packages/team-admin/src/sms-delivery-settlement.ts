import type { Prisma } from '@prisma/client'
import { settleCommsReply } from './comms-reply-settlement.js'

/** One status progression invariant for both HTTP responses and asynchronous receipts. */
export const settleSmsProviderStatus = async (tx: Prisma.TransactionClient, input: {
  clientRequestId: string; accountSid: string; messageSid: string; status: string; errorCode?: string | null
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
  await tx.commsMessage.update({ where: { id: message.id }, data: { providerDeliveryStatus: input.status } })
  await settleCommsReply(tx, { clientRequestId: input.clientRequestId, providerMessageId: input.messageSid,
    deliveryState: failure ? 'failed' : ['sent', 'delivered', 'read'].includes(input.status) ? 'sent' : 'dispatching',
    confirmedDeliveryFailure: failure, deliveryErrorCode: failure ? input.errorCode ?? 'SMS_DELIVERY_FAILED' : null,
  })
}
