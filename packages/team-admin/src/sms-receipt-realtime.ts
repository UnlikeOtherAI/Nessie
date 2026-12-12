import type { PrismaClient } from '@prisma/client'
import { teamOrOrganizationScope } from '@nessie/db'
import { publishMessageEnvelope } from '@nessie/runtime'
import { parseAgentId, parseChannelId, parseThreadId } from '@nessie/schemas'

/** Publish after commit. A publication failure retries the receipt job and replays the same content-free event. */
export const publishSmsReceiptRealtime = async (prisma: PrismaClient,
  realtime: Pick<import('@nessie/runtime').PgRealtimeTransport, 'publishWs'>, receiptId: string) => {
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: receiptId }, include: {
    allocation: { include: { endpoint: true } },
  } })
  const endpoint = receipt?.allocation?.endpoint
  if (!receipt?.processedAt || !endpoint) return
  if (receipt.personalOwnerSub) {
    const message = await prisma.message.findFirst({ where: { clientMessageId: `sms-inbox:${receipt.id}`,
      thread: { channel: { organizationId: endpoint.organizationId, teamId: endpoint.teamId,
        systemChannelType: 'personal_assistant', visibility: 'private',
        members: { every: { user: { uoaSub: receipt.personalOwnerSub } },
          some: { user: { uoaSub: receipt.personalOwnerSub } } } } } },
      select: { id: true, role: true, thread: { select: { id: true, channelId: true, agentId: true } } } })
    if (!message?.thread.agentId) return
    const scopes = [{ kind: 'channel' as const, channelId: parseChannelId(message.thread.channelId) }]
    const key = `sms-receipt:${receipt.id}`
    await realtime.publishWs(scopes, { event: 'conversation.updated', data: {
      agentId: parseAgentId(message.thread.agentId), threadId: parseThreadId(message.thread.id),
    }, idempotencyKey: key + ':conversation', ts: receipt.processedAt.toISOString() })
    await publishMessageEnvelope(realtime, scopes, { channelId: message.thread.channelId,
      threadId: message.thread.id, message: { id: message.id, role: message.role,
        content: '', restricted: true } }, { idempotencyKey: key + ':message',
      timestamp: receipt.processedAt.toISOString() })
    return
  }
  const message = await prisma.commsMessage.findFirst({ where: { providerMessageId: receipt.messageSid,
    stream: { endpointId: endpoint.id } }, select: { conversationId: true } })
  if (!message) return
  await realtime.publishWs([teamOrOrganizationScope({ organizationId: endpoint.organizationId,
    teamId: endpoint.teamId })], { event: 'comms.updated', data: {
    endpointId: endpoint.id, conversationId: message.conversationId,
  }, idempotencyKey: 'sms-receipt:' + receipt.id + ':changed', ts: receipt.processedAt.toISOString() })
}
