import type { PrismaClient } from '@prisma/client'
import { sendCommsSmsReply, type CommsSmsReplyDeps, type CommsSmsReplyInput } from './comms-sms-reply.js'
import { SmsDomainError } from './sms-domain.js'
import { SmsE164 } from './sms-provider-request.js'
import { resolveContactIdentity } from './comms-contact-identity.js'
import type { CommsReplyAuthor } from './comms-reply-admission.js'

export type CommsSmsStartInput = Omit<CommsSmsReplyInput, 'conversationId' | 'streamId' | 'inReplyToMessageId'
  | 'expectedRevision' | 'expectedSendFenceRevision'> & {
  /** The team's SMS channel the text goes out from. */
  endpointId: string
  /** The customer's number, international form. */
  to: string
}

/** "+44 7700 900123" and "+44 (0)7700-900123" are the same number; anything without a country code is refused. */
export const smsStartAddress = (raw: string): string | null => {
  const compact = raw.trim().replace(/\(0\)/gu, '').replace(/[\s().-]/gu, '')
  const parsed = SmsE164.safeParse(compact)
  return parsed.success ? parsed.data : null
}

/**
 * Text a customer first, through the same send as a reply: its claim, fences, limits, prepaid hold, destination
 * check and provider call. The conversation is opened for the number on the channel, as an inbound text would
 * open it, held by the person who starts it; a number that already has a conversation on the channel is not
 * started again — the caller opens that one instead. A replayed key reports the first attempt.
 */
export const startCommsSmsConversation = async (
  prisma: PrismaClient, input: CommsSmsStartInput, deps: CommsSmsReplyDeps,
) => {
  const to = smsStartAddress(input.to)
  if (!to) throw new SmsDomainError('ADDRESS_INVALID', 400)
  const previous = await prisma.commsMessage.findUnique({ where: { clientRequestId: input.idempotencyKey },
    select: { conversationId: true, streamId: true } })
  const opened = previous?.streamId
    ? { conversationId: previous.conversationId, streamId: previous.streamId, existing: false }
    : await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
      const endpoint = await tx.commsEndpoint.findFirst({ where: { id: input.endpointId,
        organizationId: input.organizationId, provider: 'sms', status: 'active' },
      select: { id: true, organizationId: true, teamId: true, externalAccountId: true } })
      if (!endpoint) throw new SmsDomainError('REPLY_UNAVAILABLE')
      const identity = await resolveContactIdentity(tx, endpoint,
        { provider: 'sms', number: to }, new Date())
      const existing = await tx.commsStream.findUnique({ where: { endpointId_externalStreamId: {
        endpointId: endpoint.id, externalStreamId: to } }, include: { conversations: { take: 1 } } })
      const linked = existing?.conversations[0]?.conversationId
      if (existing && !existing.identityId && identity) {
        await tx.commsStream.updateMany({ where: { id: existing.id, identityId: null },
          data: { identityId: identity.id } })
      }
      if (existing && linked) return { conversationId: linked, streamId: existing.id, existing: true }
      const outreach = await tx.outboxItem.findFirst({ where: { sendKey: input.idempotencyKey,
        teamId: endpoint.teamId, organizationId: input.organizationId, status: 'sending' }, select: { id: true } })
      const stream = await tx.commsStream.create({ data: { endpointId: endpoint.id, externalStreamId: to,
        customerAddress: to, identityId: identity?.id ?? null,
        conversations: { create: { conversation: { create: {
          organizationId: input.organizationId, topic: to, state: 'waiting_on_customer', awaitingFirstReply: Boolean(outreach),
          ...(input.author.kind === 'person' ? { assignedUserId: input.author.userId } : {}),
        } } } } }, include: { conversations: { take: 1 } } })
      return { conversationId: stream.conversations[0]!.conversationId, streamId: stream.id, existing: false }
    })
  if (opened.existing) return { ...opened, messageId: null, deliveryState: null }
  const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: opened.conversationId },
    select: { revision: true, sendFenceRevision: true } })
  const sent = await sendCommsSmsReply(prisma, { organizationId: input.organizationId,
    idempotencyKey: input.idempotencyKey, body: input.body, author: input.author, authorize: input.authorize,
    ...(input.prepaid ? { prepaid: input.prepaid } : {}), ...(input.limits ? { limits: input.limits } : {}),
    conversationId: opened.conversationId,
    streamId: opened.streamId, inReplyToMessageId: null, expectedRevision: conversation.revision,
    expectedSendFenceRevision: conversation.sendFenceRevision }, deps)
  return { ...opened, ...sent }
}

/**
 * Whether an author may write in the conversation a number already has, as any reply's author could: a person
 * into one they hold; an agent into one nobody holds and automation has not been paused in.
 */
export const mayWriteInCommsConversation = (author: CommsReplyAuthor,
  conversation: { assignedUserId: string | null; automationPausedAt: Date | null }): boolean =>
  author.kind === 'person' ? conversation.assignedUserId === author.userId
    : !conversation.assignedUserId && !conversation.automationPausedAt

/**
 * A first text that is always written somewhere: a new conversation for the number, or — when it already has one
 * on the channel — that conversation, as a reply would be, if its author may write there. Otherwise `held`, and
 * nothing is sent, because that conversation is somebody else's to answer.
 */
export const sendCommsFirstSms = async (
  prisma: PrismaClient, input: CommsSmsStartInput, deps: CommsSmsReplyDeps,
): Promise<{ kind: 'sent' | 'held'; conversationId: string }> => {
  const started = await startCommsSmsConversation(prisma, input, deps)
  if (!started.existing) return { conversationId: started.conversationId, kind: 'sent' }
  const conversation = await prisma.commsConversation.findUnique({ where: { id: started.conversationId },
    select: { assignedUserId: true, automationPausedAt: true, revision: true, sendFenceRevision: true } })
  if (!conversation || !mayWriteInCommsConversation(input.author, conversation)) {
    return { conversationId: started.conversationId, kind: 'held' }
  }
  await sendCommsSmsReply(prisma, { author: input.author, authorize: input.authorize, body: input.body,
    idempotencyKey: input.idempotencyKey, organizationId: input.organizationId,
    ...(input.prepaid ? { prepaid: input.prepaid } : {}), ...(input.limits ? { limits: input.limits } : {}),
    conversationId: started.conversationId,
    expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
    inReplyToMessageId: null, streamId: started.streamId }, deps)
  return { conversationId: started.conversationId, kind: 'sent' }
}
