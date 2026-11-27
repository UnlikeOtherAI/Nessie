import { FinanceNativeCoreError } from '../finance-native-core/errors.js'

export type FinanceNativeLegalFailure = 'invalid_request' | 'source_unavailable' | 'evidence_mismatch'
  | 'not_found' | 'stale_attempt' | 'attempt_final' | 'unsupported' | 'responsibility_missing'
  | 'retention_unavailable' | 'artifact_unavailable' | 'history_incomplete' | 'already_finalized' | 'not_finalizable' | 'stale_legal_evidence'
export class FinanceNativeLegalError extends FinanceNativeCoreError {
  constructor(readonly code: FinanceNativeLegalFailure) {
    super(code === 'not_found' ? 'scope_not_found'
      : ['source_unavailable', 'retention_unavailable', 'artifact_unavailable', 'history_incomplete'].includes(code)
        ? 'transaction_failed' : 'evidence_mismatch')
    this.message = 'FINANCE_NATIVE_LEGAL_' + code.toUpperCase(); this.name = 'FinanceNativeLegalError'
  }
}
export const refuseLegal = (code: FinanceNativeLegalFailure): never => { throw new FinanceNativeLegalError(code) }
