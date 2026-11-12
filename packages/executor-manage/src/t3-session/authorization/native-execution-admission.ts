import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { T3ExecutionAdmissionSchema, T3ExecutionReceiptSchema, T3ExecutionPreparationPayloadSchema,
  type T3ExecutionAdmission } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext, lockT3NativeReservation,
  type T3NativeExecutionContext } from './native-execution-context.js'
import { verifyT3NativePreparation } from './native-execution-receipts.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
export { consumeT3NativeExecutionReceipt } from './native-execution-receipts.js'

const id = z.string().regex(/^[a-f0-9]{64}$/u)
export const T3NativeExecutionPhaseInputSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('reserve'), graphId: id }).strict(),
  z.object({ phase: z.literal('launch'), reservationId: id, preparationReceipt: T3ExecutionReceiptSchema }).strict(),
  z.object({ phase: z.literal('associate'), reservationId: id,
    providerSessionId: z.string().min(1).max(512) }).strict(),
])
export type T3NativeExecutionPhaseInput = z.infer<typeof T3NativeExecutionPhaseInputSchema>
const phaseSeal = Symbol('nessie.t3.native-execution-phase')
export type T3NativeExecutionAdmission = Readonly<{ reservationId: string; phase: T3ExecutionAdmission['phase']
  expiresAt: string; [phaseSeal]: true }>
const phases = new WeakMap<T3NativeExecutionAdmission, string>()
const sealPhase = (payload: string): T3NativeExecutionAdmission => {
  const parsed = T3ExecutionAdmissionSchema.parse(JSON.parse(payload))
  if (parsed.issuedAtMs > Date.now() || parsed.expiresAtMs <= Date.now()) return executionRefused()
  const opaque = Object.freeze({ reservationId: parsed.reservationId, phase: parsed.phase,
    expiresAt: new Date(parsed.expiresAtMs).toISOString(), [phaseSeal]: true as const })
  phases.set(opaque, payload)
  return opaque
}

export const captureT3NativeExecutionAdmission = (admission: T3NativeExecutionAdmission): string => {
  const payload = phases.get(admission)
  if (!payload || Date.parse(admission.expiresAt) <= Date.now()) return executionRefused()
  return payload
}

const basePhase = (context: T3NativeExecutionContext, reservationId: string, parentExpiry: Date) => {
  const now = Date.now(), expiresAtMs = Math.min(now + 5000, parentExpiry.getTime(), context.expiresAt.getTime())
  if (expiresAtMs <= now) return executionRefused()
  return { version: 1 as const, binding: context.binding, reservationId, issuerKeyId: context.issuer.keyId,
    releaseDigest: context.graph.custody.releaseDigest, nonce: randomBytes(32).toString('hex'),
    issuedAtMs: now, expiresAtMs }
}

/** Actual normal admission, original relay and independently enrolled graph
 * evidence are consumed before signing. Selectors contain no launch authority.
 */
export const consumeT3NativeExecutionAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, raw: T3NativeExecutionPhaseInput,
): Promise<T3NativeExecutionAdmission> => {
  const input = T3NativeExecutionPhaseInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const key = { executorId: context.request.executorId, environmentId: context.request.environmentId,
    correlationId: context.request.correlationId }
  if (input.phase === 'reserve') {
    if (input.graphId !== context.row.id) return executionRefused()
    const existing = await tx.executorT3ExecutionReservation.findUnique({ where: {
      executorId_environmentId_correlationId: key,
    } })
    if (existing) {
      const current = await lockT3NativeReservation(tx, context, existing.id)
      return sealPhase(current.row.reservePayload)
    }
    const reservationId = randomBytes(32).toString('hex')
    const payload = JSON.stringify(T3ExecutionAdmissionSchema.parse({ phase: 'reserve',
      ...basePhase(context, reservationId, context.expiresAt) }))
    await tx.executorT3ExecutionReservation.create({ data: { id: reservationId, graphId: context.row.id,
      ...key, binding: context.binding, reservePayload: payload, expiresAt: context.expiresAt } })
    return sealPhase(payload)
  }
  const reservation = await lockT3NativeReservation(tx, context, input.reservationId), row = reservation.row
  if (input.phase === 'launch') {
    // Verification uses the enrolled key, full custody equality and the original
    // accepted reserve. The actual original provider-session allocation comes
    // from this protected adapter-open observation, never the selector.
    const preparation = verifyT3NativePreparation(context, reservation, input.preparationReceipt)
    if (row.preparationReceipt && executionDigest(row.preparationReceipt) !== executionDigest(preparation.receipt)) {
      return executionRefused()
    }
    if (row.launchPayload) {
      const previous = T3ExecutionAdmissionSchema.parse(JSON.parse(row.launchPayload))
      if (row.providerSessionId !== preparation.payload.providerSessionId || previous.phase !== 'launch'
        || previous.processPurpose !== preparation.payload.processPurpose
        || previous.launchDigest !== preparation.payload.launchDigest) return executionRefused()
      return sealPhase(row.launchPayload)
    }
    const payload = JSON.stringify(T3ExecutionAdmissionSchema.parse({ phase: 'launch',
      ...basePhase(context, row.id, row.expiresAt), launchDigest: preparation.payload.launchDigest,
      processPurpose: preparation.payload.processPurpose }))
    await tx.executorT3ExecutionReservation.update({ where: { id: row.id }, data: {
      preparationReceipt: preparation.receipt, providerSessionId: preparation.payload.providerSessionId,
      launchPayload: payload,
    } })
    return sealPhase(payload)
  }
  if (!row.preparationReceipt || !row.launchPayload || !row.providerSessionId) return executionRefused()
  const launch = T3ExecutionAdmissionSchema.parse(JSON.parse(row.launchPayload))
  const preparation = T3ExecutionPreparationPayloadSchema.parse(JSON.parse(
    T3ExecutionReceiptSchema.parse(row.preparationReceipt).payload))
  if (launch.phase !== 'launch' || launch.processPurpose !== 'provider' || preparation.processPurpose !== 'provider'
    || launch.launchDigest !== preparation.launchDigest
    || row.providerSessionId !== preparation.providerSessionId || input.providerSessionId !== row.providerSessionId) {
    return executionRefused()
  }
  if (row.associatePayload) return sealPhase(row.associatePayload)
  const payload = JSON.stringify(T3ExecutionAdmissionSchema.parse({ phase: 'associate',
    ...basePhase(context, row.id, row.expiresAt), launchDigest: launch.launchDigest,
    providerSessionId: row.providerSessionId, processPurpose: preparation.processPurpose }))
  await tx.executorT3ExecutionReservation.update({ where: { id: row.id }, data: { associatePayload: payload } })
  return sealPhase(payload)
}
