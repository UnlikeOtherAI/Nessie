import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashEffectCommandSchema, FinanceCashEffectOperations, FinanceCashEffectReceiptSchema,
  FinanceCashEffectReviewSchema, type FinanceCashEffectCommand } from '@nessie/schemas/finance-cash'
import { readCashEffectReview } from './finance-cash/effect-review.js'
import { lockFinanceCashBook } from './finance-cash/command-book.js'
import { verifiedReceiptHash } from './finance-cash/receipts.js'
import { saveFinanceCash } from './finance-cash/service.js'
import { amountWithCurrency, dayString, FinanceCashError } from './finance-cash/values.js'
import { createFinanceProposalService } from './finance-proposals.js'

async function readEffect(tx: Prisma.TransactionClient, bookId: string, resultId: string, key: string,
  command: FinanceCashEffectCommand) {
  const receipt = { key, resultId, movements: [], opening: null, voidedReceipt: null }
  if (command.action === 'account') {
    const account = await tx.financeCashAccount.findUnique({ where: { bookId_id: { bookId, id: resultId } } })
    if (!account) throw new FinanceCashError('conflict')
    return FinanceCashEffectReceiptSchema.parse({ ...receipt, opening: { name: account.name,
      date: dayString(account.openedOn), money: amountWithCurrency(account.currency, account.opening) } })
  }
  if (command.action === 'voidReceipt') {
    const source = await tx.financeCashReceipt.findUnique({ where: { bookId_id: { bookId, id: resultId } },
      select: { id: true, revision: true, voidedAt: true,
        entries: { select: { reversedBy: { select: { id: true } } } } } })
    if (!source?.voidedAt || source.revision !== command.expectedRevision + 1 || source.id !== command.receiptId)
      throw new FinanceCashError('conflict')
    const correctionId = source.entries[0]?.reversedBy?.id
    if (Boolean(correctionId) !== Boolean(command.date)) throw new FinanceCashError('conflict')
    return FinanceCashEffectReceiptSchema.parse({ ...receipt,
      movements: correctionId ? await savedMovements(tx, { bookId, id: correctionId }) : [],
      voidedReceipt: { id: source.id, revision: source.revision,
        sha256: await verifiedReceiptHash(tx, bookId, source.id) } })
  }
  const movements = await savedMovements(tx, { bookId, OR: [
    { id: resultId }, { transferKey: key }, { transferFeeFor: { is: { transferKey: key } } },
  ] })
  if (!movements.some(row => row.id === resultId)
    || command.action === 'transfer' && movements.length !== (command.feeAmount == null ? 2 : 3))
    throw new FinanceCashError('conflict')
  return FinanceCashEffectReceiptSchema.parse({ ...receipt, movements })
}

async function savedMovements(tx: Prisma.TransactionClient, where: Prisma.FinanceCashEntryWhereInput) {
  const entries = await tx.financeCashEntry.findMany({ where, orderBy: { id: 'asc' },
    include: { account: { select: { name: true, currency: true } } } })
  return entries.map(row => ({ id: row.id, accountId: row.accountId, accountName: row.account.name,
    date: dayString(row.bookedOn), money: amountWithCurrency(row.account.currency, row.amount),
    sourceId: row.reversesId,
    role: row.reversesId ? 'reversal' : row.transferFeeForId ? 'fee'
      : row.transferKey ? (row.amount.isNegative() ? 'transferOut' : 'transferIn') : 'entry' }))
}

function cashEffectService(action: FinanceCashEffectCommand['action']) {
  return createFinanceProposalService({
    action: FinanceCashEffectOperations[action],
    reason: 'A connected program requested a change to the cash book.',
    command: FinanceCashEffectCommandSchema.refine(command => command.action === action),
    review: FinanceCashEffectReviewSchema,
    receipt: FinanceCashEffectReceiptSchema,
    view: { resourceType: 'finance_cash', action: 'view' },
    followsBook: true,
    normalize: command => FinanceCashEffectCommandSchema.parse(JSON.parse(JSON.stringify(command))),
    readReview: readCashEffectReview,
    lockReview: lockFinanceCashBook,
    apply: (db, person, key, command, approval) => saveFinanceCash(db, person, key, command, undefined, {
      check: (tx, _bookId, replaying) => approval.check(tx, replaying),
      complete: async (tx, bookId, resultId) =>
        approval.complete(tx, await readEffect(tx, bookId, resultId, key, command)),
    }, approval.entity),
  })
}

export const cashEffectProposals = {
  account: cashEffectService('account'),
  entry: cashEffectService('entry'),
  transfer: cashEffectService('transfer'),
  reverseEntry: cashEffectService('reverseEntry'),
  voidReceipt: cashEffectService('voidReceipt'),
}

export type CashEffectProposalList =
  | { kind: 'accounts' | 'transactions' }
  | { kind: 'transaction' | 'receipt'; id: string }

export async function listCashEffectProposals(db: PrismaClient, actor: AuthorizedActionContext,
  target: CashEffectProposalList, entityRef?: string) {
  const book = { entityRef }
  switch (target.kind) {
    case 'accounts': return cashEffectProposals.account.list(db, actor, undefined, book)
    case 'transaction': return cashEffectProposals.reverseEntry.list(db, actor,
      { path: ['intent', 'command', 'entryId'], equals: target.id }, book)
    case 'receipt': return cashEffectProposals.voidReceipt.list(db, actor,
      { path: ['intent', 'command', 'receiptId'], equals: target.id }, book)
    case 'transactions': {
      const rows = (await Promise.all([cashEffectProposals.entry.list(db, actor, undefined, book),
        cashEffectProposals.transfer.list(db, actor, undefined, book)])).flat()
      return rows.sort((left, right) => right.expiresAt.localeCompare(left.expiresAt)
        || right.id.localeCompare(left.id))
    }
  }
}
