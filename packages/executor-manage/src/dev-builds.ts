import { memberCanUseTeamSection, teamContentProjectWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { readBuilderellaConnections, builderellaController, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  isAdminRole, DevBuildReportSchema, DevBuildStopInput, type AuthorizedActionContext,
  type BellaConnection, type BellaJob, type BellaFleet, type DevBuild, type DevBuildReport, type DevBuildStop,
} from '@nessie/schemas'
import { executorHumanOrganizationRole, executorHumanSharingScope } from './executor-human-authority.js'
import { readBuildSamples, samplePoint } from './build-samples.js'
import { currentAttempt } from './build-observations.js'
import { readDevAgentCapacity } from './dev-agent-capacity.js'
import { machineScope, machineViewer } from './dev-machines.js'
import { dispatchStop } from './build-control.js'
import { projectJob, projectWorkers, type BuildScope } from './build-projection.js'

type Context = {
  db: PrismaClient
  encryption: EncryptionKeyRingInput
  actor: AuthorizedActionContext
  agentRun?: { agentId: string; runId: string; channelId: string }
  projectId?: string
  unattended?: boolean
}

const resolveScope = async ({ db, actor, encryption, agentRun, projectId, unattended }: Context,
  config: BellaConnection): Promise<BuildScope | null> => {
  const { teamId, organizationId } = actor.tenant
  if (!teamId || config.teamId !== teamId) return null
  const computers: BuildScope['computers'] = new Map()
  const userId = actor.actor.actorType === 'user' && !agentRun ? actor.actor.actorId : null
  let grant: BuildScope['grant'] | undefined
  let mappings = config.projects.filter(p => !projectId || p.projectId === projectId)
  let admin = false
  if (userId) {
    grant = config.grants.find(g => g.userId === userId)
    if (!grant || !await memberCanUseTeamSection(db, teamId, userId, 'dev')) return null
    const role = await executorHumanOrganizationRole(db, organizationId, userId, actor)
    if (!role) return null
    const membership = actor.actionContext.uoaIdentity ? await executorHumanSharingScope(db, actor)
      : await db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { role: true } })
    if (!membership) return null
    admin = isAdminRole(role)
    if (unattended) grant = { principalIds: grant.principalIds }
    const machines = await db.executor.findMany({ where: {
      ...await machineScope(db, actor), status: { notIn: ['pending_pairing', 'revoked'] },
      id: { in: [config.computerId, ...config.workers.flatMap(w => 'computerId' in w ? [w.computerId] : [])] },
    } })
    for (const machine of machines) {
      const viewer = await machineViewer(db, actor, machine)
      if (viewer) computers.set(machine.id, { label: machine.label, canManage: viewer.canManage })
    }
  } else {
    if (!agentRun || actor.actor.actorType !== 'agent' || actor.actor.actorId !== agentRun.agentId) return null
    const { agentId, runId, channelId } = agentRun
    const policy = config.agentGrants.find(g => g.agentId === agentId)
    if (!policy || !await db.run.count({ where: {
      id: runId, status: 'running', cancelRequestedAt: null, agentId, thread: { channelId },
      agent: { organizationId, teamId, deletedAt: null },
    } })) return null
    // An unattended run never borrows the submitting person's visibility or control credential.
    grant = { principalIds: policy.principalIds }
    mappings = mappings.filter(p => policy.projectIds.includes(p.projectId))
    for (const machine of await readDevAgentCapacity(db, encryption, actor, agentId)) {
      computers.set(machine.id, { label: machine.label, canManage: false })
    }
  }
  if (!computers.has(config.computerId)) return null
  const visible = await db.project.findMany({ where: {
    organizationId, deletedAt: null, archivedAt: null, id: { in: mappings.map(p => p.projectId) },
    AND: [teamContentProjectWhere(teamId)],
    ...(userId ? admin ? {} : { members: { some: { userId } } } : { visibility: 'public' as const }),
  }, select: { name: true, id: true } })
  const projects = new Map<string, string>()
  for (const mapping of mappings) {
    const project = visible.find(p => p.id === mapping.projectId)
    if (project) projects.set(mapping.builderellaId, project.name)
  }
  return projects.size ? { config, grant, projects, computers, encryption } : null
}

const empty = (status: DevBuildReport['status'], workers: DevBuildReport['workers'] = []): DevBuildReport =>
  ({ status, workers, jobs: [], observedAt: Date.now() })

// The caller's permitted jobs are the only evidence for an allocation. A full machine
// total is useful only if those same attempts account for both counters exactly.
export const reconcileWorkers = (workers: DevBuildReport['workers'], visible: DevBuild[], complete: boolean) => {
  for (const worker of workers) {
    const held = visible.filter(j => j.machineId === worker.id && !j.released)
    if (complete && worker.ceiling) worker.visibleBuilds = held.length
    if (!complete || ['unknown', 'offline', 'silent'].includes(worker.state)
      || held.some(j => j.uncertain) || !worker.reserved
      || held.reduce((n, j) => n + Math.round(j.reserved.cpu * 1000), 0) !== Math.round(worker.reserved.cpu * 1000)
      || held.reduce((n, j) => n + j.reserved.memory, 0) !== worker.reserved.memory) {
      worker.reserved = worker.free = null
    }
  }
}

const coverageMissing = (scope: BuildScope, job: BellaJob, fleet: BellaFleet) => {
  if (job.environment_id || !scope.projects.has(job.project_id) || !scope.grant.principalIds.includes(job.principal_id)
    || job.phase === 'queued' || job.phase === 'capturing') return false
  const a = currentAttempt(job)
  return !a ? job.phase !== 'finished' : !scope.config.workers.some(w => 'workerId' in w && w.workerId === a.machine_id)
    || !fleet.machines.some(m => m.id === a.machine_id)
}

type ReadSource = {
  connections: typeof readBuilderellaConnections
  connect: (connection: BellaConnection, credentials: string) =>
    Promise<Pick<Awaited<ReturnType<typeof builderellaController>>, 'fleet' | 'jobs' | 'job' | 'findings'>>
}

const source: ReadSource = { connections: readBuilderellaConnections, connect: builderellaController }

export const readDevBuilds = async (context: Context, id?: string, human = false,
  reader: ReadSource = source): Promise<DevBuildReport> => {
  let scope: BuildScope | null = null
  try {
    const config = (await reader.connections()).find(c => c.teamId === context.actor.tenant.teamId)
    if (!config) return empty('unconfigured')
    const resolved = await resolveScope(context, config)
    if (!resolved) return empty('restricted')
    scope = resolved
    const client = await reader.connect(config, config.reader)
    const [fleet, active, target, findings] = await Promise.all([
      client.fleet(), client.jobs().catch(() => null), id ? client.job(id) : null,
      client.findings().catch(() => null),
    ])
    if (!active && !target) return empty('unavailable', projectWorkers(resolved, fleet).map(w =>
      ({ ...w, free: null, reserved: null })))
    const jobs = active ?? []
    if (new Set(jobs.map(j => j.id)).size !== jobs.length) throw new Error('Ambiguous jobs')
    const workers = projectWorkers(resolved, fleet)
    const inventory = target ? [...jobs.filter(j => j.id !== target.id), target] : jobs
    const allowed = inventory.filter(j => !j.environment_id && resolved.projects.has(j.project_id)
      && resolved.grant.principalIds.includes(j.principal_id))
    const streams = allowed.flatMap(j => {
      if (id && j.id !== id) return []
      const point = samplePoint(config.teamId, fleet, j, findings)
      return point ? [point.stream] : []
    })
    const samples = await readBuildSamples(context.db, streams, fleet.server_time).catch(() => null)
    const visible = allowed.flatMap(job => {
      const detail = id === job.id
      const item = projectJob(resolved, fleet, findings, workers, job, detail && human, samples ?? undefined, detail)
      return item ? [item] : []
    })
    const complete = !!active && jobs.length < 1000 && !fleet.reconciling
    reconcileWorkers(workers, visible, complete)
    const partial = !complete || !findings || !samples || workers.some(w => w.state === 'unknown')
      || allowed.some(job => coverageMissing(resolved, job, fleet))
      || visible.some(j => j.uncertain || (j.phase === 'executing' && j.memory === null))
    const selected = id ? visible.filter(j => j.id === id) : visible
    return DevBuildReportSchema.parse({
      status: partial ? 'partial' : 'live', observedAt: fleet.server_time,
      workers: id ? workers.filter(w => w.id === selected[0]?.machineId) : workers, jobs: selected,
    })
  } catch {
    return empty('unavailable', scope ? projectWorkers(scope) : [])
  }
}

// Only the authenticated human HTTP route accepts a stop. Tools can point to that
// page but cannot mint a proof or bypass the fresh confirmation.
export const stopDevBuild = async (context: Context, id: string, input: DevBuildStop) => {
  if (!DevBuildStopInput.safeParse(input).success) return 'changed'
  try {
    const config = (await readBuilderellaConnections()).find(c => c.teamId === context.actor.tenant.teamId)
    if (!config || context.unattended || context.agentRun) return 'changed'
    const scope = await resolveScope(context, config)
    const control = scope?.grant.control
    if (!scope || !control || context.actor.actionContext.agentId) return 'changed'
    const client = await builderellaController(scope.config, control.credentials)
    return await dispatchStop(scope, client, id, input)
  } catch {
    return 'unconfirmed'
  }
}
