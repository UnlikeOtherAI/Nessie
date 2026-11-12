import { randomBytes } from 'node:crypto'
import { T3ExecutionShutdownAdmissionSchema, T3NativeExecutionShutdownInputSchema,
  type T3NativeExecutionShutdownInput } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext } from './native-execution-context.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
import { consumeT3ShutdownTargets, matchesT3ShutdownEvidence,
  verifyT3ShutdownEvidence } from './native-shutdown-evidence.js'

const seal = Symbol('nessie.t3.native-shutdown')
export type T3NativeShutdownAdmission = Readonly<{ slotId: string; expiresAt: string; [seal]: true }>
const payloads = new WeakMap<T3NativeShutdownAdmission, string>()
const sealed = (payload: string): T3NativeShutdownAdmission => {
  const value = T3ExecutionShutdownAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  if (value.issuedAtMs > now || value.expiresAtMs <= now) return executionRefused()
  const admission = Object.freeze({ slotId: value.slotId, expiresAt: new Date(value.expiresAtMs).toISOString(),
    [seal]: true as const })
  payloads.set(admission, payload)
  return admission
}
export const captureT3NativeShutdownAdmission = (admission: T3NativeShutdownAdmission): string => {
  const payload = payloads.get(admission)
  if (!payload || Date.parse(admission.expiresAt) <= Date.now()) return executionRefused()
  return payload
}
/** Called only inside the existing authenticated daemon transaction, after its
 * complete upstream batch prelocks. Native observation alone is never a grant. */
export const consumeT3NativeShutdownAdmission = async (tx: T3CredentialDb, admission: T3OperationAdmission,
  raw: T3NativeExecutionShutdownInput): Promise<T3NativeShutdownAdmission> => {
  const input = T3NativeExecutionShutdownInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const verified = verifyT3ShutdownEvidence(context, input.preparationReceipt)
  const targetExpiresAtMs = await consumeT3ShutdownTargets(tx, context, verified)
  const evidence = { ...verified, expiresAtMs: Math.min(verified.expiresAtMs, targetExpiresAtMs) }
  const { observed, receipt, receiptDigest, expiresAtMs } = evidence
  const where = { graphId: context.row.id }
  let row = await tx.executorT3ShutdownPreparation.findUnique({ where })
  if (!row) {
    const issuedAtMs = Date.now()
    if (expiresAtMs <= issuedAtMs) return executionRefused()
    const value = T3ExecutionShutdownAdmissionSchema.parse({ ...observed, issuerKeyId: context.issuer.keyId,
      preparationReceiptDigest: receiptDigest, nonce: randomBytes(32).toString('hex'), issuedAtMs, expiresAtMs })
    await tx.executorT3ShutdownPreparation.createMany({ data: [{ id: observed.slotId, graphId: context.row.id,
      preparationReceipt: receipt, preparationReceiptDigest: receiptDigest, payload: JSON.stringify(value),
      selectionAt: new Date(observed.observation.selectionAtMs),
      observedAt: new Date(observed.issuedAtMs), expiresAt: new Date(expiresAtMs) }], skipDuplicates: true })
    row = await tx.executorT3ShutdownPreparation.findUnique({ where })
  }
  if (!row || row.id !== observed.slotId || row.graphId !== context.row.id
    || row.preparationReceiptDigest !== receiptDigest
    || executionDigest(row.preparationReceipt) !== executionDigest(receipt)
    || row.observedAt.getTime() !== observed.issuedAtMs
    || row.selectionAt.getTime() !== observed.observation.selectionAtMs) return executionRefused()
  const saved = T3ExecutionShutdownAdmissionSchema.parse(JSON.parse(row.payload))
  if (row.expiresAt.getTime() !== saved.expiresAtMs
    || !matchesT3ShutdownEvidence(saved, evidence, context.issuer.keyId)) return executionRefused()
  return sealed(row.payload)
}
