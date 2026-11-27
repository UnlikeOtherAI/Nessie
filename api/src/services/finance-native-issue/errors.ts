import { FinanceNativeCoreError } from '../finance-native-core/index.js'

export type FinanceNativeIssueReason = 'sources_unavailable' | 'source_not_found' | 'source_changed'
  | 'draft_already_prepared' | 'draft_already_issued' | 'legal_issue_unavailable'
/** No accepted commercial facts, file identities or provider diagnostics in public errors. */
export class FinanceNativeIssueError extends FinanceNativeCoreError {
  override readonly statusCode: 404 | 409 | 503
  constructor(readonly issueReason: FinanceNativeIssueReason, cause?: unknown) {
    super('rules_refused', cause)
    this.statusCode = issueReason === 'source_not_found' ? 404
      : issueReason === 'sources_unavailable' || issueReason === 'legal_issue_unavailable' ? 503 : 409
    this.name = 'FinanceNativeIssueError'
    this.message = 'FINANCE_NATIVE_ISSUE_' + issueReason.toUpperCase()
  }
}
export const refuseFinanceNativeIssue = (reason: FinanceNativeIssueReason, cause?: unknown): never => {
  throw new FinanceNativeIssueError(reason, cause)
}
