import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { personalSmsOwnerHome } from './personal-sms-scope.js'
import { SmsDomainError } from './sms-domain.js'

/** Passive provider content has no human author, responder, model run or outbound transport. */
export const storePersonalSmsInboxReceipt = async (tx: Prisma.TransactionClient, input: {
  receipt: { id: string; personalOwnerSub: string | null }
  allocation: { id: string; personalOwnerSub: string | null; endedAt: Date | null;
    endpoint: { organizationId: string; teamId: string; status: string } }
  event: { From: string; Body: string }
  occurredAt: Date
}) => {
  const { receipt, allocation, event, occurredAt } = input
  if (!allocation.personalOwnerSub || receipt.personalOwnerSub !== allocation.personalOwnerSub
    || allocation.endedAt || !['active', 'read_only'].includes(allocation.endpoint.status)) return
  const home = await personalSmsOwnerHome(tx, { ...allocation.endpoint, ownerSubject: allocation.personalOwnerSub })
  if (!home) throw new SmsDomainError('PERSONAL_SMS_INBOX_UNAVAILABLE', 503)
  const key = createHash('sha256').update(JSON.stringify([
    'sms-inbox', allocation.id, allocation.personalOwnerSub, event.From,
  ])).digest('hex')
  const previous = await tx.thread.findFirst({ where: { channelId: home.id,
    metadata: { path: ['personalSmsInboxKey'], equals: key } } })
  const thread = previous ?? await tx.thread.create({ data: { channelId: home.id, agentId: home.agentId,
    startedByUserId: home.ownerUserId, title: `SMS · ${event.From}`, metadata: {
      personalSmsInboxKey: key, personalSmsAllocationId: allocation.id, personalSmsPassive: true,
    } } })
  const messageKey = { threadId_clientMessageId: {
    threadId: thread.id, clientMessageId: `sms-inbox:${receipt.id}`,
  } }
  if (await tx.message.findUnique({ where: messageKey, select: { id: true } })) return
  await tx.message.create({ data: { threadId: thread.id, role: 'user', content: event.Body,
    clientMessageId: `sms-inbox:${receipt.id}`, createdAt: occurredAt, metadata: {
      personalSmsReceiptId: receipt.id, personalSmsPassive: true, personalSmsSenderAddress: event.From,
    } } })
  await tx.thread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } })
}
