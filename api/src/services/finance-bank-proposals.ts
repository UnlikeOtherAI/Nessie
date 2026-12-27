import type { FileService } from '@nessie/runtime'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { FinanceCashBankMatchGroupCommandSchema, FinanceCashBankMatchProposalReviewSchema,
  FinanceCashBankMatchProposalSchema,
  FinanceCashStatementCommandSchema, FinanceCashStatementProposalReviewSchema,
  FinanceCashStatementProposalSchema, type FinanceCashStatementCommand } from '@nessie/schemas/finance-cash'

import { createFinanceProposalService, type FinanceProposalDb as Db } from './finance-proposals.js'
import { inspectBankSource, loadStatementAccount } from './finance-cash/bank-import.js'
import { bankStatementContentHash } from './finance-cash/bank-original.js'
import { checkBankLineMatch, checkStatementChange } from './finance-cash/bank-statements.js'
import { lockFinanceCashBook } from './finance-cash/command-book.js'
import { saveFinanceCash } from './finance-cash/service.js'
import { cashAmount, cashCurrency, dayString, FinanceCashError } from './finance-cash/values.js'
import { financeBookKeyWhere, resolveFinanceBookScope, type FinanceTenantScope } from './finance-entities/scope.js'

const view = { resourceType: 'finance_cash', action: 'view' } as const

/** What the person decides on, read with the same rules the statement writer applies. */
async function statementReview(db: Db, scope: FinanceTenantScope,
  command: FinanceCashStatementCommand) {
  const book = await db.financeCashBook.findUnique({
    where: financeBookKeyWhere(await resolveFinanceBookScope(db, scope)), select: { id: true } })
  if (!book) throw new FinanceCashError('not_found')
  if (command.action === 'statementImport') {
    const { source } = command
    const { review, bytes, closing, endOn } = await inspectBankSource(db, book.id, source)
    if (review.issues.length || closing === undefined) throw new FinanceCashError('invalid')
    // An import that would add nothing is not a decision to put in front of anyone.
    if (review.existingId || (review.rows.length && review.rows.every(row => row.duplicate)))
      throw new FinanceCashError('conflict')
    const account = await loadStatementAccount(db, book.id, source.accountId)
    return FinanceCashStatementProposalReviewSchema.parse({ action: command.action, accountId: account.id,
      accountName: account.name, currency: review.currency, filename: source.filename, endDate: dayString(endOn),
      closingAmount: closing, originalSha256: bankStatementContentHash(bytes), rows: review.rows })
  }
  const { statement, nextEndOn, nextClosing, position } = await checkStatementChange(db, book.id, command)
  const currency = cashCurrency(statement.account.currency)
  return FinanceCashStatementProposalReviewSchema.parse({ action: command.action,
    accountId: statement.accountId, accountName: statement.account.name, currency, statementId: statement.id,
    revision: statement.revision, filename: statement.filename, endDate: dayString(statement.endOn),
    closingAmount: cashAmount(currency, statement.closingAmount),
    recordedBalance: cashAmount(currency, position.recorded),
    difference: cashAmount(currency, position.difference),
    ...(command.action === 'statementClose' ? {} : { reason: command.reason }),
    ...(command.action === 'statementCorrect'
      ? { nextEndDate: dayString(nextEndOn), nextClosingAmount: cashAmount(currency, nextClosing) } : {}),
  })
}

export const createBankStatementProposals = (files?: FileService | null) => createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeCashStatement,
  reason: 'A connected program asked you to decide a bank statement change in Finance.',
  command: FinanceCashStatementCommandSchema,
  review: FinanceCashStatementProposalReviewSchema,
  receipt: FinanceCashStatementProposalSchema.shape.receipt.unwrap(),
  view,
  followsBook: true,
  normalize: command => command.action === 'statementImport'
    ? { ...command, source: { ...command.source, accountId: command.source.accountId.toLowerCase() } }
    : { ...command, statementId: command.statementId.toLowerCase() },
  readReview: statementReview,
  lockReview: lockFinanceCashBook,
  apply: (db, actor, key, command, approval) => saveFinanceCash(db, actor, key, command, files, {
    check: (tx, _bookId, replaying) => approval.check(tx, replaying),
    complete: (tx, _bookId, resultId) => approval.complete(tx, { key, resultId }),
  }, approval.entity),
})

export const bankStatementProposals = createBankStatementProposals()

/** The person's pending statement decisions for one statement, or the pending imports when no statement is named. */
export const listFinanceStatementProposals = (db: Parameters<typeof bankStatementProposals.list>[0],
  actor: Parameters<typeof bankStatementProposals.list>[1],
  { statementId, entityRef }: { statementId?: string; entityRef?: string } = {}) =>
  bankStatementProposals.list(db, actor, statementId
    ? { path: ['intent', 'command', 'statementId'], equals: statementId }
    : { path: ['intent', 'command', 'action'], equals: 'statementImport' }, { entityRef })

export const bankMatchProposals = createFinanceProposalService({
  action: APPROVAL_ACTIONS.financeCashMatchGroup,
  reason: 'A connected program asked you to review the exact transactions matched to a bank line.',
  command: FinanceCashBankMatchGroupCommandSchema,
  review: FinanceCashBankMatchProposalReviewSchema,
  receipt: FinanceCashBankMatchProposalSchema.shape.receipt.unwrap(),
  view,
  followsBook: true,
  normalize: command => ({
    ...command, lineId: command.lineId.toLowerCase(),
    entryIds: command.entryIds.map(id => id.toLowerCase()).sort(),
    expectedEntryIds: command.expectedEntryIds.map(id => id.toLowerCase()).sort(),
  }),
  readReview: async (db, scope, command) => {
    const book = await db.financeCashBook.findUnique({
      where: financeBookKeyWhere(await resolveFinanceBookScope(db, scope)), select: { id: true } })
    if (!book) throw new FinanceCashError('not_found')
    const { line, entries, changed } = await checkBankLineMatch(db, book.id, command)
    if (!changed) throw new FinanceCashError('conflict')
    const currency = cashCurrency(line.account.currency)
    const snapshot = ({ id, description, bookedOn, amount }: typeof line.entries[number]) =>
      ({ id, description, date: dayString(bookedOn), amount: cashAmount(currency, amount), currency })
    return {
      accountId: line.accountId, accountName: line.account.name, currency,
      lineId: line.id, lineDescription: line.description, lineReference: line.externalId,
      lineDate: dayString(line.bookedOn), lineAmount: cashAmount(currency, line.amount),
      previousMatchKey: line.matchHistory[0]?.key ?? null,
      previousEntries: line.entries.map(snapshot), entries: entries.map(snapshot),
    }
  },
  lockReview: lockFinanceCashBook,
  apply: (db, actor, key, command, approval) => saveFinanceCash(db, actor, key, command, undefined, {
    check: (tx, _bookId, replaying) => approval.check(tx, replaying),
    complete: (tx, _bookId, resultId) => approval.complete(tx, { key, resultId }),
  }, approval.entity),
})
