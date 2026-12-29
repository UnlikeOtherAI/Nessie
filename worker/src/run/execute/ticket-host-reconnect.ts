import { QueueRetryAfterError } from '@nessie/runtime'
import { GoalMetadataSchema, goalView, TICKET_WORK_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

export class TicketHostReconnecting extends QueueRetryAfterError {}

/** Delay only the original, unclaimed job. A queue redelivery must repeat admission from the beginning. */
export async function deferOfflineTicketStart(
  prisma: PrismaClient, payload: RunExecuteJobPayload, lastSeenAt: Date, now = new Date(),
): Promise<void> {
  const { actorContext, agentId, runId, threadId } = payload
  const { purpose, ticketWorkId } = actorContext.actionContext
  if (purpose !== TICKET_WORK_PURPOSE || !ticketWorkId || payload.interactive
    || actorContext.actor.actorType !== 'agent' || actorContext.actor.actorId !== agentId) return

  const run = await prisma.run.findFirst({
    where: { id: runId, agentId, threadId, ticketWorkId, triggerMessageId: payload.messageId,
      status: 'pending', startedAt: null, finishedAt: null, executorToken: null, cancelRequestedAt: null,
      pauseRequestedAt: null, restartOfRunId: null, continuationOfRunId: null, delegationRootRunId: null,
      localInferenceBindingId: null, toolCalls: { none: {} },
      ticketWork: { is: { agentId, threadId, status: 'active', endedAt: null, awaitingAnswerAt: null,
        task: { assigneeAgentId: agentId, assigneeUserId: null, status: { in: ['in_progress', 'review'] } },
        trigger: { is: { agentId, enabled: true, status: 'active', retiredAt: null } } } } },
    select: { createdAt: true, ticketWork: { select: { goalMetadata: true, deliveryReceipt: true } } },
  })
  if (!run?.ticketWork || +lastSeenAt < +run.createdAt - 5 * 60_000) return
  // The queue rewrites enqueued_at on retry. Only the original run fixes the deadline.
  const expiresAt = new Date(+run.createdAt + 3 * 60_000)
  if (+expiresAt <= +now || +now < +run.createdAt) return
  const { goalMetadata, deliveryReceipt } = run.ticketWork
  if (deliveryReceipt !== null && (typeof deliveryReceipt !== 'object' || Array.isArray(deliveryReceipt)
    || 'hold' in deliveryReceipt)) return
  if (goalMetadata != null) {
    const goal = GoalMetadataSchema.safeParse(goalMetadata)
    if (!goal.success || goal.data.pausedAt
      || goalView({ kind: 'ticket_work', id: ticketWorkId }, 'active', goal.data).state !== 'active') return
  }
  if (await prisma.localInferenceAttempt.count({ where: { runId } })) return
  throw new TicketHostReconnecting('Waiting for the ticket’s Computer to reconnect.',
    Math.min(30_000, +expiresAt - +now), { reason: 'ticket_local_cli_offline', expiresAt })
}
