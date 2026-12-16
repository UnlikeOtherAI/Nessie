import { isDeepStrictEqual } from 'node:util'
import type { DevTicketIsolation, Prisma } from '@prisma/client'
import { ExecutorCodingSessionsFactsSchema, readRepositorySource, repositoryVerified } from '@nessie/schemas'
import { projectOwningTeamId } from '@nessie/db'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'

type Db = Prisma.TransactionClient
type Binding = { ticketWorkId: string | null; executorId: string; operationKey: string
  capabilityRevision: { descriptor: unknown } }
type Data = Record<string, unknown>
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
const deny = (): never => { throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
  'Ticket coding access is no longer available.') }

// This ordered tuple is authenticated by the Computer's existing sealed answer codec.
export function ticketIsolationBinding(row: Omit<DevTicketIsolation, 'secretRef'>) {
  const { revision, projectId, machineId, environmentId, root, configDigest, host, repository,
    repositoryId, kind, login } = row
  return { revision, projectId, machineId, environmentId, root, configDigest, host, repository,
    repositoryId, kind, login }
}

export async function currentIsolationTarget(db: Db, row: Omit<DevTicketIsolation, 'secretRef'>) {
  const { organizationId, teamId, projectId, machineId, environmentId, host, repository, repositoryId } = row
  if (await projectOwningTeamId(db, projectId) !== teamId || !await db.devEnvironment.count({
    where: { id: environmentId, machineId, teamId, organizationId, instanceId: { not: null } },
  })) return false
  const triggers = await db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId,
    agent: { organizationId, deletedAt: null }, enabled: true, status: 'active',
    targetChannel: { organizationId, projectId } }, select: { config: true } })
  return triggers.some(({ config }) => {
    const source = readRepositorySource(config)
    return source && repositoryVerified(source) && source.projectId === projectId && source.teamId === teamId
      && source.repository === repository && source.host === host && source.repositoryId === repositoryId
      && (row.kind === 'ssh' || source.provider === row.kind)
  })
}

export async function allowsExternalTicketLaunch(db: Db, projectId: string, environmentId?: string) {
  return !await db.devTicketIsolation.count({ where: { OR: [{ projectId },
    ...(environmentId ? [{ environmentId }] : [])] } })
}

// Only creation supplies a resolver. The API rechecks the exact sealed selection
// at delivery under the ordinary command transaction, without resolving another secret.
export async function isolatedTicketPayload(db: Db, binding: Binding, payload: Data,
  creation?: { resolve?: (ref: string) => Promise<string | null>; reviewer: boolean }) {
  const args = payload.args
  if (!object(args) || binding.operationKey !== 'mcp.call'
    || args.server !== reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)) return payload
  const input = object(args.arguments) ? args.arguments : {}
  if (creation && Object.hasOwn(input, 'ticketIsolation')) return deny()
  if (!binding.ticketWorkId) return payload
  const work = await db.agentTicketWork.findUnique({ where: { id: binding.ticketWorkId },
    select: { projectId: true, organizationId: true, taskId: true } })
  if (!work) return deny()
  await db.$queryRaw`SELECT id FROM projects WHERE id = ${work.projectId}::uuid FOR SHARE`
  const row = await db.devTicketIsolation.findUnique({ where: { projectId: work.projectId } })
  if (!row) {
    if (input.ticketIsolation !== undefined) return deny()
    if (args.tool === 'session_start' && typeof input.root === 'string' && await db.devTicketIsolation.count({
      where: { machineId: binding.executorId, root: input.root },
    })) return deny()
    return payload
  }
  const passive = ['session_close', 'session_interrupt', 'session_status', 'session_list']
  if (passive.includes(String(args.tool))) return payload
  const descriptor = binding.capabilityRevision.descriptor
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(object(descriptor) ? descriptor.codingSessions : undefined)
  if (row.machineId !== binding.executorId || row.organizationId !== work.organizationId
    || !facts.success || facts.data.configDigest !== row.configDigest || !facts.data.rootNames.includes(row.root)
    || !row.secretRef?.startsWith('secret_mcp_') || !await currentIsolationTarget(db, row)) return deny()
  if (['session_send', 'session_question_answer', 'session_question_status'].includes(String(args.tool))) {
    if (typeof input.sessionId !== 'string' || !await db.devTicketWriter.count({ where: {
      machineId: row.machineId, workId: binding.ticketWorkId, sessionId: input.sessionId, source: 'native',
      withdrawnAt: null, releasedAt: null, intent: { path: ['isolationRevision'], equals: row.revision },
    } })) return deny()
    return payload
  }
  if (args.tool !== 'session_start' || input.root !== row.root || input.agent !== 'codex' || creation?.reviewer
    || input.path !== undefined && input.path !== '.') return deny()
  const target = { ...ticketIsolationBinding(row), branch: 'nessie/' + work.taskId + '/' + binding.ticketWorkId }
  if (!creation) {
    if (!object(input.ticketIsolation)) return deny()
    const { box, ...selected } = input.ticketIsolation
    if (!object(box) || !isDeepStrictEqual(selected, target)
      || !await db.mcpOAuthSecret.count({ where: { ref: row.secretRef } })) return deny()
    return payload
  }
  try {
    const value = await creation.resolve?.(row.secretRef)
    const box: unknown = value && JSON.parse(value)
    if (!object(box) || !['epk', 'iv', 'data', 'tag'].every(key => typeof box[key] === 'string')) return deny()
    return { ...payload, args: { ...args, arguments: { ...input, ticketIsolation: { ...target, box } } } }
  } catch { return deny() }
}
