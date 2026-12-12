import { z } from 'zod'
import { isLegacyLinkArray, recoverLegacyCardAnswer } from './legacy-card-answer.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { ResumeRollback } from '@nessie/team-admin'
import { prepareNarrativeReader, resumeRunWithNarrativeAdmission } from './checkpoint-admission.js'

/**
 * What a card-waiting run needs to come back. Written by the worker when the
 * run parked, and parsed rather than trusted: it is Json on the row, exactly
 * like `ApprovalRequest.resumeState`.
 */
export const AgentCardResumeStateSchema = z
  .object({
    actorContext: AuthorizedActionContextSchema,
    interactive: z.boolean(),
    messageId: z.string().min(1),
  })
  .strict()

/**
 * Bring back the run parked on a `wait: true` card through the shared resume
 * core, and record which run carries on. Null when no run waits on the card,
 * or what it parked with no longer parses, so the caller wakes the agent some
 * other way. A refusal from the core (`ResumeRollback`) is the caller's to
 * handle: it aborts whatever the caller's transaction claimed.
 */
export const resumeRunWaitingOnCard = async (
  tx: Prisma.TransactionClient,
  card: { id: string; organizationId: string; resumeState: unknown; waitRunId: string | null },
  resumedByUserId: string, reader?: AuthorizedActionContext,
): Promise<string | null> => {
  if (!card.waitRunId) return null
  const resumeState = AgentCardResumeStateSchema.safeParse(card.resumeState)
  if (!resumeState.success) return null
  // Stop can be stamped on a running job during note generation. Once it
  // parks, the card sweep finishes that stop instead of starting more work.
  const stopping = await tx.run.findFirst({
    where: { id: card.waitRunId, cancelRequestedAt: { not: null } }, select: { id: true },
  })
  if (stopping) throw new ResumeRollback('run_not_waiting')
  const resumed = await resumeRunWithNarrativeAdmission(tx, {
    eventPayload: { fromCardId: card.id },
    interactive: resumeState.data.interactive,
    organizationId: card.organizationId,
    queueKeyPrefix: 'run:card',
    resumeActorContext: resumeState.data.actorContext,
    // The respondent, who need not be whoever the parked run acted as.
    resumedByUserId,
    runId: card.waitRunId,
    suspendedStatus: 'waiting_input',
    triggerMessageId: resumeState.data.messageId,
  }, reader)
  await tx.agentCard.update({ data: { resumedByRunId: resumed.runId }, where: { id: card.id } })
  return resumed.runId
}

const parked = { status: 'waiting_input', checkpoint: { reason: 'card_response', consumedByRunId: null } } as const

/** Before wait intent was published with the card, a fast answer dispatched an ordinary
 * wake instead. Only the worker's exact suspension event binds that card to this checkpoint.
 * The saved execution, never the respondent, supplies authority for the continuation.
 */
const legacyWaitState = async (prisma: PrismaClient, card: {
  id: string; runId: string; run: { authorizationOrigin: unknown; triggerMessageId: string | null }
}, checkpointId: string) => {
  const event = await prisma.taskEvent.findFirst({
    where: { eventType: 'run.suspended', task: { runId: card.runId }, AND: [
      { payload: { path: ['checkpointId'], equals: checkpointId } },
      { payload: { path: ['cardId'], equals: card.id } },
      { payload: { path: ['runId'], equals: card.runId } },
    ] }, select: { id: true },
  })
  if (!event) return null
  const job = await prisma.queueJob.findFirst({
    where: { topic: 'run.execute', runId: card.runId }, orderBy: { enqueuedAt: 'desc' }, select: { payload: true },
  })
  const execution = RunExecuteJobPayloadSchema.safeParse(job?.payload)
  if (job && (!execution.success || execution.data.messageId !== card.run.triggerMessageId
    || execution.data.runId !== card.runId)) return null
  return AgentCardResumeStateSchema.safeParse({
    actorContext: execution.data?.actorContext ?? card.run.authorizationOrigin,
    interactive: execution.data?.interactive ?? false,
    messageId: card.run.triggerMessageId,
  }).data
}

export const reconcileParkedCard = async (prisma: PrismaClient, id: string, admission?: HumanAuthorityAdmission) => {
  const card = await prisma.agentCard.findFirst({ where: { id, run: parked, resumedByRunId: null },
    select: { id: true, waitRunId: true, runId: true, resumeState: true, organizationId: true,
      agentId: true, threadId: true, channelId: true, status: true, resolvedByUserId: true, responseMessageId: true,
      run: { select: { checkpoint: { select: { id: true, sources: true } }, authorizationOrigin: true,
        triggerMessageId: true, principalUserId: true, cancelRequestedAt: true } },
    },
  })
  if (!card?.run.checkpoint || (card.waitRunId !== null && card.waitRunId !== card.runId)) return
  const checkpointId = card.run.checkpoint.id
  const answered = (card.status === 'resolved' || card.status === 'cancelled')
    && card.responseMessageId !== null && card.resolvedByUserId !== null
  if (card.waitRunId && !answered) return
  const state = card.waitRunId ? AgentCardResumeStateSchema.safeParse(card.resumeState).data
    : await legacyWaitState(prisma, card, checkpointId)
  if (!state) return
  const shouldResume = answered && card.run.cancelRequestedAt === null
  // This is a disjoint format check, before narrative admission. An authorization
  // refusal or a malformed versioned envelope can never select the fresh-answer path.
  if (shouldResume && !card.waitRunId && isLegacyLinkArray(card.run.checkpoint.sources)
    && card.resolvedByUserId && card.responseMessageId) {
    await recoverLegacyCardAnswer(prisma, { id, runId: card.runId, checkpointId, agentId: card.agentId,
      channelId: card.channelId, threadId: card.threadId, organizationId: card.organizationId,
      userId: card.resolvedByUserId, responseMessageId: card.responseMessageId }, admission)
    return
  }
  const reader = shouldResume
    ? await prepareNarrativeReader(prisma, { id: card.runId }, { actor: state.actorContext, admission })
    : undefined

  await prisma.$transaction(async tx => {
    // Same row lock as the press and park. Recheck the candidate after taking it:
    // another API instance or a late press may already have consumed the answer.
    await tx.$queryRaw`SELECT id FROM agent_cards WHERE id = ${card.id}::uuid FOR UPDATE`
    const current = await tx.agentCard.findFirst({ where: {
      id, resumedByRunId: null, waitRunId: card.waitRunId,
      status: card.status, responseMessageId: card.responseMessageId,
      run: { status: 'waiting_input',
        checkpoint: { id: checkpointId, consumedByRunId: null, reason: 'card_response' } },
    }, select: { id: true } })
    if (!current) return
    if (answered && card.responseMessageId) {
      // A pre-fix ordinary dispatch must finish before its pending marker can
      // be adopted. Keep the reply and unrelated pending messages intact.
      const ordinary = await tx.queueJob.findUnique({ where: { idempotencyKey: 'orchestrate:card:' + id },
        select: { status: true } })
      if (ordinary && !['done', 'dead'].includes(ordinary.status)) return
      if (ordinary || !card.waitRunId) {
        const pending = await tx.runThreadPendingMessage.deleteMany({ where: {
          threadId: card.threadId, channelId: card.channelId, agentId: card.agentId,
          principalUserId: card.run.principalUserId, messageId: card.responseMessageId,
        } })
        // A completed or pruned ordinary dispatch without this marker may
        // already have delivered the reply elsewhere. Do not deliver it twice.
        if (!pending.count && ordinary?.status !== 'dead') return
      }
    }
    if (!card.waitRunId) {
      await tx.agentCard.update({ where: { id }, data: { waitRunId: card.runId, resumeState: state } })
    }
    if (shouldResume && card.resolvedByUserId) {
      const resumed = await resumeRunWaitingOnCard(tx, { ...card, waitRunId: card.runId, resumeState: state },
        card.resolvedByUserId, reader)
      if (!resumed) throw new ResumeRollback('invalid_resume_state')
    }
  })
}

// A press or a park has already committed. Transient failures stay eligible for the next sweep.
export const reconcileParkedCardBestEffort = async (
  prisma: PrismaClient, id: string, admission?: HumanAuthorityAdmission,
) => {
  try {
    await reconcileParkedCard(prisma, id, admission)
  } catch (error) {
    const reason = error instanceof ResumeRollback ? error.reason : error instanceof Error ? error.name : 'unknown'
    console.error('[agent-card] could not reconcile parked card', { cardId: id, reason })
  }
}

export const reconcileParkedCards = async (prisma: PrismaClient, admission?: HumanAuthorityAdmission) => {
  let after: string | undefined
  for (;;) {
    const rows: { id: string }[] = await prisma.agentCard.findMany({
      where: { run: parked, resumedByRunId: null, ...(after ? { id: { gt: after } } : {}),
        OR: [{ waitRunId: null }, { status: { in: ['resolved', 'cancelled'] }, responseMessageId: { not: null } }] },
      select: { id: true }, orderBy: { id: 'asc' }, take: 100,
    })
    for (const { id } of rows) await reconcileParkedCardBestEffort(prisma, id, admission)
    if (rows.length < 100) break
    after = rows[rows.length - 1]!.id
  }
}
