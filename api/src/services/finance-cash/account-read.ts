import { Prisma, type FinanceCashAccount } from '@prisma/client'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashPage, type FinanceCashQuery, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashReceiptPeriodLocked, receiptBankLine } from './receipt-matching.js'
import { loadCashAccount } from './accounts.js'
import { amountWithCurrency, cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from './values.js'

export type CashRowsResult = Pick<FinanceCashPage, 'scheduleHistory'> & {
  rows: FinanceCashRow[]; total: number; selectedAccount?: FinanceCashRow; selectedEntry?: FinanceCashRow
}
const zero = new Prisma.Decimal(0)
const accountDate = (q: FinanceCashQuery) => q.until ? cashDate(q.until) : undefined

async function accountRows(db: Prisma.TransactionClient, bookId: string,
  accounts: FinanceCashAccount[], through?: Date): Promise<FinanceCashRow[]> {
  if (!accounts.length) return []
  const sums = await db.financeCashEntry.groupBy({ by: ['accountId'], where: { bookId,
    accountId: { in: accounts.map(account => account.id) }, bookedOn: through ? { lte: through } : undefined },
    _sum: { amount: true } })
  const balances = new Map(sums.map(item => [item.accountId, item._sum.amount ?? zero]))
  return accounts.map(account => ({
    id: account.id, title: account.name, date: dayString(account.openedOn), archived: Boolean(account.archivedAt),
    opening: cashAmount(cashCurrency(account.currency), account.opening),
    ...amountWithCurrency(account.currency, through && through < account.openedOn ? zero
      : account.opening.plus(balances.get(account.id) ?? zero)),
  }))
}

export async function readCashAccounts(db: Prisma.TransactionClient, bookId: string, q: FinanceCashQuery,
  name: Prisma.StringFilter | undefined): Promise<CashRowsResult> {
  const where = { bookId, id: q.accountId, name, currency: q.currency, archivedAt: q.activeOnly ? null : undefined }
  const accounts = await db.financeCashAccount.findMany({ where,
    skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE, take: FINANCE_CASH_PAGE_SIZE,
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }] })
  const rows = await accountRows(db, bookId, accounts, accountDate(q))
  return { total: await db.financeCashAccount.count({ where }), rows }
}

const movementLinks = {
  account: { select: { name: true, currency: true } },
  matchedLine: { select: { id: true } },
  supplier: { select: { name: true } },
  reverses: { select: { receiptId: true, scheduleId: true } },
  reversedBy: { select: { id: true } },
} as const

async function movementRows(db: Prisma.TransactionClient, bookId: string,
  rows: Prisma.FinanceCashEntryGetPayload<{ include: typeof movementLinks }>[]): Promise<FinanceCashRow[]> {
  const keys = [...new Set(rows.flatMap(row => row.transferKey ? [row.transferKey] : []))]
  const pairedRows = keys.length ? await db.financeCashEntry.findMany({
    where: { bookId, transferKey: { in: keys } },
    select: { id: true, transferKey: true, account: { select: { name: true } },
      matchedLine: { select: { id: true } }, reversedBy: { select: { id: true } } },
  }) : []
  const pairs = new Map<string, typeof pairedRows>()
  for (const row of pairedRows) {
    if (row.transferKey) pairs.set(row.transferKey, [...pairs.get(row.transferKey) ?? [], row])
  }
  return rows.map(row => {
    const other = row.transferKey ? pairs.get(row.transferKey)?.find(leg => leg.id !== row.id) : undefined
    const receiptId = row.receiptId ?? row.reverses?.receiptId
    const kind = row.reversesId ? 'reversal' : row.reversedBy ? 'reversed' : row.transferKey ? 'transfer' : 'entry'
    return {
      id: row.id, title: row.description, date: dayString(row.bookedOn),
      account: row.account.name, accountId: row.accountId, reference: row.supplier?.name,
      matched: Boolean(row.matchedLine), statementLineId: row.matchedLine?.id,
      ...amountWithCurrency(row.account.currency, row.amount),
      kind, receiptId: receiptId ?? undefined, scheduleId: row.scheduleId ?? row.reverses?.scheduleId ?? undefined,
      transferAccount: other?.account.name, transferEntryId: other?.id,
      reversesId: row.reversesId ?? undefined, reversedById: row.reversedBy?.id,
      canReverse: !receiptId && !row.reversesId && !row.reversedBy && !row.matchedLine
        && (!row.transferKey || Boolean(other && !other.matchedLine && !other.reversedBy)),
    }
  })
}

export async function readCashMovements(db: Prisma.TransactionClient, bookId: string, q: FinanceCashQuery,
  where: Prisma.FinanceCashEntryWhereInput): Promise<CashRowsResult> {
  if (q.entryId) {
    const entry = await db.financeCashEntry.findFirst({
      where: { bookId, id: q.entryId, accountId: q.accountId },
      include: { ...movementLinks, matchedLine: receiptBankLine },
    })
    if (!entry) throw new FinanceCashError('not_found')
    const [selectedEntry] = await movementRows(db, bookId, [entry])
    if (selectedEntry?.kind === 'entry' && !selectedEntry.receiptId && entry.amount.isNegative()
      && await cashReceiptPeriodLocked(db, bookId, entry)) selectedEntry.locked = true
    return { selectedEntry, total: 0, rows: [] }
  }
  const selectedAccount = q.accountId
    ? (await accountRows(db, bookId, [await loadCashAccount(db, bookId, q.accountId)], accountDate(q)))[0]
    : undefined
  const filter = q.scheduleId ? {
    ...where, OR: [{ scheduleId: q.scheduleId }, { reverses: { scheduleId: q.scheduleId } }],
  } : where
  const movements = await db.financeCashEntry.findMany({ where: filter, skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE,
    take: FINANCE_CASH_PAGE_SIZE, orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }], include: movementLinks })
  const rows = await movementRows(db, bookId, movements)
  return { selectedAccount, total: await db.financeCashEntry.count({ where: filter }), rows }
}
