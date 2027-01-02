import { GbVatInputError } from '../finance-country/gb-vat.js'
import { QuotaExceededError } from '@nessie/runtime'
import type { FinanceNativeRulesRefusal } from '@nessie/schemas/finance-native-rules'
import { FinanceNativeArtifactError } from '../finance-native-artifacts/contract.js'
import { FinanceDraftError } from '../finance-drafts/errors.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { FinanceNativeIssueError } from '../finance-native-issue/errors.js'
import { FinanceNativeSettlementError } from '../finance-native-settlement/errors.js'
import { FinanceNativeAllocationError } from '../finance-native-allocation/errors.js'
import { FinanceNativeAssociationError } from '../finance-native-association/errors.js'
import { FinanceNativeDisputeError } from '../finance-native-disputes/errors.js'
import { FinanceNativeLegalError } from '../finance-native-legal/errors.js'
import { FinanceNativeCreditLegalAdmissionError } from '../finance-native-credit/index.js'
import { FinanceNativeCoreError, FinanceNativeRulesError } from '../finance-native-core/index.js'
import { FinanceNativeReadError } from '../finance-native-read/index.js'
import { PayrollError } from '../finance-payroll/records.js'
import { FinanceCashError } from '../finance-cash/values.js'
import { FinanceMoneyError } from '../finance-money/index.js'
import { FinanceEntityError } from '../finance-entities/scope.js'

export type FinanceNativeFailure = { status: number; code: string; details?: FinanceNativeRulesRefusal }
const as = (status: number, code: string): FinanceNativeFailure => ({ status, code })

/**
 * The one reading of a native or cash Finance error as a structural status and
 * code. HTTP routes and MCP tools answer with it; no message, record or hidden
 * detail of the original error leaves, only the rule dates a person can act on.
 * An unrecognised error is unavailable,
 * never a claim that nothing happened.
 */
export const financeNativeFailure = (error: unknown): FinanceNativeFailure => {
  if (error instanceof GbVatInputError) return as(400, 'FINANCE_GB_VAT_INVALID_INPUT')
  if (error instanceof QuotaExceededError) return as(507, 'STORAGE_QUOTA_EXCEEDED')
  if (error instanceof PayrollError) {
    const status = { not_found: 404, invalid: 400, conflict: 409, integrity: 503, second_approver: 403,
      incomplete: 409, exclusion_has_time: 409, time_department_change: 409,
      member_linked: 409, own_payslip: 403, confirmation_required: 403, recipient_changed: 403 }[error.reason]
    return as(status, 'FINANCE_PAYROLL_' + error.reason.toUpperCase())
  }
  if (error instanceof FinanceEntityError && error.code === 'not_found') return as(404, 'FINANCE_ENTITY_NOT_FOUND')
  if (error instanceof FinanceDraftError) return as(error.status, error.code)
  if (error instanceof FinanceNativeArtifactError) {
    const status = error.code === 'not_found' ? 404 : error.code === 'invalid_request' ? 400
      : error.code === 'input_collision' ? 409 : error.code === 'range_not_satisfiable' ? 416 : 503
    return as(status, 'FINANCE_NATIVE_ARTIFACT_' + error.code.toUpperCase())
  }
  if (error instanceof FinanceCashError || error instanceof FinanceMoneyError) {
    const reason = error instanceof FinanceCashError ? error.code : 'invalid'
    if (reason === 'receipt_upgrade_required') return as(426, 'FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED')
    if (reason === 'receipt_credits') return as(402, 'FINANCE_CASH_RECEIPT_CREDITS')
    if (reason === 'storage_quota') return as(413, 'FINANCE_CASH_STORAGE_QUOTA')
    return as(['invalid', 'receipt_currency', 'receipt_file'].includes(reason) ? 400 : reason === 'not_found' ? 404 : 409,
      'FINANCE_CASH_' + reason.toUpperCase())
  }
  const owned = error instanceof FinanceNativeIssueError ? 'ISSUE_' + error.issueReason.toUpperCase()
    : error instanceof FinanceNativeSettlementError ? 'SETTLEMENT_' + error.code.toUpperCase()
    : error instanceof FinanceNativeAllocationError ? 'ALLOCATION_' + error.code.toUpperCase()
    : error instanceof FinanceNativeAssociationError ? 'ASSOCIATION_' + error.associationReason.toUpperCase()
    : error instanceof FinanceNativeDisputeError ? 'DISPUTE_' + error.code.toUpperCase()
    : error instanceof FinanceNativeLegalError ? 'LEGAL_' + error.code.toUpperCase() : null
  if (owned && error instanceof FinanceNativeCoreError) return as(error.statusCode, 'FINANCE_NATIVE_' + owned)
  if (error instanceof FinanceNativeCreditLegalAdmissionError)
    return as(503, 'FINANCE_NATIVE_CREDIT_LEGAL_LIFECYCLE_UNAVAILABLE')
  if (error instanceof FinanceNativeRulesError)
    return { ...as(error.statusCode, 'FINANCE_NATIVE_' + error.reason.toUpperCase()), details: error.refusal }
  if (error instanceof FinanceNativeAccessError || error instanceof FinanceNativeCoreError)
    return as(error.statusCode, 'FINANCE_NATIVE_' + error.reason.toUpperCase())
  if (error instanceof FinanceNativeReadError) {
    const status = error.code === 'not_found' ? 404
      : ['invalid_request', 'invalid_cursor', 'invalid_boundary', 'limit_exceeded'].includes(error.code) ? 400 : 503
    return as(status, 'FINANCE_NATIVE_READ_' + error.code.toUpperCase())
  }
  return as(503, 'FINANCE_NATIVE_UNAVAILABLE')
}
