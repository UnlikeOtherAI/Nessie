import { lockLiveTriggerAgent } from './trigger-fire-commit.js'
import { lockTriggerLaunchRevision, StaleTriggerLaunchError } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { BoardResearchAuthorizationSchema, TaskEventAuthorshipSchema, TicketChangedStoredConfigSchema,
  TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'
import { BoardResearchAuthorityError, boardTaskPoolWhere, lockBoardResearchAgent, lockTicketColumn,
  prepareBoardResearchSponsor, recordPickupAssignment, resolveProjectTaskDetailPlacement,
  resolveTaskHomeBoard, recordTaskEvent, sameBoardResearchAuthorization } from '@nessie/team-admin'
import { recordTicketWorkActivity, syncTicketWorkClock } from '@nessie/executor-manage'
import { createTicketWorkSeam } from './ticket-work.js'
import { prepareTicketWorkOwner } from './ticket-work-owner.js'
import { recordTriggerHealthFailure } from './trigger-health.js'
import { resolveTicketAuthorizerPerson } from './ticket-authorizer-people.js'
import type { TicketWorkTrigger } from './ticket-work-seam.js'

/** Canonical board selection under one researcher lock, independent of model-call capacity. */
const dispatch = async (
  prisma: PrismaClient, input: { organizationId: string; triggerId: string }, admission?: HumanAuthorityAdmission,
): Promise<void> => {
  const row = await prisma.agentTrigger.findFirst({ where: { id: input.triggerId, type: 'ticket_changed',
    enabled: true, status: 'active', agent: { organizationId: input.organizationId } },
  select: {
    id: true, agentId: true, targetChannelId: true, config: true,
    scopeBoardId: true, scopeProjectId: true, launchRevision: true,
  },
})
  if (!row?.agentId || !row.scopeBoardId || !row.scopeProjectId) return
  const config = TicketChangedStoredConfigSchema.safeParse(row.config)
  if (!config.success || !config.data.boardResearch || !config.data.pickup) return
  const raw = row.config as Record<string, unknown>
  const authorization = BoardResearchAuthorizationSchema.safeParse(raw.boardResearchAuthorization)
  if (!authorization.success) throw new BoardResearchAuthorityError('missing')
  const sponsor = await prepareBoardResearchSponsor(prisma,
    { authorization: authorization.data, triggerId: row.id }, admission)
  const trigger: TicketWorkTrigger = { ...await prepareTicketWorkOwner(prisma, { trigger: {
    id: row.id, agentId: row.agentId, organizationId: input.organizationId,
    targetChannelId: row.targetChannelId, config: config.data,
  } }, admission), boardResearchSponsor: sponsor }
  const seam = createTicketWorkSeam(prisma, admission)
  await prisma.$transaction(async tx => {
    await lockBoardResearchAgent(tx, trigger.agentId)
    if (!await lockLiveTriggerAgent(tx, trigger.agentId)) throw new StaleTriggerLaunchError()
    await lockTriggerLaunchRevision(tx, row.id, row.launchRevision)
    await sponsor.consume(tx, {})
    const live = await tx.agentTicketWork.findFirst({ where: { agentId: trigger.agentId,
      status: { in: [...TICKET_WORK_LIVE_STATUSES] } }, select: { id: true, agentId: true, triggerId: true,
      taskId: true, projectId: true, status: true, stateReason: true, boardResearchAuthorization: true } })
    if (live) {
      if (live.triggerId !== trigger.id || live.status !== 'parked' || live.stateReason !== 'trigger_disabled'
        || !sameBoardResearchAuthorization(live.boardResearchAuthorization, authorization.data)) return
      if (await tx.run.count({ where: { agentId: trigger.agentId, ticketWorkId: live.id,
        status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } } })) {
        throw new QueueRetryAfterError('The paused company run is settling.', 5000, { reason: 'board_research_run_settling' })
      }
      await lockTicketColumn(tx, live.taskId)
      await sponsor.consume(tx, { workId: live.id })
      await tx.agentTicketWork.update({ where: { id: live.id }, data: { status: 'active', stateReason: null } })
      await syncTicketWorkClock(tx, live.id, new Date())
      await recordTicketWorkActivity(tx, { work: live, eventType: 'work_resumed', status: 'active', reason: null })
      const event = await recordTaskEvent(tx, { taskId: live.taskId, eventType: 'research_resumed',
        scope: { organizationId: input.organizationId, projectId: live.projectId },
        payload: { origin: { kind: 'system' }, workId: live.id, authorizationId: authorization.data.id } })
      const delivery = await tx.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
        dedupeKey: `board-research-resumed:${event.id}`, source: 'follow', status: 'pending',
        payload: { taskEventId: event.id, taskId: live.taskId, eventType: 'research_resumed', originKind: 'system',
          outcome: 'follow', workId: live.id, wakeReason: 'research_resumed' } } })
      const outcome = await seam.wakeTicketWork(tx, { trigger, task: { id: live.taskId, projectId: live.projectId },
        event: { id: event.id, createdAt: new Date(), eventType: 'research_resumed', kind: 'workflow',
          described: { text: 'The saved board research workflow resumed. Continue this same company from its '
            + 'saved Checklist and evidence. Keep any unanswered question or uncertain effect blocked.',
          summary: 'company research resumed after pause' } },
        workId: live.id, reason: 'research_resumed', untrusted: false, machineLess: false, resumes: false,
        deliveryId: delivery.id })
      if (outcome.outcome === 'refused') throw new BoardResearchAuthorityError('changed')
      await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered', deliveredAt: new Date() } })
      return
    }
    if (await tx.agentTicketWork.count({ where: { agentId: trigger.agentId,
      researchReadyEventId: { not: null }, researchHandoffState: null } })) return
    if (await tx.agentTicketWorkEffect.count({ where: { agentId: trigger.agentId,
      organizationId: input.organizationId, state: { in: ['dispatched', 'unknown'] } } })) return
    if (await tx.run.count({ where: { agentId: trigger.agentId, ticketWorkId: { not: null },
      status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] } } })) {
      throw new QueueRetryAfterError('The previous company run is settling.', 5000,
        { reason: 'board_research_run_settling' })
    }
    const board = await tx.board.findFirst({ where: { id: authorization.data.boardId,
      projectId: authorization.data.projectId, organizationId: input.organizationId,
      managedSourceId: null, archivedAt: null }, select: { id: true, isDefault: true } })
    if (!board) throw new BoardResearchAuthorityError('changed')
    let cursor: string | undefined
    for (;;) {
      const candidates = await tx.task.findMany({ where: { projectId: authorization.data.projectId,
        organizationId: input.organizationId, archivedAt: null, externalLink: null,
        assigneeUserId: null, AND: [boardTaskPoolWhere(board),
          { OR: [{ assigneeAgentId: null }, { assigneeAgentId: trigger.agentId }] }],
        ...(config.data.typeIds.length ? { typeId: { in: config.data.typeIds } } : {}),
        agentWork: { none: { triggerId: trigger.id, researchReadyEventId: { not: null } } },
      }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: 100,
      select: { id: true, projectId: true, boardId: true, status: true, archivedAt: true, assigneeAgentId: true } })
      if (!candidates.length) return
      for (const task of candidates) {
        if (!task.projectId) continue
        const placement = await resolveProjectTaskDetailPlacement(tx, task)
        if (!placement?.columnId || !config.data.pickup!.columnIds.includes(placement.columnId)) continue
        const event = await tx.taskEvent.findFirst({ where: { taskId: task.id,
          eventType: { in: ['created', 'column_entered', 'assigned', 'unassigned'] } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, createdAt: true, eventType: true, payload: true } })
        const authorship = TaskEventAuthorshipSchema.safeParse(event?.payload)
        if (!event || !authorship.success) continue
        const origin = authorship.data.origin
        let humanId: string | null = null
        if (origin.kind === 'session' && authorship.data.by) {
          const person = await resolveTicketAuthorizerPerson(tx, { organizationId: input.organizationId,
            projectId: task.projectId, userId: authorship.data.by,
            ownerOrigin: trigger.ownerOrigin, ownerPeople: trigger.ownerPeople })
          if (!person.editor) continue
          humanId = authorship.data.by
        } else if (origin.kind !== 'agent' || origin.agentId !== authorization.data.policy.coordinatorAgentId) continue
        const payload = event.payload as Record<string, unknown>
        if (event.eventType === 'unassigned'
          || event.eventType === 'assigned' && payload.assigneeAgentId !== trigger.agentId
          || event.eventType === 'column_entered' && payload.toColumnId !== placement.columnId
          || event.eventType === 'created' && payload.columnId !== placement.columnId) continue
        if (await lockTicketColumn(tx, task.id) !== placement.columnId
          || (await resolveTaskHomeBoard(tx, task))?.id !== board.id) continue
        const current = await tx.task.findFirst({ where: { id: task.id, projectId: task.projectId,
          organizationId: input.organizationId, archivedAt: null, assigneeUserId: null,
          OR: [{ assigneeAgentId: null }, { assigneeAgentId: trigger.agentId }] },
        select: { assigneeAgentId: true } })
        if (!current) continue
        const dedupeKey = `board-research:${authorization.data.id}:${event.id}`
        if (await tx.agentTriggerDelivery.count({ where: { triggerId: trigger.id, dedupeKey } })) continue
        if (!current.assigneeAgentId) {
          await tx.task.update({ where: { id: task.id }, data: { assigneeAgentId: trigger.agentId } })
          await recordPickupAssignment(tx, { taskId: task.id, scope: { organizationId: input.organizationId,
            projectId: task.projectId }, pickup: { agentId: trigger.agentId, triggerId: trigger.id } })
        }
        const delivery = await tx.agentTriggerDelivery.create({ data: { triggerId: trigger.id,
          dedupeKey, source: 'pickup', status: 'pending', payload: { taskEventId: event.id, taskId: task.id,
            eventType: event.eventType, originKind: origin.kind, outcome: 'pickup', wakeReason: 'pickup' } } })
        const started = await seam.startTicketWork(tx, { trigger, task: { id: task.id, projectId: task.projectId },
          event: { ...event, by: authorship.data.by }, startedByUserId: humanId, deliveryId: delivery.id })
        if (started.outcome === 'refused') throw new BoardResearchAuthorityError('changed')
        await tx.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered',
          deliveredAt: new Date(), payload: { ...(delivery.payload as Prisma.InputJsonObject),
            workId: started.workId } } })
        return
      }
      cursor = candidates.at(-1)!.id
    }
  }, { timeout: 30000 })
}

/** Permanent sponsorship refusals use the existing rule health surface; transient UOA outages keep retrying. */
export const dispatchBoardResearch = async (
  prisma: PrismaClient, input: { organizationId: string; triggerId: string }, admission?: HumanAuthorityAdmission,
): Promise<void> => {
  try { await dispatch(prisma, input, admission) } catch (error) {
    if (error instanceof StaleTriggerLaunchError) {
      throw new QueueRetryAfterError(error.message, 1_000, { cause: error })
    }
    if (error instanceof BoardResearchAuthorityError && error.authorityReason !== 'unavailable') {
      await recordTriggerHealthFailure(prisma, { triggerId: input.triggerId, error: {
        isReauthorizable: false, reason: `board_research_${error.authorityReason}`,
        message: 'This board workflow cannot use its original sponsorship. Restore the original sponsor’s current '
          + 'team, board, document, CRM and local model permissions, then resume the rule. Changing sponsorship '
          + 'does not resolve existing company work or uncertain effects.',
      } })
    }
    throw error
  }
}
