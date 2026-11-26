import { Prisma } from '@prisma/client'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashQuery, type FinanceCashRow } from '@nessie/schemas/finance-cash'
import { cashAmount, cashCurrency, cashDate, dayString } from './values.js'

type Result = { rows: FinanceCashRow[]; total: number }
type Db = Prisma.TransactionClient
const zero = new Prisma.Decimal(0)
const amountWithCurrency = (code: string, value: Prisma.Decimal) => {
  const currency = cashCurrency(code)
  return { currency, amount: cashAmount(currency, value) }
}

export async function cashRows(db: Db, bookId: string, q: FinanceCashQuery): Promise<Result> {
  const page = { skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE, take: FINANCE_CASH_PAGE_SIZE }
  const text = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined
  const dates = q.since || q.until ? { gte: q.since ? cashDate(q.since) : undefined,
    lte: q.until ? cashDate(q.until) : undefined } : undefined
  const newest = [{ bookedOn: 'desc' }, { id: 'asc' }] as const
  if (q.area === 'accounts') {
    const where = { bookId, name: text }
    const accounts = await db.financeCashAccount.findMany({ where, ...page, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
    const sums = await db.financeCashEntry.groupBy({ by: ['accountId'], where: { bookId,
      accountId: { in: accounts.map(a => a.id) } }, _sum: { amount: true } })
    const balances = new Map(sums.map(item => [item.accountId, item._sum.amount ?? zero]))
    return { total: await db.financeCashAccount.count({ where }), rows: accounts.map(a => ({ id: a.id, title: a.name,
      date: dayString(a.openedOn), ...amountWithCurrency(a.currency, a.opening.plus(balances.get(a.id) ?? zero)) })) }
  }
  if (q.area === 'suppliers') {
    const where = { bookId, name: text }
    const items = await db.financeCashSupplier.findMany({ where, ...page, orderBy: [{ name: 'asc' }, { id: 'asc' }] })
    return { total: await db.financeCashSupplier.count({ where }),
      rows: items.map(s => ({ id: s.id, title: s.name, reference: s.reference })) }
  }
  if (q.area === 'receipts') {
    const where = { bookId, label: text, issuedOn: dates }
    const items = await db.financeCashReceipt.findMany({ where, ...page, orderBy: [{ issuedOn: 'desc' }, { id: 'asc' }],
      select: { id: true, label: true, issuedOn: true, amount: true, currency: true, filename: true,
        supplier: { select: { name: true } }, entries: { select: { id: true }, take: 1 } } })
    return { total: await db.financeCashReceipt.count({ where }), rows: items.map(r => ({ id: r.id, title: r.label,
      date: dayString(r.issuedOn), filename: r.filename, reference: r.supplier?.name, matched: r.entries.length > 0,
      ...amountWithCurrency(r.currency, r.amount) })) }
  }
  const scope = { bookId, accountId: q.accountId }
  const where = { ...scope, bookedOn: dates, description: text }
  const account = { select: { name: true, currency: true } }
  if (q.area === 'transactions') {
    const transactions = { ...where, ...(q.categoryId || q.tagId ? { classification: {
      categoryIds: q.categoryId ? { has: q.categoryId } : undefined,
      tagIds: q.tagId ? { has: q.tagId } : undefined,
    } } : {}) }
    const items = await db.financeCashEntry.findMany({ where: transactions, ...page, orderBy: [...newest], include: {
      account, matchedLine: { select: { id: true } }, supplier: { select: { name: true } } } })
    return { total: await db.financeCashEntry.count({ where: transactions }),
      rows: items.map(r => ({ id: r.id, title: r.description,
      date: dayString(r.bookedOn), account: r.account.name, accountId: r.accountId, reference: r.supplier?.name,
      matched: Boolean(r.matchedLine), ...amountWithCurrency(r.account.currency, r.amount) })) }
  }
  if (q.area === 'reconciliation') {
    const items = await db.financeCashStatementLine.findMany({ where, ...page,
      orderBy: [...newest], include: { account } })
    return { total: await db.financeCashStatementLine.count({ where }), rows: items.map(r => ({ id: r.id,
      title: r.description, date: dayString(r.bookedOn), account: r.account.name, accountId: r.accountId,
      entryId: r.entryId, reference: r.externalId, matched: Boolean(r.entryId),
      ...amountWithCurrency(r.account.currency, r.amount) })) }
  }
  if (q.area === 'schedules') {
    const where = { ...scope, description: text }
    const items = await db.financeCashSchedule.findMany({ where, ...page, orderBy: [{ nextOn: 'asc' }, { id: 'asc' }], include: { account } })
    return { total: await db.financeCashSchedule.count({ where }),
      rows: items.map(r => ({ id: r.id, title: r.description,
      nextDate: r.nextOn ? dayString(r.nextOn) : null, unit: r.unit, interval: r.interval, account: r.account.name,
      accountId: r.accountId, ...amountWithCurrency(r.account.currency, r.amount) })) }
  }
  if (q.area === 'reports') {
    // Sum the complete period in SQL. Internal transfers must never inflate team income or spending.
    const totals = await db.$queryRaw<{ currency: string; incoming: Prisma.Decimal; outgoing: Prisma.Decimal }[]>(Prisma.sql`
      SELECT a.currency, COALESCE(sum(e.amount) FILTER (WHERE e.amount > 0),0) AS incoming,
        -COALESCE(sum(e.amount) FILTER (WHERE e.amount < 0),0) AS outgoing
      FROM finance_cash_entries e JOIN finance_cash_accounts a ON a.id=e.account_id AND a.book_id=e.book_id
      WHERE e.book_id=${bookId}::uuid AND e.transfer_key IS NULL
      ${q.accountId ? Prisma.sql`AND a.id=${q.accountId}::uuid` : Prisma.empty}
      ${q.since ? Prisma.sql`AND e.booked_on >= ${cashDate(q.since)}::date` : Prisma.empty}
      ${q.until ? Prisma.sql`AND e.booked_on <= ${cashDate(q.until)}::date` : Prisma.empty}
      GROUP BY a.currency ORDER BY a.currency`)
    return { total: totals.length, rows: q.page > 1 ? [] : totals.map(r => ({ id: r.currency, title: r.currency,
      incoming: cashAmount(cashCurrency(r.currency), r.incoming),
      outgoing: cashAmount(cashCurrency(r.currency), r.outgoing),
      ...amountWithCurrency(r.currency, r.incoming.minus(r.outgoing)) })) }
  }
  return { total: 0, rows: [] }
}
