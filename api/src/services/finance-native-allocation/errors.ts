import { FinanceNativeCoreError } from '../finance-native-core/errors.js'

export type FinanceNativeAllocationFailure = 'source_not_found' | 'stale_sequence' | 'incompatible_scope'
  | 'capacity_exceeded' | 'invalid_history' | 'history_unavailable' | 'invalid_effective_date' | 'already_reversed'
  | 'source_key_conflict' | 'result_id_conflict' | 'evidence_unavailable'

/** The kernel preserves core errors. No source identifiers, amounts or database causes are exposed. */
export class FinanceNativeAllocationError extends FinanceNativeCoreError {
  constructor(readonly code: FinanceNativeAllocationFailure) {
    super(code === 'source_not_found' ? 'scope_not_found' : 'evidence_mismatch')
    this.name = 'FinanceNativeAllocationError'
    this.message = 'FINANCE_NATIVE_ALLOCATION_' + code.toUpperCase()
  }
}
export const refuseAllocation = (code: FinanceNativeAllocationFailure): never => {
  throw new FinanceNativeAllocationError(code)
}
