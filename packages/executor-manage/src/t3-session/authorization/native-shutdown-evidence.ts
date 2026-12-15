import { T3ExecutionShutdownPreparationPayloadSchema, T3_EXECUTION_SHUTDOWN_PREPARATION_DOMAIN,
  T3_EXECUTION_SHUTDOWN_SLOT_DOMAIN, type T3ExecutionShutdownAdmission } from '@nessie/schemas/t3-session'
import type { T3NativeExecutionContext } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused, verifyExecutionReceipt }
  from './native-execution-crypto.js'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3CapturedMaintenanceTargets } from './native-maintenance-targets.js'

export const verifyT3ShutdownEvidence = (context: T3NativeExecutionContext, raw: unknown) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_SHUTDOWN_PREPARATION_DOMAIN, raw)
  const observed = T3ExecutionShutdownPreparationPayloadSchema.parse(JSON.parse(receipt.payload)), now = Date.now()
  const slot = executionDigest({ domain: T3_EXECUTION_SHUTDOWN_SLOT_DOMAIN, executorId: context.binding.executorId,
    sourceEvidenceDigest: context.binding.sourceEvidenceDigest, acceptedGraphNonce: context.graph.nonce }).slice(7)
  if (observed.slotId !== slot || executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.evidence.custody) !== executionDigest(context.graph.custody)
    || observed.acceptedGraphNonce !== context.graph.nonce || observed.issuedAtMs < context.graph.issuedAtMs
    || observed.issuedAtMs > now || observed.expiresAtMs <= now) return executionRefused()
  const expiresAtMs = Math.min(observed.expiresAtMs, observed.observation.selectionAtMs + 5000,
    context.expiresAt.getTime(), ...context.source.admissions.map(scope => Date.parse(scope.sourceGrant.expiresAt)))
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return executionRefused()
  return { observed, receipt, receiptDigest: executionBytesDigest(receipt.payload), expiresAtMs }
}

export const consumeT3ShutdownTargets = (tx: T3CredentialDb, context: T3NativeExecutionContext,
  evidence: ReturnType<typeof verifyT3ShutdownEvidence>): Promise<number> =>
  consumeT3CapturedMaintenanceTargets(tx, context, evidence.observed.observation.targets)
export const matchesT3ShutdownEvidence = (saved: T3ExecutionShutdownAdmission,
  evidence: ReturnType<typeof verifyT3ShutdownEvidence>, issuerKeyId: string): boolean => {
  const { issuerKeyId: issuer, preparationReceiptDigest, ...value } = saved
  return issuer === issuerKeyId && preparationReceiptDigest === evidence.receiptDigest
    && saved.issuedAtMs >= evidence.observed.issuedAtMs && saved.issuedAtMs <= Date.now()
    && saved.expiresAtMs <= evidence.expiresAtMs
    && executionDigest({ ...value, nonce: evidence.observed.nonce, issuedAtMs: evidence.observed.issuedAtMs,
      expiresAtMs: evidence.observed.expiresAtMs }) === executionDigest(evidence.observed)
}
