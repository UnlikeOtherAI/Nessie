import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, taskInTeamWhere } from '@nessie/db'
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

const publishedHead = async (check: Check, writer: Writer): Promise<string | null> => {
  const repo = check.repository
  const expected = record(record(writer.intent).repository)
  if (!writer.prNumber || !writer.branch || expected.provider !== repo.provider || expected.host !== repo.host
    || expected.repository !== repo.name || expected.repositoryId !== repo.id) return null
  const token = (await readFile(repo.readerTokenFile, 'utf8')).trim()
  if (!token) return null
  const root = repo.provider === 'github' ? 'https://api.github.com' : 'https://' + repo.host + '/api/v1'
  const repoRoot = root + '/repos/' + repo.name
  const read = async (path: string) => {
    const response = await safeFetch(repoRoot + path, {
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
  if (pull.number !== writer.prNumber || head.ref !== writer.branch || base.ref !== expected.base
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

const checkResult = (binding: Binding, check: Check | undefined, job: BellaJob,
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

export const readBuildRevisionWriter = async (
  db: PrismaClient, actor: AuthorizedActionContext, config: BellaConnection, binding: Binding,
) => {
  const projectId = config.projects.find(row => row.builderellaId === binding.project)?.projectId
  const { organizationId, teamId } = actor.tenant
  if (!projectId || teamId !== config.teamId) return
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : null
  const writer = await db.devTicketWriter.findFirst({ where: {
    id: binding.writerId, workId: binding.workId, taskId: binding.taskId, teamId, organizationId, projectId,
    generation: binding.generation, assignmentRevision: binding.assignmentRevision,
    task: { projectId, organizationId, archivedAt: null, ...taskInTeamWhere(teamId),
      ...(!userId ? { runId: null, project: agentBoundProjectWhere(actor.actor.actorId, teamId) } : {}),
    },
  }, select: { intent: true, prHead: true, prNumber: true, branch: true, withdrawnAt: true,
    assignmentRevision: true, task: { select: { assignmentRevision: true, startGeneration: true, runId: true } } },
  })
  if (!writer || record(record(writer.intent).repository).repositoryId !== binding.repositoryId) return
  if (userId && writer.task.runId && !await canUserReadRunDerivedRecord(db, {
    organizationId, userId, runId: writer.task.runId, sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity,
  })) return
  return writer
}

export const projectBuildRevision = async (db: PrismaClient, actor: AuthorizedActionContext,
  config: BellaConnection, fleet: BellaFleet, job: BellaJob, detail: boolean, artifacts?: Artifacts,
  readHead = publishedHead): Promise<Revision | undefined> => {
  const binding = config.revisions?.find(row => matchedBuildRevision(row, job))
  if (!binding || fleet.fleet_id !== config.fleetId) return
  const writer = await readBuildRevisionWriter(db, actor, config, binding)
  if (!writer) return
  const current = !writer.withdrawnAt && writer.task.assignmentRevision === writer.assignmentRevision
    && writer.task.startGeneration === binding.generation && (!writer.prHead || writer.prHead === binding.head)
  const check = config.trustedChecks?.find(row => row.id === binding.checkId)
  const head = check && detail && current ? await readHead(check, writer).catch(() => null) : null
  const status = checkResult(binding, check, job, fleet, head, current)
  const attempt = currentAttempt(job)
  const output = attempt && detail && artifacts && job.phase === 'finished'
    ? await artifacts(job.id).catch(() => undefined) : undefined
  return {
    taskId: binding.taskId, head: binding.head, role: binding.role, status,
    snapshotId: binding.snapshotId, checkId: binding.checkId,
    artifacts: output?.filter(item => item.job_id === job.id && item.attempt_id === attempt?.id
      && item.snapshot_id === binding.snapshotId).slice(0, 16)
      .map(({ digest, size, kind }) => ({ digest, size, kind })),
  }
}

export const buildWakeKey = (config: BellaConnection, binding: Binding, job: BellaJob) => {
  if (!matchedBuildRevision(binding, job) || !job.outcome) return
  const attempt = currentAttempt(job)
  if (!attempt || attempt.uncertain) return
  const worker = config.workers.find(row => 'workerId' in row && row.workerId === attempt.machine_id)
  if (!worker || !('computerId' in worker)) return
  const released = job.phase === 'finished' && job.cleanup === 'released' && !!attempt.released_at
  const milestone = released ? 'released' : 'result'
  return {
    computerId: worker.computerId,
    dedupeKey: 'build:' + createHash('sha256').update(JSON.stringify([
      config.teamId, config.fleetId, binding.workId, binding.generation, binding.assignmentRevision,
      binding.head, binding.buildKey, job.id, attempt.id, attempt.generation, milestone,
    ])).digest('hex'),
    released,
  }
}
