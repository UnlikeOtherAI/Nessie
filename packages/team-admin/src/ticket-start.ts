import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { agentWorkingInTeamWhere, taskInTeamWhere } from '@nessie/db'
import { TICKET_WORK_LIVE_STATUSES, TaskEvalLinkSchema, TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { resolveTaskHomeBoard } from './board-placement.js'
import { ticketInWorkFlow } from './ticket-work-lock.js'

export type StartSelection = {
  organizationId: string; teamId: string; projectId: string; taskId: string; triggerId: string
  agentId: string; userId: string
}

/** Called under the task lock both at confirmation and at delivery. The digest
 * covers ordered, versioned Evals, including deletions, links and check state. */
export const ticketStartSnapshot = async (tx: Prisma.TransactionClient, scope: StartSelection, workId?: string) => {
  const { taskId, triggerId, organizationId, projectId, agentId, teamId, userId } = scope
  const task = await tx.task.findFirst({
    where: { id: taskId, organizationId, projectId, archivedAt: null, assigneeAgentId: agentId,
      externalLink: null, AND: [taskInTeamWhere(teamId, userId)],
      agentWork: { none: { ...(workId ? { id: { not: workId } } : {}),
        status: { in: [...TICKET_WORK_LIVE_STATUSES] } } } },
    select: { startGeneration: true, briefRevision: true, title: true, purpose: true, detail: true,
      assignmentRevision: true, columnEventId: true,
      boardId: true, projectId: true, typeId: true, type: { select: { role: true } },
      evals: { orderBy: { sequence: 'asc' }, select: {
        id: true, title: true, description: true, links: true, checkedAt: true, updatedAt: true, sequence: true,
      } } },
  })
  if (!task || task.type?.role === 'epic') return null
  const home = await resolveTaskHomeBoard(tx, task)
  if (!home || home.organizationId !== organizationId) return null
  const rule = await tx.agentTrigger.findFirst({
    where: { id: triggerId, agentId, scopeBoardId: home.id,
      scopeBoard: { managedSourceId: null }, scopeProjectId: projectId,
      agent: { organizationId, deletedAt: null, AND: [agentWorkingInTeamWhere(teamId, userId)],
        OR: [{ visibility: { not: 'private' } }, { ownerUserId: userId }] },
      type: 'ticket_changed', status: 'active', enabled: true, retiredAt: null },
    select: { config: true, launchRevision: true, name: true, agent: { select: { name: true } } },
  })
  const parsed = TicketChangedStoredConfigSchema.safeParse(rule?.config)
  if (!rule || !parsed.success || !rule.agent) return null
  const config = parsed.data
  if (config.boardResearch || config.admission === 'assignment_and_column'
    || (!config.onAssignment && config.admission !== 'manual')
    || (config.typeIds.length && (!task.typeId || !config.typeIds.includes(task.typeId)))
    || !await ticketInWorkFlow(tx, { taskId, boardId: home.id, config })) return null
  const { title, purpose, detail, evals, assignmentRevision } = task
  const digest = createHash('sha256').update(JSON.stringify([
    'ticket-start-v1', organizationId, teamId, projectId, home.id, userId, agentId, taskId, triggerId,
    rule.launchRevision, assignmentRevision, task.briefRevision, task.columnEventId,
    task.typeId, title, purpose, detail, evals,
  ])).digest('hex')
  return { digest, startGeneration: task.startGeneration, assignmentRevision, launchRevision: rule.launchRevision,
    preview: { title, purpose, detail, evals: evals.map(item => ({
      ...item, links: Array.isArray(item.links) ? item.links.flatMap(value => {
        const link = TaskEvalLinkSchema.safeParse(value)
        return link.success ? [link.data] : []
      }) : [],
    })), agent: rule.agent.name, rule: rule.name } }
}
