import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceNativeMutationResult, FinanceNativeReceipt } from '@nessie/schemas'
import { FinanceNativeCreditCommitSchema } from '@nessie/schemas/finance-native-operations'
import type { FinanceNativeRuntime } from '../finance-native-access.js'
import { executeFinanceNativeMutation, FinanceNativeCoreError } from '../finance-native-core/index.js'
import { capturePreparedSources, recheckPreparedSources } from '../finance-native-issue/prepared-sources.js'
import type { FinanceNativeIssueRuntime } from '../finance-native-issue/contracts.js'
import { persistFinanceNativeArtifactSources } from '../finance-native-artifacts/original-files.js'
import { persistFinanceNativeLegalPreparation } from '../finance-native-legal/preparation.js'
import { requireFinanceNativeLegalPreparation } from '../finance-native-legal/admission.js'
import { fenceFinanceLegalOriginal } from '../finance-native-legal/custody.js'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'
import { prepareFinanceNativeCredit } from './preparation.js'
import type { FinanceProposalCommit } from '../finance-proposals.js'

export { readFinanceNativeCreditReview, FinanceNativeCreditReviewQuerySchema } from './review.js'
export type { FinanceNativeCreditReview } from './review.js'

/** A legacy credit command cannot establish the separate legal finalization. */
export class FinanceNativeCreditLegalAdmissionError extends FinanceNativeCoreError {
  readonly blocker = 'legal_lifecycle_unavailable' as const
  constructor() { super('rules_refused'); this.name = 'FinanceNativeCreditLegalAdmissionError' }
}
export { recheckFinancialFinalization } from './finalization.js'

class CreditSourcesNeeded extends FinanceNativeCoreError {
  constructor() { super('rules_refused') }
}
export async function prepareNumberedFinanceCredit(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeIssueRuntime, approval?: FinanceProposalCommit<FinanceNativeReceipt>) {
  const command = FinanceNativeCreditCommitSchema.parse(input)
  type Sources = Awaited<ReturnType<typeof capturePreparedSources>>
  const run = (capture?: { sources: Sources } | { error: unknown }) => executeFinanceNativeMutation(
    db, actor, command, {
    schema: FinanceNativeCreditCommitSchema, action: 'credit.prepare', prepare: async (context, current) => {
      if (!capture) throw new CreditSourcesNeeded()
      if ('error' in capture) throw capture.error
      if (!runtime?.crm) return refuse('evidence_mismatch')
      await recheckPreparedSources(context, current, runtime.crm, capture.sources)
      const prepared = await prepareFinanceNativeCredit(context, current)
      await requireFinanceNativeLegalPreparation(context, { kind: 'credit_preparation',
        originalInvoiceId: current.originalInvoiceId, commandHash: context.inputHash }, prepared.original.input.facts,
        { fenceOriginalSource: async (tx, source) => { await fenceFinanceLegalOriginal(tx, source) } })
      return { resultId: prepared.resultId, apply: async () => {
        await prepared.apply()
        await persistFinanceNativeArtifactSources(db, context, prepared.resultId, runtime.files)
        await persistFinanceNativeLegalPreparation(context, prepared.resultId)
      } }
    },
  }, runtime?.authority, approval)
  try { return await run() } catch (error) { if (!(error instanceof CreditSourcesNeeded)) throw error }
  let captured
  try {
    if (!runtime?.crm) return refuse('evidence_mismatch')
    captured = { sources: await capturePreparedSources(db, actor, command, runtime.crm, runtime.authority) }
  } catch (error) { captured = { error } }
  return run(captured)
}

// Legacy credit commands contain no original legal-finalization evidence.
export async function issueFinanceNativeCredit(db: PrismaClient, actor: AuthorizedActionContext,
  input: unknown, runtime?: FinanceNativeRuntime): Promise<FinanceNativeMutationResult> {
  const command = FinanceNativeCreditCommitSchema.parse(input)
  await executeFinanceNativeMutation(db, actor, command, { schema: FinanceNativeCreditCommitSchema,
    action: 'credit.prepare', prepare: async (context, current) => {
      await prepareFinanceNativeCredit(context, current)
      throw new FinanceNativeCreditLegalAdmissionError()
    } }, runtime)
  throw new FinanceNativeCreditLegalAdmissionError()
}
