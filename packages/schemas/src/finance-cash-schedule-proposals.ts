import { z } from 'zod'
import { APPROVAL_ACTIONS } from './approval-records.js'
import { ClientCalendarDateSchema as date } from './clients-opening-hours.js'
import { FinanceAmountSchema, FinanceMoneySchema } from './finance-money.js'

const id = z.string().uuid()
const label = z.string().trim().min(1).max(240)
const revision = z.number().int().nonnegative().max(2147483647)

/** The one scheduled command a person confirms: recording a due occurrence moves cash. */
export const FinanceCashPostScheduledSchema = z.object({
  action: z.literal('postScheduled'), scheduleId: id, expectedDate: date, expectedRevision: revision,
  correction: z.object({ amount: FinanceAmountSchema, description: label,
    receivedAmount: FinanceAmountSchema.optional(), feeAmount: FinanceAmountSchema.nullable().optional(),
  }).strict().optional(),
}).strict()
export type FinanceCashPostScheduled = z.infer<typeof FinanceCashPostScheduledSchema>

/** Exactly what approving would record, so a changed schedule, account or amount refuses the approval. */
export const FinanceCashScheduledPostingReviewSchema = z.object({
  scheduleId: id, revision, dueDate: date, accountId: id, accountName: label, description: label,
  money: FinanceMoneySchema,
  transfer: z.object({ accountId: id, accountName: label, received: FinanceMoneySchema,
    fee: FinanceMoneySchema.nullable() }).strict().nullable(),
}).strict()
export type FinanceCashScheduledPostingReview = z.infer<typeof FinanceCashScheduledPostingReviewSchema>

export const FinanceCashScheduleProposalSchema = z.object({ id, key: id, organizationId: id, teamId: id, approverId: id,
  operation: z.literal(APPROVAL_ACTIONS.financeCashPostScheduled),
  status: z.enum(['pending', 'completed', 'declined', 'cancelled', 'expired']),
  expiresAt: z.string().datetime(), review: FinanceCashScheduledPostingReviewSchema,
  intentHash: z.string().regex(/^[0-9a-f]{64}$/),
  receipt: z.object({ key: id, resultId: id }).strict().nullable(),
}).strict()
export type FinanceCashScheduleProposal = z.infer<typeof FinanceCashScheduleProposalSchema>
