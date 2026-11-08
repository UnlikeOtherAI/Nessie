import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { T3ExecutionReceiptSchema, T3ExecutionSecretReadAdmissionSchema } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext } from './native-execution-context.js'
import { executionDigest, executionRefused } from './native-execution-crypto.js'
import { matchesT3SecretReadEvidence, verifyT3SecretReadEvidence } from './native-secret-read-evidence.js'

export const T3NativeExecutionSecretReadInputSchema = z.object({
  preparationReceipt: T3ExecutionReceiptSchema,
}).strict()
export type T3NativeExecutionSecretReadInput = z.infer<typeof T3NativeExecutionSecretReadInputSchema>
const secretReadSeal = Symbol('nessie.t3.native-execution-secret-read')
export type T3NativeExecutionSecretReadAdmission = Readonly<{
  readId: string; expiresAt: string; [secretReadSeal]: true
}>
const reads = new WeakMap<T3NativeExecutionSecretReadAdmission, string>()
const sealRead = (payload: string): T3NativeExecutionSecretReadAdmission => {
  const decoded = T3ExecutionSecretReadAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  if (decoded.issuedAtMs > now || decoded.expiresAtMs <= now) return executionRefused()
  const opaque = Object.freeze({ readId: decoded.readId, expiresAt: new Date(decoded.expiresAtMs).toISOString(),
    [secretReadSeal]: true as const })
  reads.set(opaque, payload)
  return opaque
}
export const captureT3NativeExecutionSecretReadAdmission = (opaque: T3NativeExecutionSecretReadAdmission): string => {
  const payload = reads.get(opaque)
  if (!payload || Date.parse(opaque.expiresAt) <= Date.now()) return executionRefused()
  return payload
}

/** Caller prelocks the complete opaque operation batch before executor/source
 * locks, uses the existing signed daemon transaction, and reconsumes before
 * commit. No reservation, native association, raw tool selector or secret value
 * enters this boundary. The service must independently produce the enrolled
 * receipt; the public schema and a candidate plan cannot authorize a read. */
export const consumeT3NativeExecutionSecretReadAdmission = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, raw: T3NativeExecutionSecretReadInput,
): Promise<T3NativeExecutionSecretReadAdmission> => {
  const input = T3NativeExecutionSecretReadInputSchema.parse(raw)
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const evidence = verifyT3SecretReadEvidence(context, input.preparationReceipt)
  const { observed, receipt, receiptDigest, expiresAtMs } = evidence
  const where = { graphId_environmentIndex: { graphId: context.row.id, environmentIndex: observed.slot.index } }
  let row = await tx.executorT3ExecutionSecretRead.findUnique({ where })
  if (!row) {
    const issuedAtMs = Date.now()
    if (expiresAtMs <= issuedAtMs) return executionRefused()
    const value = T3ExecutionSecretReadAdmissionSchema.parse({ ...observed,
      issuerKeyId: context.issuer.keyId, preparationReceiptDigest: receiptDigest,
      nonce: randomBytes(32).toString('hex'), issuedAtMs, expiresAtMs,
    })
    // The graph/index constraint survives expiry and uncertainty. A concurrent
    // winner is reconciled below; never replace it or mint another logical read.
    // No graph SHARE -> UPDATE lock upgrade is needed.
    await tx.executorT3ExecutionSecretRead.createMany({ data: [{ id: observed.readId,
      graphId: context.row.id, environmentIndex: observed.slot.index,
      preparationReceipt: receipt, preparationReceiptDigest: receiptDigest,
      payload: JSON.stringify(value), observedAt: new Date(observed.issuedAtMs), expiresAt: new Date(expiresAtMs),
    }], skipDuplicates: true })
    row = await tx.executorT3ExecutionSecretRead.findUnique({ where })
  }
  if (!row || row.id !== observed.readId || row.graphId !== context.row.id
    || row.environmentIndex !== observed.slot.index || row.preparationReceiptDigest !== receiptDigest
    || executionDigest(row.preparationReceipt) !== executionDigest(receipt)
    || row.observedAt.getTime() !== observed.issuedAtMs) return executionRefused()
  const saved = T3ExecutionSecretReadAdmissionSchema.parse(JSON.parse(row.payload))
  if (row.expiresAt.getTime() !== saved.expiresAtMs
    || !matchesT3SecretReadEvidence(saved, evidence, context.issuer.keyId)) return executionRefused()
  return sealRead(row.payload)
}
