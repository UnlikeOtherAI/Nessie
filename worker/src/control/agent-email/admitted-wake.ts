import { Prisma } from '@prisma/client'
import { parseAgentId, parseRunId, parseTaskId, parseThreadId } from '@nessie/schemas'
import type { ParsedEmail } from '@nessie/agent-mail'
import { enqueueRunExecution } from '../../queue.js'
import { claimThreadRunOrPend } from '../../run/thread-serialization.js'
import { recordManagedMailDelivery } from '@nessie/team-admin'
import { mailboxExecutionOrigin } from './authority.js'
import { buildInboundEmailActorContext } from './actor.js'
import type { InboundEmailDeps } from './inbound.js'
import type { ResolvedMailbox } from './inbound-storage.js'

/**
 * The compact, server-authored reference message plus the run claim.
 *
 * The reference message is what makes the correspondence visible in chat and
 * gives the run something to answer; the email itself is loaded into the run's
 * context from the store, never from this message.
 */
export const postReferenceAndWake = async (
  tx: Prisma.TransactionClient,
  deps: InboundEmailDeps,
  mailbox: ResolvedMailbox,
  conversation: { id: string; threadId: string },
  parsed: ParsedEmail & { id: string },
): Promise<string | null> => {
  const { origin, authorizerId } = mailboxExecutionOrigin({ ...mailbox,
    inferenceOrigin: mailbox.inferenceOrigin ?? null, createdByUserId: mailbox.createdByUserId ?? null })
  const sender = parsed.fromName
    ? `${parsed.fromName} <${parsed.fromAddress ?? 'unknown'}>`
    : parsed.fromAddress ?? 'unknown sender'
  const content = `📧 New email from ${sender}\nSubject: ${parsed.subject}`

  const delivery = await recordManagedMailDelivery(tx, { source: 'agent-email.inbound',
    sourceId: mailbox.id, agentId: mailbox.agentId, channelId: mailbox.channelId, now: new Date(),
    dedupeKey: `email:${parsed.id}`, payload: { mailboxId: mailbox.id, conversationId: conversation.id,
      messageId: parsed.id } })
  if (!delivery) return null
  const promptMessage = await tx.message.create({
    data: {
      content,
      metadata: {
        emailInbound: {
          conversationId: conversation.id,
          mailboxId: mailbox.id,
          messageId: parsed.id,
        },
      } as Prisma.InputJsonValue,
      role: 'user',
      threadId: conversation.threadId,
    },
    select: { id: true },
  })

  const baseActorContext = buildInboundEmailActorContext({
    agentId: mailbox.agentId,
    teamId: mailbox.teamId,
    origin,
    authorizerUserId: authorizerId,
    principalUserId: mailbox.principalUserId,
    channelId: mailbox.channelId,
    organizationId: mailbox.organizationId,
    threadId: conversation.threadId,
  })

  // The same per-(agent, thread) claim chat replies and trigger fires use: a
  // second email arriving mid-run pends for the batched follow-up instead of
  // starting a concurrent run in the same conversation.
  const claim = await claimThreadRunOrPend(tx, {
    agentId: mailbox.agentId,
    ...(mailbox.principalUserId ? { principalUserId: mailbox.principalUserId } : {}),
    pending: {
      actorContext: baseActorContext,
      channelId: mailbox.channelId,
      // Never a live human turn: nobody is watching, so the run's unattended
      // floors apply and it may not open new outbound correspondence.
      interactive: false,
      messageId: promptMessage.id,
      replyPlacement: 'thread',
      ...delivery,
    },
    threadId: conversation.threadId,
  })
  if (claim !== 'claimed') return null

  const run = await tx.run.create({
    data: {
      agentId: mailbox.agentId,
      status: 'pending',
      replyPlacement: 'thread',
      principalUserId: mailbox.principalUserId,
      threadId: conversation.threadId,
      triggerMessageId: promptMessage.id,
      ...delivery,
    },
    select: { id: true },
  })
  const task = await tx.task.create({
    data: {
      agentId: mailbox.agentId,
      organizationId: mailbox.organizationId,
      purpose: `Email: ${parsed.subject}`.slice(0, 200),
      runId: run.id,
      status: 'inbox',
    },
    select: { id: true },
  })

  await enqueueRunExecution(
    tx,
    {
      actorContext: buildInboundEmailActorContext({
        agentId: mailbox.agentId,
        teamId: mailbox.teamId,
        origin,
        authorizerUserId: authorizerId,
        principalUserId: mailbox.principalUserId,
        channelId: mailbox.channelId,
        organizationId: mailbox.organizationId,
        taskId: task.id,
        threadId: conversation.threadId,
      }),
      agentId: parseAgentId(mailbox.agentId),
      ...(mailbox.principalUserId ? { principalUserId: mailbox.principalUserId } : {}),
      interactive: false,
      messageId: promptMessage.id,
      promptOverride: content,
      runId: parseRunId(run.id),
      taskId: parseTaskId(task.id),
      threadId: parseThreadId(conversation.threadId),
    },
    `agent-email:${conversation.id}:${promptMessage.id}`,
  )
  void deps
  return run.id
}
