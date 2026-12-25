import { Prisma, type FinanceCashAccount } from '@prisma/client'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashPage, type FinanceCashQuery, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashReceiptPeriodLocked, receiptBankLine } from './receipt-matching.js'
import { loadCashAccount } from './accounts.js'
import { amountWithCurrency, cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from './values.js'

export type CashRowsResult = Pick<FinanceCashPage, 'scheduleHistory' | 'selectedReceiptStatus' | 'scheduleName'> & {
  rows: FinanceCashRow[]; total: number; selectedAccount?: FinanceCashRow; selectedEntry?: FinanceCashRow
}
const zero = new Prisma.Decimal(0)
const accountDate = (q: FinanceCashQuery) => q.until ? cashDate(q.until) : undefined

async function accountRows(db: Prisma.TransactionClient, bookId: string,
  accounts: FinanceCashAccount[], through?: Date): Promise<FinanceCashRow[]> {
  if (!accounts.length) return []
  // PostgreSQL numeric retains all minor units when the aggregate exceeds Decimal's arithmetic precision.
  const totals = await db.$queryRaw<{ id: string; balance: Prisma.Decimal }[]>`
    SELECT account.id, account.opening + COALESCE(sum(entry.amount), 0) AS balance
    FROM finance_cash_accounts account
    LEFT JOIN finance_cash_entries entry ON entry.book_id = account.book_id AND entry.account_id = account.id
      ${through ? Prisma.sql`AND entry.booked_on <= ${through}::date` : Prisma.empty}
    WHERE account.book_id = ${bookId}::uuid
      AND account.id IN (${Prisma.join(accounts.map(account => Prisma.sql`${account.id}::uuid`))})
    GROUP BY account.id`
  const balances = new Map(totals.map(({ id, balance }) => [id, balance]))
  return accounts.map(account => ({
    id: account.id, title: account.name, date: dayString(account.openedOn), archived: Boolean(account.archivedAt),
    opening: cashAmount(cashCurrency(account.currency), account.opening),
    ...amountWithCurrency(account.currency, through && through < account.openedOn ? zero
      : balances.get(account.id) ?? account.opening),
  }))
}

export async function readCashAccounts(db: Prisma.TransactionClient, bookId: string, q: FinanceCashQuery,
  name: Prisma.StringFilter | undefined): Promise<CashRowsResult> {
  const where = { bookId, id: q.accountId, name, currency: q.currency, archivedAt: q.activeOnly ? null : undefined }
  const [accounts, total] = await Promise.all([
    db.financeCashAccount.findMany({ where,
      skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE, take: FINANCE_CASH_PAGE_SIZE,
      orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }] }),
    db.financeCashAccount.count({ where }),
  ])
  const rows = await accountRows(db, bookId, accounts, accountDate(q))
  return { total, rows }
}

const movementLinkState = {
  matchedLine: { select: { id: true } },
  reversedBy: { select: { id: true } },
} as const
const linkedLeg = {
  id: true, scheduleId: true, transferKey: true, account: { select: { name: true } },
  reverses: { select: { scheduleId: true } }, ...movementLinkState,
} as const
const movementLinks = {
  ...movementLinkState,
  transferFeeFor: { select: linkedLeg },
  account: { select: { name: true, currency: true } },
  supplier: { select: { name: true } },
  reverses: { select: { receiptId: true, scheduleId: true } },
  payableAdjustment: { select: { bill: { select: { id: true, supplierId: true } } } },
  payableAllocation: { select: { adjustment: { select: { bill: { select: { id: true, supplierId: true } } } } } },
} as const

async function movementRows(db: Prisma.TransactionClient, bookId: string,
  rows: Prisma.FinanceCashEntryGetPayload<{ include: typeof movementLinks }>[]): Promise<FinanceCashRow[]> {
  const keys = [...new Set(rows.flatMap(row => {
    const key = row.transferKey ?? row.transferFeeFor?.transferKey
    return key ? [key] : []
  }))]
  const pairedRows = keys.length ? await db.financeCashEntry.findMany({
    where: { bookId, transferKey: { in: keys } },
    select: { ...linkedLeg, transferFee: { select: { id: true, ...movementLinkState } } },
  }) : []
  const pairs = new Map<string, typeof pairedRows>()
  for (const row of pairedRows) {
    if (row.transferKey) pairs.set(row.transferKey, [...pairs.get(row.transferKey) ?? [], row])
  }
  return rows.map(row => {
    const key = row.transferKey ?? row.transferFeeFor?.transferKey
    const group = key ? pairs.get(key) : undefined
    const other = row.transferKey ? group?.find(leg => leg.id !== row.id) : row.transferFeeFor
    const fee = group?.find(leg => leg.transferFee)?.transferFee
    const scheduled = group?.find(leg => leg.scheduleId || leg.reverses?.scheduleId)
    const receiptId = row.receiptId ?? row.reverses?.receiptId
    const kind = row.reversesId ? 'reversal' : row.reversedBy ? 'reversed' : row.transferKey ? 'transfer' : row.transferFeeForId ? 'transferFee' : 'entry'
    return {
      id: row.id, title: row.description, date: dayString(row.bookedOn),
      account: row.account.name, accountId: row.accountId, reference: row.supplier?.name,
      matched: Boolean(row.matchedLine), statementLineId: row.matchedLine?.id,
      ...amountWithCurrency(row.account.currency, row.amount),
      kind, receiptId: receiptId ?? undefined, scheduleId: row.scheduleId ?? row.reverses?.scheduleId
        ?? scheduled?.scheduleId ?? scheduled?.reverses?.scheduleId ?? undefined,
      transferAccount: row.transferKey ? other?.account.name : undefined,
      transferEntryId: row.transferKey ? other?.id : undefined,
      transferFeeId: row.transferKey ? fee?.id : undefined, transferFeeForId: row.transferFeeForId ?? undefined,
      reversesId: row.reversesId ?? undefined, reversedById: row.reversedBy?.id,
      payableBill: row.payableAdjustment?.bill ?? row.payableAllocation?.adjustment.bill,
      canReverse: !row.payableAdjustment && !row.payableAllocation
        && !receiptId && !row.reversesId && !row.reversedBy && !row.matchedLine
        && (!key || Boolean(group?.length === 2 && other
          && !group.some(leg => leg.matchedLine || leg.reversedBy) && !fee?.matchedLine && !fee?.reversedBy)),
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
  const filter = q.scheduleId ? {
    ...where, OR: [{ scheduleId: q.scheduleId }, { reverses: { scheduleId: q.scheduleId } }],
  } : where
  const [selectedAccount, movements, schedule, total] = await Promise.all([
    q.accountId
      ? loadCashAccount(db, bookId, q.accountId)
          .then(account => accountRows(db, bookId, [account], accountDate(q)))
          .then(list => list[0])
      : Promise.resolve(undefined),
    db.financeCashEntry.findMany({ where: filter, skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE,
      take: FINANCE_CASH_PAGE_SIZE, orderBy: [{ bookedOn: 'desc' }, { id: 'asc' }], include: movementLinks }),
    q.includeScheduleName && q.scheduleId
      ? db.financeCashSchedule.findFirst({ where: { bookId, id: q.scheduleId }, select: { description: true } })
      : Promise.resolve(null),
    db.financeCashEntry.count({ where: filter }),
  ])
  const rows = await movementRows(db, bookId, movements)
  return { selectedAccount, ...(schedule && { scheduleName: schedule.description }), total, rows }
}
