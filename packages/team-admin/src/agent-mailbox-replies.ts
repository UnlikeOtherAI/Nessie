import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { communicationThreadWhere, readCommunicationBasis } from './agent-communication-access.js'

const mailboxRunSchema = z.object({ mailboxReplyRunId: z.string().uuid() })
const legacyDispatchSchema = z.object({ runId: z.string().uuid() })
const legacyReplySchema = z.object({ delivery: z.object({ kind: z.literal('message'), messageId: z.string().uuid() }) })

/** Exact durable keys only: unrelated replies in the same room are never exchange results. */
export const loadMailboxReplies = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { mailboxId: string; recipientAgentId: string; threadId: string },
) => {
  const trigger = await prisma.message.findUnique({
    where: { threadId_clientMessageId: { threadId: input.threadId, clientMessageId: `mailbox:${input.mailboxId}` } },
    select: { metadata: true },
  })
  const exactRun = mailboxRunSchema.safeParse(trigger?.metadata)
  const legacy = await prisma.queueJob.findUnique({
    where: { idempotencyKey: `mailbox:${input.mailboxId}` }, select: { payload: true },
  })
  const legacyDispatch = legacyDispatchSchema.safeParse(legacy?.payload)
  const runs = await prisma.run.findMany({
    where: {
      agentId: input.recipientAgentId, threadId: input.threadId, thread: communicationThreadWhere(actor),
      OR: [
        { triggerMessage: { clientMessageId: `mailbox:${input.mailboxId}` } },
        ...(exactRun.success ? [{ id: exactRun.data.mailboxReplyRunId }] : []),
        ...(legacyDispatch.success ? [{ id: legacyDispatch.data.runId }] : []),
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, status: true },
  })
  const replies = []
  for (const run of runs) {
    const canonical = await prisma.message.findUnique({
      where: { threadId_clientMessageId: { threadId: input.threadId, clientMessageId: `run-reply:${run.id}` } },
      select: { id: true },
    })
    const followup = canonical ? null : await prisma.queueJob.findUnique({
      where: { idempotencyKey: `run-completion-followup:${run.id}` }, select: { payload: true },
    })
    const legacyReply = legacyReplySchema.safeParse(followup?.payload)
    const replyId = canonical?.id ?? (legacyReply.success ? legacyReply.data.delivery.messageId : null)
    if (!replyId) continue
    const reply = await prisma.message.findFirst({
      where: {
        id: replyId, threadId: input.threadId, deletedAt: null,
        OR: [
          { role: 'assistant', agentId: input.recipientAgentId },
          { role: 'user', metadata: { path: ['delegatedByAgentId'], equals: input.recipientAgentId } },
        ],
      },
      include: {
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
        thread: { select: { channelId: true } },
      },
    })
    if (!reply) continue
    if (!await canUserReadRunDerivedRecord(prisma, {
      organizationId: actor.tenant.organizationId, readerTeamId: actor.tenant.teamId!, runId: run.id,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity,
    })) return null
    const source = await readCommunicationBasis(prisma, actor, {
      agentId: input.recipientAgentId, channelId: reply.thread.channelId, messageId: reply.id,
      basis: reply.basisScopes, sources: reply.disclosureSources,
    })
    if (!source) return null
    replies.push({ reply, source })
  }
  return { replies, failed: runs.at(-1)?.status === 'failed', cancelled: runs.at(-1)?.status === 'cancelled' }
}
