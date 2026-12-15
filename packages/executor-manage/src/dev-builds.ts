import { teamContentProjectWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { DevBuildReportSchema, DevBuildStopInput, type AuthorizedActionContext, type DevBuildReport,
  type DevBuildStop, type BellaJob } from '@nessie/schemas'
import { readDevAgentCapacity } from './dev-agent-capacity.js'
import { machineScope, machineViewer } from './dev-machines.js'
import { buildConnections, controller } from './builderella-controller.js'
import { currentAttempt } from './build-observations.js'
import { projectJob, projectWorkers, stopProof, type BuildScope } from './build-projection.js'

type Context = {
  db: PrismaClient
  encryption: EncryptionKeyRingInput
  actor: AuthorizedActionContext
  agentRun?: { agentId: string; runId: string; channelId: string }
  onProject?: (projectId: string) => void
}

const resolveScope = async ({ db, actor, encryption, agentRun }: Context): Promise<BuildScope | null> => {
  const { teamId, organizationId } = actor.tenant
  if (!teamId) return null
  const config = (await buildConnections()).find(c => c.teamId === teamId)
  if (!config) return null
  const computers: BuildScope['computers'] = new Map()
  const userId = actor.actor.actorType === 'user' && !agentRun ? actor.actor.actorId : null
  let grant: BuildScope['grant'] | undefined
  let mappings = config.projects
  if (userId) {
    grant = config.grants.find(g => g.userId === userId)
    if (!grant) return null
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
    OR: [{ visibility: 'public' }, ...(userId ? [{ members: { some: { userId } } }] : [])],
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

export const readDevBuilds = async (context: Context, id?: string, human = false): Promise<DevBuildReport> => {
  let scope: BuildScope | null = null
  try {
    scope = await resolveScope(context)
    if (!scope) return empty('unconfigured')
    const client = await controller(scope.config, scope.config.reader)
    const [fleet, jobs, findings] = await Promise.all([
      client.fleet(), id ? client.job(id).then(job => [job]) : client.jobs(),
      client.findings().catch(() => null),
    ])
    if (new Set(jobs.map(j => j.id)).size !== jobs.length) throw new Error('Ambiguous jobs')
    const workers = projectWorkers(scope, fleet)
    const visible = jobs.flatMap(job => {
      const result = projectJob(scope!, fleet, findings, workers, job, Boolean(id && human))
      if (result && context.onProject) {
        const mapping = scope!.config.projects.find(p => p.builderellaId === job.project_id)
        if (mapping) context.onProject(mapping.projectId)
      }
      return result ? [result] : []
    })
    // Never derive a count, occupied band or free number from another project's builds.
    // If the complete reservation cannot be accounted for, withhold machine totals.
    for (const worker of workers) {
      const held = visible.filter(j => j.machineId === worker.id && !j.released)
      if (worker.reserved && (held.reduce((n, j) => n + Math.round(j.reserved.cpu * 1000), 0)
        !== Math.round(worker.reserved.cpu * 1000)
        || held.reduce((n, j) => n + j.reserved.memory, 0) !== worker.reserved.memory)) {
        worker.reserved = worker.free = null
      }
    }
    return DevBuildReportSchema.parse({
      status: !findings || fleet.reconciling || jobs.length >= 1000 ? 'partial' : 'live',
      observedAt: fleet.server_time, workers, jobs: visible,
    })
  } catch {
    // Neither credential errors nor raw controller diagnostics belong in the response.
    return empty('unavailable', scope ? projectWorkers(scope) : [])
  }
}

export const stopReceipt = (job: BellaJob, subscription: boolean) => {
  const attempt = currentAttempt(job)
  if (job.phase === 'finished') {
    if (job.outcome?.type !== 'cancelled') return 'changed'
    return !attempt || (attempt.released_at && job.cleanup === 'released') ? 'stopped' : 'unconfirmed'
  }
  return job.cancel_requested ? 'requested' : subscription ? 'detached' : 'unconfirmed'
}

// Only the authenticated human HTTP route accepts a stop. Tools can point to that
// page but cannot mint a proof or bypass the fresh confirmation.
export const stopDevBuild = async (context: Context, id: string, input: DevBuildStop) => {
  if (!DevBuildStopInput.safeParse(input).success) return 'changed'
  try {
    const scope = await resolveScope(context)
    const control = scope?.grant.control
    if (!scope || !control || context.actor.actionContext.agentId) return 'changed'
    const client = await controller(scope.config, control.credentials)
    if (client.identity.principal_id !== control.principalId || !['developer', 'admin'].includes(client.identity.role)) {
      return 'changed'
    }
    const fleet = await client.fleet()
    const age = fleet.server_time - input.observedAt
    if (age < 0 || age > 45_000 || fleet.reconciling) return 'changed'
    const job = await client.job(id)
    const current = projectJob(scope, fleet, null, projectWorkers(scope, fleet), job, true)
    if (!current?.stop || input.proof !== stopProof(scope, job, fleet.controller_epoch, input.observedAt)) return 'changed'
    const key = control.subscriptions.find(s => s.jobId === job.id)?.buildKey
    return stopReceipt(await client.cancel(id, key), !!key)
  } catch {
    return 'unconfirmed'
  }
}
