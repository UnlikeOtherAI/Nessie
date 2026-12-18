import { memberCanUseTeamSection, readTeamSectionPolicy, teamContentProjectWhere } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import { readBuilderellaConnections, builderellaController, projectContentReadLevel, type EncryptionKeyRingInput } from '@nessie/runtime'
import {
  isAdminRole, DevBuildReportSchema, DevBuildStopInput, type AuthorizedActionContext,
  type BellaConnection, type DevBuild, type DevBuildReport, type DevBuildStop,
} from '@nessie/schemas'
import { executorHumanOrganizationRole, executorHumanSharingScope } from './executor-human-authority.js'
import { readBuildSamples, samplePoint } from './build-samples.js'
import { devAgentComputers } from './dev-agent-capacity.js'
import { machineScope, machineViewer } from './dev-machines.js'
import { dispatchStop } from './build-control.js'
import { buildWriterFence, projectBuildRevision, readBuildRevisionWriter, readPublishedBuildHead, ticketBuildHead } from './build-revisions.js'
import { projectJob, projectWorkers, type BuildScope } from './build-projection.js'

type Context = {
  db: PrismaClient
  encryption: EncryptionKeyRingInput
  actor: AuthorizedActionContext
  agentRun?: { agentId: string; runId: string; channelId: string }
  projectId?: string
  taskId?: string
  unattended?: boolean
}

const resolveScope = async ({ db, actor, encryption, agentRun, projectId, unattended }: Context,
  config: BellaConnection, noteNeed?: (need: NonNullable<DevBuildReport['setupNeed']>) => void,
): Promise<BuildScope | null> => {
  const refuse = (need: NonNullable<DevBuildReport['setupNeed']>) => { noteNeed?.(need); return null }
  const { teamId, organizationId } = actor.tenant
  if (!teamId || config.teamId !== teamId) return null
  const computers: BuildScope['computers'] = new Map()
  const userId = actor.actor.actorType === 'user' && !agentRun ? actor.actor.actorId : null
  let grant: BuildScope['grant'] | undefined
  let mappings = config.projects.filter(p => !projectId || p.projectId === projectId)
  let admin = false
  if (userId) {
    const role = await executorHumanOrganizationRole(db, organizationId, userId, actor)
    if (!role) return refuse('team')
    const membership = actor.actionContext.uoaIdentity ? await executorHumanSharingScope(db, actor)
      : await db.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } }, select: { role: true } })
    if (!membership) return refuse('team')
    if (!await memberCanUseTeamSection(db, teamId, userId, 'dev')) return refuse('dev')
    grant = config.grants.find(g => g.userId === userId)
    if (!grant) return refuse('buildGrant')
    admin = isAdminRole(role)
    if (unattended) grant = { userId, principalIds: grant.principalIds }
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
    if (!policy || !(await readTeamSectionPolicy(db, teamId)).defaults.includes('dev') || !await db.run.count({ where: {
      id: runId, status: 'running', cancelRequestedAt: null, agentId, thread: { channelId },
      ticketWorkId: null, delegationInvocationId: null, launchParentRunId: null,
      agent: { organizationId, teamId, deletedAt: null },
    } })) return null
    // An unattended run never borrows the submitting person's visibility or control credential.
    grant = { principalIds: policy.principalIds }
    mappings = mappings.filter(p => policy.projectIds.includes(p.projectId))
    for (const machine of await devAgentComputers(db, actor, agentId, [], 'team')) {
      computers.set(machine.id, { label: machine.label, canManage: false })
    }
  }
  if (!computers.has(config.computerId)) return refuse('computer')
  if (!mappings.length) return refuse('projectMapping')
  const visible = await db.project.findMany({ where: {
    organizationId, deletedAt: null, archivedAt: null, id: { in: mappings.map(p => p.projectId) },
    AND: [teamContentProjectWhere(teamId, userId ?? null)],
    ...(!userId ? { visibility: 'public' as const } : {}),
  }, select: { name: true, id: true, visibility: true,
    members: { where: { userId: userId ?? { in: [] } }, select: { id: true }, take: 1 } } })
  const projects = new Map<string, string>()
  const controlProjects = new Set<string>()
  for (const mapping of mappings) {
    const project = visible.find(p => p.id === mapping.projectId)
    if (!project) continue
    const isMember = project.members.length > 0
    if (projectContentReadLevel({ visibility: project.visibility, isMember, isOrganizationAdmin: admin }) !== 'full') continue
    projects.set(mapping.builderellaId, project.name)
    if (userId && (admin || isMember)) controlProjects.add(mapping.builderellaId)
  }
  return projects.size ? { config, grant, projects, controlProjects, computers, encryption } : refuse('project')
}

const empty = (status: DevBuildReport['status'], workers: DevBuildReport['workers'] = []): DevBuildReport =>
  ({ status, workers, jobs: [], observedAt: Date.now() })

// The caller's permitted jobs are the only evidence for an allocation. A full machine
// total is useful only if those same attempts account for both counters exactly.
export const reconcileWorkers = (workers: DevBuildReport['workers'], visible: DevBuild[], complete: boolean) => {
  for (const worker of workers) {
    const held = visible.filter(j => j.machineId === worker.id && !j.released)
    const current = complete && worker.ceiling && !missingReading(worker)
    worker.visibleBuilds = current ? held.length : null
    if (!current
      || held.some(j => j.uncertain) || !worker.reserved
      || held.reduce((n, j) => n + Math.round(j.reserved.cpu * 1000), 0) !== Math.round(worker.reserved.cpu * 1000)
      || held.reduce((n, j) => n + j.reserved.memory, 0) !== worker.reserved.memory) {
      worker.reserved = worker.free = null
    }
  }
}

const missingReading = (worker: DevBuildReport['workers'][number]) =>
  ['unknown', 'offline', 'silent', 'stopped'].includes(worker.state)

type ReadSource = {
  connections: typeof readBuilderellaConnections
  readHead?: typeof readPublishedBuildHead
  connect: (connection: BellaConnection, credentials: string) =>
    Promise<Pick<Awaited<ReturnType<typeof builderellaController>>, 'fleet' | 'jobs' | 'job' | 'findings'>
      & Partial<Pick<Awaited<ReturnType<typeof builderellaController>>, 'artifacts'>>>
}

const readTicketJobs = async (client: Awaited<ReturnType<ReadSource['connect']>>,
  bindings: NonNullable<BellaConnection['revisions']>) => {
  const ids = [...new Set(bindings.map(row => row.jobId))]
  const jobs: Awaited<ReturnType<typeof client.jobs>> = []
  for (let offset = 0; offset < ids.length; offset += 4) {
    const batch = await Promise.allSettled(ids.slice(offset, offset + 4).map(jobId => client.job(jobId)))
    jobs.push(...batch.flatMap(result => result.status === 'fulfilled' ? [result.value] : []))
  }
  return jobs
}

const source: ReadSource = { connections: readBuilderellaConnections, connect: builderellaController }

export const readDevBuilds = async (context: Context, id?: string, human = false,
  reader: ReadSource = source): Promise<DevBuildReport> => {
  let scope: BuildScope | null = null
  let coverage: DevBuildReport['coverage']
  let required: string[] = []
  let coverageFence: string | undefined
  const readCoverage = async () => {
    if (!context.taskId || !scope) return
    const { config, projects, grant } = scope
    const projectIds = config.projects.filter(row => projects.has(row.builderellaId)
      && config.trustedChecks?.some(check => check.project === row.builderellaId)).map(row => row.projectId)
    if (!projectIds.length) return
    const revision = await ticketBuildHead(
      context.db, context.actor, config, context.taskId, projectIds, grant.principalIds, reader.readHead,
    )
    if (!revision) return
    const { taskId, head, fence } = revision
    required = revision.required
    coverageFence = fence
    coverage = { taskId, head, status: 'missing' }
  }
  try {
    const config = (await reader.connections()).find(c => c.teamId === context.actor.tenant.teamId)
    if (!config) return empty('unconfigured')
    let setupNeed: DevBuildReport['setupNeed']
    const resolved = await resolveScope(context, config, need => {
      if (context.actor.actor.actorType === 'user' && !context.unattended) setupNeed = need
    })
    if (!resolved) return { ...empty('restricted'), ...(setupNeed ? { setupNeed } : {}) }
    scope = resolved
    const scopedBindings = context.taskId ? (config.revisions ?? [])
      .filter(row => row.taskId === context.taskId && resolved.projects.has(row.project)
        && resolved.grant.principalIds.includes(row.principalId)) : []
    const ticketBindings = (await Promise.all(scopedBindings.map(async row =>
      await readBuildRevisionWriter(context.db, context.actor, config, row).catch(() => undefined) ? row : null
    ))).filter(row => row !== null)
    if (context.taskId && !ticketBindings.length) {
      await readCoverage()
      return { ...empty('live'), ...(coverage ? { coverage } : {}) }
    }
    const client = await reader.connect(config, config.reader)
    const [fleet, active, target, findings] = await Promise.all([
      client.fleet(), context.taskId ? null : client.jobs().catch(() => null), id ? client.job(id) : null,
      client.findings().catch(() => null),
    ])
    if (!active && !target && !context.taskId) {
      const inventory = id ? [] : projectWorkers(resolved, fleet).map(w => ({ ...w, free: null, reserved: null }))
      return empty('unavailable', inventory)
    }
    const jobs = active ?? []
    if (new Set(jobs.map(j => j.id)).size !== jobs.length) throw new Error('Ambiguous jobs')
    const workers = projectWorkers(resolved, fleet)
    const tracked = context.taskId ? await readTicketJobs(client, ticketBindings) : []
    const inventory = context.taskId ? tracked
      : target ? [...jobs.filter(j => j.id !== target.id), target] : jobs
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
    const selected = id ? visible.filter(j => j.id === id) : visible
    const byJob = new Map(allowed.map(job => [job.id, job]))
    const resolvedBindings = new Set<NonNullable<BellaConnection['revisions']>[number]>()
    const withRevisions = await Promise.all(selected.map(async job => {
      const candidates = (context.taskId ? ticketBindings : config.revisions ?? [])
        .filter(row => row.jobId === job.id)
      const proofs = (await Promise.all(candidates.map(async binding => {
        const revision = await projectBuildRevision(context.db, context.actor, config, fleet, byJob.get(job.id)!,
          !!id || !!context.taskId, id ? client.artifacts : undefined, reader.readHead, binding).catch(() => undefined)
        if (!revision) return null
        resolvedBindings.add(binding)
        return { revision, fence: buildWriterFence({ ...binding, id: binding.writerId }) }
      }))).filter(row => row !== null)
      return { job, proofs }
    }))
    await readCoverage()
    const selectedJobs = withRevisions.flatMap(({ job, proofs }) => {
      const revisions = proofs.map(({ revision, fence }) => {
        if (!context.taskId || revision.role !== 'verifier' || revision.status === 'historical') return revision
        if (!coverage || fence !== coverageFence || (coverage.head && revision.head !== coverage.head)) {
          return { ...revision, status: 'historical' as const }
        }
        return coverage.head ? revision : { ...revision, status: 'missing' as const }
      })
      if (revisions.length) return [{ ...job, revision: revisions[0], revisions }]
      return context.taskId ? [] : [job]
    })
    if (coverage?.head) {
      const rows = selectedJobs.flatMap(job => job.revisions ?? []).filter(row => row.role === 'verifier')
      const unreadableChecks = new Set(ticketBindings
        .filter(row => row.role === 'verifier' && row.head === coverage?.head
          && buildWriterFence({ ...row, id: row.writerId }) === coverageFence && !resolvedBindings.has(row))
        .map(row => row.checkId))
      const verdicts = required.map(checkId => {
        const group = rows.filter(row => row.checkId === checkId && row.head === coverage?.head).map(row => row.status)
        if (group.includes('failed')) return 'failed'
        if (unreadableChecks.has(checkId)) return 'missing'
        return group.includes('verified') ? 'verified' : group.includes('pending') ? 'pending' : 'missing'
      })
      const status = verdicts.includes('failed') ? 'failed' : !verdicts.length || verdicts.includes('missing') ? 'missing'
        : verdicts.includes('pending') ? 'pending' : 'verified'
      coverage = { ...coverage, status }
    }
    const selectedWorkers = id ? workers.filter(w => w.id === selected[0]?.machineId)
      : context.taskId ? workers.filter(w => selectedJobs.some(j => j.machineId === w.id))
        .map(w => ({ ...w, visibleBuilds: null, reserved: null, free: null })) : workers
    // Only jobs already admitted by both project and principal can signal a
    // gap. Never report how many were dropped, or why a detail is absent.
    const partial = (context.taskId ? fleet.reconciling || resolvedBindings.size !== ticketBindings.length
      : id ? !selected.length || fleet.reconciling
      : !complete || !findings || !samples || visible.length !== allowed.length)
      || selectedWorkers.some(missingReading)
      || selectedJobs.some(j => j.uncertain || (j.phase === 'executing' && (!findings || !samples || j.memory === null)))
    return DevBuildReportSchema.parse({
      status: partial ? 'partial' : 'live', observedAt: fleet.server_time,
      workers: selectedWorkers, jobs: selectedJobs, ...(coverage ? { coverage } : {}),
    })
  } catch {
    await readCoverage().catch(() => undefined)
    return {
      ...empty('unavailable', scope && !id && !context.taskId ? projectWorkers(scope) : []),
      ...(coverage ? { coverage } : {}),
      ...(scope && !id && !context.taskId && context.actor.actor.actorType === 'user'
        && !context.unattended ? { setupNeed: 'controller' as const } : {}),
    }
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
