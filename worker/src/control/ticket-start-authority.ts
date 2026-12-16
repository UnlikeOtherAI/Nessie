import type { Prisma } from '@prisma/client'
import { TaskEventAuthorshipSchema, TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { lockTicketColumn, resolveTaskHomeBoard, ticketStartSnapshot } from '@nessie/team-admin'
import { z } from 'zod'
import { resolveTicketAuthorizerPerson } from './ticket-authorizer-people.js'
import type { TicketWorkEvent, TicketWorkTrigger } from './ticket-work-seam.js'

const stamp = z.object({
  startGeneration: z.number().int(), combined: z.record(z.string()), pairedEventId: z.string().uuid().nullable(),
  assigneeAgentId: z.string().uuid().nullish(), assignmentRevision: z.number().int().nonnegative(),
  columnId: z.string().uuid().nullish(), toColumnId: z.string().uuid().optional(),
})
const receipt = z.object({
  confirmationHash: z.string().regex(/^[a-f0-9]{64}$/), digest: z.string(), launchRevision: z.string(),
  startGeneration: z.number().int(), triggerId: z.string(), assigneeAgentId: z.string(), assignmentRevision: z.number(),
})

type Input = { trigger: Pick<TicketWorkTrigger, 'id' | 'organizationId' | 'agentId' | 'config'
  | 'ownerOrigin' | 'ownerPeople'>; event: Pick<TicketWorkEvent, 'id' | 'by'>; task: { id: string; projectId: string } }

export const currentEditor = async (tx: Prisma.TransactionClient, input: Input, payload: unknown) => {
  const author = TaskEventAuthorshipSchema.safeParse(payload)
  if (!author.success || author.data.origin.kind !== 'session' || !author.data.by) return false
  const { organizationId, ownerOrigin, ownerPeople } = input.trigger
  return (await resolveTicketAuthorizerPerson(tx, { organizationId, ownerOrigin, ownerPeople,
    userId: author.data.by, projectId: input.task.projectId })).editor ? author.data.by : false
}

/** Only the API confirmation writer stamps a receipt. A legacy request lacking
 * it, or a change between the press and settlement, must never start work. */
export const confirmedStartCurrent = async (tx: Prisma.TransactionClient, input: Input) => {
  const { task, trigger, event } = input
  const row = await tx.taskEvent.findFirst({ where: { taskId: task.id, id: event.id,
    eventType: 'work_start_confirmed' }, select: { payload: true } })
  const parsed = receipt.safeParse(row?.payload)
  const teamId = trigger.ownerOrigin?.teamId
  if (!teamId || !event.by || !parsed.success || parsed.data.triggerId !== trigger.id
    || parsed.data.assigneeAgentId !== trigger.agentId || !await currentEditor(tx, input, row?.payload)) return false
  const snapshot = await ticketStartSnapshot(tx, { organizationId: trigger.organizationId, teamId,
    userId: event.by, taskId: task.id, projectId: task.projectId, triggerId: trigger.id, agentId: trigger.agentId })
  return snapshot && parsed.data.digest === snapshot.digest && parsed.data.launchRevision === snapshot.launchRevision
    && parsed.data.assignmentRevision === snapshot.assignmentRevision
    && parsed.data.startGeneration === snapshot.startGeneration
    ? { teamId, userId: event.by, digest: snapshot.digest, assignmentRevision: snapshot.assignmentRevision,
        startGeneration: snapshot.startGeneration, launchRevision: snapshot.launchRevision } : null
}

/** lockTicketColumn and lockTriggerLaunchRevision are held. Both proofs must
 * still be current; ordering comes from paired ids, never timestamps. */
export const combinedStartCurrent = async (tx: Prisma.TransactionClient, input: Input, columnId: string | null) => {
  const { task, event, trigger } = input
  const teamId = trigger.ownerOrigin?.teamId
  if (!teamId || trigger.config.admission !== 'assignment_and_column'
    || !columnId || !trigger.config.pickup?.columnIds.includes(columnId)
    || !trigger.config.onAssignment || trigger.config.pickup.assignOnPickup) return false
  const current = await tx.task.findFirst({
    where: { id: task.id, projectId: task.projectId, organizationId: trigger.organizationId, archivedAt: null,
      assigneeAgentId: trigger.agentId, externalLink: null },
    select: { assignmentEventId: true, columnEventId: true, assignmentRevision: true, startGeneration: true,
      projectId: true, boardId: true, typeId: true,
      type: { select: { role: true } } },
  })
  if (!current?.assignmentEventId || !current.columnEventId || current.type?.role === 'epic'
    || (trigger.config.typeIds.length && (!current.typeId || !trigger.config.typeIds.includes(current.typeId)))
    || (await resolveTaskHomeBoard(tx, current))?.id !== trigger.config.boardId) return false
  const rule = await tx.agentTrigger.findFirst({ where: { id: trigger.id, enabled: true, status: 'active',
    retiredAt: null, scopeBoard: { managedSourceId: null }, scopeBoardId: trigger.config.boardId,
    agentId: trigger.agentId },
    select: { launchRevision: true, ticketEventsAfter: true } })
  if (!rule) return false
  const ids = [current.assignmentEventId, current.columnEventId]
  if (!ids.includes(event.id)) return false
  const rows = await tx.taskEvent.findMany({ where: { taskId: task.id, id: { in: ids } } })
  if (rows.length !== new Set(ids).size) return false
  let assignmentUserId: string | undefined
  let columnUserId: string | undefined
  for (const row of rows) {
    const proof = stamp.safeParse(row.payload)
    if (!proof.success || proof.data.startGeneration !== current.startGeneration
      || proof.data.combined[trigger.id] !== rule.launchRevision
      || (rule.ticketEventsAfter && row.createdAt <= rule.ticketEventsAfter)) return false
    const editor = await currentEditor(tx, input, row.payload)
    if (!editor) return false
    const assignment = row.id === current.assignmentEventId
    if (row.id === event.id && proof.data.pairedEventId !== (assignment
      ? current.columnEventId : current.assignmentEventId)) return false
    if (assignment) {
      assignmentUserId = editor
      if (!['assigned', 'created'].includes(row.eventType) || proof.data.assigneeAgentId !== trigger.agentId
        || proof.data.assignmentRevision !== current.assignmentRevision) return false
    }
    if (row.id === current.columnEventId) {
      columnUserId = editor
      const enteredAt = proof.data.assignmentRevision
      if (event.id === current.assignmentEventId && !assignment) {
        if (enteredAt >= current.assignmentRevision) return false
        // A mover may clear or change a human assignment before assigning the
        // agent. A previous assignment to this agent consumes that entry.
        if (current.assignmentRevision > enteredAt + 1 && await tx.taskEvent.findFirst({
          where: { taskId: task.id, eventType: { in: ['assigned', 'created'] }, AND: [
            { payload: { path: ['startGeneration'], equals: current.startGeneration } },
            { payload: { path: ['assigneeAgentId'], equals: trigger.agentId } },
            { payload: { path: ['assignmentRevision'], gte: enteredAt, lt: current.assignmentRevision } },
          ] }, select: { id: true },
        })) return false
      } else if (enteredAt !== current.assignmentRevision) return false
      if ((row.eventType !== 'created' && row.eventType !== 'column_entered')
        || (row.eventType === 'created' ? proof.data.columnId : proof.data.toColumnId) !== columnId) return false
    }
  }
  if (!assignmentUserId || !columnUserId) return false
  return { kind: 'combined' as const, teamId, assignmentUserId, columnUserId,
    assignmentEventId: current.assignmentEventId, columnEventId: current.columnEventId,
    assignmentRevision: current.assignmentRevision, startGeneration: current.startGeneration,
    launchRevision: rule.launchRevision }
}

export type CombinedApproval = Exclude<Awaited<ReturnType<typeof combinedStartCurrent>>, false>

/** Re-run the same checks at first execution against the immutable admitted pair. */
export async function recheckCombinedStart(tx: Prisma.TransactionClient, approval: CombinedApproval,
  owner: Omit<Input['trigger'], 'config'>, task: Input['task'], startedByEventId: string | null) {
  if (!startedByEventId) return false
  const rule = await tx.agentTrigger.findUnique({ where: { id: owner.id }, select: { config: true } })
  const parsed = TicketChangedStoredConfigSchema.safeParse(rule?.config)
  if (!parsed.success) return false
  const current = await combinedStartCurrent(tx, { event: { id: startedByEventId },
    task, trigger: { ...owner, config: parsed.data } }, await lockTicketColumn(tx, task.id))
  return current && current.assignmentEventId === approval.assignmentEventId
    && current.columnEventId === approval.columnEventId && current.assignmentUserId === approval.assignmentUserId
    && current.columnUserId === approval.columnUserId && current.startGeneration === approval.startGeneration
    && current.assignmentRevision === approval.assignmentRevision && current.launchRevision === approval.launchRevision
}
