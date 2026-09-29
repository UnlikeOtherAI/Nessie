import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * Who a Clients reply is sent as: a person, or an agent — on its own in a
 * customer's wake (`approvedByUserId` null), or with the approval of the
 * person who approved this very send.
 */
export type CommsReplyAuthor =
  | { kind: 'person'; userId: string }
  | { kind: 'agent'; agentId: string; approvedByUserId: string | null }

export type CommsReplyClaimInput = {
  organizationId: string
  conversationId: string
  streamId: string
  endpointId: string
  inReplyToMessageId: string
  idempotencyKey: string
  body: string
  expectedRevision: number
  expectedSendFenceRevision: number
  author: CommsReplyAuthor
  /**
   * An agent author's reply limits for this conversation, counted in the
   * claiming transaction so two concurrent runs cannot both take the last
   * slot. Ignored for a person.
   */
  limits?: { perHour: number; perDay: number }
  now?: Date
}

const HOUR_MS = 60 * 60 * 1000

/**
 * Every conversation on the endpoint changes revision and send fence, so a
 * reply admitted under the channel's previous settings — its replies switch,
 * its agents, its connection — is refused at dispatch.
 */
export const advanceCommsEndpointFences = (tx: Prisma.TransactionClient, endpointId: string) =>
  tx.commsConversation.updateMany({
    where: { streams: { some: { stream: { endpointId } } } },
    data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
  })

/**
 * Claim the right to send one reply on a stream, for any provider.
 *
 * Under the endpoint lock then the stream lock — the order intake, dispatch
 * admission, settlement and recovery all take — it refuses a stream that
 * already holds a send claim and a conversation whose revision or send fence
 * moved, then in one transaction takes the durable stream claim, writes the
 * `pending` outbound row and stamps every currently unanswered inbound row
 * with this claim. `changed` is a lost claim: a new message, a takeover or
 * another send. `limit` is an agent author at one of its limits; nothing is
 * written.
 */
export const claimCommsReply = async (
  prisma: PrismaClient,
  input: CommsReplyClaimInput,
): Promise<'claimed' | 'changed' | 'limit'> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
  const stream = await tx.commsStream.findUnique({
    where: { id: input.streamId },
    select: { sendClaimId: true },
  })
  if (!stream || stream.sendClaimId) return 'changed'
  const now = input.now ?? new Date()
  if (input.author.kind === 'agent' && input.limits) {
    const agentReplies = (since: number) => tx.commsMessage.count({
      where: {
        conversationId: input.conversationId,
        kind: 'outbound',
        authorAgentId: { not: null },
        createdAt: { gt: new Date(now.getTime() - since) },
      },
    })
    const [lastHour, lastDay] = await Promise.all([agentReplies(HOUR_MS), agentReplies(24 * HOUR_MS)])
    if (lastHour >= input.limits.perHour || lastDay >= input.limits.perDay) return 'limit'
  }
  const updated = await tx.commsConversation.updateMany({
    where: {
      id: input.conversationId,
      organizationId: input.organizationId,
      revision: input.expectedRevision,
      sendFenceRevision: input.expectedSendFenceRevision,
    },
    data: { revision: { increment: 1 } },
  })
  if (updated.count !== 1) return 'changed'
  await tx.commsStream.update({
    where: { id: input.streamId },
    data: {
      sendClaimId: input.idempotencyKey,
      sendClaimedAt: now,
      sendClaimFenceRevision: input.expectedSendFenceRevision,
    },
  })
  await tx.commsMessage.create({
    data: {
      conversationId: input.conversationId,
      streamId: input.streamId,
      clientRequestId: input.idempotencyKey,
      replyToMessageId: input.inReplyToMessageId,
      kind: 'outbound',
      body: input.body,
      ...(input.author.kind === 'person'
        ? { authorUserId: input.author.userId }
        : { authorAgentId: input.author.agentId }),
      occurredAt: now,
      deliveryState: 'pending',
    },
  })
  await tx.commsMessage.updateMany({
    where: {
      conversationId: input.conversationId,
      streamId: input.streamId,
      kind: 'inbound',
      importedAt: null,
      repliedAt: null,
      noReplyNeededAt: null,
      replyClaimId: null,
    },
    data: { replyClaimId: input.idempotencyKey },
  })
  return 'claimed'
})
