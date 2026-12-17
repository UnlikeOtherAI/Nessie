import { admittedLaunchScope, recordLaunchOffer } from '../authorization/ticket-isolation.js'
import type { ExecutorT3Relay, Prisma } from '@prisma/client'
import { T3ExecutionReceiptSchema, T3ExecutionGraphPayloadSchema, T3_EXECUTION_GRAPH_DOMAIN,
  encodeExecutorT3LaneOperation, isT3NativeLaunchOperation,
  type T3LaneExchangeResult } from '@nessie/schemas/t3-session'
import type { T3OperationAdmission } from '../authorization/operation-admission.js'
import { consumeT3OperationAdmission } from '../authorization/operation-admission.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from '../../executor-command-codec.js'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import type { T3BrokerDeps } from './exchange.js'
import { t3RelayDigest } from './crypto.js'
import { object, requireT3 } from './validation.js'

/** Graph metadata is selected from the immutable accepted receipt. Normal
 * original admission reconsumes its issuer/source/target fences in this tx.
 */
export async function prepareT3ExecutionOffer(tx: Prisma.TransactionClient,
  deps: Pick<T3BrokerDeps, 'encryptionKeyRing'>, row: ExecutorT3Relay, admission: T3OperationAdmission
): Promise<T3LaneExchangeResult['offers'][number]> {
  const request = admission.request
  requireT3(isT3NativeLaunchOperation(request) && request.kind === 'request'
    && admission.purpose === 'command' && admission.provenance && row.requestCiphertext, 'T3_OPERATION_UNBOUND')
  await consumeT3OperationAdmission(tx, admission)
  const inspection = await tx.executorT3ExecutionInspection.findUnique({ where: {
    executorId_environmentId_correlationId: { executorId: row.executorId,
      environmentId: row.environmentId, correlationId: row.correlationId } }, include: { graph: true } })
  const graph = inspection?.graph
  requireT3(inspection && graph && !inspection.revokedAt && !graph.revokedAt && graph.expiresAt > new Date()
    && inspection.relayHmac === row.requestDigest && inspection.fingerprintKeyVersion === row.fingerprintKeyVersion
    && graph.requestSha256 === `sha256:${admission.requestDigest}`, 'T3_EXECUTION_GRAPH_REQUIRED')
  const receipt = T3ExecutionReceiptSchema.parse(graph.receipt)
  const payload = T3ExecutionGraphPayloadSchema.parse(JSON.parse(receipt.payload))
  requireT3(receipt.domain === T3_EXECUTION_GRAPH_DOMAIN
    && payload.binding.relayHmac === row.requestDigest && payload.binding.commandId === row.commandId
    && payload.binding.runtimeGeneration === row.runtimeGeneration, 'T3_LANE_CORRELATION')
  const spool = object(decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext),
    ['request', 'executionGraph'])
  for (const encoded of [spool.request, encodeExecutorT3LaneOperation(request)]) {
    requireT3(t3RelayDigest(deps.encryptionKeyRing, encoded, row.fingerprintKeyVersion).digest
      === row.requestDigest, 'T3_LANE_CORRELATION')
  }
  const saved = Object.hasOwn(spool, 'executionGraph')
  requireT3(saved || row.state === 'queued', 'T3_EXECUTION_GRAPH_REQUIRED')
  if (saved) requireT3(canonicalExecutorJson(spool.executionGraph) === canonicalExecutorJson(receipt),
    'T3_INSPECTION_REPLAY_CONFLICT')
  const expiresAt = new Date(Math.min(row.expiresAt.getTime(), graph.expiresAt.getTime(),
    Date.parse(admission.deadline)))
  requireT3(expiresAt > new Date(), 'T3_EXECUTION_GRAPH_EXPIRED')
  await consumeT3OperationAdmission(tx, admission)
  requireT3(row.commandId, 'T3_OPERATION_UNBOUND')
  await recordLaunchOffer(tx, { executorId: row.executorId, environmentId: row.environmentId,
    commandId: row.commandId }, payload.binding.threadId, await admittedLaunchScope(tx, admission))
  await tx.executorT3Relay.update({ where: { executorId_environmentId_correlationId: {
    executorId: row.executorId, environmentId: row.environmentId, correlationId: row.correlationId } }, data: {
    state: 'offered', expiresAt, ...(!saved ? { requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing,
      { request: spool.request, executionGraph: receipt }) } : {}) } })
  return { request: encodeExecutorT3LaneOperation(request), requestDigest: row.requestDigest,
    executionGraph: receipt, provenance: admission.provenance, expiresAt: expiresAt.toISOString() }
}
