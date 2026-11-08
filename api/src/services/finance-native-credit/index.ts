import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, FinanceNativeCoreError } from '../finance-native-core/index.js'
import { prepareFinanceNativeCredit } from './preparation.js'

export { readFinanceNativeCreditReview, FinanceNativeCreditReviewQuerySchema } from './review.js'
export type { FinanceNativeCreditReview } from './review.js'

/** Fixed refusal until canonical legal-lifecycle admission is integrated; no caller flag can bypass it. */
export class FinanceNativeCreditLegalAdmissionError extends FinanceNativeCoreError {
  readonly blocker = 'legal_lifecycle_unavailable' as const
  constructor() { super('rules_refused'); this.name = 'FinanceNativeCreditLegalAdmissionError' }
}
/** Exact key replay remains ahead of every domain/legal check in the shared kernel. */
export const issueFinanceNativeCredit = (db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime) => executeFinanceNativeMutation(db, actor, input, {
  schema: FinanceNativeCreditCommitSchema, action: 'credit.issue',
  prepare: async (context, command) => {
    await prepareFinanceNativeCredit(context, command)
    // Accepted commercial content is not legal customer availability or Czech recipient-effort evidence.
    // Parent integration must replace this refusal with the canonical lifecycle owner's trusted admission.
    throw new FinanceNativeCreditLegalAdmissionError()
  },
}, runtime)
