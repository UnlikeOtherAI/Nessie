import { agentWorkingInTeamWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { parseUserId, type DelegatedTicketOwner } from '@nessie/schemas'
import type { ProjectTaskRecord } from './project-task-records.js'
import { HistoricalPeopleReadError } from './historical-people.js'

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
      AND: [agentWorkingInTeamWhere(input.teamId)] },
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
  input: { organizationId: string; teamId: string; viewerUserId: string | null; personNames: TicketPersonNames;
    projectHumanNames?: boolean },
): Promise<T[]> => {
  if (input.projectHumanNames && tasks.some((task) => task.organizationId !== input.organizationId)) {
    throw new HistoricalPeopleReadError(403)
  }
  // This map belongs only to this admitted projection, never to a session or
  // durable profile store. Private-owner and ordinary references share reads.
  const resolved = new Map<string, string | null>()
  const personNames: TicketPersonNames = input.projectHumanNames ? async (ids) => {
    const missing = [...new Set(ids)].filter(id => !resolved.has(id))
    if (missing.length) {
      const names = await input.personNames(missing)
      for (const id of missing) resolved.set(id, names.get(id) ?? null)
    }
    return new Map(ids.map(id => [id, resolved.get(id) ?? null]))
  } : input.personNames
  const agents = await readTicketActorDisplay(prisma, { ...input, personNames,
    agentIds: tasks.flatMap((task) => [task.agentId, task.assigneeAgentId].filter((id): id is string => Boolean(id))),
  })
  // The default worker mode retains its established projection. Interactive
  // callers explicitly replace ordinary human names as well as private owners.
  if (!input.projectHumanNames && ![...agents.values()].some((actor) => actor.kind !== 'agent')) return [...tasks]
  const names = await personNames(tasks.flatMap((task) =>
    [task.assigneeUserId, task.ownerUserId].filter((id): id is string => Boolean(id))))
  return tasks.map((task) => {
    const creator = task.agentId ? agents.get(task.agentId) : undefined
    const assignee = task.assigneeAgentId ? agents.get(task.assigneeAgentId) : undefined
    if (!input.projectHumanNames && (!creator || creator.kind === 'agent') && (!assignee || assignee.kind === 'agent')) {
      return task
    }
    return {
      ...task,
      assigneeName: task.assigneeUserId ? names.get(task.assigneeUserId) ?? null : task.assigneeName,
      ownerName: task.ownerUserId ? names.get(task.ownerUserId) ?? null : null,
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
