import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type {
  ExecutorSessionDetailRequest, ExecutorSessionDetailResolution, ExecutorT3DetailConnectionResult,
  ExecutorSessionDetailProducer,
} from '@nessie/schemas/t3-session/detail'
import { RelayEnvironmentConnectResponse } from '@nessie/t3-session-source/contracts/relay'
import { EnvironmentId, ThreadId } from '@nessie/t3-session-source/contracts'
import * as Schema from 'effect/Schema'
import { requireT3EnvironmentHuman } from '../authorization/human.js'
import { admitT3EnvironmentScope, renewT3EnvironmentAdmission } from '../authorization/admission.js'
import { connectT3Environment } from '../authorization/credential-issuance.js'
import { T3EnvironmentError, t3EnvironmentNotFound } from '../authorization/errors.js'
import { sessionAccessWhere } from '../../executor-session-access.js'
import { executorInSelectedTeamWhere } from '../../executor-team-scope.js'

const checkSignal = (signal: AbortSignal) => {
  if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
}

/** UUID is the route; original source IDs are resolved only from current admitted server records. */
export const resolveExecutorSessionDetail = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, publicOrigin: string,
  request: ExecutorSessionDetailRequest, signal: AbortSignal,
): Promise<ExecutorSessionDetailResolution> => {
  checkSignal(signal)
  const human = await requireT3EnvironmentHuman(prisma, actor)
  const row = await prisma.executorHostSession.findFirst({ where: {
    executorId: request.executorId, sessionId: request.sessionId,
    executor: { organizationId: human.tenant.organizationId, removedAt: null,
      AND: [await executorInSelectedTeamWhere(prisma, human.tenant)], status: { not: 'revoked' } },
  }, select: { executorId: true, sessionId: true, agent: true,
    t3Source: { select: { environmentId: true, threadId: true, physicalRootKey: true, captureGeneration: true,
      environment: { select: { routeKey: true } } } } } })
  if (!row) return t3EnvironmentNotFound()
  if (!row.t3Source) {
    if (!await prisma.executorHostSession.findFirst({ where: { executorId: row.executorId, sessionId: row.sessionId,
      AND: [await sessionAccessWhere(prisma, human)] }, select: { sessionId: true } })) return t3EnvironmentNotFound()
    const source = row.agent
    if (source !== 'codex' && source !== 'claude' && source !== 'terminal') return t3EnvironmentNotFound()
    if (request.sourceHint && request.sourceHint !== source) return t3EnvironmentNotFound()
    await requireT3EnvironmentHuman(prisma, human)
    checkSignal(signal)
    return { state: 'native', identity: { executorId: row.executorId, sessionId: row.sessionId, source } }
  }
  if (request.sourceHint && request.sourceHint !== 't3') return t3EnvironmentNotFound()
  const source = row.t3Source
  const admission = await admitT3EnvironmentScope(prisma, human, publicOrigin, {
    routeKey: source.environment.routeKey, expectedEnvironmentId: source.environmentId,
    purpose: 'read', scope: { kind: 'thread', threadId: source.threadId },
  })
  // Re-read the UUID mapping after admission; a stale route must never mint for a replacement source.
  const current = await prisma.executorT3SessionSource.findUnique({ where: {
    executorId_sessionId: { executorId: row.executorId, sessionId: row.sessionId },
  } })
  if (!current || current.environmentId !== source.environmentId || current.threadId !== source.threadId
    || current.physicalRootKey !== source.physicalRootKey || current.captureGeneration !== source.captureGeneration) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
  }
  await renewT3EnvironmentAdmission(prisma, human, publicOrigin, admission)
  checkSignal(signal)
  const identity = { executorId: row.executorId, sessionId: row.sessionId, source: 't3' as const,
    environmentId: Schema.decodeUnknownSync(EnvironmentId)(source.environmentId),
    threadId: Schema.decodeUnknownSync(ThreadId)(source.threadId),
    physicalRootKey: source.physicalRootKey, captureGeneration: source.captureGeneration }
  if (!source.physicalRootKey || !source.captureGeneration) return { state: 'unavailable', identity,
    reason: 'source_unavailable' }
  if (admission.availability !== 'transport_unbound') return { state: 'unavailable', identity,
    reason: admission.availability }
  // Connectable means source-scoped bootstrap is available; the gateway still establishes its signed runtime lane.
  return { state: 'connectable', identity: { ...identity, physicalRootKey: source.physicalRootKey,
    captureGeneration: source.captureGeneration }, routeKey: admission.routeKey,
    credentialScope: { kind: 'thread_read', environmentId: identity.environmentId, threadId: identity.threadId },
    authorizationExpiresAt: admission.expiresAt }
}

export const connectExecutorT3SessionDetail = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, publicOrigin: string,
  request: ExecutorSessionDetailRequest, signal: AbortSignal,
): Promise<ExecutorT3DetailConnectionResult> => {
  const resolved = await resolveExecutorSessionDetail(prisma, actor, publicOrigin, request, signal)
  if (resolved.state === 'native') return t3EnvironmentNotFound()
  if (resolved.state === 'unavailable') return resolved
  const connected = await connectT3Environment(prisma, actor, publicOrigin, {
    routeKey: resolved.routeKey, expectedEnvironmentId: resolved.identity.environmentId,
    scope: { kind: 'thread', threadId: resolved.identity.threadId }, access: 'read',
    expectedDetail: { sessionId: resolved.identity.sessionId,
      physicalRootKey: resolved.identity.physicalRootKey, captureGeneration: resolved.identity.captureGeneration },
  })
  checkSignal(signal)
  const connection = Schema.decodeUnknownSync(Schema.toCodecJson(RelayEnvironmentConnectResponse))({
    environmentId: connected.environmentId, endpoint: connected.endpoint,
    credential: connected.credential, expiresAt: connected.expiresAt,
  })
  return { ...resolved, state: 'connected', authorizationExpiresAt: connected.expiresAt, connection }
}

/** Bind to the currently authenticated request actor, never a client-supplied actor or source selector. */
export const createExecutorSessionDetailProducer = (
  prisma: PrismaClient, actor: AuthorizedActionContext, publicOrigin: string,
): ExecutorSessionDetailProducer => ({
  resolveExecutorSessionDetail: (request, signal) =>
    resolveExecutorSessionDetail(prisma, actor, publicOrigin, request, signal),
  connectExecutorT3SessionDetail: (request, signal) =>
    connectExecutorT3SessionDetail(prisma, actor, publicOrigin, request, signal),
})
