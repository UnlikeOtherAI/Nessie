import type { PrismaClient } from '@prisma/client'
import { teamOrOrganizationScope } from '@nessie/db'

/** Publish after commit. A publication failure retries the receipt job and replays the same content-free event. */
export const publishSmsReceiptRealtime = async (prisma: PrismaClient,
  realtime: Pick<import('@nessie/runtime').PgRealtimeTransport, 'publishWs'>, receiptId: string) => {
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: receiptId }, include: {
    allocation: { include: { endpoint: true } },
  } })
  const endpoint = receipt?.allocation?.endpoint
  if (!receipt?.processedAt || !endpoint) return
  const message = await prisma.commsMessage.findFirst({ where: { providerMessageId: receipt.messageSid,
    stream: { endpointId: endpoint.id } }, select: { conversationId: true } })
  if (!message) return
  await realtime.publishWs([teamOrOrganizationScope({ organizationId: endpoint.organizationId,
    teamId: endpoint.teamId })], { event: 'comms.updated', data: {
    endpointId: endpoint.id, conversationId: message.conversationId,
  }, idempotencyKey: 'sms-receipt:' + receipt.id + ':changed', ts: receipt.processedAt.toISOString() })
}
