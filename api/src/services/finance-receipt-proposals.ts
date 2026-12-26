import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { FinanceCashPostReceiptSchema, FinanceCashReceiptPostingReviewSchema,
  FinanceCashReceiptProposalSchema } from '@nessie/schemas/finance-cash'
import type { z } from 'zod'

import { createFinanceProposalService, type FinanceProposalDb as Db } from './finance-proposals.js'
import { receiptFileSha256 } from './finance-cash/receipts.js'
import { saveFinanceCash } from './finance-cash/service.js'
import { cashAmount, cashCurrency, dayString, FinanceCashError } from './finance-cash/values.js'
import { financeBookKeyWhere, resolveFinanceBookScope, type FinanceTenantScope } from './finance-entities/scope.js'

const view = { resourceType: 'finance_cash', action: 'view' } as const
type Command = z.infer<typeof FinanceCashPostReceiptSchema>

async function postingReview(db: Db, scope: FinanceTenantScope, command: Command) {
  const book = await db.financeCashBook.findUnique({
    where: financeBookKeyWhere(await resolveFinanceBookScope(db, scope)), select: { id: true } })
  if (!book) throw new FinanceCashError('not_found')
  const bookId = book.id
  const [receipt, account] = await Promise.all([
    db.financeCashReceipt.findUnique({ where: { bookId_id: { bookId, id: command.receiptId } },
      select: { id: true, revision: true, label: true, originalSha256: true, storedSha256: true,
        amount: true, lineTotal: true,
        currency: true, voidedAt: true, entries: { select: { id: true }, take: 1 },
        payableBill: { select: { id: true } } } }),
    db.financeCashAccount.findUnique({ where: { bookId_id: { bookId, id: command.accountId } },
      select: { id: true, name: true, currency: true, openedOn: true, archivedAt: true } }),
  ])
  if (!receipt || !account) throw new FinanceCashError('not_found')
  if (receipt.revision !== command.expectedRevision || receipt.voidedAt
    || receipt.entries.length || receipt.payableBill)
    throw new FinanceCashError('conflict')
  if (receipt.lineTotal && !receipt.lineTotal.equals(receipt.amount)) throw new FinanceCashError('receipt_line_total')
  if (account.archivedAt) throw new FinanceCashError('account_archived')
  if (receipt.currency !== account.currency) throw new FinanceCashError('receipt_currency')
  if (command.date < dayString(account.openedOn)) throw new FinanceCashError('invalid')
  const currency = cashCurrency(receipt.currency)
  const originalSha256 = receiptFileSha256(receipt)
  return FinanceCashReceiptPostingReviewSchema.parse({ receiptId: receipt.id, revision: receipt.revision,
    label: receipt.label, money: { currency, amount: cashAmount(currency, receipt.amount) }, originalSha256,
    accountId: account.id, accountName: account.name, date: command.date })
}


export const receiptPostingProposals = createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeCashPostReceipt,
  reason: 'A connected program asked you to post a receipt in Finance.',
  command: FinanceCashPostReceiptSchema,
  review: FinanceCashReceiptPostingReviewSchema,
  receipt: FinanceCashReceiptProposalSchema.shape.receipt.unwrap(),
  view,
  followsBook: true,
  normalize: command => ({ ...command,
    receiptId: command.receiptId.toLowerCase(), accountId: command.accountId.toLowerCase() }),
  readReview: postingReview,
  lockReview: async (tx, { organizationId, teamId }) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`finance-cash:${organizationId}:${teamId}`}, 0))`
  },
  apply: (db, actor, key, command, approval) => saveFinanceCash(db, actor, key, command, undefined, {
    check: (tx, _bookId, replaying) => approval.check(tx, replaying),
    complete: async (tx, bookId, resultId) => {
      const entry = await tx.financeCashEntry.findFirstOrThrow({ where: { bookId, receiptId: resultId },
        select: { id: true } })
      await approval.complete(tx, { key, resultId, entryId: entry.id })
    },
  }, approval.entity),
})

export const listFinanceReceiptProposals = (db: Parameters<typeof receiptPostingProposals.list>[0],
  actor: Parameters<typeof receiptPostingProposals.list>[1], receiptId: string, entityRef?: string) =>
  receiptPostingProposals.list(db, actor, { path: ['intent', 'command', 'receiptId'], equals: receiptId },
    { entityRef })
