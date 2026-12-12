import { T3ExecutionSecretReadPreparationPayloadSchema, T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN,
  type T3ExecutionSecretReadAdmission } from '@nessie/schemas/t3-session'
import type { T3NativeExecutionContext } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused,
  verifyExecutionReceipt } from './native-execution-crypto.js'

/** Internal evidence validation, not an authority constructor. The caller must
 * first consume the actual sealed operation and its current graph/relay. Native
 * alone observes the held config, trusted tool and private slot recipient. */
export const verifyT3SecretReadEvidence = (context: T3NativeExecutionContext, raw: unknown) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_SECRET_READ_PREPARATION_DOMAIN, raw)
  const observed = T3ExecutionSecretReadPreparationPayloadSchema.parse(JSON.parse(receipt.payload))
  const now = Date.now()
  if (executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.evidence.custody) !== executionDigest(context.graph.custody)
    || observed.acceptedGraphNonce !== context.graph.nonce
    || observed.issuedAtMs < context.graph.issuedAtMs || observed.issuedAtMs > now
    || observed.expiresAtMs <= now) return executionRefused()
  const expiresAtMs = Math.min(observed.expiresAtMs, observed.issuedAtMs + 5000,
    context.expiresAt.getTime(), ...context.source.admissions.map(scope => Date.parse(scope.sourceGrant.expiresAt)))
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return executionRefused()
  return { receipt, observed, receiptDigest: executionBytesDigest(receipt.payload), expiresAtMs }
}

/** Compare every observed field, including tool, account, destination and held
 * resource evidence. Only backend nonce/times and issuer/receipt metadata differ. */
export const matchesT3SecretReadEvidence = (
  saved: T3ExecutionSecretReadAdmission, evidence: ReturnType<typeof verifyT3SecretReadEvidence>,
  issuerKeyId: string,
): boolean => {
  const { issuerKeyId: savedIssuer, preparationReceiptDigest, ...selected } = saved
  return savedIssuer === issuerKeyId && preparationReceiptDigest === evidence.receiptDigest
    && saved.issuedAtMs >= evidence.observed.issuedAtMs && saved.issuedAtMs <= Date.now()
    && saved.expiresAtMs <= evidence.expiresAtMs
    && executionDigest({ ...selected, nonce: evidence.observed.nonce,
      issuedAtMs: evidence.observed.issuedAtMs, expiresAtMs: evidence.observed.expiresAtMs })
      === executionDigest(evidence.observed)
}
