import { Prisma } from '@prisma/client'
import { FINANCE_CASH_PAGE_SIZE, type FinanceCashQuery } from '@nessie/schemas/finance-cash'
import { amountWithCurrency, cashAmount, cashCurrency, cashDate, dayString } from './values.js'

import { readCashAccounts, readCashMovements, type CashRowsResult } from './account-read.js'
import { loadCashAccount } from './accounts.js'
import { readBankReconciliation } from './bank-statements.js'

import { readCashTemplates } from './cash-templates.js'
import { readCashSchedules } from './schedules.js'
type Db = Prisma.TransactionClient

export async function cashRows(db: Db, bookId: string, q: FinanceCashQuery): Promise<CashRowsResult> {
  const page = { skip: (q.page - 1) * FINANCE_CASH_PAGE_SIZE, take: FINANCE_CASH_PAGE_SIZE }
  const text = q.search ? { contains: q.search, mode: 'insensitive' as const } : undefined
  const dates = q.since || q.until ? { gte: q.since ? cashDate(q.since) : undefined,
    lte: q.until ? cashDate(q.until) : undefined } : undefined
  if (q.area === 'templates') return readCashTemplates(db, bookId, q, page)
  if (q.area === 'accounts') return readCashAccounts(db, bookId, q, text)
  if (q.area === 'suppliers') {
    const where = { bookId, name: text }
    const [items, total] = await Promise.all([
      db.financeCashSupplier.findMany({ where, ...page, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      db.financeCashSupplier.count({ where }),
    ])
    return { total, rows: items.map(s => ({ id: s.id, title: s.name, reference: s.reference })) }
  }
  if (q.area === 'receipts') {
    const criteria = { bookId, issuedOn: dates,
      ...(text && { OR: [{ label: text }, { receiptNumber: text }, { supplier: { name: text } }] }) }
    const awaiting = { voidedAt: null, entries: { none: {} } }
    const selectedReceiptStatus = q.receiptStatus === 'auto'
      ? (await db.financeCashReceipt.findFirst({ where: { ...criteria, ...awaiting }, select: { id: true } }) ? 'unposted' : undefined)
      : q.receiptStatus
    const state = selectedReceiptStatus === 'voided' ? { voidedAt: { not: null } }
      : selectedReceiptStatus === 'posted' ? { voidedAt: null, entries: { some: {} } }
        : selectedReceiptStatus === 'unposted' ? awaiting : {}
    const where = { ...criteria, ...state }
    const [items, total] = await Promise.all([
      db.financeCashReceipt.findMany({ where, ...page, orderBy: [{ issuedOn: 'desc' }, { id: 'asc' }],
        select: { id: true, label: true, issuedOn: true, amount: true, currency: true, filename: true, voidedAt: true,
          supplier: { select: { name: true } }, entries: { select: { id: true }, take: 1 },
          payableBill: { select: { id: true, supplierId: true } } } }),
      db.financeCashReceipt.count({ where }),
    ])
    return { selectedReceiptStatus, total,
      rows: items.map(r => ({ id: r.id, title: r.label,
      date: dayString(r.issuedOn), filename: r.filename, reference: r.supplier?.name, matched: r.entries.length > 0,
      payableBill: r.payableBill ?? undefined,
      receiptStatus: r.voidedAt ? 'voided' : r.entries.length ? 'posted' : 'unposted',
      ...amountWithCurrency(r.currency, r.amount) })) }
  }
  const scope = { bookId, accountId: q.accountId }
  const where = { ...scope, bookedOn: dates, description: text,
    classification: q.categoryId || q.tagId ? {
      categoryIds: q.categoryId ? { has: q.categoryId } : undefined,
      tagIds: q.tagId ? { has: q.tagId } : undefined,
    } : undefined }
  if (q.area === 'transactions') return readCashMovements(db, bookId, q, where)
  if (q.area === 'reconciliation') {
    const [account, result] = await Promise.all([
      q.accountId ? loadCashAccount(db, bookId, q.accountId) : Promise.resolve(undefined),
      readBankReconciliation(db, bookId, q),
    ])
    return account ? { ...result, selectedAccount: { id: account.id, title: account.name,
      archived: Boolean(account.archivedAt) } } : result
  }
  if (q.area === 'schedules') {
    const [result, account] = await Promise.all([
      readCashSchedules(db, bookId, q, page),
      q.accountId ? loadCashAccount(db, bookId, q.accountId) : Promise.resolve(undefined),
    ])
    return account ? { ...result, selectedAccount: { id: account.id, title: account.name } } : result
  }
  if (q.area === 'reports') {
    // Keep net arithmetic in PostgreSQL numeric to retain all minor units.
    // A reversal reduces the original flow category on its own booking date.
    const totals = await db.$queryRaw<{
      currency: string; incoming: Prisma.Decimal; outgoing: Prisma.Decimal; net: Prisma.Decimal
    }[]>(Prisma.sql`
      WITH flow AS (
        SELECT a.currency, COALESCE(sum(e.amount) FILTER (WHERE COALESCE(original.amount,e.amount) > 0),0) AS incoming,
          -COALESCE(sum(e.amount) FILTER (WHERE COALESCE(original.amount,e.amount) < 0),0) AS outgoing
        FROM finance_cash_entries e JOIN finance_cash_accounts a ON a.id=e.account_id AND a.book_id=e.book_id
        LEFT JOIN finance_cash_entries original ON original.id=e.reverses_id AND original.account_id=e.account_id
        WHERE e.book_id=${bookId}::uuid AND e.transfer_key IS NULL
        ${q.accountId ? Prisma.sql`AND a.id=${q.accountId}::uuid` : Prisma.empty}
        ${q.since ? Prisma.sql`AND e.booked_on >= ${cashDate(q.since)}::date` : Prisma.empty}
        ${q.until ? Prisma.sql`AND e.booked_on <= ${cashDate(q.until)}::date` : Prisma.empty}
        GROUP BY a.currency
      )
      SELECT currency, incoming, outgoing, incoming - outgoing AS net FROM flow ORDER BY currency`)
    return { total: totals.length, rows: q.page > 1 ? [] : totals.map(r => ({ id: r.currency, title: r.currency,
      incoming: cashAmount(cashCurrency(r.currency), r.incoming),
      outgoing: cashAmount(cashCurrency(r.currency), r.outgoing),
      ...amountWithCurrency(r.currency, r.net) })) }
  }
  return { total: 0, rows: [] }
}
