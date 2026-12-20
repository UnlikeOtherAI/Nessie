import type { Prisma } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import { FinanceCashEffectReviewSchema, type FinanceCashEffectCommand, type FinanceCashEffectReview }
  from '@nessie/schemas/finance-cash'
import { normalizeFinanceMoney } from '../finance-money/index.js'
import { loadActiveCashAccount } from './accounts.js'
import { assertCashPeriodOpen } from './bank-period.js'
import { readCashReceiptVoidPlan } from './receipts.js'
import { planCashEntryReversal } from './reversal.js'
import { cashTransferTerms } from './transfers.js'
import { amountWithCurrency, cashCurrency, cashDate, dayString, entryAmount, FinanceCashError } from './values.js'
import {
  financeBookKeyWhere,
  resolveFinanceEntityKey,
  type FinanceTenantScope,
} from '../finance-entities/scope.js'

type Db = Prisma.TransactionClient
type Scope = FinanceTenantScope
type Movement = FinanceCashEffectReview['movements'][number]
type OriginalLeg = Awaited<ReturnType<typeof planCashEntryReversal>>['legs'][number]

function reversedMovements(legs: OriginalLeg[], date: string): Movement[] {
  return legs.map(leg => ({ accountId: leg.accountId, accountName: leg.account.name, date,
    money: amountWithCurrency(leg.account.currency, leg.amount.negated()), role: 'reversal', sourceId: leg.id }))
}

function reversalFacts(legs: OriginalLeg[]) {
  if (!legs.length) return null
  return hashJsonValue(legs.map(leg => ({ id: leg.id, date: dayString(leg.bookedOn),
    description: leg.description, accountId: leg.accountId, accountName: leg.account.name,
    money: amountWithCurrency(leg.account.currency, leg.amount), transferKey: leg.transferKey,
    transferFeeForId: leg.transferFeeForId, receiptId: leg.receiptId, supplierId: leg.supplierId,
    scheduleId: leg.scheduleId })))
}

export async function readCashEffectReview(tx: Db, scope: Scope, command: FinanceCashEffectCommand) {
  const review: FinanceCashEffectReview = {
    command, movements: [], opening: null, supplier: null, category: null, receiptSource: null, sourceFactsHash: null,
  }
  if (command.action === 'account') {
    review.opening = { name: command.name, date: command.date, money: normalizeFinanceMoney(command.opening) }
    return FinanceCashEffectReviewSchema.parse(review)
  }
  const resolved = await resolveFinanceEntityKey(tx, scope, scope.entityId ?? scope.entityKey)
  const book = await tx.financeCashBook.findUnique({
    where: financeBookKeyWhere({
      organizationId: scope.organizationId, teamId: scope.teamId, entityKey: resolved.entityKey,
    }),
    select: { id: true },
  })
  if (!book) throw new FinanceCashError('not_found')
  if (command.action === 'voidReceipt') {
    const { receipt, legs, sha256 } = await readCashReceiptVoidPlan(tx, book.id, command)
    review.receiptSource = { id: receipt.id, label: receipt.label, date: dayString(receipt.issuedOn),
      money: amountWithCurrency(receipt.currency, receipt.amount), revision: receipt.revision, sha256 }
    if (command.date) review.movements = reversedMovements(legs, command.date)
    review.sourceFactsHash = reversalFacts(legs)
  } else if (command.action === 'reverseEntry') {
    const { legs } = await planCashEntryReversal(tx, book.id, command, { allowReceipt: false })
    review.movements = reversedMovements(legs, command.date)
    review.sourceFactsHash = reversalFacts(legs)
  } else {
    const { movements, supplier, category } = await reviewPosting(tx, book.id, command)
    Object.assign(review, { movements, supplier, category })
  }
  return FinanceCashEffectReviewSchema.parse(review)
}

async function reviewPosting(tx: Db, bookId: string, command: Extract<FinanceCashEffectCommand, {
  action: 'entry' | 'transfer';
}>): Promise<Pick<FinanceCashEffectReview, 'movements' | 'supplier' | 'category'>> {
  const account = await loadActiveCashAccount(tx, bookId, command.accountId)
  const when = cashDate(command.date)
  if (when < account.openedOn) throw new FinanceCashError('invalid')
  await assertCashPeriodOpen(tx, bookId, account.id, when)
  const amount = entryAmount(account.currency, command.amount)
  const movement = (target: { id: string; name: string; currency: string }, value: string,
    role: Movement['role']): Movement => ({ accountId: target.id, accountName: target.name, date: command.date,
    money: { currency: cashCurrency(target.currency), amount: value }, role, sourceId: null })
  if (command.action === 'transfer') {
    const terms = await cashTransferTerms(tx, bookId, account, when, amount, command)
    if (!terms) throw new FinanceCashError('invalid')
    const destination = await loadActiveCashAccount(tx, bookId, terms.destinationId)
    await assertCashPeriodOpen(tx, bookId, destination.id, when)
    const movements = [movement(account, '-' + amount, 'transferOut'),
      movement(destination, terms.receivedAmount ?? amount, 'transferIn')]
    if (terms.feeAmount) movements.push(movement(account, '-' + terms.feeAmount, 'fee'))
    return { movements, supplier: null, category: null }
  }
  const [supplier, category] = await Promise.all([
    command.supplierId ? tx.financeCashSupplier.findUnique({ where: { bookId_id: { bookId, id: command.supplierId } },
      select: { id: true, name: true } }) : null,
    command.categoryId ? tx.financeCashLabel.findFirst({ where: { bookId, id: command.categoryId, group: 'category' },
      select: { id: true, name: true, revision: true, archived: true } }) : null,
  ])
  if (command.supplierId && !supplier || command.categoryId && !category) throw new FinanceCashError('not_found')
  if (category?.archived) throw new FinanceCashError('conflict')
  return { movements: [movement(account, amount, 'entry')], supplier,
    category: category && { id: category.id, name: category.name, revision: category.revision } }
}
