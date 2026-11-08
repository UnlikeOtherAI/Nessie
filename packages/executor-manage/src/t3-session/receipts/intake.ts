import { Prisma, type PrismaClient } from '@prisma/client'
import { requireT3ReceiptTransition, type T3ReceiptEvidence, type T3ReceiptState } from '@nessie/schemas/t3-session/server'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { decimal, object, requireT3, signed, signedFields, text, T3BrokerError } from '../broker/validation.js'

function sourceDecimal(value: unknown): string {
  const result = decimal(value)
  requireT3(BigInt(result) <= BigInt(Number.MAX_SAFE_INTEGER), 'T3_INVALID_SOURCE_SEQUENCE')
  return result
}

function parseEvidence(value: unknown): T3ReceiptEvidence {
  const row = object(value, ['state', 'sourceSequence', 'providerObservationRef', 'rejectionCode'])
  if (row.state === 'unknown') {
    requireT3(Object.keys(row).length === 1, 'T3_INVALID_EVIDENCE')
    return { state: row.state }
  }
  if (row.state === 'admitted' || row.state === 'provider_observed') {
    requireT3(!('rejectionCode' in row), 'T3_INVALID_EVIDENCE')
    const sourceSequence = BigInt(sourceDecimal(row.sourceSequence))
    if (row.state === 'admitted') {
      requireT3(!('providerObservationRef' in row), 'T3_INVALID_EVIDENCE')
      return { state: row.state, sourceSequence }
    }
    return { state: row.state, sourceSequence, providerObservationRef: text(row.providerObservationRef) }
  }
  requireT3(row.state === 'rejected' && !('sourceSequence' in row) && !('providerObservationRef' in row),
    'T3_INVALID_EVIDENCE')
  return { state: 'rejected', rejectionCode: text(row.rejectionCode, 128) }
}

export function parseT3ReceiptIntake(value: unknown) {
  const row = object(value, [...signedFields, 'operation', 'environmentId', 'commandId',
    'correlationId', 'runtimeGeneration', 'relayOrdinal', 'evidence'])
  requireT3(row.operation === 't3.receipt.reconcile', 'T3_INVALID_OPERATION')
  const evidence = parseEvidence(row.evidence)
  return { ...signed(row), operation: 't3.receipt.reconcile' as const,
    environmentId: text(row.environmentId), commandId: text(row.commandId),
    correlationId: text(row.correlationId), runtimeGeneration: text(row.runtimeGeneration),
    relayOrdinal: sourceDecimal(row.relayOrdinal),
    evidence: { ...evidence, ...('sourceSequence' in evidence
      ? { sourceSequence: evidence.sourceSequence.toString() } : {}) } }
}

/** Only a signed executor response to an already offered delivery can add evidence.
 * Neither this entry point nor its route creates a command, source mapping or grant.
 */
export async function recordT3ExecutorReceipt(prisma: PrismaClient, input: unknown, now = new Date()) {
  const { signature, ...payload } = parseT3ReceiptIntake(input)
  const evidence = parseEvidence(payload.evidence)
  return authorizeExecutorDaemonControlCall(prisma, { ...payload, signature, payload,
    type: 't3_receipt' }, async tx => {
    const identity = { executorId: payload.executorId, environmentId: payload.environmentId,
      commandId: payload.commandId }
    // Shared lock order: executor connection, receipt, delivery. A retry on another
    // API replica sees the committed evidence before deciding its transition.
    await tx.$queryRaw(Prisma.sql`SELECT command_id FROM executor_t3_command_receipts
      WHERE executor_id = ${identity.executorId}::uuid AND environment_id = ${identity.environmentId}
        AND command_id = ${identity.commandId} FOR UPDATE`)
    const receipt = await tx.executorT3CommandReceipt.findUnique({
      where: { executorId_environmentId_commandId: identity } })
    const delivery = await tx.executorT3Delivery.findUnique({ where: {
      executorId_environmentId_correlationId: { executorId: identity.executorId,
        environmentId: identity.environmentId, correlationId: payload.correlationId } } })
    requireT3(receipt && delivery && delivery.commandId === identity.commandId, 'T3_DELIVERY_NOT_OFFERED')
    requireT3(delivery.connectionEpoch === BigInt(payload.connectionEpoch)
      && delivery.runtimeGeneration === payload.runtimeGeneration
      && delivery.relayOrdinal === BigInt(payload.relayOrdinal), 'T3_DELIVERY_FENCED')
    requireT3(delivery.state === 'offered' || delivery.state === 'received' || delivery.state === 'unknown',
      'T3_DELIVERY_NOT_OFFERED')
    // Expired attempts need a fresh admitted reconciliation delivery. An HTTP
    // response cannot revive erased material or manufacture a provider receipt.
    requireT3(delivery.expiresAt > now, 'T3_DELIVERY_EXPIRED')
    if ('sourceSequence' in evidence) {
      requireT3(receipt.sourceSequence === null || receipt.sourceSequence === evidence.sourceSequence,
        'T3_RECEIPT_SEQUENCE_CONFLICT')
      requireT3(receipt.vaultPersistenceState === 'not_required' || receipt.vaultPersistenceState === 'saved',
        'T3_VAULT_PERSISTENCE_REQUIRED')
    }
    if (evidence.state === 'provider_observed') requireT3(receipt.providerObservationRef === null
      || receipt.providerObservationRef === evidence.providerObservationRef, 'T3_PROVIDER_EVIDENCE_CONFLICT')
    if (evidence.state === 'rejected') requireT3(receipt.sourceSequence === null
      && (receipt.rejectionCode === null || receipt.rejectionCode === evidence.rejectionCode), 'T3_REJECTION_CONFLICT')
    // A delayed weaker report cannot erase stronger committed evidence.
    const weaker = (evidence.state === 'unknown' && receipt.state !== 'prepared')
      || (evidence.state === 'admitted' && receipt.state === 'provider_observed')
    if (!weaker) {
      try {
        requireT3ReceiptTransition(receipt.state as T3ReceiptState, evidence)
      } catch {
        throw new T3BrokerError('T3_RECEIPT_TRANSITION_INVALID')
      }
      await tx.executorT3CommandReceipt.update({ where: { executorId_environmentId_commandId: identity },
        data: { ...evidence } })
    }
    await tx.executorT3Delivery.update({ where: { executorId_environmentId_correlationId: {
      executorId: identity.executorId, environmentId: identity.environmentId, correlationId: delivery.correlationId,
    } }, data: { state: evidence.state === 'unknown' && delivery.state !== 'received' ? 'unknown' : 'received',
      payloadCiphertext: null } })
    const result = await tx.executorT3CommandReceipt.findUniqueOrThrow({
      where: { executorId_environmentId_commandId: identity } })
    return { operation: payload.operation, commandId: result.commandId, state: result.state,
      sourceSequence: result.sourceSequence?.toString() ?? null,
      providerObservationRef: result.providerObservationRef, rejectionCode: result.rejectionCode }
  }, now)
}
