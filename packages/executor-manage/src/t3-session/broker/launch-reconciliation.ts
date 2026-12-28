import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { decodeExecutorT3Request, encodeExecutorT3Request, decodeExecutorT3LaneReply, T3_LANE_LIMITS }
  from '@nessie/schemas/t3-session'
import { consumeT3LaunchReceiptAuthority } from '../authorization/launch-receipt-authority.js'
import { T3EnvironmentError } from '../authorization/errors.js'
import { decryptExecutorCommandJson } from '../../executor-command-codec.js'
import { lockExecutorConnection, requireDaemonExecutor } from '../../executor-daemon-proof.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { t3RelayKey, type T3BrokerDeps } from './exchange.js'
import { lockT3BrokerAuthorities } from './authority.js'
import { t3RelayDigest } from './crypto.js'
import { t3InitiatedCommandIdentity } from './command-identity.js'
import { requireT3LaneCorrelation } from './lane-codec.js'
import { resolveT3OperationRouting } from './routing.js'
import { requireT3, T3BrokerError } from './validation.js'
import { t3LaunchReceiptEvidence, unknownT3Launch } from './launch-receipt-evidence.js'
import type { T3LaunchRequest, T3LaunchReconciliation } from './launch-reconciliation-types.js'

/** Read-only reconciliation. The caller supplies the original request, not a
 * new runtime route. No reader acknowledgement, renewal, cancellation or enqueue.
 */
export async function reconcileT3LaunchOperation(deps: T3BrokerDeps, input: {
  actor: AuthorizedActionContext; readerId: string; request: T3LaunchRequest
}, signal: AbortSignal): Promise<T3LaunchReconciliation> {
  const request = decodeExecutorT3Request(encodeExecutorT3Request(input.request))
  requireT3(request.method === 'orchestration.launchThread' && request.commandId, 'T3_OPERATION_UNBOUND')
  const current = await deps.authorization.inspect(request, { kind: 'actor', actor: input.actor }, signal)
  const initial = await deps.prisma.executorT3Relay.findUnique({ where: t3RelayKey(request) })
  let projection: Awaited<ReturnType<T3BrokerDeps['authorization']['restore']>> | null = null
  if (initial && ['responding', 'complete'].includes(initial.state) && initial.final
    && initial.responseCiphertext && initial.expiresAt > new Date()) {
    // Saved authority is considered only for projection, never as the new caller.
    try { projection = await deps.authorization.restore(request, initial.authorityReference, signal) } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
    }
  }
  signal.throwIfAborted()
  const result = await deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, projection ? [current, projection] : [current])
    await lockExecutorConnection(tx, request.executorId)
    await current.consumeInspection(tx)
    const row = await tx.executorT3Relay.findUnique({ where: t3RelayKey(request) })
    if (!row) return unknownT3Launch(request, 'transport_unavailable')
    requireT3(row.readerId === input.readerId && row.commandId === request.commandId && !row.stream
      && row.connectionEpoch.toString() === request.connectionEpoch
      && row.runtimeGeneration === request.runtimeGeneration
      && row.requestDigest === t3RelayDigest(deps.encryptionKeyRing,
        encodeExecutorT3Request(request), row.fingerprintKeyVersion).digest, 'T3_CORRELATION_CONFLICT')
    const inspection = await tx.executorT3ExecutionInspection.findUnique({ where: t3RelayKey(request) })
    requireT3(inspection && inspection.requestSha256 === `sha256:${current.admission.requestDigest}`
      && inspection.relayHmac === row.requestDigest && inspection.fingerprintKeyVersion === row.fingerprintKeyVersion
      && canonicalExecutorJson(inspection.authorityReference) === canonicalExecutorJson(row.authorityReference),
    'T3_CORRELATION_CONFLICT')
    // Unlike inspection retry authority, this distinct metadata consumer permits
    // saved actor expiry. It still requires fresh current source/tool/UOA authority.
    await consumeT3LaunchReceiptAuthority(tx, current.admission, row.authorityReference)
    await tx.$queryRaw(Prisma.sql`SELECT command_id FROM executor_t3_command_receipts
      WHERE executor_id = ${request.executorId}::uuid AND environment_id = ${request.environmentId}
        AND command_id = ${request.commandId} FOR SHARE`)
    const receipt = await tx.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: {
      executorId: request.executorId, environmentId: request.environmentId, commandId: request.commandId } } })
    const delivery = await tx.executorT3Delivery.findUnique({ where: t3RelayKey(request) })
    requireT3(receipt && delivery && delivery.commandId === request.commandId
      && delivery.connectionEpoch === row.connectionEpoch && delivery.runtimeGeneration === row.runtimeGeneration
      && delivery.relayOrdinal === BigInt(request.relayOrdinal), 'T3_DELIVERY_FENCED')
    t3InitiatedCommandIdentity(deps.encryptionKeyRing, current.actor, request, current.initiation, receipt)
    const evidence = t3LaunchReceiptEvidence(receipt)
    const unknown = async () => {
      await consumeT3LaunchReceiptAuthority(tx, current.admission, row.authorityReference)
      signal.throwIfAborted()
      return unknownT3Launch(request, row.state === 'queued' || row.state === 'offered'
        ? 'pending' : 'reply_unavailable', evidence)
    }
    if (!projection || !initial || !['responding', 'complete'].includes(row.state)
      || !row.final || !row.responseCiphertext
      || row.expiresAt <= new Date()) return unknown()
    requireT3(canonicalExecutorJson(row.authorityReference) === canonicalExecutorJson(initial.authorityReference),
      'T3_CORRELATION_CONFLICT')
    // A retained response may still cease to be projectable while we acquire the
    // locks. In that case only safe receipt evidence remains releasable.
    try {
      const executor = await requireDaemonExecutor(tx, request.executorId)
      const routing = await resolveT3OperationRouting(tx, request)
      requireT3(executor.status === 'online' && executor.activeConnectionEpoch === row.connectionEpoch
        && executor.lastSeenAt && executor.lastSeenAt.getTime() > Date.now() - T3_LANE_LIMITS.leaseMs
        && routing.runtimeGeneration === row.runtimeGeneration, 'T3_DELIVERY_FENCED')
      const stored = decryptExecutorCommandJson(deps.encryptionKeyRing, row.responseCiphertext)
      requireT3(stored.final === true && stored.fragment === undefined && stored.reply, 'T3_REPLY_KIND_MISMATCH')
      const reply = decodeExecutorT3LaneReply(stored.reply)
      requireT3LaneCorrelation(request, reply)
      const projected = await projection.project(reply, tx)
      requireT3((projected.kind === 'result' || projected.kind === 'error')
        && projected.method === 'orchestration.launchThread', 'T3_REPLY_KIND_MISMATCH')
      requireT3LaneCorrelation(request, projected)
      await projection.consume(tx)
      await consumeT3LaunchReceiptAuthority(tx, current.admission, row.authorityReference)
      signal.throwIfAborted()
      return { outcome: 'terminal' as const, commandId: request.commandId,
        correlationId: request.correlationId, reply: projected }
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof T3EnvironmentError) && !(error instanceof T3BrokerError)) throw error
      await consumeT3LaunchReceiptAuthority(tx, current.admission, row.authorityReference)
      return unknown()
    }
  })
  signal.throwIfAborted()
  return result
}
