import type { Prisma } from '@prisma/client'
import { AgentCardSpecSchema } from '@nessie/schemas'
import { createSystemAuthoredMessage, createSystemAuthoredReply } from '@nessie/team-admin'

/** The run an expired card ended, for the drain and the announcements after commit. */
export type EndedCardRun = {
  agentId: string
  notice: { content: string; id: string; restricted: boolean }
  principalUserId: string | null
  replyRootMessageId: string | null
  threadId: string
}

/**
 * The run parked on a card nobody answered in time ends, the way a run parked
 * on an expired approval does (`terminalizeWaitingApprovalRunInTransaction`):
 * failed, with a notice in its thread that says the question expired, its
 * task failed and its agent idle, so the conversation's slot is free. It does
 * not wake the agent. Its checkpoint is left unconsumed, so the person's next
 * reply in the conversation carries on from where it stopped.
 *
 * Takes the transaction that expired the card, so a crash cannot leave an
 * expired card beside a run still parked on it. Null when the run is no longer
 * parked — another writer ended it first, and this one writes nothing.
 */
export const endRunWaitingOnExpiredCard = async (
  tx: Prisma.TransactionClient,
  card: { id: string; organizationId: string; spec: Prisma.JsonValue; waitRunId: string },
  reason: 'expired' | 'cancelled' = 'expired',
): Promise<EndedCardRun | null> => {
  const status = reason === 'cancelled' ? 'cancelled' : 'failed'
  const runId = card.waitRunId
  const run = await tx.run.findFirst({
    where: { id: runId, thread: { channel: { organizationId: card.organizationId } } },
    select: { agentId: true, principalUserId: true, replyRootMessageId: true, threadId: true },
  })
  if (!run) return null
  const ended = await tx.run.updateMany({
    where: { id: runId, status: 'waiting_input' },
    data: { finishedAt: new Date(), status },
  })
  if (ended.count !== 1) return null

  const spec = AgentCardSpecSchema.safeParse(card.spec)
  const question = spec.success ? `The question “${spec.data.title}”` : 'The question'
  // The notice names what the run read, so it carries the run's restriction.
  const basisScopes = await tx.runBasisScope.findMany({
    where: { runId },
    select: { scopeId: true, scopeType: true },
  })
  // Follower decision: nobody new — the run's participants already follow.
  const noticeInput = {
    agentId: run.agentId,
    basisScopes,
    ...(reason === 'cancelled' ? {
      metadata: { runStop: { notice: { version: 1, key: 'cancelled', partial: false } } },
    } : {}),
    content: reason === 'cancelled' ? 'cancelled'
      : `${question} expired before anyone answered, so I stopped here. Reply to carry on.`,
    followedByUserIds: [],
    onBehalfOfUserId: run.principalUserId,
    role: 'assistant' as const,
    threadId: run.threadId,
  }
  const notice = run.replyRootMessageId
    ? (await createSystemAuthoredReply(tx, {
      ...noticeInput,
      authorId: run.agentId,
      rootMessageId: run.replyRootMessageId,
    })).message
    : await createSystemAuthoredMessage(tx, noticeInput)

  await tx.task.updateMany({ where: { runId }, data: { status } })
  const task = await tx.task.findFirst({ where: { runId }, select: { id: true } })
  if (task) {
    await tx.taskEvent.create({
      data: { eventType: reason === 'cancelled' ? 'run.card_cancelled' : 'run.card_expired',
        payload: { cardId: card.id, runId }, taskId: task.id },
    })
  }
  await tx.agent.updateMany({
    where: { id: run.agentId, status: 'waiting_input' },
    data: { status: 'idle' },
  })
  return {
    ...run,
    notice: { content: reason === 'cancelled' ? '' : notice.content, id: notice.id, restricted: basisScopes.length > 0 },
  }
}
