import { Prisma, type PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { BoardResearchAuthorizationSchema, TaskEventAuthorshipSchema, TicketChangedStoredConfigSchema,
  TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'
import { BoardResearchAuthorityError, lockBoardResearchAgent, lockTicketColumn,
  prepareBoardResearchSponsor, recordTaskEvent, resolveTaskHomeBoard } from '@nessie/team-admin'
import { lockTicketDeliveryTrigger } from './ticket-wake-lock.js'
import { createTicketWorkSeam } from './ticket-work.js'
import { prepareTicketWorkOwner } from './ticket-work-owner.js'

/** A saved research-ready event is the only machine-origin doorway to this exact coordinator rule. */
export const dispatchBoardResearchHandoff = async (
  prisma: PrismaClient, input: { organizationId: string; triggerId: string; readyEventId: string },
  admission?: HumanAuthorityAdmission,
): Promise<void> => {
  const work = await prisma.agentTicketWork.findFirst({ where: { researchReadyEventId: input.readyEventId,
    triggerId: input.triggerId, organizationId: input.organizationId, status: 'done', endedReason: 'research_complete' },
  select: { id: true, taskId: true, agentId: true, projectId: true, boardResearchAuthorization: true,
    researchHandoffState: true } })
  if (!work || work.researchHandoffState) return
  const source = BoardResearchAuthorizationSchema.parse(work.boardResearchAuthorization)
  const sponsor = await prepareBoardResearchSponsor(prisma,
    { authorization: source, triggerId: input.triggerId }, admission)
  const receiving = await prisma.agentTrigger.findFirst({ where: { id: source.policy.readyTriggerId,
    agentId: source.policy.coordinatorAgentId, enabled: true, status: 'active', type: 'ticket_changed',
    scopeBoardId: source.boardId, scopeProjectId: source.projectId },
  select: { id: true, agentId: true, config: true, targetChannelId: true } })
  if (!receiving?.agentId) throw new QueueRetryAfterError('The research review rule is paused or unavailable.', 30000,
    { reason: 'board_research_handoff_held' })
  const config = TicketChangedStoredConfigSchema.parse(receiving.config)
  const trigger = await prepareTicketWorkOwner(prisma, { trigger: { id: receiving.id, agentId: receiving.agentId,
    organizationId: input.organizationId, config, targetChannelId: receiving.targetChannelId } }, admission)
  const seam = createTicketWorkSeam(prisma, admission)
  await prisma.$transaction(async tx => {
    await lockBoardResearchAgent(tx, receiving.agentId!)
    await lockTicketDeliveryTrigger(tx, receiving.id)
    // The sponsor holds a shared source-rule lock, compatible with the
    // researcher finishing the same ticket. Take both before the ticket.
    await sponsor.consume(tx, {})
    const columnId = await lockTicketColumn(tx, work.taskId)
    const current = await tx.agentTicketWork.findUnique({ where: { id: work.id },
      select: { researchReadyEventId: true, researchHandoffState: true } })
    if (!current || current.researchHandoffState || current.researchReadyEventId !== input.readyEventId) return
    const event = await tx.taskEvent.findFirst({ where: { id: input.readyEventId, taskId: work.taskId,
      eventType: 'research_ready' }, select: { id: true, payload: true, createdAt: true } })
    const authorship = TaskEventAuthorshipSchema.safeParse(event?.payload)
    const payload = event?.payload as Prisma.InputJsonObject | null
    if (!event || !authorship.success || authorship.data.origin.kind !== 'agent'
      || authorship.data.origin.agentId !== source.researcherAgentId || payload?.authorizationId !== source.id
      || payload.workId !== work.id || payload.coordinatorTriggerId !== trigger.id) throw new BoardResearchAuthorityError('changed')
    const task = await tx.task.findUnique({ where: { id: work.taskId }, select: {
      id: true, projectId: true, boardId: true, archivedAt: true, assigneeAgentId: true, assigneeUserId: true } })
    if (!task || task.archivedAt || task.projectId !== source.projectId
      || (await resolveTaskHomeBoard(tx, task))?.id !== source.boardId || columnId !== source.policy.readyColumnId
      || task.assigneeUserId || ![source.researcherAgentId, source.policy.coordinatorAgentId].includes(task.assigneeAgentId ?? '')) {
      // A real later board action wins; a delayed completion must never move or reassign it back.
      await recordTaskEvent(tx, { taskId: work.taskId, eventType: 'research_handoff_superseded',
        payload: { origin: { kind: 'system' }, readyEventId: event.id, workId: work.id },
        scope: { organizationId: input.organizationId, projectId: work.projectId } })
      await tx.agentTicketWork.update({ where: { id: work.id }, data: { researchHandoffState: 'superseded' } })
      return
    }
    const dedupeKey = `board-research-handoff:${event.id}`
    const delivery = await tx.agentTriggerDelivery.create({ data: { triggerId: trigger.id, dedupeKey,
      source: 'pickup', status: 'pending', payload: { taskEventId: event.id, taskId: work.taskId,
        eventType: 'research_ready', originKind: 'agent', outcome: 'pickup', wakeReason: 'pickup' } } })
    if (task.assigneeAgentId !== source.policy.coordinatorAgentId) {
      await tx.task.update({ where: { id: work.taskId }, data: { assigneeAgentId: source.policy.coordinatorAgentId } })
      await recordTaskEvent(tx, { taskId: work.taskId, eventType: 'assigned',
        payload: { origin: { kind: 'system' }, assigneeUserId: null, assigneeAgentId: source.policy.coordinatorAgentId,
          reason: 'research_handoff', readyEventId: event.id, authorizationId: source.id },
        scope: { organizationId: input.organizationId, projectId: work.projectId } })
    }
    const live = await tx.agentTicketWork.findFirst({ where: { taskId: work.taskId,
      status: { in: [...TICKET_WORK_LIVE_STATUSES] } }, select: { id: true, agentId: true, triggerId: true } })
    const told = { id: event.id, createdAt: event.createdAt, eventType: 'research_ready',
      by: `agent:${source.researcherAgentId}`,
      described: { text: `Research is ready for your review. Read ticket ${work.taskId}, its Checklist, `
        + `dossier ${String(payload.dossierPageId)} version ${String(payload.dossierVersionId)}, `
        + `draft revision ${String(payload.dossierDraftRevision ?? 0)}, `
        + `and the sourced CRM readback references on research-ready event ${event.id}. `
        + 'Review the evidence before preparing unsent outreach through your existing channel access.',
      summary: 'company research ready for review' } }
    const outcome = live
      ? live.agentId === trigger.agentId && live.triggerId === trigger.id
        ? await seam.wakeTicketWork(tx, { trigger, task: { id: work.taskId, projectId: work.projectId },
          event: { ...told, kind: 'document' }, workId: live.id, reason: 'document_changed', untrusted: false,
          machineLess: false, resumes: false, deliveryId: delivery.id })
        : { outcome: 'refused' as const, reason: 'no_longer_applies' as const }
      : await seam.startTicketWork(tx, { trigger, task: { id: work.taskId, projectId: work.projectId },
        event: told, startedByUserId: null, deliveryId: delivery.id })
    if (outcome.outcome === 'refused') throw new BoardResearchAuthorityError('changed')
    await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered',
      deliveredAt: new Date(), payload: { ...(delivery.payload as Prisma.InputJsonObject), workId: outcome.workId } } })
    await tx.agentTicketWork.update({ where: { id: work.id }, data: {
      researchHandoffState: 'delivered', researchHandoffWorkId: outcome.workId } })
  })
}
