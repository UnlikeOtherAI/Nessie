import { Prisma, type PrismaClient } from '@prisma/client'
import { CommsEmailStartInputSchema, OutboxPreparedItemSchema, type OutboxPreparedItem } from '@nessie/schemas'

export class ClientsOutboxError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}
export const outboxChanged = () => new ClientsOutboxError(409, 'OUTBOX_CHANGED', 'The message changed. Read it again.')
export type OutboxScope = { organizationId: string; teamId: string; userId: string }
export const OUTBOX_INCLUDE = { request: { include: { agent: { select: { id: true, name: true } } } },
  endpoint: true, sentMessage: { select: { conversationId: true } } } as const
export type OutboxRow = Prisma.ClientsOutboxItemGetPayload<{ include: typeof OUTBOX_INCLUDE }>
const EmailMessage = CommsEmailStartInputSchema.pick({ to: true, subject: true, body: true })

/** Preparation, human editing and agent revisions accept exactly what the existing sender can carry. */
export const validateOutboxMessage = (channel: string, address: string,
  message: { subject?: string; body: string }) => {
  if (channel === 'email' && !EmailMessage.safeParse({ to: address, ...message }).success) {
    throw new ClientsOutboxError(422, 'OUTBOX_EMAIL_INVALID', 'Use a valid recipient, subject and email body.')
  }
  if (channel === 'sms' && (!/^\+[1-9]\d{7,14}$/u.test(address) || message.body.length > 1600)) {
    throw new ClientsOutboxError(422, 'OUTBOX_SMS_INVALID', 'Use an international number and at most 1600 characters.')
  }
}

/** Caller supplies only endpoints admitted through its existing human/agent Clients authority. */
export const prepareClientsOutbox = async (prisma: PrismaClient, scope: OutboxScope, input: {
  agentId: string; threadId: string; originKey: string; requestId?: string; title: string;
  items: readonly OutboxPreparedItem[]; endpointIds: readonly string[];
}) => prisma.$transaction(async tx => {
  const items = input.items.map(item => OutboxPreparedItemSchema.parse(item))
  if (new Set(items.map(item => item.key)).size !== items.length) {
    throw new ClientsOutboxError(422, 'OUTBOX_DUPLICATE_KEY', 'Give each message its own key.')
  }
  const endpoints = await tx.commsEndpoint.findMany({ where: { id: { in: [...input.endpointIds] },
    organizationId: scope.organizationId, teamId: scope.teamId, status: 'active' } })
  const endpointById = new Map(endpoints.map(endpoint => [endpoint.id, endpoint]))
  for (const item of items) {
    const endpoint = endpointById.get(item.endpointId)
    // WhatsApp has no Clients sender yet. Never promise that a free-text draft can be sent there.
    if (!endpoint || !['email', 'sms'].includes(endpoint.provider)) {
      throw new ClientsOutboxError(409, 'OUTBOX_CHANNEL_UNAVAILABLE', 'Choose an active email or SMS Clients channel.')
    }
    validateOutboxMessage(endpoint.provider, item.recipient.address, item.message)
  }
  if (!input.requestId) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'outbox-origin:' + input.originKey}))`
  }
  const request = input.requestId
    ? await tx.clientsOutboxRequest.findFirst({ where: { id: input.requestId, organizationId: scope.organizationId,
      teamId: scope.teamId, agentId: input.agentId, threadId: input.threadId, requesterUserId: scope.userId } })
    : await tx.clientsOutboxRequest.upsert({ where: { originKey: input.originKey }, update: {}, create: {
      organizationId: scope.organizationId, teamId: scope.teamId, requesterUserId: scope.userId,
      agentId: input.agentId, threadId: input.threadId, originKey: input.originKey, title: input.title,
    } })
  if (!request || request.organizationId !== scope.organizationId || request.teamId !== scope.teamId
    || request.agentId !== input.agentId || request.threadId !== input.threadId
    || request.requesterUserId !== scope.userId) {
    throw new ClientsOutboxError(404, 'NOT_FOUND', 'Request not found.')
  }
  // Serializes appends and the single doorway card, including replayed prepare calls.
  await tx.$queryRaw`SELECT id FROM clients_outbox_requests WHERE id = ${request.id}::uuid FOR UPDATE`
  await tx.clientsOutboxItem.createMany({ skipDuplicates: true, data: items.map(item => ({
    requestId: request.id, recipientKey: item.key, recipient: item.recipient, endpointId: item.endpointId,
    channel: endpointById.get(item.endpointId)!.provider, subject: item.message.subject ?? null,
    body: item.message.body, agentSubject: item.message.subject ?? null, agentBody: item.message.body,
    reason: item.reason, findings: item.findings, evidence: item.evidence.map(entry => ({ ...entry,
      external: /^https?:\/\//u.test(entry.href) })),
  })) })
  const count = await tx.clientsOutboxItem.count({ where: { requestId: request.id } })
  // One doorway per request; append updates its count instead of posting another message.
  const current = await tx.clientsOutboxRequest.findUniqueOrThrow({ where: { id: request.id } })
  const metadata = { clientsOutbox: { requestId: request.id, title: request.title, count } }
  const content = `${request.title} (${count})\n/comms/outbox?request=${request.id}`
  if (current.cardMessageId) {
    await tx.message.update({ where: { id: current.cardMessageId }, data: { content, metadata } })
  } else {
    const card = await tx.message.create({ data: { threadId: request.threadId, agentId: input.agentId,
      role: 'assistant', content, metadata } })
    await tx.clientsOutboxRequest.update({ where: { id: request.id }, data: { cardMessageId: card.id } })
  }
  const updated = await tx.clientsOutboxRequest.findUniqueOrThrow({ where: { id: request.id } })
  return { requestId: request.id, count, cardMessageId: updated.cardMessageId!,
    href: `/comms/outbox?request=${request.id}` }
})

/** Revision and state are checked by the writer, even when the caller just read the item. */
export const changeClientsOutboxItem = async (prisma: PrismaClient, item: OutboxRow,
  revision: number, data: Prisma.ClientsOutboxItemUncheckedUpdateManyInput, status = 'to_review') => {
  const changed = await prisma.clientsOutboxItem.updateMany({ where: { id: item.id, revision, status,
    OR: [{ deliveryState: null }, { deliveryState: 'failed' }] },
  data: { ...data, revision: { increment: 1 } } })
  if (!changed.count) throw outboxChanged()
}
