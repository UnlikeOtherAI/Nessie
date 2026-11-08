import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { encodeExecutorT3LaneOperation, decodeExecutorT3LaneOperation, isExecutorT3Stream, isRetainedT3LaneOperation,
  T3_LANE_LIMITS, type ExecutorT3LaneOperation } from '@nessie/schemas/t3-session'
import { isT3NativeLaunchOperation } from '@nessie/schemas/t3-session'
import { fingerprintT3Command, requireSameT3Command } from '@nessie/schemas/t3-session/server'
import { encryptExecutorCommandJson } from '../../executor-command-codec.js'
import { lockExecutorConnection, requireDaemonExecutor } from '../../executor-daemon-proof.js'
import { t3FingerprintKey, t3RelayDigest } from './crypto.js'
import { requireT3 } from './validation.js'
import { t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { lockT3BrokerAuthorities, type T3BrokerCredential } from './authority.js'
import type { T3OperationInitiation } from '../authorization/operation-initiation.js'
import { resolveT3BrokerRouting } from './routing.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { prepareT3BrokerExecution } from './inspection-create.js'

function principal(actor: AuthorizedActionContext) {
  const identity = actor.actionContext.uoaIdentity
  return JSON.stringify({ actor: actor.actor, tenant: actor.tenant,
    effectiveUserId: actor.actionContext.effectiveUserId, agentCredentialId: actor.actionContext.agentCredentialId,
    authorizerOrigin: actor.actionContext.authorizerOrigin, purpose: actor.actionContext.purpose,
    uoa: identity ? { subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId } : null })
}

/** Claim and offer preparation are one transaction; socket success is never an engine receipt. */
export async function enqueueT3Operation(deps: T3BrokerDeps, credential: T3BrokerCredential,
  readerId: string, operation: ExecutorT3LaneOperation, now = new Date(), initiation?: T3OperationInitiation,
  signal = AbortSignal.timeout(T3_LANE_LIMITS.leaseMs)) {
  const encoded = encodeExecutorT3LaneOperation(operation)
  const request = decodeExecutorT3LaneOperation(encoded)
  const execution = isT3NativeLaunchOperation(request)
  requireT3(isRetainedT3LaneOperation(request) || execution, 'T3_OPERATION_UNBOUND')
  requireT3(Buffer.byteLength(JSON.stringify(encoded)) <= T3_LANE_LIMITS.requestBytes, 'T3_LANE_CAPACITY')
  const promoted = execution ? await prepareT3BrokerExecution(deps, credential, request, signal, initiation) : null
  const authority = promoted?.authority ?? await deps.authorization.prepare(request, credential, signal, initiation)
  signal.throwIfAborted()
  if (promoted) now = new Date()
  const reference = captureActorAuthorityReference(authority.actor)
  return deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    await lockExecutorConnection(tx, request.executorId)
    const executor = await requireDaemonExecutor(tx, request.executorId)
    requireT3(executor.status === 'online' && executor.activeConnectionEpoch.toString() === request.connectionEpoch,
      'T3_DELIVERY_FENCED')
    requireT3(executor.lastSeenAt && executor.lastSeenAt.getTime() > now.getTime() - T3_LANE_LIMITS.leaseMs,
      'T3_LANE_OFFLINE')
    await authority.consume(tx)
    const routing = await resolveT3BrokerRouting(tx, request)
    requireT3(routing.runtimeGeneration === request.runtimeGeneration, 'T3_DELIVERY_FENCED')
    const existing = await tx.executorT3Relay.findUnique({ where: t3RelayKey(request) })
    if (existing) {
      requireT3(existing.readerId === readerId && existing.requestDigest === t3RelayDigest(deps.encryptionKeyRing,
        encoded, existing.fingerprintKeyVersion).digest
        && canonicalExecutorJson(existing.authorityReference) === canonicalExecutorJson(authority.reference),
      'T3_CORRELATION_CONFLICT')
      requireT3(existing.expiresAt > now && !['complete', 'cancelled', 'expired'].includes(existing.state), 'T3_LANE_CLOSED')
      return existing
    }
    const count = await tx.executorT3Relay.count({ where: { executorId: request.executorId,
      state: { in: ['queued', 'offered', 'responding'] } } })
    requireT3(count < T3_LANE_LIMITS.active, 'T3_LANE_CAPACITY')
    const expiresAt = new Date(Math.min(now.getTime() + T3_LANE_LIMITS.leaseMs, Date.parse(authority.deadline)))
    if (authority.purpose === 'command') requireT3(request.kind === 'request' && request.commandId,
      'T3_COMMAND_ID_REQUIRED')
    if (authority.purpose === 'command' && request.kind === 'request' && request.commandId) {
      const id = { executorId: request.executorId, environmentId: request.environmentId, commandId: request.commandId }
      const old = await tx.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: id } })
      const captured = old ? AuthorizedActionContextSchema.parse(old.actorReference) : reference
      requireT3(principal(captured) === principal(reference), 'T3_COMMAND_ID_CONFLICT')
      const key = t3FingerprintKey(deps.encryptionKeyRing, old?.fingerprintKeyVersion)
      const fingerprint = t3RelayDigest(deps.encryptionKeyRing, {
        domain: 'nessie.t3.initiated-command.v1', initiation: authority.initiation,
        command: fingerprintT3Command({ key: key.key, actor: captured, request }),
      }, key.version).digest
      if (old) requireSameT3Command(old.fingerprint, fingerprint)
      else await tx.executorT3CommandReceipt.create({ data: { ...id,
        actorReference: captured as Prisma.InputJsonObject, fingerprint, fingerprintKeyVersion: key.version } })
      await tx.executorT3Delivery.create({ data: { ...id, correlationId: request.correlationId,
        connectionEpoch: BigInt(request.connectionEpoch), runtimeGeneration: request.runtimeGeneration,
        relayOrdinal: BigInt(request.relayOrdinal), createdAt: now, expiresAt,
        payloadCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { request: encoded }) } })
    }
    const digest = promoted?.digest ?? t3RelayDigest(deps.encryptionKeyRing, encoded)
    requireT3(digest.digest === t3RelayDigest(deps.encryptionKeyRing, encoded, digest.version).digest, 'T3_LANE_CORRELATION')
    return tx.executorT3Relay.create({ data: { executorId: request.executorId, environmentId: request.environmentId,
      correlationId: request.correlationId, readerId, connectionEpoch: BigInt(request.connectionEpoch),
      runtimeGeneration: request.runtimeGeneration,
      commandId: authority.purpose === 'command' && request.kind === 'request' ? request.commandId : null,
      authorityReference: authority.reference as unknown as Prisma.InputJsonObject, stream: isExecutorT3Stream(request),
      requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { request: encoded }),
      requestDigest: digest.digest, fingerprintKeyVersion: digest.version, createdAt: now, expiresAt,
    } })
  })
}
