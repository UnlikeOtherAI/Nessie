import { hasOutstandingLaunch } from './t3-session/authorization/launch-drain.js'
import { isDeepStrictEqual } from 'node:util'
import type { DevTicketIsolation, Prisma, PrismaClient } from '@prisma/client'
import { ExecutorCodingSessionsFactsSchema, readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { channelInTeamWhere, projectOwningTeamId } from '@nessie/db'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'

type Db = Prisma.TransactionClient
type Binding = { ticketWorkId: string | null; executorId: string; operationKey: string
  capabilityRevision: { descriptor: unknown } }
type Data = Record<string, unknown>
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
const deny = (): never => { throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
  'Ticket coding access is no longer available.') }

// This canonical binding is authenticated by the Computer's existing sealed answer codec.
export function ticketIsolationBinding(row: Omit<DevTicketIsolation, 'secretRef'>) {
  const { revision, projectId, machineId, environmentId, root, configDigest, host, repository,
    repositoryId, kind, login } = row
  return { revision, projectId, machineId, environmentId, root, configDigest, host, repository,
    repositoryId, kind, login }
}

type Policy = Omit<DevTicketIsolation, 'secretRef'>

function reviewedProfile(descriptor: unknown, row: Policy) {
  const parsed = ExecutorCodingSessionsFactsSchema.safeParse(object(descriptor) ? descriptor.codingSessions : undefined)
  return parsed.success && parsed.data.configDigest === row.configDigest
    && parsed.data.rootNames.length === 1 && parsed.data.rootNames[0] === row.root
    && !parsed.data.terminalCommands && !parsed.data.existingSessions
    && parsed.data.agents.length === 1 && parsed.data.agents[0] === 'codex'
}

export async function currentIsolationTarget(db: Db, row: Policy) {
  const { organizationId, teamId, projectId, machineId, environmentId, host, repository, repositoryId } = row
  if (await projectOwningTeamId(db, projectId) !== teamId
    || !await db.project.count({ where: { id: projectId, organizationId, archivedAt: null, deletedAt: null } })
    || !await db.devEnvironment.count({ where: { id: environmentId, machineId, teamId, organizationId,
      instanceId: { not: null } } })) return false
  const reviewed = await db.executorCapabilityRevision.findFirst({
    where: { executorId: machineId, reviewStatus: 'active', executor: { organizationId, pairingTeamId: teamId,
      removedAt: null, scopeKind: 'private', status: 'online', OR: [{ projectId: null }, { projectId }] } },
    select: { descriptor: true }, orderBy: { revision: 'desc' },
  })
  if (!reviewed || !reviewedProfile(reviewed.descriptor, row)) return false
  const triggers = await db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId,
    agent: { organizationId, deletedAt: null, OR: [{ teamId }, { teamId: null }] },
    enabled: true, status: 'active', retiredAt: null,
    targetChannel: { organizationId, projectId, AND: [channelInTeamWhere(teamId, null)], deletedAt: null,
      archivedAt: null },
  }, select: { config: true } })
  const sources = triggers.map(({ config }) => readRepositorySource(config)).filter(s => s && repositoryVerified(s))
  // A manual ticket inherits only an unambiguous, verified project repository.
  return sources.length > 0 && sources.every(source => source && !source.testing
    && source.projectId === projectId && source.teamId === teamId
    && source.repository === repository && source.host === host && source.repositoryId === repositoryId
    && (row.kind === 'ssh' || source.provider === row.kind))
}

async function retainedSourceMatches(db: Db, row: Policy, workId: string) {
  const work = await db.agentTicketWork.findUniqueOrThrow({ where: { id: workId }, select: {
    deliveryReceipt: true, trigger: { select: { config: true } },
    task: { select: { id: true, organizationId: true, teamId: true, projectId: true,
      importedSourceId: true, importedRepositoryId: true, externalLink: {
      select: { organizationId: true, sourceId: true, remoteDeletedAt: true, source: { select: {
        organizationId: true, projectId: true, container: true, provider: true, healthState: true,
      } } } } } },
  } })
  const { task, deliveryReceipt } = work
  if (task.organizationId !== row.organizationId || task.projectId !== row.projectId
    || task.teamId !== null && task.teamId !== row.teamId) return false
  // The setup ticket can also have retained source records after a webhook is retired.
  // They can deny a conflicting assignment, never grant access on their own.
  const retained = await db.agentTrigger.findMany({ where: { type: 'webhook',
    config: { path: ['repositorySource', 'ticketId'], equals: task.id } }, select: { config: true } })
  if (retained.some(({ config }) => {
    const source = readRepositorySource(config)
    return !source || source.teamId !== row.teamId || source.projectId !== row.projectId
      || source.host !== row.host || source.repositoryId !== row.repositoryId
  })) return false
  const trigger = readRepositorySource(work.trigger?.config)
  if (trigger && (!repositoryVerified(trigger) || trigger.teamId !== row.teamId || trigger.projectId !== row.projectId
    || trigger.repositoryId !== row.repositoryId || trigger.host !== row.host)) return false
  if (task.importedSourceId && !task.externalLink) return false
  if (task.externalLink) {
    if (task.importedSourceId !== task.externalLink.sourceId
      || task.importedRepositoryId !== row.repositoryId) return false
    const { source, organizationId, remoteDeletedAt } = task.externalLink
    const repo = source.container
    if (remoteDeletedAt || organizationId !== row.organizationId || source.organizationId !== row.organizationId
      || source.projectId !== row.projectId || source.provider !== 'github' || source.healthState !== 'active'
      || row.host !== 'github.com' || !object(repo) || repo.kind !== 'repository'
      || typeof repo.owner !== 'string' || typeof repo.repo !== 'string'
      || (repo.owner + '/' + repo.repo).toLowerCase() !== row.repository.toLowerCase()) return false
  }
  if (object(deliveryReceipt)) {
    for (const key of ['repository', 'approval', 'merge', 't3Review']) {
      const retained = deliveryReceipt[key]
      if (retained !== undefined && (!object(retained) || String(retained.repositoryId) !== row.repositoryId
        || key !== 't3Review' && row.host !== 'github.com')) return false
    }
  }
  const prior = await db.devTicketWriter.findMany({ where: { taskId: task.id },
    select: { intent: true, teamId: true, organizationId: true, projectId: true } })
  return prior.every(({ intent, teamId, organizationId, projectId }) => teamId === row.teamId
    && organizationId === row.organizationId && projectId === row.projectId && object(intent) && (!intent.repository
    || object(intent.repository) && intent.repository.host === row.host
      && intent.repository.repositoryId === row.repositoryId))
}

export async function allowsExternalTicketLaunch(db: Db, projectId?: string | null, environmentId?: string,
  machineId?: string | null, repository?: unknown) {
  const env = environmentId && await db.devEnvironment.findUnique({ where: { id: environmentId },
    select: { machineId: true } })
  const restricted = await db.devTicketIsolation.findMany({ select: {
    projectId: true, environmentId: true, machineId: true, host: true, repositoryId: true,
  } })
  if (restricted.some(r => r.projectId === projectId || r.environmentId === environmentId
    || r.machineId === machineId || env && r.machineId === env.machineId
    || object(repository) && typeof repository.host === 'string'
      && repository.host.toLowerCase() === r.host.toLowerCase()
      && repository.repositoryId === r.repositoryId)) return false
  if (!projectId || !restricted.length) return true
  const sources = await db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId },
    select: { config: true } })
  return !sources.some(({ config }) => {
    const source = readRepositorySource(config)
    return source && repositoryVerified(source) && restricted.some(r =>
      r.host.toLowerCase() === source.host.toLowerCase() && r.repositoryId === source.repositoryId)
  })
}

// Only GitHub imports populate importedRepositoryId. The task retains that identity
// across unlinking, independently of the project's current webhook configuration.
export async function allowsNativeTicketLaunch(db: Db, work: { taskId: string; projectId: string }, machineId: string) {
  const { importedRepositoryId } = await db.task.findUniqueOrThrow({ where: { id: work.taskId },
    select: { importedRepositoryId: true } })
  return allowsExternalTicketLaunch(db, work.projectId, undefined, machineId,
    importedRepositoryId ? { host: 'github.com', repositoryId: importedRepositoryId } : undefined)
}

export async function requireIsolationDrain(tx: Db, row: Policy) {
  const { projectId, machineId, environmentId } = row
  // Same row order as reserveDevThread and devThreadAdmission.
  await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${environmentId}::uuid FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM executors WHERE id = ${machineId}::uuid FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`
  await tx.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE ROW EXCLUSIVE MODE`
  // Include ordinary Computers with a reviewed root for another project backed by
  // this repository. Root labels have no authority outside their Computer.
  const aliases = await tx.agentTrigger.findMany({ where: { type: 'webhook',
    config: { path: ['repositorySource', 'repositoryId'], equals: row.repositoryId } },
    select: { scopeProjectId: true, config: true } })
  const projects = [projectId, ...aliases.flatMap(({ scopeProjectId, config }) => {
    const source = readRepositorySource(config)
    return scopeProjectId && source && repositoryVerified(source)
      && source.host.toLowerCase() === row.host.toLowerCase() ? [scopeProjectId] : []
  })]
  const githubId = row.host.toLowerCase() === 'github.com' ? row.repositoryId : null
  const affected = [{ projectId: { in: projects } },
    ...(githubId ? [{ task: { importedRepositoryId: githubId } }] : [])]
  const siblings = await tx.devEnvironment.findMany({ where: { machineId }, select: { id: true } })
  if (!await currentIsolationTarget(tx, row)
    || await tx.devTicketWriter.count({ where: { releasedAt: null, OR: [
      ...affected, { machineId },
      { intent: { path: ['environmentId'], equals: environmentId } },
      { AND: [{ intent: { path: ['repository', 'host'], equals: row.host } },
        { intent: { path: ['repository', 'repositoryId'], equals: row.repositoryId } }] }] } })
    || await tx.devThreadLink.count({ where: { fencedAt: null, OR: [
      { projectId: { in: projects } }, { environmentId },
      { environmentId: { in: siblings.map(env => env.id) } }] } })
    || await tx.executorCommand.count({ where: { state: { in: ['leased', 'accepted', 'started', 'unknown_outcome'] },
      binding: { OR: [{ executorId: machineId }, { ticketWork: { OR: affected } },
        { run: { thread: { channel: { projectId } } } }] } } })
    || await tx.executorHostSession.count({ where: { executorId: machineId, status: { not: 'closed' } } })
    || await tx.executorT3Relay.count({ where: { OR: [{ executorId: machineId }, { environmentId }],
      state: { in: ['offered', 'responding'] }, final: false, expiresAt: { gt: new Date() } } })) return deny()
  if (await hasOutstandingLaunch(tx, row, projects)) return deny()
  const [active] = await tx.$queryRaw<{ found: number }[]>`SELECT 1 AS found FROM executor_commands c
    JOIN executor_bindings b ON b.id=c.binding_id
    JOIN agent_ticket_work w ON w.id=b.ticket_work_id
    LEFT JOIN dev_session_slots s ON s.command_id=c.id
    LEFT JOIN executor_host_sessions h ON h.executor_id=b.executor_id
      AND h.session_id::text=c.ticket_reviewer_fence->>'sessionId'
    JOIN tasks t ON t.id=w.task_id
    WHERE (w.project_id=ANY(${projects}::uuid[]) OR b.executor_id=${machineId}::uuid
      OR t.imported_repository_id=${githubId})
      AND (s.command_id IS NOT NULL OR h.status <> 'closed'
        OR c.ticket_reviewer_fence ? 'sessionId' AND h.status IS NULL)
    UNION ALL SELECT 1 FROM executor_host_sessions h JOIN agent_ticket_work w ON h.session_id::text=ANY(w.session_ids)
    JOIN tasks t ON t.id=w.task_id
    WHERE (w.project_id=ANY(${projects}::uuid[]) OR t.imported_repository_id=${githubId})
      AND h.status <> 'closed' LIMIT 1`
  if (active) return deny()
}

// Only creation supplies a resolver. The API rechecks the exact sealed selection
// at delivery under the ordinary command transaction, without resolving another secret.
export async function isolatedTicketPayload(db: Db | PrismaClient, binding: Binding, payload: Data,
  creation?: { resolve?: (ref: string) => Promise<string | null>; reviewer: boolean }): Promise<Data> {
  if ('$transaction' in db) return db.$transaction(tx => isolatedTicketPayload(tx, binding, payload, creation))
  const args = object(payload.args) ? payload.args : {}
  const input = object(args.arguments) ? args.arguments : {}
  const supplied = Object.hasOwn(input, 'ticketIsolation')
  if (supplied && (creation || !binding.ticketWorkId || args.tool !== 'session_start')) return deny()
  await db.$queryRaw`SELECT id FROM executors WHERE id = ${binding.executorId}::uuid FOR KEY SHARE`
  const reserved = await db.devTicketIsolation.count({ where: { machineId: binding.executorId } })
  if (binding.operationKey !== 'mcp.call'
    || args.server !== reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)) {
    if (reserved || supplied) return deny()
    return payload
  }
  if (!binding.ticketWorkId) {
    if (reserved) return deny()
    return payload
  }
  const work = await db.agentTicketWork.findUnique({ where: { id: binding.ticketWorkId },
    select: { projectId: true, organizationId: true, taskId: true } })
  if (!work) return deny()
  // A task UPDATE already holds the task when its archive trigger locks the project.
  await db.$queryRaw`SELECT id FROM tasks WHERE id = ${work.taskId}::uuid FOR NO KEY UPDATE`
  await db.$queryRaw`SELECT id FROM projects WHERE id = ${work.projectId}::uuid FOR UPDATE`
  await db.$executeRaw`LOCK TABLE dev_ticket_isolations IN SHARE MODE`
  const row = await db.devTicketIsolation.findUnique({ where: { projectId: work.projectId } })
  if (!row) {
    if (supplied || reserved || args.tool === 'session_start'
      && !await allowsNativeTicketLaunch(db, work, binding.executorId)) return deny()
    return payload
  }
  if (row.machineId !== binding.executorId || row.organizationId !== work.organizationId) return deny()
  const passive = ['session_close', 'session_interrupt', 'session_list']
  if (passive.includes(String(args.tool))) return payload
  if (!reviewedProfile(binding.capabilityRevision.descriptor, row)
    || !row.secretRef?.startsWith('secret_mcp_') || !await currentIsolationTarget(db, row)
    || !await retainedSourceMatches(db, row, binding.ticketWorkId)) return deny()
  const [available] = await db.$queryRaw<{ present: number }[]>
    `SELECT 1 AS present FROM mcp_oauth_secret WHERE ref=${row.secretRef} FOR KEY SHARE`
  if (!available) return deny()
  const continuation = ['session_send', 'session_status', 'session_question_answer', 'session_question_status']
  if (continuation.includes(String(args.tool))) {
    if (typeof input.sessionId !== 'string' || !await db.devTicketWriter.count({ where: {
      machineId: row.machineId, workId: binding.ticketWorkId, sessionId: input.sessionId, source: 'native',
      withdrawnAt: null, releasedAt: null, intent: { path: ['isolationRevision'], equals: row.revision },
    } })) return deny()
    return payload
  }
  if (args.tool !== 'session_start' || input.root !== row.root || input.agent !== 'codex' || creation?.reviewer
    || input.path !== undefined && input.path !== '.') return deny()
  const target = { ...ticketIsolationBinding(row), branch: 'nessie/' + work.taskId + '/' + binding.ticketWorkId }
  const sealed = (value: unknown) => object(value)
    && ['epk', 'iv', 'data', 'tag'].every(key => typeof value[key] === 'string' && value[key] !== '')
  if (!creation) {
    if (!object(input.ticketIsolation)) return deny()
    const { box, ...selected } = input.ticketIsolation
    if (!sealed(box) || !isDeepStrictEqual(selected, target)) return deny()
    return payload
  }
  try {
    const value = await creation.resolve?.(row.secretRef)
    const box: unknown = value && JSON.parse(value)
    if (!sealed(box)) return deny()
    return { ...payload, args: { ...args, arguments: { ...input, ticketIsolation: { ...target, box } } } }
  } catch { return deny() }
}
