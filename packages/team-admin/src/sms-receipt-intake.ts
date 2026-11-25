import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { SmsInboundWebhook, SmsDeliveryWebhook } from './sms-provider-webhook.js'
import { SmsDomainError, lockSmsNumber } from './sms-domain.js'
import { personalSmsOwnerAt } from './personal-sms-scope.js'
import { SmsE164 } from './sms-provider-request.js'

export const SMS_RECEIPT_TOPIC = 'comms.sms.receipt'

export type SmsSenderAdmission = {
  status: 'admitted' | 'denied'
  teamId: string
  ownerSubject: string | null
  subject?: string
  tokenVersion?: number
  accessScope?: 'team_member' | 'personal_owner' | 'personal_guest'
}

/** Authenticated receipt ownership is captured atomically with enqueue and never re-resolved by the worker. */
export const captureSmsReceipt = async (prisma: PrismaClient, input: {
  kind: 'inbound' | 'delivery'; fields: Record<string,
    string>; accountSid: string; sendKey?: string; allocationId?: string
  senderAdmission?: SmsSenderAdmission
  readInboundCreation?: (input: { messageSid: string; from: string; to: string }) => Promise<Date>
}) => {
  const parsed = input.kind === 'inbound' ? SmsInboundWebhook.parse(input.fields) : SmsDeliveryWebhook.parse(
    input.fields)
  if (parsed.AccountSid !== input.accountSid) throw new SmsDomainError('CALLBACK_ACCOUNT_MISMATCH', 403)
  const eventKind = input.kind === 'inbound' ? 'inbound' : `delivery:${SmsDeliveryWebhook.parse(input.fields).MessageStatus}`
  const prior = await prisma.smsReceipt.findUnique({ where: { accountSid_messageSid_kind: {
    accountSid: parsed.AccountSid, messageSid: parsed.MessageSid, kind: eventKind,
  } } })
  if (prior) return prior.id
  let occurredAt: Date | undefined
  if (input.kind === 'inbound') {
    if (!input.readInboundCreation) throw new SmsDomainError('CALLBACK_ATTRIBUTION_UNAVAILABLE', 503)
    const inbound = SmsInboundWebhook.parse(input.fields)
    occurredAt = await input.readInboundCreation({ messageSid: inbound.MessageSid, from: inbound.From, to: inbound.To })
    if (!Number.isFinite(occurredAt.getTime())) throw new SmsDomainError('CALLBACK_ATTRIBUTION_UNAVAILABLE', 503)
  }
  return prisma.$transaction(async (tx) => {
  const event = input.kind === 'inbound' ? SmsInboundWebhook.parse(input.fields) : SmsDeliveryWebhook.parse(
    input.fields)
  if (event.AccountSid !== input.accountSid) throw new SmsDomainError('CALLBACK_ACCOUNT_MISMATCH', 403)
  const kind = input.kind === 'inbound' ? 'inbound' : `delivery:${SmsDeliveryWebhook.parse(input.fields).MessageStatus}`
  // The account/message lock makes global dedupe survive number/team reallocation.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sms-receipt:${event.AccountSid}:${event.MessageSid}`}))`
  const key = { accountSid_messageSid_kind: { accountSid: event.AccountSid, messageSid: event.MessageSid, kind } }
  const existing = await tx.smsReceipt.findUnique({ where: key })
  if (existing) return existing.id
  const allocation = input.kind === 'inbound'
    ? await inboundAllocation(tx, SmsInboundWebhook.parse(input.fields), input.allocationId, occurredAt!)
    : await deliveryAllocation(tx, input.sendKey, event.AccountSid, event.MessageSid)
  const ownerSubject = allocation && occurredAt ? personalSmsOwnerAt(allocation, occurredAt) : null
  if (input.kind === 'inbound' && allocation && input.senderAdmission) {
    const endpoint = await tx.commsEndpoint.findUnique({ where: { id: allocation.endpointId },
      select: { teamId: true } })
    if (!endpoint || endpoint.teamId !== input.senderAdmission.teamId
      || ownerSubject !== input.senderAdmission.ownerSubject) {
      throw new SmsDomainError('CALLBACK_ATTRIBUTION_CHANGED', 409)
    }
  }
  const admitted = input.kind === 'inbound' && 'From' in event && SmsE164.safeParse(event.From).success
    && input.senderAdmission?.status === 'admitted'
    ? input.senderAdmission : null
  if (admitted && (!admitted.subject || admitted.tokenVersion === undefined
    || !admitted.accessScope)) throw new SmsDomainError('CALLBACK_ADMISSION_INVALID', 503)
  const receipt = await tx.smsReceipt.create({ data: {
    accountSid: event.AccountSid, messageSid: event.MessageSid, kind,
    allocationId: allocation?.id ?? null, fields: { ...input.fields,
      ...(occurredAt ? { nessieOccurredAt: occurredAt.toISOString() } : {}),
      ...(input.sendKey ? { nessieSendKey: input.sendKey } : {}) },
    ...(input.kind === 'inbound' ? {
      senderAdmissionStatus: admitted ? 'admitted' : 'denied',
      senderSubject: admitted?.subject ?? null,
      senderTokenVersion: admitted?.tokenVersion ?? null,
      senderAccessScope: admitted?.accessScope ?? null,
      personalOwnerSub: ownerSubject,
    } : {}),
  } })
  await enqueueQueueJob(tx, { topic: SMS_RECEIPT_TOPIC, payload: { receiptId: receipt.id },
    idempotencyKey: `sms-receipt:${receipt.id}` })
  return receipt.id
  })
}

const inboundAllocation = async (tx: Prisma.TransactionClient, event: { AccountSid: string; To: string },
  id: string | undefined, occurredAt: Date) => {
  // Twilio does not guarantee routing URL capture time. The token selects the number lifecycle;
  // a verified provider creation-time interval selects its historical team allocation.
  if (!id) throw new SmsDomainError('CALLBACK_ALLOCATION_UNKNOWN', 404)
  const allocation = await tx.smsAllocation.findUnique({ where: { id }, include: { number: true } })
  if (!allocation || !allocation.number.smsCapable || allocation.number.accountSid !== event.AccountSid
    || allocation.number.number !== event.To) {
    throw new SmsDomainError('CALLBACK_ALLOCATION_UNKNOWN', 404)
  }
  await lockSmsNumber(tx, allocation.numberId)
  const endOfPrecisionInterval = new Date(occurredAt.getTime() + 1000)
  const historical = await tx.smsAllocation.findMany({ where: { numberId: allocation.numberId,
    startedAt: { lte: occurredAt }, OR: [{ endedAt: null }, { endedAt: { gte: endOfPrecisionInterval } }],
  } })
  if (historical.length !== 1) throw new SmsDomainError('CALLBACK_ATTRIBUTION_AMBIGUOUS', 409)
  // Personal claims currently change in place. A late first callback cannot
  // establish who owned this number before a later ownership change.
  const ownerChanged = await tx.auditLog.findFirst({ where: { resourceType: 'sms',
    resourceId: allocation.numberId, action: 'sms.number.owner', outcome: 'success',
    createdAt: { gte: occurredAt } }, select: { id: true } })
  if (ownerChanged) throw new SmsDomainError('CALLBACK_ATTRIBUTION_AMBIGUOUS', 409)
  return historical[0]!
}

const deliveryAllocation = async (tx: Prisma.TransactionClient, sendKey: string | undefined,
  accountSid: string, messageSid: string) => {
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
