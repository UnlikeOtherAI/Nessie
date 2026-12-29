import { projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import type { AuthorizedActionContext, DevMachine } from '@nessie/schemas'
import { liveDevThreadStates, ticketWorkSessionOriginsOf, verifiedDevEnvironmentMachines } from '@nessie/executor-manage'
import { projectTaskVisibilityWhere } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'
import { preloadTaskReadability, taskViewerOf } from '../services/tasks.js'
import { readExecutorPersonNames } from './executor-person-displays.js'

type DisplayDeps = Pick<RouteDeps, 'prisma' | 'personDisplays' | 'taskVisibilityFor'>

type Stamp = { kind: 'agent' | 'person'; id: string }
const stampOf = (value: unknown): Stamp | null => {
  if (!value || typeof value !== 'object' || !('kind' in value) || !('id' in value)) return null
  return (value.kind === 'agent' || value.kind === 'person') && typeof value.id === 'string'
    ? { kind: value.kind, id: value.id } : null
}

export const devPauseNames = async (deps: DisplayDeps, actor: AuthorizedActionContext, ids: string[]) => {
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

export const hydrateDevMachines = async (deps: DisplayDeps, actor: AuthorizedActionContext, machines: DevMachine[]) => {
  const teamId = selectedTeamIdOf(actor.tenant)
  const ids = machines.flatMap(machine => machine.work.map(row => row.sessionId))
  const eligibleMachines = machines.filter(m => m.viewer.owns || m.settings.kind === 'team')
  const [names, work, registrations] = await Promise.all([
    devPauseNames(deps, actor, machines.filter(machine => machine.pause).map(machine => machine.id)),
    ids.length ? deps.prisma.agentTicketWork.findMany({ where: {
      organizationId: actor.tenant.organizationId, sessionIds: { hasSome: ids },
      project: { is: projectInTeamWhere(teamId, teamViewerOf(actor)) },
    }, select: { sessionIds: true, sessionOrigins: true, taskId: true,
      task: { select: { externalLink: { select: { externalKey: true } } } } } }) : [],
    eligibleMachines.length ? deps.prisma.devEnvironment.findMany({ where: {
      organizationId: actor.tenant.organizationId, teamId, instanceId: { not: null },
      machineId: { in: eligibleMachines.map(m => m.id) } } }) : [],
  ])
  const verifyItems = registrations.flatMap(env => env.instanceId && env.machineId
    ? [{ instanceId: env.instanceId, expectedId: env.machineId }] : [])
  const verifiedMap = await verifiedDevEnvironmentMachines(
    deps.prisma, { organizationId: actor.tenant.organizationId, teamId }, verifyItems)
  const environments = registrations.filter(env => env.instanceId && env.machineId
    && verifiedMap.get(env.instanceId) === env.machineId)
  const links = environments.length ? await deps.prisma.devThreadLink.findMany({ where: {
    organizationId: actor.tenant.organizationId, teamId,
    environmentId: { in: environments.map(e => e.id) }, state: { in: [...liveDevThreadStates] },
  }, orderBy: { id: 'asc' } }) : []
  const taskIds = new Set<string>()
  const workBySession = new Map<string, (typeof work)[number]>()
  for (const w of work) {
    const origins = ticketWorkSessionOriginsOf(w.sessionOrigins)
    for (const sid of w.sessionIds) {
      const execId = origins[sid]?.executorId
      if (execId && !workBySession.has(`${execId}/${sid}`)) {
        workBySession.set(`${execId}/${sid}`, w)
      }
    }
  }
  for (const machine of machines) {
    for (const row of machine.work) {
      const ticket = workBySession.get(`${machine.id}/${row.sessionId}`)
      if (ticket) taskIds.add(ticket.taskId)
    }
  }
  const envMachineById = new Map(environments.map(e => [e.id, e.machineId]))
  for (const link of links) {
    if (envMachineById.has(link.environmentId)) taskIds.add(link.taskId)
  }
  const readableTasks = new Map<string, { id: string; title: string; key: string }>()
  if (taskIds.size) {
    const visibility = await deps.taskVisibilityFor(actor)
    const candidates = await deps.prisma.task.findMany({
      where: {
        id: { in: [...taskIds] },
        organizationId: actor.tenant.organizationId,
        ...(visibility ? { AND: [projectTaskVisibilityWhere(visibility)] } : {}),
      },
      select: { id: true, title: true, runId: true, externalLink: { select: { externalKey: true } } },
    })
    const canRead = await preloadTaskReadability(deps.prisma, taskViewerOf(actor, deps.personDisplays), candidates)
    for (const task of candidates) {
      if (await canRead(task)) {
        readableTasks.set(task.id, {
          id: task.id,
          title: (task.title ?? '').slice(0, 300),
          key: (task.externalLink?.externalKey ?? task.id).slice(0, 40),
        })
      }
    }
  }
  const linksByMachine = new Map<string, typeof links>()
  for (const link of links) {
    const machineId = envMachineById.get(link.environmentId)
    if (!machineId) continue
    const list = linksByMachine.get(machineId) ?? []
    list.push(link)
    linksByMachine.set(machineId, list)
  }
  for (const machine of machines) {
    const stamp = names.get(machine.id)
    if (machine.pause && stamp?.at === machine.pause.pausedAt) machine.pause.by = stamp.by
    for (const row of machine.work) {
      const ticket = workBySession.get(`${machine.id}/${row.sessionId}`)
      if (!ticket) continue
      const task = readableTasks.get(ticket.taskId)
      if (task) row.ticket = { taskId: task.id, title: task.title, key: task.key }
    }
    for (const link of linksByMachine.get(machine.id) ?? []) {
      if (machine.work.length >= 64) break
      const task = readableTasks.get(link.taskId)
      if (!task) continue
      machine.work.push({ sessionId: link.id, source: 't3', title: link.title, ticket: {
        taskId: task.id, title: task.title, key: task.key,
      } })
    }
  }
  return machines
}
