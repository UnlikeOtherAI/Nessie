import { T3ExecutionAdmissionSchema, T3ExecutionReservationPayloadSchema,
  T3ExecutionPreparationPayloadSchema, T3ExecutionAssociationPayloadSchema,
  T3ExecutionReceiptSchema, T3_EXECUTION_RESERVATION_DOMAIN, T3_EXECUTION_PREPARATION_DOMAIN,
  T3_EXECUTION_ASSOCIATION_DOMAIN, type T3ExecutionReceipt } from '@nessie/schemas/t3-session'
import type { T3OperationAdmission } from './operation-admission.js'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3NativeExecutionContext, lockT3NativeReservation,
  type T3NativeExecutionContext } from './native-execution-context.js'
import { executionDigest, executionBytesDigest, executionRefused,
  verifyExecutionReceipt } from './native-execution-crypto.js'
import { requireT3NativeProcessPurpose } from './native-process-policy.js'

type Reservation = Awaited<ReturnType<typeof lockT3NativeReservation>>

/** An expired acceptance window never authorizes another effect. A fresh
 * preparation receipt only observes the current held descriptor after original
 * authorized preparation; the backend separately issues a fresh launch phase.
 */
export const verifyT3NativePreparation = (
  context: T3NativeExecutionContext, reservation: Reservation, raw: unknown,
) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_PREPARATION_DOMAIN, raw)
  const payload = T3ExecutionPreparationPayloadSchema.parse(JSON.parse(receipt.payload))
  requireReceiptBinding(context, reservation, receipt, payload, reservation.row.reservePayload)
  requireT3NativeProcessPurpose(context.request, payload.processPurpose)
  if (!reservation.row.reservationReceipt) return executionRefused()
  return { receipt, payload }
}

const requireReceiptBinding = (
  context: T3NativeExecutionContext, reservation: Reservation, receipt: T3ExecutionReceipt,
  payload: { reservationId: string; admissionDigest: string; binding: unknown; custody: unknown
    nonce: string; issuedAtMs: number; expiresAtMs: number }, admissionPayload: string,
) => {
  const phase = T3ExecutionAdmissionSchema.parse(JSON.parse(admissionPayload)), now = Date.now()
  if (receipt.keyId !== context.issuer.keyId || payload.reservationId !== reservation.row.id
    || payload.admissionDigest !== executionBytesDigest(admissionPayload)
    || executionDigest(payload.binding) !== executionDigest(context.binding)
    || executionDigest(payload.custody) !== executionDigest(context.graph.custody)
    || payload.nonce !== phase.nonce || payload.issuedAtMs < phase.issuedAtMs || payload.issuedAtMs > now
    || payload.expiresAtMs <= now || payload.expiresAtMs <= payload.issuedAtMs
    || payload.expiresAtMs - payload.issuedAtMs > 5000 || context.expiresAt.getTime() <= now) return executionRefused()
}

/** Accepted service evidence is one-use with identical retries, never updated
 * output identity or deadline. Call within the signed daemon transaction.
 */
export const consumeT3NativeExecutionReceipt = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, raw: unknown,
) => {
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3ExecutionReceiptSchema.parse(raw).domain, raw)
  const decoded = JSON.parse(receipt.payload)
  // Parse a domain-specific payload before using its selector to access storage.
  const payload = receipt.domain === T3_EXECUTION_RESERVATION_DOMAIN
    ? T3ExecutionReservationPayloadSchema.parse(decoded) : receipt.domain === T3_EXECUTION_PREPARATION_DOMAIN
      ? T3ExecutionPreparationPayloadSchema.parse(decoded) : receipt.domain === T3_EXECUTION_ASSOCIATION_DOMAIN
        ? T3ExecutionAssociationPayloadSchema.parse(decoded) : executionRefused()
  const reservation = await lockT3NativeReservation(tx, context, payload.reservationId)
  const row = reservation.row
  const accepted = receipt.domain === T3_EXECUTION_RESERVATION_DOMAIN ? row.reservationReceipt
    : receipt.domain === T3_EXECUTION_PREPARATION_DOMAIN ? row.preparationReceipt : row.associationReceipt
  if (accepted) {
    if (executionDigest(accepted) !== executionDigest(receipt)) return executionRefused()
    return { reservationId: row.id, domain: receipt.domain, expiresAt: row.expiresAt.toISOString() }
  }
  if (receipt.domain === T3_EXECUTION_RESERVATION_DOMAIN) {
    requireReceiptBinding(context, reservation, receipt, payload, row.reservePayload)
    // Reserve must have been accepted inside its original finite window.
    if (payload.issuedAtMs >= reservation.reserve.expiresAtMs) return executionRefused()
    if (row.reservationReceipt && executionDigest(row.reservationReceipt) !== executionDigest(receipt)) {
      return executionRefused()
    }
    if (!row.reservationReceipt) await tx.executorT3ExecutionReservation.update({ where: { id: row.id },
      data: { reservationReceipt: receipt } })
  } else if (receipt.domain === T3_EXECUTION_PREPARATION_DOMAIN) {
    verifyT3NativePreparation(context, reservation, receipt)
    if (row.preparationReceipt && executionDigest(row.preparationReceipt) !== executionDigest(receipt)) {
      return executionRefused()
    }
    if (!row.preparationReceipt) await tx.executorT3ExecutionReservation.update({ where: { id: row.id },
      data: { preparationReceipt: receipt } })
  } else {
    const association = T3ExecutionAssociationPayloadSchema.parse(decoded)
    if (!row.associatePayload || !row.launchPayload || !row.providerSessionId) return executionRefused()
    const phase = T3ExecutionAdmissionSchema.parse(JSON.parse(row.associatePayload))
    if (phase.phase !== 'associate' || phase.processPurpose !== 'provider'
      || association.processPurpose !== 'provider' || phase.providerSessionId !== row.providerSessionId
      || association.providerSessionId !== row.providerSessionId || association.launchDigest !== phase.launchDigest
      || association.observation.observedAtMs > association.issuedAtMs
      || association.observation.observedAtMs
        < T3ExecutionAdmissionSchema.parse(JSON.parse(row.launchPayload)).issuedAtMs) return executionRefused()
    requireReceiptBinding(context, reservation, receipt, association, row.associatePayload)
    if (association.issuedAtMs >= phase.expiresAtMs) return executionRefused()
    if (row.associationReceipt && executionDigest(row.associationReceipt) !== executionDigest(receipt)) {
      return executionRefused()
    }
    if (!row.associationReceipt) await tx.executorT3ExecutionReservation.update({ where: { id: row.id },
      data: { associationReceipt: receipt, nativeId: association.nativeId } })
  }
  return { reservationId: row.id, domain: receipt.domain, expiresAt: row.expiresAt.toISOString() }
}
