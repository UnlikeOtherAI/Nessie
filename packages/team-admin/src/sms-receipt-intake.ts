import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { SmsInboundWebhook, SmsDeliveryWebhook } from './sms-provider-webhook.js'
import { SmsDomainError, lockSmsNumber } from './sms-domain.js'

export const SMS_RECEIPT_TOPIC = 'comms.sms.receipt'

/** Authenticated receipt ownership is captured atomically with enqueue and never re-resolved by the worker. */
export const captureSmsReceipt = (prisma: PrismaClient, input: {
  kind: 'inbound' | 'delivery'; fields: Record<string, string>; accountSid: string; sendKey?: string; allocationId?: string
}) => prisma.$transaction(async (tx) => {
  const event = input.kind === 'inbound' ? SmsInboundWebhook.parse(input.fields) : SmsDeliveryWebhook.parse(input.fields)
  if (event.AccountSid !== input.accountSid) throw new SmsDomainError('CALLBACK_ACCOUNT_MISMATCH', 403)
  const kind = input.kind === 'inbound' ? 'inbound' : `delivery:${SmsDeliveryWebhook.parse(input.fields).MessageStatus}`
  // The account/message lock makes global dedupe survive number/team reallocation.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-receipt:${event.AccountSid}:${event.MessageSid}`}))`
  const key = { accountSid_messageSid_kind: { accountSid: event.AccountSid, messageSid: event.MessageSid, kind } }
  const existing = await tx.smsReceipt.findUnique({ where: key })
  if (existing) return existing.id
  const allocation = input.kind === 'inbound'
    ? await inboundAllocation(tx, SmsInboundWebhook.parse(input.fields), input.allocationId)
    : await deliveryAllocation(tx, input.sendKey, event.AccountSid, event.MessageSid)
  const receipt = await tx.smsReceipt.create({ data: {
    accountSid: event.AccountSid, messageSid: event.MessageSid, kind,
    allocationId: allocation?.id ?? null, fields: { ...input.fields, ...(input.sendKey ? { nessieSendKey: input.sendKey } : {}) },
  } })
  await enqueueQueueJob(tx, { topic: SMS_RECEIPT_TOPIC, payload: { receiptId: receipt.id },
    idempotencyKey: `sms-receipt:${receipt.id}` })
  return receipt.id
})

const inboundAllocation = async (tx: Prisma.TransactionClient, event: { AccountSid: string; To: string }, id?: string) => {
  // The provider's configured immutable URL identifies the allocation at creation time.
  // First delivery may arrive after reassignment; arrival time cannot establish ownership.
  if (!id) throw new SmsDomainError('CALLBACK_ALLOCATION_UNKNOWN', 404)
  const allocation = await tx.smsAllocation.findUnique({ where: { id }, include: { number: true } })
  if (!allocation || allocation.number.accountSid !== event.AccountSid || allocation.number.number !== event.To) {
    throw new SmsDomainError('CALLBACK_ALLOCATION_UNKNOWN', 404)
  }
  await lockSmsNumber(tx, allocation.numberId)
  return allocation
}

const deliveryAllocation = async (tx: Prisma.TransactionClient, sendKey: string | undefined, accountSid: string, messageSid: string) => {
  if (!sendKey) throw new SmsDomainError('CALLBACK_SEND_UNKNOWN', 404)
  const message = await tx.commsMessage.findUnique({ where: { clientRequestId: sendKey },
    include: { stream: { include: { endpoint: { include: { smsAllocations: { include: { number: true } } } } } } },
  })
  const allocation = message?.stream?.endpoint.smsAllocations[0]
  if (!message || message.kind !== 'outbound' || !allocation || allocation.number.accountSid !== accountSid
    || (message.providerMessageId !== null && message.providerMessageId !== messageSid)
    || !['dispatching', 'delivery_unknown', 'sent', 'failed'].includes(message.deliveryState ?? '')) {
    throw new SmsDomainError('CALLBACK_SEND_UNKNOWN', 404)
  }
  return allocation
}
