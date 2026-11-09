import { T3ExecutionLegacyShellPreparationPayloadSchema, T3_EXECUTION_LEGACY_SHELL_PREPARATION_DOMAIN,
  T3_EXECUTION_LEGACY_SHELL_SLOT_DOMAIN, type T3ExecutionLegacyShellAdmission } from '@nessie/schemas/t3-session'
import type { T3NativeExecutionContext } from './native-execution-context.js'
import { executionBytesDigest, executionDigest, executionRefused, verifyExecutionReceipt }
  from './native-execution-crypto.js'
import type { T3CredentialDb } from './credential-store.js'
import { consumeT3CapturedMaintenanceTargets } from './native-maintenance-targets.js'

export const verifyT3LegacyShellEvidence = (context: T3NativeExecutionContext, raw: unknown) => {
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_LEGACY_SHELL_PREPARATION_DOMAIN, raw)
  const observed = T3ExecutionLegacyShellPreparationPayloadSchema.parse(JSON.parse(receipt.payload)), now = Date.now()
  const slot = executionDigest({ domain: T3_EXECUTION_LEGACY_SHELL_SLOT_DOMAIN, executorId: context.binding.executorId,
    sourceEvidenceDigest: context.binding.sourceEvidenceDigest, acceptedGraphNonce: context.graph.nonce }).slice(7)
  if (observed.slotId !== slot || executionDigest(observed.binding) !== executionDigest(context.binding)
    || executionDigest(observed.evidence.custody) !== executionDigest(context.graph.custody)
    || observed.acceptedGraphNonce !== context.graph.nonce || observed.issuedAtMs < context.graph.issuedAtMs
    || observed.issuedAtMs > now || observed.expiresAtMs <= now) return executionRefused()
  const expiresAtMs = Math.min(observed.expiresAtMs, observed.observation.observedAtMs + 5000,
    context.expiresAt.getTime(), ...context.source.admissions.map(scope => Date.parse(scope.sourceGrant.expiresAt)))
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) return executionRefused()
  return { observed, receipt, receiptDigest: executionBytesDigest(receipt.payload), expiresAtMs }
}

export const consumeT3LegacyShellTargets = (tx: T3CredentialDb, context: T3NativeExecutionContext,
  evidence: ReturnType<typeof verifyT3LegacyShellEvidence>): Promise<number> =>
  consumeT3CapturedMaintenanceTargets(tx, context, evidence.observed.observation.targets)
export const matchesT3LegacyShellEvidence = (saved: T3ExecutionLegacyShellAdmission,
  evidence: ReturnType<typeof verifyT3LegacyShellEvidence>, issuerKeyId: string): boolean => {
  const { issuerKeyId: issuer, preparationReceiptDigest, ...value } = saved
  return issuer === issuerKeyId && preparationReceiptDigest === evidence.receiptDigest
    && saved.issuedAtMs >= evidence.observed.issuedAtMs && saved.issuedAtMs <= Date.now()
    && saved.expiresAtMs <= evidence.expiresAtMs
    && executionDigest({ ...value, nonce: evidence.observed.nonce, issuedAtMs: evidence.observed.issuedAtMs,
      expiresAtMs: evidence.observed.expiresAtMs }) === executionDigest(evidence.observed)
}
