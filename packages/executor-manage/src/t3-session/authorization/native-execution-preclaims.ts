import { randomBytes } from 'node:crypto'
import { T3ExecutionPreclaimAdmissionSchema, T3NativeExecutionPreclaimInputSchema,
  type T3NativeExecutionPreclaimInput } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext } from './native-execution-context.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
import { matchesT3PreclaimEvidence, verifyT3PreclaimEvidence } from './native-preclaim-evidence.js'
export { T3NativeExecutionPreclaimInputSchema, type T3NativeExecutionPreclaimInput } from '@nessie/schemas/t3-session'
const seal = Symbol('nessie.t3.native-execution-preclaim')
export type T3NativeExecutionPreclaimAdmission = Readonly<{ claimId: string; expiresAt: string; [seal]: true }>
const payloads = new WeakMap<T3NativeExecutionPreclaimAdmission, string>()
const sealed = (payload: string): T3NativeExecutionPreclaimAdmission => {
  const value = T3ExecutionPreclaimAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  if (value.issuedAtMs > now || value.expiresAtMs <= now) return executionRefused()
  const admission = Object.freeze({ claimId: value.claimId, expiresAt: new Date(value.expiresAtMs).toISOString(),
    [seal]: true as const })
  payloads.set(admission, payload)
  return admission
}
export const captureT3NativeExecutionPreclaimAdmission = (admission: T3NativeExecutionPreclaimAdmission): string => {
  const payload = payloads.get(admission)
  if (!payload || Date.parse(admission.expiresAt) <= Date.now()) return executionRefused()
  return payload
}
/** Full upstream operation batch is prelocked by the existing daemon route.
 * Claim permission concerns the exact conditional lease/attempt UPDATE only;
 * it authorizes no provider, frame, filesystem effect or imported-row recovery. */
export const consumeT3NativeExecutionPreclaimAdmission = async (tx: T3CredentialDb, admission: T3OperationAdmission,
  raw: T3NativeExecutionPreclaimInput): Promise<T3NativeExecutionPreclaimAdmission> => {
  const input = T3NativeExecutionPreclaimInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const evidence = verifyT3PreclaimEvidence(context, input.preparationReceipt)
  const { observed, receipt, receiptDigest, expiresAtMs } = evidence
  const effectId = observed.bound.observation.effectId, attemptCount = BigInt(observed.bound.observation.attemptCount)
  const where = { graphId_effectId_attemptCount: { graphId: context.row.id, effectId, attemptCount } }
  let row = await tx.executorT3ExecutionPreclaim.findUnique({ where })
  if (!row) {
    const issuedAtMs = Date.now()
    if (expiresAtMs <= issuedAtMs) return executionRefused()
    const value = T3ExecutionPreclaimAdmissionSchema.parse({ ...observed, issuerKeyId: context.issuer.keyId,
      preparationReceiptDigest: receiptDigest, nonce: randomBytes(32).toString('hex'), issuedAtMs, expiresAtMs })
    await tx.executorT3ExecutionPreclaim.createMany({ data: [{ id: observed.claimId, graphId: context.row.id,
      effectId, attemptCount, preparationReceipt: receipt, preparationReceiptDigest: receiptDigest,
      payload: JSON.stringify(value), observedAt: new Date(observed.issuedAtMs), expiresAt: new Date(expiresAtMs),
    }], skipDuplicates: true })
    row = await tx.executorT3ExecutionPreclaim.findUnique({ where })
  }
  if (!row || row.id !== observed.claimId || row.graphId !== context.row.id || row.effectId !== effectId
    || row.attemptCount !== attemptCount || row.preparationReceiptDigest !== receiptDigest
    || executionDigest(row.preparationReceipt) !== executionDigest(receipt)
    || row.observedAt.getTime() !== observed.issuedAtMs) return executionRefused()
  const saved = T3ExecutionPreclaimAdmissionSchema.parse(JSON.parse(row.payload))
  if (row.expiresAt.getTime() !== saved.expiresAtMs
    || !matchesT3PreclaimEvidence(saved, evidence, context.issuer.keyId)) return executionRefused()
  return sealed(row.payload)
}
