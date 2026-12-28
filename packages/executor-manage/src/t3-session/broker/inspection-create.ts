import { setTimeout as delay } from 'node:timers/promises'
import { Prisma } from '@prisma/client'
import { encodeExecutorT3LaneOperation, isT3NativeLaunchOperation, T3_LANE_LIMITS,
  type ExecutorT3LaneOperation } from '@nessie/schemas/t3-session'
import { createT3NativeExecutionInspection, readT3NativeExecutionInspection }
  from '../authorization/native-execution-inspection.js'
import type { T3OperationInitiation } from '../authorization/operation-initiation.js'
import { lockExecutorConnection, requireDaemonExecutor } from '../../executor-daemon-proof.js'
import { lockT3BrokerAuthorities, type T3BrokerCredential, type T3BrokerAuthority } from './authority.js'
import type { T3BrokerDeps } from './exchange.js'
import { t3RelayDigest } from './crypto.js'
import { resolveT3InspectionRouting } from './inspection-routing.js'
import { requireT3 } from './validation.js'
import { requireUnrecordedT3Launch } from './launch-attempt.js'
import { activeT3Relay } from './retire.js'

/** The caller waits for nonexecuting proof before any command delivery exists.
 * The native writer allocates providerSessionId later during authorized original
 * preparation. Neither this challenge nor its graph receipt allocates one.
 */
export async function prepareT3BrokerExecution(deps: T3BrokerDeps, credential: T3BrokerCredential,
  request: ExecutorT3LaneOperation, signal: AbortSignal, initiation?: T3OperationInitiation
): Promise<{ authority: T3BrokerAuthority; digest: { digest: string; version: string } }> {
  requireT3(isT3NativeLaunchOperation(request), 'T3_OPERATION_UNBOUND')
  const paired = credential.kind === 'actor' && Boolean(credential.actor.actionContext.agentCredentialId)
  const producer = paired && credential.kind === 'actor' ? { ...credential, mintPairedOrigin: true } : credential
  const authority = await deps.authorization.inspect(request, producer, signal, initiation)
  if (paired) {
    requireT3(authority.initiation && 'pairedLaunchOrigin' in authority.initiation
      && authority.initiation.pairedLaunchOrigin, 'T3_LAUNCH_ORIGIN_REQUIRED')
  }
  const encoded = encodeExecutorT3LaneOperation(request)
  const inspectionId = await deps.prisma.$transaction(async tx => {
    await lockT3BrokerAuthorities(tx, [authority])
    await lockExecutorConnection(tx, request.executorId)
    const executor = await requireDaemonExecutor(tx, request.executorId)
    requireT3(executor.status === 'online' && executor.activeConnectionEpoch.toString() === request.connectionEpoch,
      'T3_DELIVERY_FENCED')
    await authority.consumeInspection(tx)
    const routing = await resolveT3InspectionRouting(tx, request)
    requireT3(routing.runtimeGeneration === request.runtimeGeneration, 'T3_DELIVERY_FENCED')
    requireT3(request.kind === 'request' && request.commandId, 'T3_COMMAND_ID_REQUIRED')
    await requireUnrecordedT3Launch(tx, { ...request, commandId: request.commandId })
    const issuers = await tx.executorT3ExecutionIssuer.findMany({
      where: { executorId: request.executorId, connectionEpoch: BigInt(request.connectionEpoch),
        approvedAt: { not: null }, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true }, take: 2 })
    requireT3(issuers.length === 1, 'T3_EXECUTION_ISSUER_UNAVAILABLE')
    const relays = await tx.executorT3Relay.count({ where: { executorId: request.executorId,
      ...activeT3Relay, expiresAt: { gt: new Date() } } })
    const pending = await tx.executorT3ExecutionInspection.count({ where: { executorId: request.executorId,
      revokedAt: null, expiresAt: { gt: new Date() } } })
    requireT3(relays + pending < T3_LANE_LIMITS.active, 'T3_LANE_CAPACITY')
    const digest = t3RelayDigest(deps.encryptionKeyRing, encoded)
    const created = await createT3NativeExecutionInspection(tx, authority.admission, {
      issuerId: issuers[0]!.id, relayHmac: digest.digest, fingerprintKeyVersion: digest.version,
      encryptionKeyRing: deps.encryptionKeyRing })
    return created.inspectionId
  })
  const candidate = await readT3NativeExecutionInspection(deps.prisma, request.executorId,
    inspectionId, deps.encryptionKeyRing)
  requireT3(t3RelayDigest(deps.encryptionKeyRing, encoded, candidate.fingerprintKeyVersion).digest
    === candidate.relayHmac, 'T3_LANE_CORRELATION')
  while (true) {
    signal.throwIfAborted()
    const current = await deps.authorization.restoreInspection(candidate, signal)
    const graph = await deps.prisma.$transaction(async tx => {
      await lockT3BrokerAuthorities(tx, [current])
      await lockExecutorConnection(tx, request.executorId)
      await current.consumeInspection(tx)
      return tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId } })
    })
    if (graph) {
      requireT3(!graph.revokedAt && graph.expiresAt > new Date(), 'T3_EXECUTION_GRAPH_EXPIRED')
      // Restore the ORIGINAL saved actor reference and origin, not a new actor
      // routing reference with a different expiry/fingerprint. Normal admission
      // independently consumes enrolled graph evidence for every original target.
      const reference = { version: 1, credential: candidate.reference, initiation: candidate.initiation }
      const promoted = await deps.authorization.restore(request, reference as unknown as Prisma.JsonValue, signal)
      return { authority: promoted, digest: { digest: candidate.relayHmac, version: candidate.fingerprintKeyVersion } }
    }
    requireT3(candidate.challenge.expiresAtMs > Date.now(), 'T3_EXECUTION_INSPECTION_EXPIRED')
    await delay(Math.min(T3_LANE_LIMITS.pollMs, candidate.challenge.expiresAtMs - Date.now()), undefined, { signal })
  }
}
