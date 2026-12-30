import { Prisma } from '@prisma/client'
import {
  AuthorizedActionContextSchema, TICKET_WORK_LIVE_STATUSES, TICKET_WORK_PURPOSE, TicketWorkKickoffMetadataSchema,
  kickoffEventAllowsEndedWork, ticketKickoffReasons,
  type TicketWorkKickoffEvent, type TicketWorkKickoffMetadata,
} from '@nessie/schemas'
import { standingWake } from './discarded-trigger-wakes.js'
import { ticketQuestionState, TICKET_QUESTION_AWAITING_REPORT, type TicketQuestionWork } from './ticket-session-questions.js'

type KickoffWrite = { content: string; metadata: Prisma.InputJsonObject; triggerDeliveryId?: string | null }
type KickoffInput = {
  awaitingReport?: ReadonlySet<string>; claimedRunId?: string; content: string
  fallbackDeliveryIds?: readonly (string | null | undefined)[]
  kickoff: TicketWorkKickoffMetadata; messageId: string
  threadId: string; withdrawn: readonly TicketWorkKickoffEvent[]; withdrawnNotice?: string; workId: string
}

const settleFallbackDeliveries = async (
  tx: Prisma.TransactionClient, deliveryIds: readonly string[], claimedRunId?: string,
): Promise<void> => {
  if (!deliveryIds.length) return
  const unique = [...new Set(deliveryIds)]
  await tx.$queryRaw`SELECT id FROM agent_trigger_deliveries
    WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR NO KEY UPDATE`
  const excluded = claimedRunId ? [claimedRunId] : []
  const skipJson = JSON.stringify({ outcome: 'skipped', skipReason: 'no_longer_applies' })
  await tx.$executeRaw(Prisma.sql`
    UPDATE agent_trigger_deliveries d
    SET status = 'skipped', error_message = 'no_longer_applies', next_retry_at = NULL,
      payload = CASE WHEN jsonb_typeof(d.payload) = 'object'
        THEN d.payload || ${skipJson}::jsonb ELSE d.payload END
    WHERE d.id = ANY(${unique}::uuid[]) AND d.status IN ('pending', 'delivered')
      AND ${standingWake}
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.trigger_delivery_id = d.id AND r.id <> ALL(${excluded}::uuid[]))
      AND NOT EXISTS (SELECT 1 FROM runs r
        WHERE r.drained_trigger_delivery_ids @> ARRAY[d.id] AND r.id <> ALL(${excluded}::uuid[]))`)
}

/** Called under the thread slot. A folded kickoff costs one wake however many events it carries. */
export const withdrawTicketKickoffEvents = async (
  tx: Prisma.TransactionClient, input: KickoffInput,
): Promise<KickoffWrite | null> => {
  const { kickoff, messageId, threadId, withdrawn, workId } = input
  const withdrawnSet = new Set(withdrawn)
  const sessionIds = withdrawn.map(event => event.session?.deliveryId).filter((id): id is string => Boolean(id))
  const remaining = kickoff.events.filter(event => !withdrawnSet.has(event)
    && (!event.session || !sessionIds.includes(event.session.deliveryId)))
  for (const event of withdrawn) {
    if (!event.session) continue
    const session = event.session
    const delivery = await tx.agentTriggerDelivery.findUnique({
      where: { id: session.deliveryId }, select: { payload: true },
    })
    if (delivery?.payload && typeof delivery.payload === 'object' && !Array.isArray(delivery.payload)) {
      const skipReason = input.awaitingReport?.has(session.deliveryId) ? TICKET_QUESTION_AWAITING_REPORT : 'no_longer_applies'
      await tx.agentTriggerDelivery.update({ where: { id: session.deliveryId }, data: {
        status: 'skipped', errorMessage: skipReason, nextRetryAt: null,
        payload: { ...delivery.payload, outcome: 'skipped', skipReason },
      } })
    }
    const equal = (key: string[], value: string | number) => ({ metadata: { path: ['ticketWorkEvent', ...key], equals: value } })
    await tx.message.deleteMany({ where: { role: 'system', threadId, AND: [
      equal(['kind'], 'woken'), equal(['workId'], workId), equal(['reason'], event.reason),
      // Legacy session rows lack a question id. Match the whole strict session tuple.
      { metadata: { path: ['ticketWorkEvent', 'session'], equals: {
        sessionId: session.sessionId, turn: session.turn,
        ...(session.questionId ? { questionId: session.questionId } : {}),
      } } },
    ] } })
  }
  const claimed = input.claimedRunId
  if (!remaining.length) {
    const fallbackIds = (input.fallbackDeliveryIds ?? [])
      .filter((id): id is string => typeof id === 'string' && !sessionIds.includes(id))
    const allSettledIds = [...new Set([...sessionIds, ...fallbackIds])]
    if (claimed) {
      await tx.message.update({ where: { id: messageId }, data: {
        content: input.withdrawnNotice ?? 'The coding session question is no longer pending.',
        metadata: { ticketWorkKickoffWithdrawn: { workId } },
      } })
      if (allSettledIds.length) {
        await tx.run.updateMany({ where: { id: claimed, ticketWorkId: workId, threadId, triggerMessageId: messageId,
          triggerDeliveryId: { in: allSettledIds } }, data: { triggerDeliveryId: null } })
      }
    } else {
      await tx.runThreadPendingMessage.deleteMany({ where: { messageId } })
      await tx.message.delete({ where: { id: messageId } })
    }
    await settleFallbackDeliveries(tx, fallbackIds, claimed)
    await tx.agentTicketWork.updateMany({ where: { id: workId, wakeCount: { gt: 0 } },
      data: { wakeCount: { decrement: 1 } } })
    return null
  }
  const previousReasons = ticketKickoffReasons(kickoff.events).join('\n')
  const reasons = ticketKickoffReasons(remaining).join('\n')
  // Preserve the original facts and instructions. The worker refreshes both at run start.
  const content = input.content.startsWith(previousReasons + '\n\n') ? reasons + input.content.slice(previousReasons.length) : reasons
  const metadata = { ticketWorkKickoff: { ...kickoff, events: remaining } } satisfies Prisma.InputJsonObject
  await tx.message.update({ where: { id: messageId }, data: { content, metadata } })
  const triggerDeliveryId = remaining.find(event => event.session)?.session?.deliveryId ?? null
  const updated = sessionIds.length
    ? (claimed
      ? await tx.run.updateMany({ where: { id: claimed, threadId, ticketWorkId: workId, triggerMessageId: messageId,
        triggerDeliveryId: { in: sessionIds } }, data: { triggerDeliveryId } })
      : await tx.runThreadPendingMessage.updateMany({
        where: { threadId, messageId, triggerDeliveryId: { in: sessionIds } },
        data: { triggerDeliveryId },
      }))
    : { count: 0 }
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
  actorContext: Prisma.JsonValue; agentId: string; messageId: string; threadId: string
  triggerDeliveryId?: string | null; triggerId: string | null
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
  const questions = kickoff.events.filter(event => event.reason === 'reminder' && event.session)
  const liveOnly = kickoff.events.filter(event => !kickoffEventAllowsEndedWork(event))
  if (!questions.length && !liveOnly.length) return
  const actor = AuthorizedActionContextSchema.parse(pending.actorContext)
  if (actor.actionContext.purpose !== TICKET_WORK_PURPOSE || actor.actionContext.ticketWorkId !== kickoff.workId
    || actor.actor.actorType !== 'agent' || actor.actor.actorId !== agentId || actor.actionContext.effectiveUserId) {
    if (questions.length) throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
    return
  }
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: kickoff.workId, organizationId: actor.tenant.organizationId, agentId, threadId,
  }, select: {
    id: true, status: true, taskId: true, agentId: true, policyId: true, executorId: true, organizationId: true,
    triggerId: true, lastObservedTurn: true, sessionIds: true, sessionOrigins: true,
  } })
  if (!work) {
    if (questions.length) throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
    return
  }
  if (!(TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)) {
    if (!liveOnly.length) return
    return withdrawTicketKickoffEvents(tx, {
      content: message.content, kickoff, threadId, workId: work.id, messageId, withdrawn: liveOnly,
      fallbackDeliveryIds: [pending.triggerDeliveryId],
    })
  }
  // Older question kickoffs used a session reminder without a request ID. They cannot be matched safely.
  if (!questions.length) return
  if (work.triggerId !== triggerId) throw new Error('TICKET_WORK_INVALID_RUN_LINEAGE')
  const { withdrawn, awaitingReport } = await classifyTicketQuestionWithdrawals(tx, work, questions)
  if (!withdrawn.length) return
  return withdrawTicketKickoffEvents(tx, {
    content: message.content, kickoff, threadId, workId: work.id, messageId, withdrawn, awaitingReport,
  })
}
