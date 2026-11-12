import type { ExecutorT3CommandReceipt } from '@prisma/client'
import type { T3LaunchReceiptEvidence, T3LaunchReconciliation, T3LaunchRequest } from './launch-reconciliation-types.js'
import { requireT3 } from './validation.js'

/** Select only fields accepted by the canonical signed receipt intake. Never
 * return captured authority, vault bindings, ciphertext or a made-up result.
 */
export function t3LaunchReceiptEvidence(receipt: Pick<ExecutorT3CommandReceipt,
  'state' | 'sourceSequence' | 'providerObservationRef' | 'rejectionCode'>): T3LaunchReceiptEvidence {
  const { state, sourceSequence, providerObservationRef, rejectionCode } = receipt
  if (state === 'prepared' || state === 'unknown') return { state }
  if (state === 'rejected') {
    requireT3(sourceSequence === null && providerObservationRef === null
      && rejectionCode && rejectionCode.length <= 128, 'T3_RECEIPT_EVIDENCE_INVALID')
    return { state, rejectionCode }
  }
  requireT3(sourceSequence !== null && sourceSequence >= 0n
    && sourceSequence <= BigInt(Number.MAX_SAFE_INTEGER) && rejectionCode === null, 'T3_RECEIPT_EVIDENCE_INVALID')
  if (state === 'admitted') {
    requireT3(providerObservationRef === null, 'T3_RECEIPT_EVIDENCE_INVALID')
    return { state, sourceSequence: sourceSequence.toString() }
  }
  requireT3(state === 'provider_observed' && providerObservationRef && providerObservationRef.length <= 512,
    'T3_RECEIPT_EVIDENCE_INVALID')
  return { state, sourceSequence: sourceSequence.toString(), providerObservationRef }
}

export function unknownT3Launch(request: Pick<T3LaunchRequest, 'commandId' | 'correlationId' | 'input'>,
  reason: Extract<T3LaunchReconciliation, { outcome: 'unknown' }>['reason'],
  evidence: T3LaunchReceiptEvidence | null = null): T3LaunchReconciliation {
  requireT3(request.commandId, 'T3_COMMAND_ID_REQUIRED')
  return { outcome: 'unknown', commandId: request.commandId, correlationId: request.correlationId,
    reason, evidence, retry: 'reconcile_same_command', statusRead: request.input.threadId
      ? { method: 'orchestration.getThreadProjection', input: { threadId: request.input.threadId } } : null }
}
