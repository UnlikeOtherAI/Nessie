import { FinanceNativeCoreError } from '../finance-native-core/errors.js'
export type FinanceNativeDisputeFailure = 'not_found' | 'stale_prefix' | 'invoice_mismatch'
  | 'already_resolved' | 'invalid_history' | 'capacity_exceeded' | 'partition_conflict'
  | 'invalid_date' | 'limit_exceeded' | 'protocol_unavailable'
export class FinanceNativeDisputeError extends FinanceNativeCoreError {
  constructor(readonly code: FinanceNativeDisputeFailure) {
    super(code === 'not_found' ? 'scope_not_found' : code === 'protocol_unavailable'
      ? 'transaction_failed' : 'evidence_mismatch')
    this.message = 'FINANCE_NATIVE_DISPUTE_' + code.toUpperCase(); this.name = 'FinanceNativeDisputeError'
  }
}
export const refuseDispute = (code: FinanceNativeDisputeFailure): never => {
  throw new FinanceNativeDisputeError(code)
}
