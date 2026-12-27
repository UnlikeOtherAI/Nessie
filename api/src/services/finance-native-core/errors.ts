import type { FinanceNativeRulesRefusal } from '@nessie/schemas/finance-native-rules'

export type FinanceNativeCoreReason = 'scope_not_found' | 'operation_collision' | 'stale_issuer'
  | 'stale_draft' | 'stale_correction' | 'issuer_mismatch' | 'series_conflict' | 'unsupported_numbering' | 'incomplete_issuer_profile' | 'rules_refused'
  | 'evidence_mismatch' | 'setup_namespace_conflict' | 'transaction_failed'

/** Structural errors do not expose SQL, hidden records, amounts or source particulars. */
export class FinanceNativeCoreError extends Error {
  readonly statusCode: 404 | 409 | 503
  constructor(readonly reason: FinanceNativeCoreReason, cause?: unknown) {
    super('FINANCE_NATIVE_' + reason.toUpperCase(), cause === undefined ? undefined : { cause })
    this.name = 'FinanceNativeCoreError'
    this.statusCode = reason === 'scope_not_found' ? 404 : reason === 'transaction_failed' ? 503 : 409
  }
}
export const refuseFinanceNativeCore = (reason: FinanceNativeCoreReason): never => {
  throw new FinanceNativeCoreError(reason)
}
/** The code stays `rules_refused`, which installed apps know; the refusal adds what the person can change. */
export class FinanceNativeRulesError extends FinanceNativeCoreError {
  constructor(readonly refusal: FinanceNativeRulesRefusal) { super('rules_refused') }
}
export const refuseFinanceNativeRules = (refusal: FinanceNativeRulesRefusal | null): never => {
  if (refusal) throw new FinanceNativeRulesError(refusal)
  return refuseFinanceNativeCore('rules_refused')
}
