import type { Prisma } from '@prisma/client'
import {
  AuthorizedActionContextSchema, TICKET_WORK_PURPOSE, TicketWorkKickoffMetadataSchema, ticketKickoffReasons,
  type TicketWorkKickoffEvent, type TicketWorkKickoffMetadata,
} from '@nessie/schemas'
import { ticketQuestionState, TICKET_QUESTION_AWAITING_REPORT, type TicketQuestionWork } from './ticket-session-questions.js'

type KickoffWrite = { content: string; metadata: Prisma.InputJsonObject; triggerDeliveryId?: string | null }
type KickoffInput = {
  awaitingReport?: ReadonlySet<string>; claimedRunId?: string; content: string; kickoff: TicketWorkKickoffMetadata; messageId: string
  threadId: string; withdrawn: readonly TicketWorkKickoffEvent[]; workId: string
}

/** Called under the thread slot. A folded kickoff costs one wake however many events it carries. */
export const withdrawTicketKickoffEvents = async (
  tx: Prisma.TransactionClient, input: KickoffInput,
): Promise<KickoffWrite | null> => {
  const { kickoff, messageId, threadId, withdrawn, workId } = input
  const ids = withdrawn.map(event => event.session!.deliveryId)
  const remaining = kickoff.events.filter(event => !event.session || !ids.includes(event.session.deliveryId))
  for (const event of withdrawn) {
    const session = event.session!
    const delivery = await tx.agentTriggerDelivery.findUnique({ where: { id: session.deliveryId }, select: { payload: true } })
    if (delivery?.payload && typeof delivery.payload === 'object' && !Array.isArray(delivery.payload)) {
      const deferred = input.awaitingReport?.has(session.deliveryId)
      await tx.agentTriggerDelivery.update({ where: { id: session.deliveryId }, data: {
        status: 'skipped', errorMessage: deferred ? TICKET_QUESTION_AWAITING_REPORT : 'no_longer_applies', nextRetryAt: null,
        payload: { ...delivery.payload, outcome: 'skipped', skipReason: deferred ? TICKET_QUESTION_AWAITING_REPORT : 'no_longer_applies' },
      } })
    }
    const equal = (key: string[], value: string | number) => ({ metadata: { path: ['ticketWorkEvent', ...key], equals: value } })
    await tx.message.deleteMany({ where: { role: 'system', threadId, AND: [
      equal(['kind'], 'woken'), equal(['workId'], workId), equal(['reason'], event.reason),
      // Legacy session rows lack a question id. Match the whole strict session tuple.
      { metadata: { path: ['ticketWorkEvent', 'session'], equals: {
        sessionId: session.sessionId, turn: session.turn, ...(session.questionId ? { questionId: session.questionId } : {}),
      } } },
    ] } })
  }
  const claimed = input.claimedRunId
  if (!remaining.length) {
    if (claimed) {
      await tx.message.update({ where: { id: messageId }, data: { content: 'The coding session question is no longer pending.',
        metadata: { ticketWorkKickoffWithdrawn: { workId } } } })
      await tx.run.updateMany({ where: { id: claimed, ticketWorkId: workId, threadId, triggerMessageId: messageId,
        triggerDeliveryId: { in: ids } }, data: { triggerDeliveryId: null } })
    } else {
      await tx.runThreadPendingMessage.deleteMany({ where: { messageId } })
      await tx.message.delete({ where: { id: messageId } })
    }
    await tx.agentTicketWork.update({ where: { id: workId }, data: { wakeCount: { decrement: 1 } } })
    return null
  }
  const previousReasons = ticketKickoffReasons(kickoff.events).join('\n')
  const reasons = ticketKickoffReasons(remaining).join('\n')
  // Preserve the original facts and instructions. The worker refreshes both at run start.
  const content = input.content.startsWith(previousReasons + '\n\n') ? reasons + input.content.slice(previousReasons.length) : reasons
  const metadata = { ticketWorkKickoff: { ...kickoff, events: remaining } } satisfies Prisma.InputJsonObject
  await tx.message.update({ where: { id: messageId }, data: { content, metadata } })
  const triggerDeliveryId = remaining.find(event => event.session)?.session?.deliveryId ?? null
  const updated = claimed
    ? await tx.run.updateMany({ where: { id: claimed, threadId, ticketWorkId: workId, triggerMessageId: messageId,
      triggerDeliveryId: { in: ids } }, data: { triggerDeliveryId } })
    : await tx.runThreadPendingMessage.updateMany({ where: { threadId, messageId, triggerDeliveryId: { in: ids } },
      data: { triggerDeliveryId } })
  return { content, metadata, ...(updated.count ? { triggerDeliveryId } : {}) }
}

export const classifyTicketQuestionWithdrawals = async (
  tx: Prisma.TransactionClient, work: TicketQuestionWork, questions: readonly TicketWorkKickoffEvent[],
) => {
  const withdrawn: TicketWorkKickoffEvent[] = []
  const awaitingReport = new Set<string>()
  for (const event of questions) {
    if (!event.session) continue
    const state = await ticketQuestionState(tx, work, event.session)
    if (state !== 'pending') withdrawn.push(event)
    if (state === 'unavailable') awaitingReport.add(event.session.deliveryId)
  }
  return { withdrawn, awaitingReport }
}

type Pending = {
  actorContext: Prisma.JsonValue; agentId: string; messageId: string; threadId: string; triggerId: string | null
  message: { content: string; metadata: Prisma.JsonValue; role: string }
}

/** Recheck a system kickoff when its slot actually becomes free, including sweeps after a restart. */
export const filterPendingTicketQuestions = async (
  tx: Prisma.TransactionClient, pending: Pending,
): Promise<KickoffWrite | null | undefined> => {
  const { message, agentId, threadId, messageId, triggerId } = pending
  if (message.role !== 'system' || !triggerId || !message.metadata || typeof message.metadata !== 'object'
    || Array.isArray(message.metadata) || !message.metadata.ticketWorkKickoff) return
  const parsed = TicketWorkKickoffMetadataSchema.safeParse(message.metadata.ticketWorkKickoff)
  if (!parsed.success) return
  const kickoff = parsed.data
  // Older question kickoffs used a session reminder without a request ID. They cannot be matched safely.
  const questions = kickoff.events.filter(event => event.reason === 'reminder' && event.session)
  if (!questions.length) return
  const actor = AuthorizedActionContextSchema.parse(pending.actorContext)
  if (actor.actionContext.purpose !== TICKET_WORK_PURPOSE || actor.actionContext.ticketWorkId !== kickoff.workId
    || actor.actor.actorType !== 'agent' || actor.actor.actorId !== agentId || actor.actionContext.effectiveUserId) {
    throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
  }
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: kickoff.workId, organizationId: actor.tenant.organizationId, agentId, threadId, triggerId,
  }, select: {
    id: true, status: true, taskId: true, agentId: true, policyId: true, executorId: true, organizationId: true,
    lastObservedTurn: true, sessionIds: true, sessionOrigins: true,
  } })
  if (!work) throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
  const { withdrawn, awaitingReport } = await classifyTicketQuestionWithdrawals(tx, work, questions)
  if (!withdrawn.length) return
  return withdrawTicketKickoffEvents(tx, { content: message.content, kickoff, threadId, workId: work.id, messageId, withdrawn, awaitingReport })
}
