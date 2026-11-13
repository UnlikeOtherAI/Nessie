import { randomBytes } from 'node:crypto'
import { T3ExecutionLegacyShellAdmissionSchema, T3NativeExecutionLegacyShellInputSchema,
  type T3NativeExecutionLegacyShellInput } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext } from './native-execution-context.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
import { consumeT3LegacyShellTargets, matchesT3LegacyShellEvidence,
  verifyT3LegacyShellEvidence } from './native-legacy-shell-evidence.js'

const seal = Symbol('nessie.t3.native-legacy-shell')
export type T3NativeLegacyShellAdmission = Readonly<{ slotId: string; expiresAt: string; [seal]: true }>
const payloads = new WeakMap<T3NativeLegacyShellAdmission, string>()
const sealed = (payload: string): T3NativeLegacyShellAdmission => {
  const value = T3ExecutionLegacyShellAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  if (value.issuedAtMs > now || value.expiresAtMs <= now) return executionRefused()
  const admission = Object.freeze({ slotId: value.slotId, expiresAt: new Date(value.expiresAtMs).toISOString(),
    [seal]: true as const })
  payloads.set(admission, payload)
  return admission
}
export const captureT3NativeLegacyShellAdmission = (admission: T3NativeLegacyShellAdmission): string => {
  const payload = payloads.get(admission)
  if (!payload || Date.parse(admission.expiresAt) <= Date.now()) return executionRefused()
  return payload
}
/** Called only inside the existing authenticated daemon transaction, after its
 * complete upstream batch prelocks. Native observation alone is never a grant. */
export const consumeT3NativeLegacyShellAdmission = async (tx: T3CredentialDb, admission: T3OperationAdmission,
  raw: T3NativeExecutionLegacyShellInput): Promise<T3NativeLegacyShellAdmission> => {
  const input = T3NativeExecutionLegacyShellInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const verified = verifyT3LegacyShellEvidence(context, input.preparationReceipt)
  const targetExpiresAtMs = await consumeT3LegacyShellTargets(tx, context, verified)
  const evidence = { ...verified, expiresAtMs: Math.min(verified.expiresAtMs, targetExpiresAtMs) }
  const { observed, receipt, receiptDigest, expiresAtMs } = evidence
  const where = { graphId: context.row.id }
  let row = await tx.executorT3LegacyShellReconciliation.findUnique({ where })
  if (!row) {
    const issuedAtMs = Date.now()
    if (expiresAtMs <= issuedAtMs) return executionRefused()
    const value = T3ExecutionLegacyShellAdmissionSchema.parse({ ...observed, issuerKeyId: context.issuer.keyId,
      preparationReceiptDigest: receiptDigest, nonce: randomBytes(32).toString('hex'), issuedAtMs, expiresAtMs })
    await tx.executorT3LegacyShellReconciliation.createMany({ data: [{ id: observed.slotId, graphId: context.row.id,
      preparationReceipt: receipt, preparationReceiptDigest: receiptDigest, payload: JSON.stringify(value),
      observedAt: new Date(observed.issuedAtMs), expiresAt: new Date(expiresAtMs) }], skipDuplicates: true })
    row = await tx.executorT3LegacyShellReconciliation.findUnique({ where })
  }
  if (!row || row.id !== observed.slotId || row.graphId !== context.row.id
    || row.preparationReceiptDigest !== receiptDigest
    || executionDigest(row.preparationReceipt) !== executionDigest(receipt)
    || row.observedAt.getTime() !== observed.issuedAtMs) return executionRefused()
  const saved = T3ExecutionLegacyShellAdmissionSchema.parse(JSON.parse(row.payload))
  if (row.expiresAt.getTime() !== saved.expiresAtMs
    || !matchesT3LegacyShellEvidence(saved, evidence, context.issuer.keyId)) return executionRefused()
  return sealed(row.payload)
}
