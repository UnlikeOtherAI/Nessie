import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { CommsAgentArrival } from './comms-meta-intake.js'
import { settleCommsReply } from './comms-reply-settlement.js'
import { SmsInboundWebhook, SmsDeliveryWebhook } from './sms-provider-webhook.js'

export const processSmsReceipt = async (prisma: PrismaClient, input: {
  receiptId: string
  onEligibleInbound?: (tx: Prisma.TransactionClient, arrival: CommsAgentArrival) => Promise<void>
}): Promise<void> => {
  const initial = await prisma.smsReceipt.findUnique({ where: { id: input.receiptId },
    include: { allocation: { include: { endpoint: true } } },
  })
  if (!initial || initial.processedAt) return
  if (!initial.allocation) {
    await prisma.smsReceipt.update({ where: { id: initial.id }, data: { processedAt: new Date() } })
    return
  }
  const endpointId = initial.allocation.endpointId
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`
    const receipt = await tx.smsReceipt.findUniqueOrThrow({ where: { id: input.receiptId },
      include: { allocation: { include: { endpoint: true } } },
    })
    if (receipt.processedAt || !receipt.allocation) return
    if (receipt.kind === 'inbound') {
      const event = SmsInboundWebhook.parse(receipt.fields)
      const allocation = receipt.allocation
      if (event.OptOutType === 'STOP' || (event.OptOutType === 'START' && !allocation.endedAt)) {
        await tx.smsOptOut.upsert({ where: { numberId_address: { numberId: allocation.numberId, address: event.From } },
          create: { numberId: allocation.numberId, address: event.From, optedOut: event.OptOutType === 'STOP' },
          update: { optedOut: event.OptOutType === 'STOP' },
        })
      }
      const stream = await tx.commsStream.upsert({
        where: { endpointId_externalStreamId: { endpointId, externalStreamId: event.From } },
        update: {}, create: { endpointId, externalStreamId: event.From, customerAddress: event.From,
          conversations: { create: { conversation: { create: {
            organizationId: allocation.endpoint.organizationId, topic: event.From, state: 'resolved',
          } } } },
        }, include: { conversations: { take: 1 } },
      })
      const conversationId = stream.conversations[0]?.conversationId
      if (!conversationId) throw new Error('SMS_STREAM_WITHOUT_CONVERSATION')
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
      await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
      const created = await tx.commsMessage.createMany({ data: [{ streamId: stream.id, conversationId,
        kind: 'inbound', body: event.Body, providerMessageId: event.MessageSid, occurredAt: receipt.receivedAt,
      }], skipDuplicates: true })
      if (created.count > 0) {
        const oldest = await tx.commsMessage.findFirst({ where: { conversationId, kind: 'inbound',
          repliedAt: null, noReplyNeededAt: null, importedAt: null }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        select: { occurredAt: true } })
        await tx.commsConversation.update({ where: { id: conversationId }, data: {
          revision: { increment: 1 }, sendFenceRevision: { increment: 1 }, state: 'needs_reply',
          latestMessageAt: receipt.receivedAt, oldestNeedsReplyAt: oldest?.occurredAt ?? null, resolutionOutcome: null,
        } })
        const message = await tx.commsMessage.findUniqueOrThrow({
          where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: event.MessageSid } },
          select: { id: true },
        })
        // Queued intake remains private to its original allocation; a retired allocation never wakes a sender.
        if (!allocation.endedAt && allocation.endpoint.status === 'active' && !event.OptOutType && input.onEligibleInbound) {
          await input.onEligibleInbound(tx, { organizationId: allocation.endpoint.organizationId,
            endpointId, streamId: stream.id, conversationId, messageId: message.id })
        }
      }
    } else {
      const event = SmsDeliveryWebhook.parse(receipt.fields)
      const fields = z.object({ nessieSendKey: z.string().uuid() }).parse(receipt.fields)
      const message = await tx.commsMessage.findUnique({ where: { clientRequestId: fields.nessieSendKey },
        include: { stream: true },
      })
      if (!message || message.stream?.endpointId !== endpointId
        || (message.providerMessageId && message.providerMessageId !== event.MessageSid)) {
        throw new Error('SMS_RECEIPT_CORRELATION_CHANGED')
      }
      if (['sent', 'delivered', 'read'].includes(event.MessageStatus)) {
        const terminalFailure = await tx.smsReceipt.findFirst({ where: {
          accountSid: receipt.accountSid, messageSid: receipt.messageSid, processedAt: { not: null },
          kind: { in: ['delivery:failed', 'delivery:undelivered', 'delivery:canceled'] },
        }, select: { id: true } })
        if (!terminalFailure) await settleCommsReply(tx, {
          clientRequestId: fields.nessieSendKey, deliveryState: 'sent', providerMessageId: event.MessageSid,
        })
      } else if (['undelivered', 'failed', 'canceled'].includes(event.MessageStatus)) {
        await settleCommsReply(tx, { clientRequestId: fields.nessieSendKey, deliveryState: 'failed',
          confirmedDeliveryFailure: true,
          providerMessageId: event.MessageSid, deliveryErrorCode: event.ErrorCode ? `TWILIO_${event.ErrorCode}` : 'SMS_DELIVERY_FAILED' })
      } else {
        await tx.commsMessage.updateMany({ where: { id: message.id, providerMessageId: null },
          data: { providerMessageId: event.MessageSid } })
      }
    }
    await tx.smsReceipt.update({ where: { id: receipt.id }, data: { processedAt: new Date() } })
  })
}
