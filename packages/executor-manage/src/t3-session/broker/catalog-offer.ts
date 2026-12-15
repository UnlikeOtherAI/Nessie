import type { ExecutorT3Relay, Prisma } from '@prisma/client'
import { T3_LANE_LIMITS, isRetainedT3LaneOperation, encodeExecutorT3LaneOperation,
  type ExecutorT3LaneOperation, type T3LaneExchangeResult } from '@nessie/schemas/t3-session'
import { consumeT3OperationCatalogLeases, consumeT3OperationCatalogLeaseReplay }
  from '../ownership/import-operation-leases.js'
import type { T3OperationAdmission } from '../authorization/operation-admission.js'
import { decryptExecutorCommandJson, encryptExecutorCommandJson } from '../../executor-command-codec.js'
import type { T3BrokerDeps } from './exchange.js'
import { object, requireT3 } from './validation.js'
import { t3RelayDigest } from './crypto.js'

/** Runs only after the signed daemon verifier and opaque admission batch locks.
 * The canonical issuer consumes the actual admission and persisted relay. Tokens
 * stay inside the existing encrypted spool; none enters user/tool result paths.
 */
export async function prepareT3CatalogOffer(tx: Prisma.TransactionClient,
  deps: Pick<T3BrokerDeps, 'encryptionKeyRing'>, row: ExecutorT3Relay,
  admission: T3OperationAdmission, request: ExecutorT3LaneOperation): Promise<T3LaneExchangeResult['offers'][number]> {
  requireT3(isRetainedT3LaneOperation(request) && admission.purpose === 'read', 'T3_OPERATION_UNBOUND')
  requireT3(row.requestCiphertext, 'T3_LANE_CLOSED')
  const spool = object(decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext),
    ['request', 'catalogLeases', 'finiteTransfer'])
  for (const encoded of [spool.request, encodeExecutorT3LaneOperation(request),
    encodeExecutorT3LaneOperation(admission.request)]) {
    requireT3(t3RelayDigest(deps.encryptionKeyRing, encoded, row.fingerprintKeyVersion).digest === row.requestDigest,
      'T3_LANE_CORRELATION')
  }
  const saved = Object.hasOwn(spool, 'catalogLeases')
  // An offered attempt with no descriptors must not silently acquire new ones.
  requireT3(saved || row.state === 'queued', 'T3_LANE_AUTHORITY_EXPIRED')
  const catalogLeases = saved
    ? await consumeT3OperationCatalogLeaseReplay(tx, admission, spool.catalogLeases)
    : await consumeT3OperationCatalogLeases(tx, admission)
  requireT3(catalogLeases.length > 0 && catalogLeases.length <= T3_LANE_LIMITS.active
    && Buffer.byteLength(JSON.stringify(catalogLeases)) <= T3_LANE_LIMITS.controlBytes, 'T3_LANE_CAPACITY')
  const expiry = Math.min(row.expiresAt.getTime(), Date.parse(admission.deadline),
    ...catalogLeases.map(lease => Date.parse(lease.expiresAt)))
  requireT3(Number.isFinite(expiry) && expiry > Date.now(), 'T3_LANE_AUTHORITY_EXPIRED')
  const expiresAt = new Date(expiry)
  await tx.executorT3Relay.update({ where: { executorId_environmentId_correlationId: {
    executorId: row.executorId, environmentId: row.environmentId, correlationId: row.correlationId,
  } }, data: { expiresAt, state: 'offered',
    ...(!saved ? { requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing,
      { request: spool.request, catalogLeases }) } : {}) } })
  return { request: spool.request as T3LaneExchangeResult['offers'][number]['request'],
    requestDigest: row.requestDigest, catalogLeases, expiresAt: expiresAt.toISOString(),
    ...(admission.provenance ? { provenance: admission.provenance } : {}) }
}
