import { FinanceNativeCoreError } from '../finance-native-core/errors.js'

export type FinanceNativeAssociationReason = 'stale_association' | 'review_mismatch' | 'target_not_found'
  | 'target_changed' | 'target_unavailable' | 'source_admission_unavailable'
/** Remains a kernel-recognised refusal; transports expose only this closed structural vocabulary. */
export class FinanceNativeAssociationError extends FinanceNativeCoreError {
  constructor(readonly associationReason: FinanceNativeAssociationReason) {
    super(associationReason === 'target_not_found' ? 'scope_not_found'
      : associationReason === 'target_unavailable' || associationReason === 'source_admission_unavailable'
        ? 'transaction_failed' : 'evidence_mismatch')
    this.name = 'FinanceNativeAssociationError'
    this.message = 'FINANCE_NATIVE_ASSOCIATION_' + associationReason.toUpperCase()
  }
}
export const refuseFinanceNativeAssociation = (reason: FinanceNativeAssociationReason): never => {
  throw new FinanceNativeAssociationError(reason)
}
