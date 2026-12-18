import { projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import type { AuthorizedActionContext, DevMachine } from '@nessie/schemas'
import { liveDevThreadStates, ticketWorkSessionOriginsOf, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import type { RouteDeps } from './types.js'
import { getTask } from '../services/tasks.js'
import { readExecutorPersonNames } from './executor-person-displays.js'

type Stamp = { kind: 'agent' | 'person'; id: string }
const stampOf = (value: unknown): Stamp | null => {
  if (!value || typeof value !== 'object' || !('kind' in value) || !('id' in value)) return null
  return (value.kind === 'agent' || value.kind === 'person') && typeof value.id === 'string'
    ? { kind: value.kind, id: value.id } : null
}

export const devPauseNames = async (deps: RouteDeps, actor: AuthorizedActionContext, ids: string[]) => {
  const rows = ids.length ? await deps.prisma.executor.findMany({ where: { id: { in: ids },
    organizationId: actor.tenant.organizationId }, select: { id: true, devPausedAt: true, devPausedBy: true } }) : []
  const stamps = rows.flatMap(row => {
    const stamp = stampOf(row.devPausedBy)
    return stamp && row.devPausedAt ? [{ ...stamp, executorId: row.id, at: row.devPausedAt.toISOString() }] : []
  })
  const people = await readExecutorPersonNames(deps, actor, stamps.filter(r => r.kind === 'person').map(r => r.id))
  const agents = new Map((await deps.prisma.agent.findMany({ where: { organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant), id: { in: stamps.filter(r => r.kind === 'agent').map(r => r.id) } }, select: { id: true, name: true } }))
    .map(agent => [agent.id, agent.name]))
  return new Map(stamps.map(stamp => {
    const name = (stamp.kind === 'agent' ? agents : people).get(stamp.id)
    return [stamp.executorId, { at: stamp.at, by: name ? { kind: stamp.kind, name: name.slice(0, 200) } : null }]
  }))
}

export const hydrateDevMachines = async (deps: RouteDeps, actor: AuthorizedActionContext, machines: DevMachine[]) => {
  const names = await devPauseNames(deps, actor, machines.filter(machine => machine.pause).map(machine => machine.id))
  const ids = machines.flatMap(machine => machine.work.map(row => row.sessionId))
  const work = ids.length ? await deps.prisma.agentTicketWork.findMany({ where: {
    organizationId: actor.tenant.organizationId, sessionIds: { hasSome: ids },
    project: { is: projectInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)) },
  }, select: { sessionIds: true, sessionOrigins: true, taskId: true,
    task: { select: { externalLink: { select: { externalKey: true } } } } } }) : []
  const eligibleMachines = machines.filter(m => m.viewer.owns || m.settings.kind === 'team')
  const registrations = eligibleMachines.length ? await deps.prisma.devEnvironment.findMany({ where: {
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), instanceId: { not: null },
    machineId: { in: eligibleMachines.map(m => m.id) } } }) : []
  const verified = await Promise.all(registrations.map(async env => env.instanceId && env.machineId
    && await verifiedDevEnvironmentMachine(deps.prisma, env, env.instanceId, env.machineId) ? env : null))
  const environments = verified.filter(env => env !== null)
  const links = environments.length ? await deps.prisma.devThreadLink.findMany({ where: {
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    environmentId: { in: environments.map(e => e.id) }, state: { in: [...liveDevThreadStates] },
  }, orderBy: { id: 'asc' } }) : []
  const visibility = work.length || links.length ? await deps.taskVisibilityFor(actor) : undefined
  for (const machine of machines) {
    const stamp = names.get(machine.id)
    if (machine.pause && stamp?.at === machine.pause.pausedAt) machine.pause.by = stamp.by
    for (const row of machine.work) {
      const ticket = work.find(w => w.sessionIds.includes(row.sessionId)
        && ticketWorkSessionOriginsOf(w.sessionOrigins)[row.sessionId]?.executorId === machine.id)
      if (!ticket) continue
      const task = await getTask(deps.prisma, ticket.taskId, actor.tenant.organizationId, visibility,
        actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
      if (task) row.ticket = { taskId: task.id, title: (task.title ?? '').slice(0, 300),
        key: (ticket.task.externalLink?.externalKey ?? task.id).slice(0, 40) }
    }
    for (const link of links) {
      if (machine.work.length >= 64) break
      if (!environments.some(e => e.id === link.environmentId && e.machineId === machine.id)) continue
      const task = await getTask(deps.prisma, link.taskId, actor.tenant.organizationId, visibility,
        actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
      if (!task) continue
      const external = await deps.prisma.taskExternalLink.findUnique({ where: { taskId: task.id },
        select: { externalKey: true } })
      machine.work.push({ sessionId: link.id, source: 't3', title: link.title, ticket: {
        taskId: task.id, title: (task.title ?? '').slice(0, 300), key: (external?.externalKey ?? task.id).slice(0, 40),
      } })
    }
  }
  return machines
}
