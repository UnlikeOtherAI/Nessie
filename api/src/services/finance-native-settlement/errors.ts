import { FinanceNativeCoreError } from '../finance-native-core/index.js'

export type FinanceNativeSettlementFailure = 'source_preparation_required' | 'source_changed'
  | 'source_retention_unavailable'
  | 'source_unavailable' | 'source_collision' | 'settlement_collision' | 'currency_unsupported' | 'received_date_invalid'
/** Safe structural code only. The core preserves this subclass through rollback and protected delivery. */
export class FinanceNativeSettlementError extends FinanceNativeCoreError {
  constructor(readonly code: FinanceNativeSettlementFailure) {
    super('evidence_mismatch')
    this.name = 'FinanceNativeSettlementError'
  }
}
export const refuseSettlement = (code: FinanceNativeSettlementFailure): never => {
  throw new FinanceNativeSettlementError(code)
}
