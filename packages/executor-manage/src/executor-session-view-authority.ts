import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, ExecutorCodingSessionAuthoritySchema,
  canonicalExecutorJson, executorCodingSessionResultScope,
  type AuthorizedActionContext, type ExecutorCodingSessionAuthority } from '@nessie/schemas'
import { captureSavedActorAuthority, prepareSavedActorAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import { ExecutorError } from './executor-errors.js'

type Client = PrismaClient | Prisma.TransactionClient

/** A selected admission is historical evidence; current requester admission remains independently required. */
export const sessionSurfaceAuthority = async (
  tx: Client, actor: AuthorizedActionContext, target: HostSessionId,
  operation: 'session_view' | 'session_user_action', commandId: string = randomUUID(),
): Promise<ExecutorCodingSessionAuthority | null> => {
  await tx.$queryRaw(Prisma.sql`SELECT e.id FROM executors e
    JOIN organizations o ON o.id = e.organization_id
    JOIN users u ON u.id = ${actor.actor.actorId}::uuid
    JOIN teams t ON t.id = ${actor.tenant.teamId}::uuid
    WHERE e.id = ${target.executorId}::uuid FOR SHARE OF e, o, u, t`)
  const { row, canInteract } = await requireHostSession(tx, actor, target)
  if (operation === 'session_user_action' && !canInteract) throw sessionNotFound()
  return managedSessionActionScope(tx, target, row.ownerKey, operation, commandId)
}

/** Callers establish authority for the exact action before reading the original session evidence. */
export const managedSessionActionScope = async (
  tx: Client, target: HostSessionId, ownerKey: string, operation: 'session_view' | 'session_user_action', commandId: string,
): Promise<ExecutorCodingSessionAuthority | null> => {
  const executor = await tx.executor.findUniqueOrThrow({ where: { id: target.executorId },
    include: { organization: true, privateSessionOwner: true } })
  if (executor.organization.externalOrgId === null) return null
  await tx.$queryRaw(Prisma.sql`SELECT session_id FROM executor_private_session_admissions
    WHERE executor_id = ${target.executorId}::uuid AND session_id = ${target.sessionId}::uuid FOR SHARE`)
  const admitted = await tx.executorPrivateSessionAdmission.findUnique({ where: { executorId_sessionId: target } })
  const owner = executor.privateSessionOwner
  if (!admitted || admitted.ownerKey !== ownerKey || !owner || owner.invalidatedAt
    || owner.ownerUserId !== executor.pairingOwnerUserId || owner.generationId !== admitted.generationId
    || owner.externalOrgId !== executor.organization.externalOrgId
    || (owner.teamId !== executor.pairingTeamId && owner.externalTeamId !== executor.pairingTeamId)) {
    throw sessionNotFound()
  }
  const issuedAt = Date.now()
  return ExecutorCodingSessionAuthoritySchema.parse({ version: 1,
    commandId, operation, purpose: operation === 'session_view' ? 'read' : 'control',
    executorId: target.executorId, originalOwnerGeneration: admitted.generationId, ownerKey: admitted.ownerKey,
    issuedAt: new Date(issuedAt).toISOString(), expiresAt: new Date(issuedAt + 30_000).toISOString(),
    connectionEpoch: String(executor.activeConnectionEpoch), authorizationRevision: executor.authorizationRevision,
    filter: {}, admissions: [{ kind: 'managed_start', executorId: target.executorId,
      originalOwnerGeneration: admitted.generationId, ownerKey: admitted.ownerKey, sessionId: target.sessionId,
      startCommandId: admitted.commandId, evidenceDigest: admitted.evidenceDigest }] })
}

export const captureSessionViewLease = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, target: HostSessionId, requestedUntil: Date,
) => {
  if (!actor.tenant.teamId || actor.actor.actorType !== 'user') throw sessionNotFound()
  const saved = await captureSavedActorAuthority(tx, { organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId, userId: actor.actor.actorId }, actor)
  if (saved.decision.status !== 'allowed' || !saved.origin) throw sessionNotFound()
  const scope = await sessionSurfaceAuthority(tx, actor, target, 'session_view')
  return tx.executorHostSession.update({ where: { executorId_sessionId: target }, data: {
    requestedUntil, viewOrigin: saved.origin, viewAuthority: scope ?? Prisma.DbNull,
  } })
}

export const prepareSessionViewLeases = async (
  db: PrismaClient, executorId: string, admission?: HumanAuthorityAdmission,
) => Promise.all((await db.executorHostSession.findMany({ where: {
  executorId, requestedUntil: { gt: new Date() }, viewOrigin: { not: Prisma.DbNull },
}, orderBy: { requestedUntil: 'desc' }, take: 8 })).map(async row => {
  const origin = AuthorizedActionContextSchema.safeParse(row.viewOrigin)
  const actor = origin.success ? origin.data : undefined
  const prepared = actor?.tenant.teamId && actor.actor.actorType === 'user'
    ? await prepareSavedActorAuthority(db, { organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId, userId: actor.actor.actorId, origin: row.viewOrigin }, admission,
        undefined, { fresh: true })
    : null
  return { row, prepared }
}))

export type PreparedSessionViewLease = Awaited<ReturnType<typeof prepareSessionViewLeases>>[number]

/** Replacing or expiring a viewer lease cannot validate an earlier frame or renew another requester's demand. */
export const consumeSessionViewLease = async (
  tx: Prisma.TransactionClient, entry: PreparedSessionViewLease,
): Promise<{ sessionId: string; ownerKey: string; codingSessionAuthority?: ExecutorCodingSessionAuthority } | null> => {
  const target = { executorId: entry.row.executorId, sessionId: entry.row.sessionId }
  await tx.$queryRaw(Prisma.sql`SELECT session_id FROM executor_host_sessions
    WHERE executor_id = ${target.executorId}::uuid AND session_id = ${target.sessionId}::uuid FOR SHARE`)
  const row = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: target } })
  if (!row || row.requestedUntil <= new Date() || row.requestedUntil.getTime() !== entry.row.requestedUntil.getTime()
    || !entry.prepared?.actorContext
      || canonicalExecutorJson(row.viewAuthority) !== canonicalExecutorJson(entry.row.viewAuthority)
    || (await entry.prepared.consume(tx, row.viewOrigin)).status !== 'allowed') return null
  const original = ExecutorCodingSessionAuthoritySchema.safeParse(row.viewAuthority)
  let scope: ExecutorCodingSessionAuthority | null
  try {
    scope = await sessionSurfaceAuthority(tx, entry.prepared.actorContext, target, 'session_view',
      original.success ? original.data.commandId : undefined)
  } catch (error) {
    if (error instanceof ExecutorError) return null
    throw error
  }
  if (scope) {
    if (!original.success || canonicalExecutorJson(executorCodingSessionResultScope(scope))
      !== canonicalExecutorJson(executorCodingSessionResultScope(original.data))) return null
    scope.expiresAt = new Date(Math.min(Date.parse(scope.expiresAt), row.requestedUntil.getTime())).toISOString()
  }
  return { sessionId: row.sessionId, ownerKey: row.ownerKey, ...(scope ? { codingSessionAuthority: scope } : {}) }
}
