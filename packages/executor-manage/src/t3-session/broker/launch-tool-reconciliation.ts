import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { executorT3ToolOperations, requestTargets, decodeExecutorT3Request, encodeExecutorT3Request,
  type ExecutorT3ToolRequest } from '@nessie/schemas/t3-session'
import { admitT3ActorInspectionTarget } from '../authorization/actor-operation-authority.js'
import { decryptExecutorCommandJson } from '../../executor-command-codec.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { createT3BrokerAuthorization, type T3BrokerAuthorityServices } from './authority.js'
import { readT3LaunchAttempt } from './launch-attempt.js'
import { reconcileT3LaunchOperation } from './launch-reconciliation.js'
import { unknownT3Launch } from './launch-receipt-evidence.js'
import { snapshotT3ToolInput } from './tool-codec.js'
import { t3RelayDigest } from './crypto.js'
import { requireT3 } from './validation.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import type { T3LaunchAttemptDisposition } from './launch-reconciliation-types.js'

export type T3LaunchReconciliationServices = T3BrokerAuthorityServices & { encryptionKeyRing: EncryptionKeyRingInput }

/** Invoke before selecting a current runtime. Historical routing comes only
 * from the authenticated encrypted original request. An unrecorded snapshot
 * does not authorize dispatch: inspection creation has its own atomic guard.
 */
export async function reconcileT3LaunchToolOperation(deps: T3LaunchReconciliationServices, input: {
  actor: AuthorizedActionContext; readerId: string; correlationId: string; request: ExecutorT3ToolRequest
}, signal: AbortSignal): Promise<T3LaunchAttemptDisposition> {
  signal.throwIfAborted()
  const operation = executorT3ToolOperations().find(row => row.method === 'orchestration.launchThread')
  requireT3(operation, 'T3_OPERATION_UNBOUND')
  const request = snapshotT3ToolInput(operation, input.request)
  requireT3(request.method === 'orchestration.launchThread' && request.commandId, 'T3_COMMAND_ID_REQUIRED')
  const target = { executorId: request.executorId, environmentId: request.environmentId,
    targets: requestTargets(request), purpose: 'command' as const, operation: { method: request.method } }
  await admitT3ActorInspectionTarget(deps, input.actor, target, signal)
  const identity = { executorId: request.executorId, environmentId: request.environmentId,
    commandId: request.commandId, correlationId: input.correlationId }
  const records = await deps.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, identity.executorId)
    const attempt = await readT3LaunchAttempt(tx, identity)
    const inspection = attempt.inspection
    const expiredBeforeAdmission = !attempt.relay && !attempt.delivery && !attempt.receipt
      && inspection && inspection.expiresAt.getTime() <= Date.now()
      && !await tx.executorT3ExecutionGraph.findUnique({ where: { inspectionId: inspection.id }, select: { id: true } })
    return { ...attempt, expiredBeforeAdmission }
  })
  signal.throwIfAborted()
  if (!records.recorded) {
    await admitT3ActorInspectionTarget(deps, input.actor, target, signal)
    return { disposition: 'unrecorded' }
  }
  // Missing bytes cannot justify reconstructing historical routing from current
  // runtime announcements. Even a surviving receipt must never become a new attempt.
  const ciphertext = records.relay?.requestCiphertext ?? records.inspection?.requestCiphertext
  if (!ciphertext) {
    await admitT3ActorInspectionTarget(deps, input.actor, target, signal)
    return { disposition: 'recorded', reconciliation: unknownT3Launch({ ...request,
      correlationId: input.correlationId }, 'transport_unavailable') }
  }
  const encoded = decryptExecutorCommandJson(deps.encryptionKeyRing, ciphertext).request
  const saved = decodeExecutorT3Request(encoded)
  requireT3(saved.method === 'orchestration.launchThread' && saved.commandId === request.commandId
    && saved.executorId === request.executorId && saved.environmentId === request.environmentId
    && saved.correlationId === input.correlationId, 'T3_CORRELATION_CONFLICT')
  requireT3(canonicalExecutorJson(encodeExecutorT3Request({ ...saved, ...request }))
    === canonicalExecutorJson(encodeExecutorT3Request(saved)), 'T3_COMMAND_ID_CONFLICT')
  const digest = records.relay?.requestCiphertext ? { value: records.relay.requestDigest,
    version: records.relay.fingerprintKeyVersion } : { value: records.inspection?.relayHmac,
    version: records.inspection?.fingerprintKeyVersion }
  requireT3(digest.value && digest.version && t3RelayDigest(deps.encryptionKeyRing,
    encoded, digest.version).digest === digest.value, 'T3_CORRELATION_CONFLICT')
  if (!records.relay) {
    await admitT3ActorInspectionTarget(deps, input.actor, target, signal)
    if (records.expiredBeforeAdmission) return { disposition: 'recorded', reconciliation: {
      outcome: 'not_dispatched', reason: 'inspection_expired', retry: 'start_new_command',
      commandId: request.commandId, correlationId: input.correlationId,
    } }
    const inspectionPending = records.inspection && records.inspection.expiresAt.getTime() > Date.now()
      && !records.inspection.revokedAt && !records.delivery && !records.receipt
    return { disposition: 'recorded', reconciliation: unknownT3Launch(saved,
      inspectionPending ? 'pending' : 'transport_unavailable') }
  }
  const reconciliation = await reconcileT3LaunchOperation({ prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing, authorization: createT3BrokerAuthorization(deps) },
  { actor: input.actor, readerId: input.readerId, request: saved }, signal)
  return { disposition: 'recorded', reconciliation }
}
