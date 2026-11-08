export type FinanceNativeLegalFailure = 'invalid_request' | 'source_unavailable' | 'evidence_mismatch'
  | 'not_found' | 'stale_attempt' | 'attempt_final' | 'unsupported' | 'responsibility_missing'
  | 'retention_unavailable' | 'artifact_unavailable' | 'history_incomplete' | 'already_finalized' | 'not_finalizable' | 'stale_legal_evidence'
export class FinanceNativeLegalError extends Error {
  constructor(readonly code: FinanceNativeLegalFailure) {
    super('FINANCE_NATIVE_LEGAL_' + code.toUpperCase()); this.name = 'FinanceNativeLegalError'
  }
}
export const refuseLegal = (code: FinanceNativeLegalFailure): never => { throw new FinanceNativeLegalError(code) }
