import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { FinanceCashPostScheduledSchema, FinanceCashScheduledPostingReviewSchema,
  FinanceCashScheduleProposalSchema, type FinanceCashPostScheduled } from '@nessie/schemas/finance-cash'

import { createFinanceProposalService, type FinanceProposalDb as Db } from './finance-proposals.js'
import { readScheduledPostingReview } from './finance-cash/schedules.js'
import { lockFinanceCashBook } from './finance-cash/command-book.js'
import { saveFinanceCash } from './finance-cash/service.js'
import { FinanceCashError } from './finance-cash/values.js'
import { financeBookKeyWhere, resolveFinanceBookScope, type FinanceTenantScope } from './finance-entities/scope.js'

const view = { resourceType: 'finance_cash', action: 'view' } as const

/** The occurrence as `postScheduled` would record it now, under the same checks that writer applies. */
async function scheduledPostingReview(db: Db, scope: FinanceTenantScope,
  command: FinanceCashPostScheduled) {
  const book = await db.financeCashBook.findUnique({
    where: financeBookKeyWhere(await resolveFinanceBookScope(db, scope)), select: { id: true } })
  if (!book) throw new FinanceCashError('not_found')
  return readScheduledPostingReview(db, book.id, command, new Date())
}

export const schedulePostingProposals = createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeCashPostScheduled,
  reason: 'A connected program asked you to record a scheduled entry in Finance.',
  command: FinanceCashPostScheduledSchema,
  review: FinanceCashScheduledPostingReviewSchema,
  receipt: FinanceCashScheduleProposalSchema.shape.receipt.unwrap(),
  view,
  followsBook: true,
  normalize: command => ({ ...command, scheduleId: command.scheduleId.toLowerCase() }),
  readReview: scheduledPostingReview,
  lockReview: lockFinanceCashBook,
  apply: (db, actor, key, command, approval) => saveFinanceCash(db, actor, key, command, undefined, {
    check: (tx, _bookId, replaying) => approval.check(tx, replaying),
    complete: (tx, _bookId, resultId) => approval.complete(tx, { key, resultId }),
  }, approval.entity),
})

export const listFinanceScheduleProposals = (db: Parameters<typeof schedulePostingProposals.list>[0],
  actor: Parameters<typeof schedulePostingProposals.list>[1], scheduleId: string, entityRef?: string) =>
  schedulePostingProposals.list(db, actor, { path: ['intent', 'command', 'scheduleId'], equals: scheduleId },
    { entityRef })
