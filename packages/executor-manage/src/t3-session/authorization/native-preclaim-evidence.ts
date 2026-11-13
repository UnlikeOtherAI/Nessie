import { T3ExecutionPreclaimPreparationPayloadSchema, T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN,
  T3_EXECUTION_PRECLAIM_ID_DOMAIN, type T3ExecutionPreclaimAdmission } from '@nessie/schemas/t3-session'
import type { T3NativeExecutionContext } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused, verifyExecutionReceipt } from './native-execution-crypto.js'

export const verifyT3PreclaimEvidence = (context: T3NativeExecutionContext, raw: unknown) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_PRECLAIM_PREPARATION_DOMAIN, raw)
  const observed = T3ExecutionPreclaimPreparationPayloadSchema.parse(JSON.parse(receipt.payload)), now = Date.now()
  const { observation: row, original } = observed.bound
  const id = executionDigest({ domain: T3_EXECUTION_PRECLAIM_ID_DOMAIN, executorId: context.binding.executorId,
    sourceEvidenceDigest: context.binding.sourceEvidenceDigest, acceptedGraphNonce: context.graph.nonce,
    effectId: row.effectId, attemptCount: row.attemptCount }).slice('sha256:'.length)
  const input = context.request.input
  if (observed.claimId !== id || executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.evidence.custody) !== executionDigest(context.graph.custody)
    || observed.acceptedGraphNonce !== context.graph.nonce || observed.issuedAtMs < context.graph.issuedAtMs
    || observed.issuedAtMs > now || observed.expiresAtMs <= now
    || original.parentCommandType !== (input.reuseExistingThread === true ? 'thread.metadata.update' : 'thread.create')
    || !input.initialMessage || input.initialMessage.messageId !== undefined
      && original.messageId !== input.initialMessage.messageId) return executionRefused()
  const expiresAtMs = Math.min(observed.expiresAtMs, row.observedAtMs + 5000, context.expiresAt.getTime(),
    ...context.source.admissions.map(scope => Date.parse(scope.sourceGrant.expiresAt)))
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return executionRefused()
  return { observed, receipt, receiptDigest: executionBytesDigest(receipt.payload), expiresAtMs }
}
export const matchesT3PreclaimEvidence = (saved: T3ExecutionPreclaimAdmission,
  evidence: ReturnType<typeof verifyT3PreclaimEvidence>, issuerKeyId: string): boolean => {
  const { issuerKeyId: issuer, preparationReceiptDigest, ...value } = saved
  return issuer === issuerKeyId && preparationReceiptDigest === evidence.receiptDigest
    && saved.issuedAtMs >= evidence.observed.issuedAtMs && saved.issuedAtMs <= Date.now()
    && saved.expiresAtMs <= evidence.expiresAtMs
    && executionDigest({ ...value, nonce: evidence.observed.nonce, issuedAtMs: evidence.observed.issuedAtMs,
      expiresAtMs: evidence.observed.expiresAtMs }) === executionDigest(evidence.observed)
}
