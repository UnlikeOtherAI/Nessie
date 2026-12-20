import { agentWorkingInTeamWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseUserId, type ActivityActor, type DelegatedTicketOwner } from '@nessie/schemas'
import type { ProjectTaskRecord } from './project-task-records.js'

/** Supplied by the relying party's canonical people reader; never a durable profile mirror. */
export type TicketPersonNames = (userIds: readonly string[]) => Promise<ReadonlyMap<string, string | null>>
export type TicketActorDisplay =
  | { kind: 'agent'; id: string; name: string }
  | { kind: 'delegated'; owner: DelegatedTicketOwner }
  | { kind: 'unavailable' }

/** Ownership is read live. Organisation administration never reveals somebody else's private agent. */
export const readTicketActorDisplay = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; viewerUserId: string | null; agentIds: readonly string[];
    personNames: TicketPersonNames },
): Promise<ReadonlyMap<string, TicketActorDisplay>> => {
  const ids = [...new Set(input.agentIds)]
  if (!ids.length) return new Map()
  const agents = await prisma.agent.findMany({
    where: { organizationId: input.organizationId, id: { in: ids }, deletedAt: null,
      AND: [agentWorkingInTeamWhere(input.teamId, null)] },
    select: { id: true, name: true, visibility: true, ownerUserId: true },
  })
  const ownerIds = agents.flatMap((agent) => agent.visibility === 'private'
    && agent.ownerUserId !== input.viewerUserId && agent.ownerUserId ? [agent.ownerUserId] : [])
  const names = ownerIds.length ? await input.personNames(ownerIds) : new Map<string, string>()
  const displays = new Map<string, TicketActorDisplay>(ids.map((id) => [id, { kind: 'unavailable' }]))
  for (const agent of agents) {
    if (agent.visibility === 'private' && (!agent.ownerUserId || agent.ownerUserId !== input.viewerUserId)) {
      displays.set(agent.id, agent.ownerUserId
        ? { kind: 'delegated', owner: { userId: parseUserId(agent.ownerUserId),
          name: names.get(agent.ownerUserId) ?? null } }
        : { kind: 'unavailable' })
    } else displays.set(agent.id, { kind: 'agent', id: agent.id, name: agent.name })
  }
  return displays
}

/** All task endpoints use the same presentation; stored assignment and audit lineage are untouched. */
export const projectTicketActors = async <T extends ProjectTaskRecord>(
  prisma: PrismaClient, tasks: readonly T[],
  input: { organizationId: string; teamId: string; viewerUserId: string | null; personNames: TicketPersonNames },
): Promise<T[]> => {
  const agents = await readTicketActorDisplay(prisma, { ...input,
    agentIds: tasks.flatMap((task) => [task.agentId, task.assigneeAgentId].filter((id): id is string => Boolean(id))),
  })
  const hasRedactedAgent = [...agents.values()].some((actor) => actor.kind !== 'agent')
  // Newly joined UOA principals carry no persisted `User.displayName`, so human
  // assignees and owners with a null stored name must resolve through the live
  // person-names reader even when no private agent appears on the board.
  const userIdsToResolve = tasks.flatMap((task) => {
    const creator = task.agentId ? agents.get(task.agentId) : undefined
    const assignee = task.assigneeAgentId ? agents.get(task.assigneeAgentId) : undefined
    const redacted = (creator && creator.kind !== 'agent') || (assignee && assignee.kind !== 'agent')
    const ids: string[] = []
    if (task.assigneeUserId && (redacted || task.assigneeName === null)) ids.push(task.assigneeUserId)
    if (task.ownerUserId && (redacted || task.ownerName === null)) ids.push(task.ownerUserId)
    return ids
  })
  if (!hasRedactedAgent && userIdsToResolve.length === 0) return [...tasks]
  const names = userIdsToResolve.length > 0
    ? await input.personNames(userIdsToResolve)
    : new Map<string, string | null>()
  return tasks.map((task) => {
    const creator = task.agentId ? agents.get(task.agentId) : undefined
    const assignee = task.assigneeAgentId ? agents.get(task.assigneeAgentId) : undefined
    const redacted = (creator && creator.kind !== 'agent') || (assignee && assignee.kind !== 'agent')
    const missingAssigneeName = Boolean(task.assigneeUserId && task.assigneeName === null)
    const missingOwnerName = Boolean(task.ownerUserId && task.ownerName === null)
    if (!redacted && !missingAssigneeName && !missingOwnerName) return task
    return {
      ...task,
      ...(redacted || missingAssigneeName
        ? { assigneeName: task.assigneeUserId ? names.get(task.assigneeUserId) ?? null : task.assigneeName }
        : {}),
      ...(redacted || missingOwnerName
        ? { ownerName: task.ownerUserId ? names.get(task.ownerUserId) ?? null : null }
        : {}),
      ...(creator && creator.kind !== 'agent' ? { agentId: null, runId: null } : {}),
      ...(assignee && assignee.kind !== 'agent' ? {
        assigneeAgentId: null,
        assigneeUserId: assignee.kind === 'delegated' ? assignee.owner.userId : null,
        assigneeName: assignee.kind === 'delegated' ? assignee.owner.name : null,
        assigneeDelegated: assignee.kind === 'delegated',
        runId: null,
      } : {}),
    }
  })
}

/**
 * How one reader is shown the agents a history page names as authors
 * (`@nessie/knowledge` `page-history.ts`): by name, as their owner when they
 * are somebody's private agent, or as nobody when this reader may not see
 * them. A document's history has no agent links, only authors, so nothing
 * ends here; an author is never withheld for the reader's sake.
 */
export const activityAgentPresenter = (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; viewerUserId: string | null; personNames: TicketPersonNames },
) => async (agentIds: readonly string[]): Promise<ReadonlyMap<string, ActivityActor>> => {
  const displays = await readTicketActorDisplay(prisma, { ...input, agentIds })
  return new Map(agentIds.map((id) => {
    const display = displays.get(id)
    return [id, display?.kind === 'agent' ? { kind: 'agent', agentId: parseAgentId(display.id) }
      : display?.kind === 'delegated' ? { kind: 'delegated', owner: display.owner } : { kind: 'unavailable' }]
  }))
}
