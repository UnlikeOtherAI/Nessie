import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { T3ExecutionAdmissionSchema, T3ExecutionPreparationPayloadSchema, T3ExecutionReceiptSchema,
  T3ExecutionFrameAdmissionSchema, T3ExecutionFramePreparationPayloadSchema,
  T3_EXECUTION_FRAME_PREPARATION_DOMAIN, type T3ExecutionFrameAdmission } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext, lockT3NativeReservation } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused,
  verifyExecutionReceipt } from './native-execution-crypto.js'
import { requireT3NativeProcessPurpose } from './native-process-policy.js'

export const T3NativeExecutionFrameInputSchema = z.object({
  reservationId: z.string().regex(/^[a-f0-9]{64}$/u), frameReceipt: T3ExecutionReceiptSchema,
}).strict()
export type T3NativeExecutionFrameInput = z.infer<typeof T3NativeExecutionFrameInputSchema>
const frameSeal = Symbol('nessie.t3.native-execution-frame')
export type T3NativeExecutionFrameAdmission = Readonly<{
  frameId: string; reservationId: string; expiresAt: string; [frameSeal]: true
}>
const frames = new WeakMap<T3NativeExecutionFrameAdmission, string>()
const sealFrame = (payload: string): T3NativeExecutionFrameAdmission => {
  const decoded = T3ExecutionFrameAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  if (decoded.issuedAtMs > now || decoded.expiresAtMs <= now) return executionRefused()
  const opaque = Object.freeze({ frameId: decoded.frameId, reservationId: decoded.reservationId,
    expiresAt: new Date(decoded.expiresAtMs).toISOString(), [frameSeal]: true as const })
  frames.set(opaque, payload)
  return opaque
}
export const captureT3NativeExecutionFrameAdmission = (opaque: T3NativeExecutionFrameAdmission): string => {
  const payload = frames.get(opaque)
  if (!payload || Date.parse(opaque.expiresAt) <= Date.now()) return executionRefused()
  return payload
}

/** Bootstrap only: the enrolled service observes bytes from the protected
 * original-operation serializer and keeps them in memory. No caller binding,
 * frame metadata or digest substitutes for that independent signed observation.
 * Caller uses the same complete authority prelocks and signed daemon transaction
 * as native phase intake; the reservation lock serializes frames and association.
 */
export const consumeT3NativeExecutionFrameAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, raw: T3NativeExecutionFrameInput,
): Promise<T3NativeExecutionFrameAdmission> => {
  const input = T3NativeExecutionFrameInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const { row } = await lockT3NativeReservation(tx, context, input.reservationId)
  if (!row.launchPayload || !row.preparationReceipt || !row.providerSessionId
    || row.associationReceipt || row.nativeId) return executionRefused()
  const launch = T3ExecutionAdmissionSchema.parse(JSON.parse(row.launchPayload))
  const preparation = T3ExecutionPreparationPayloadSchema.parse(JSON.parse(
    T3ExecutionReceiptSchema.parse(row.preparationReceipt).payload))
  if (launch.phase !== 'launch' || launch.processPurpose !== 'provider' || preparation.processPurpose !== 'provider'
    || launch.launchDigest !== preparation.launchDigest || preparation.providerSessionId !== row.providerSessionId) {
    return executionRefused()
  }
  requireT3NativeProcessPurpose(context.request, preparation.processPurpose)
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_FRAME_PREPARATION_DOMAIN, input.frameReceipt)
  const observed = T3ExecutionFramePreparationPayloadSchema.parse(JSON.parse(receipt.payload)), now = Date.now()
  if (observed.reservationId !== row.id || observed.admissionDigest !== executionBytesDigest(row.launchPayload)
    || executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.custody) !== executionDigest(context.graph.custody)
    || observed.providerSessionId !== row.providerSessionId || observed.launchDigest !== launch.launchDigest
    || observed.frame.driver !== context.binding.driver || observed.processPurpose !== 'provider'
    || observed.issuedAtMs < launch.issuedAtMs || observed.issuedAtMs > now || observed.expiresAtMs <= now) {
    return executionRefused()
  }
  const receiptDigest = executionBytesDigest(receipt.payload)
  const existing = await tx.executorT3ExecutionFrame.findUnique({ where: { id: observed.frameId } })
  if (existing) {
    if (existing.reservationId !== row.id || existing.frameReceiptDigest !== receiptDigest
      || executionDigest(existing.frameReceipt) !== executionDigest(receipt)) return executionRefused()
    const saved = T3ExecutionFrameAdmissionSchema.parse(JSON.parse(existing.payload))
    if (existing.expiresAt.getTime() !== saved.expiresAtMs || saved.frameId !== observed.frameId
      || saved.reservationId !== row.id || saved.frameReceiptDigest !== receiptDigest
      || saved.issuerKeyId !== context.issuer.keyId || saved.releaseDigest !== context.graph.custody.releaseDigest
      || saved.providerSessionId !== observed.providerSessionId || saved.launchDigest !== observed.launchDigest
      || executionDigest(saved.binding) !== executionDigest(observed.binding)
      || executionDigest(saved.child) !== executionDigest(observed.child)
      || executionDigest(saved.frame) !== executionDigest(observed.frame)
      || saved.expiresAtMs > Math.min(observed.expiresAtMs, row.expiresAt.getTime(), context.expiresAt.getTime())) {
      return executionRefused()
    }
    return sealFrame(existing.payload)
  }
  // One reservation has one actual provider child, including before native-ID
  // association. A second service-observed generation requires another launch.
  const first = await tx.executorT3ExecutionFrame.findFirst({ where: { reservationId: row.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (first && executionDigest(T3ExecutionFrameAdmissionSchema.parse(JSON.parse(first.payload)).child)
    !== executionDigest(observed.child)) return executionRefused()
  const expiresAtMs = Math.min(now + 5000, observed.expiresAtMs, row.expiresAt.getTime(), context.expiresAt.getTime())
  if (expiresAtMs <= now) return executionRefused()
  const value: T3ExecutionFrameAdmission = T3ExecutionFrameAdmissionSchema.parse({
    version: 1, reservationId: row.id, frameId: observed.frameId,
    binding: context.binding, providerSessionId: row.providerSessionId, launchDigest: launch.launchDigest,
    processPurpose: preparation.processPurpose, child: observed.child, frame: observed.frame,
    issuerKeyId: context.issuer.keyId, releaseDigest: context.graph.custody.releaseDigest,
    frameReceiptDigest: receiptDigest, nonce: randomBytes(32).toString('hex'), issuedAtMs: now, expiresAtMs,
  })
  const payload = JSON.stringify(value)
  await tx.executorT3ExecutionFrame.create({ data: { id: observed.frameId, reservationId: row.id,
    frameReceipt: receipt, frameReceiptDigest: receiptDigest, payload, expiresAt: new Date(expiresAtMs) } })
  return sealFrame(payload)
}
