import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Prisma, PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, taskInTeamWhere, teamContentProjectWhere } from '@nessie/db'
import { canUserReadRunDerivedRecord, safeFetch, type builderellaController } from '@nessie/runtime'
import type { AuthorizedActionContext, BellaConnection, BellaFleet, BellaJob, DevBuild } from '@nessie/schemas'
import { currentAttempt } from './build-observations.js'

type Binding = NonNullable<BellaConnection['revisions']>[number]
type Check = NonNullable<BellaConnection['trustedChecks']>[number]
type Revision = NonNullable<DevBuild['revision']>
type Artifacts = Awaited<ReturnType<typeof builderellaController>>['artifacts']
type Writer = Pick<Awaited<ReturnType<PrismaClient['devTicketWriter']['findUniqueOrThrow']>>,
  'prHead' | 'prNumber' | 'branch' | 'withdrawnAt' | 'assignmentRevision' | 'intent'>

const freeze = (value: unknown): string => {
  if (Array.isArray(value)) return '[' + value.map(freeze).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => JSON.stringify(key) + ':' + freeze(item)).join(',') + '}'
  }
  return JSON.stringify(value)
}

/** Hash the full frozen spec, including steps, environment, outputs and placement. */
export const builderellaSpecDigest = (spec: NonNullable<BellaJob['spec']>) =>
  createHash('sha256').update(freeze(spec)).digest('hex')

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const matchesRepo = (value: unknown, repo: Check['repository']) => {
  const row = record(value)
  return String(row.id) === repo.id && row.full_name === repo.name
}

export const readPublishedBuildHead = async (repo: Check['repository'], writer: Writer,
  fetcher = safeFetch): Promise<string | null> => {
  const expected = record(record(writer.intent).repository)
  if (!writer.prNumber || !writer.branch || expected.provider !== repo.provider || expected.host !== repo.host
    || expected.repository !== repo.name || expected.repositoryId !== repo.id) return null
  const token = (await readFile(repo.readerTokenFile, 'utf8')).trim()
  if (!token) return null
  const root = repo.provider === 'github' ? 'https://api.github.com' : 'https://' + repo.host + '/api/v1'
  const repoRoot = root + '/repos/' + repo.name
  const read = async (path: string) => {
    const response = await fetcher(repoRoot + path, {
      signal: AbortSignal.timeout(4000),
      headers: { Authorization: (repo.provider === 'github' ? 'Bearer ' : 'token ') + token, 'User-Agent': 'Nessie' },
    }, { credentialsPresent: true, redirectPolicy: 'none' })
    if (!response.ok) {
      await response.body?.cancel()
      return {}
    }
    return record(await response.json())
  }
  const pull = await read('/pulls/' + writer.prNumber)
  const head = record(pull.head)
  const base = record(pull.base)
  if (pull.state !== 'open' || pull.number !== writer.prNumber || head.ref !== writer.branch || base.ref !== expected.base
    || !matchesRepo(head.repo, repo) || !matchesRepo(base.repo, repo)) return null
  const branchPath = repo.provider === 'github' ? encodeURIComponent(writer.branch)
    : writer.branch.split('/').map(encodeURIComponent).join('/')
  const branch = await read('/branches/' + branchPath)
  const sha = record(branch.commit)[repo.provider === 'github' ? 'sha' : 'id']
  return branch.name === writer.branch && typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha)
    && sha === head.sha ? sha : null
}

export const matchedBuildRevision = (binding: Binding, job: BellaJob) =>
  binding.jobId === job.id && binding.project === job.project_id && binding.principalId === job.principal_id
  && binding.snapshotId === job.snapshot_id && !job.environment_id

// The controller job read has no consumer keys. Match the operator's saved
// submission receipt by consumer key, ticket and job before using its evidence.
const configuredConsumer = (config: BellaConnection, binding: Binding, job: BellaJob) =>
  config.revisions?.some(row => row.buildKey === binding.buildKey && row.taskId === binding.taskId
    && row.writerId === binding.writerId && row.workId === binding.workId && row.head === binding.head
    && row.generation === binding.generation && row.assignmentRevision === binding.assignmentRevision
    && row.role === binding.role && row.repositoryId === binding.repositoryId && row.checkId === binding.checkId
    && row.wakeAgentId === binding.wakeAgentId && matchedBuildRevision(row, job))

export const checkResult = (binding: Binding, check: Check | undefined, job: BellaJob,
  fleet: BellaFleet, head: string | null, current: boolean): Revision['status'] => {
  if (!current || (head && head !== binding.head)) return 'historical'
  if (binding.role !== 'verifier' || !check || !head || !matchedBuildRevision(binding, job)
    || check.id !== binding.checkId || check.project !== binding.project || check.repository.id !== binding.repositoryId
    || check.principalId !== job.principal_id || !job.spec || job.spec.cloud !== 'existing_only'
    || job.spec.source_lan_only !== true || builderellaSpecDigest(job.spec) !== check.specDigest
    || fleet.reconciling) return 'missing'
  const attempt = currentAttempt(job)
  if (attempt && (attempt.uncertain || !check.workerIds.includes(attempt.machine_id))) return 'missing'
  if (job.phase !== 'finished') return 'pending'
  if (!attempt?.started_at || !attempt.released_at || job.cleanup !== 'released') return 'missing'
  return job.outcome?.type === 'succeeded' ? 'verified' : job.outcome?.type === 'failed' ? 'failed' : 'missing'
}

const writerView = {
  intent: true, prHead: true, prNumber: true, branch: true, withdrawnAt: true, assignmentRevision: true,
  generation: true, task: { select: { assignmentRevision: true, startGeneration: true, runId: true } },
} satisfies Prisma.DevTicketWriterSelect

export const agentBuildTicketProjectWhere = (agentId: string, teamId: string): Prisma.ProjectWhereInput => ({
  ...agentBoundProjectWhere(agentId, teamId), visibility: 'public', archivedAt: null,
  AND: [teamContentProjectWhere(teamId)],
})

const ticketWhere = (actor: AuthorizedActionContext, teamId: string): Prisma.TaskWhereInput => ({
  organizationId: actor.tenant.organizationId, archivedAt: null, ...taskInTeamWhere(teamId),
  ...(actor.actor.actorType === 'agent'
    ? { runId: null, project: agentBuildTicketProjectWhere(actor.actor.actorId, teamId) } : {}),
})

const canReadWriter = async (db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  writer: { task: { runId: string | null } }) => {
  if (!writer.task.runId) return true
  if (actor.actor.actorType !== 'user') return false
  return canUserReadRunDerivedRecord(db, {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, runId: writer.task.runId,
    sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity,
  })
}

export const activeBuildRevision = (writer: Prisma.DevTicketWriterGetPayload<{ select: typeof writerView }>) =>
  !writer.withdrawnAt && writer.task.assignmentRevision === writer.assignmentRevision
  && writer.task.startGeneration === writer.generation

export const buildRepository = (config: BellaConnection, project: string, writer: Writer) => {
  const expected = record(record(writer.intent).repository)
  return config.trustedChecks?.find(check => check.project === project && check.repository.id === expected.repositoryId
    && check.repository.host === expected.host && check.repository.name === expected.repository
    && check.repository.provider === expected.provider)?.repository
}

export const ticketBuildHead = async (db: PrismaClient, actor: AuthorizedActionContext, config: BellaConnection,
  taskId: string, projectIds: string[], readHead = readPublishedBuildHead) => {
  const writer = await db.devTicketWriter.findFirst({
    where: { taskId, teamId: config.teamId, organizationId: actor.tenant.organizationId, withdrawnAt: null,
      projectId: { in: projectIds }, prNumber: { not: null }, prHead: { not: null },
      task: ticketWhere(actor, config.teamId) },
    orderBy: [{ generation: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    select: { ...writerView, projectId: true },
  })
  if (!writer || !activeBuildRevision(writer) || !await canReadWriter(db, actor, writer)) return
  const mapping = config.projects.find(p => p.projectId === writer.projectId)
  if (!mapping) return
  const repository = buildRepository(config, mapping.builderellaId, writer)
  const head = repository ? await readHead(repository, writer).catch(() => null) : null
  const required = repository ? (config.trustedChecks ?? []).filter(check =>
    check.project === mapping.builderellaId && check.repository.id === repository.id
    && check.repository.host === repository.host).map(check => check.id) : []
  return { taskId, head, required }
}

export const readBuildRevisionWriter = async (
  db: PrismaClient, actor: AuthorizedActionContext, config: BellaConnection, binding: Binding,
) => {
  const projectId = config.projects.find(row => row.builderellaId === binding.project)?.projectId
  const { organizationId, teamId } = actor.tenant
  if (!projectId || teamId !== config.teamId) return
  const writer = await db.devTicketWriter.findFirst({ where: {
    id: binding.writerId, workId: binding.workId, taskId: binding.taskId, teamId, organizationId, projectId,
    generation: binding.generation, assignmentRevision: binding.assignmentRevision,
    task: { ...ticketWhere(actor, teamId), projectId },
  }, select: writerView })
  if (!writer || record(record(writer.intent).repository).repositoryId !== binding.repositoryId) return
  if (await canReadWriter(db, actor, writer)) return writer
}

export const projectBuildRevision = async (db: PrismaClient, actor: AuthorizedActionContext,
  config: BellaConnection, fleet: BellaFleet, job: BellaJob, detail: boolean, artifacts?: Artifacts,
  readHead = readPublishedBuildHead, binding?: Binding): Promise<Revision | undefined> => {
  binding ??= config.revisions?.find(row => matchedBuildRevision(row, job))
  if (!binding || !matchedBuildRevision(binding, job) || fleet.fleet_id !== config.fleetId
    || !configuredConsumer(config, binding, job)) return
  const before = await readBuildRevisionWriter(db, actor, config, binding)
  if (!before) return
  const attempt = currentAttempt(job)
  const output = attempt && detail && artifacts && job.phase === 'finished'
    ? await artifacts(job.id).catch(() => undefined) : undefined
  const writer = output === undefined ? before : await readBuildRevisionWriter(db, actor, config, binding)
  if (!writer) return
  const check = config.trustedChecks?.find(row => row.id === binding.checkId)
  const repository = buildRepository(config, binding.project, writer)
  const target = (w: Writer) => JSON.stringify([w.prNumber, w.branch, w.intent, w.prHead])
  const head = repository && detail && activeBuildRevision(writer) && writer.prHead === binding.head
    ? await readHead(repository, writer).catch(() => null) : null
  const fresh = detail ? await readBuildRevisionWriter(db, actor, config, binding) : writer
  if (!fresh) return
  const current = activeBuildRevision(fresh) && (!fresh.prHead || fresh.prHead === binding.head)
  const status = checkResult(binding, check, job, fleet, target(writer) === target(fresh) ? head : null, current)
  return {
    taskId: binding.taskId, head: binding.head, role: binding.role, status,
    snapshotId: binding.snapshotId, checkId: binding.checkId,
    artifacts: output?.filter(item => item.job_id === job.id && item.attempt_id === attempt?.id
      && item.snapshot_id === binding.snapshotId).slice(0, 16)
      .map(({ digest, size, kind }) => ({ digest, size, kind })),
  }
}

export const buildWakeKey = (config: BellaConnection, binding: Binding, job: BellaJob) => {
  if (!configuredConsumer(config, binding, job) || !job.outcome) return
  const attempt = currentAttempt(job)
  if (!attempt || attempt.uncertain) return
  const worker = config.workers.find(row => 'workerId' in row && row.workerId === attempt.machine_id)
  if (!worker || !('computerId' in worker)) return
  const released = job.phase === 'finished' && job.cleanup === 'released' && !!attempt.released_at
  const milestone = released ? 'released' : 'result'
  return {
    computerId: worker.computerId,
    attempt: { id: attempt.id, generation: attempt.generation },
    dedupeKey: 'build:' + createHash('sha256').update(JSON.stringify([
      config.teamId, config.fleetId, binding.workId, binding.generation, binding.assignmentRevision,
      binding.head, binding.buildKey, job.id, attempt.id, attempt.generation, milestone,
    ])).digest('hex'),
    released,
  }
}
