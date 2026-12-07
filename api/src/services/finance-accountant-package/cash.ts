import type { AccountantSource } from '@nessie/schemas/finance-cash-reports'
import { cashAmount, cashCurrency, cashDate, dayString, FinanceCashError } from '../finance-cash/values.js'
import { receiptFileSha256 } from '../finance-cash/receipts.js'
import { readReceiptLines } from '../finance-cash/receipt-lines.js'
import { cashBalances, cashPeriodSources } from '../finance-cash-reports/read.js'
import { exportStatements } from '../finance-cash-reports/sections.js'
import { readCashReportPayables } from '../finance-payables/service.js'
import type { PackageEvidence, ReadDb } from './evidence.js'

export async function collectCash(tx: ReadDb, book: { id: string; currency: string | null }, result: PackageEvidence,
  included: Set<AccountantSource>) {
  const { period, rows } = result
  const bookId = book.id
  const currency = book.currency ? cashCurrency(book.currency) : undefined
  Object.assign(result.boundaries, { cashBookId: bookId, reportingCurrency: currency ?? null })
  if (included.has('accounts')) {
    const closing = await cashBalances(tx, bookId, period.until)
    const opening = await cashBalances(tx, bookId, period.since, 'before')
    const before = new Map(opening.accounts.map(a => [a.id, a.balance]))
    rows.accounts = closing.accounts.map(a => ({ ...a, periodOpening: before.get(a.id) ?? null }))
  }
  if (included.has('movements') || included.has('receipts')) {
    const cash = await cashPeriodSources(tx, bookId, { ...period, currency })
    rows.movements = cash.sources.map(({ rate, ...row }) => ({
      ...row, reportCurrency: currency ?? null, rate: rate?.rate ?? null, rateDate: rate?.date ?? null,
      rateSource: rate?.source ?? null, rateRevision: rate?.revision ?? null,
    }))
    for (const row of cash.sources) if (row.exclusion) result.gaps.push({ source: 'movements', id: row.id, reason: row.exclusion })
  }
  const dates = { gte: cashDate(period.since), lte: cashDate(period.until) }
  if (included.has('payables') || included.has('receipts')) {
    const bills = await readCashReportPayables(tx, bookId, period.until)
    rows.payables = bills.filter(b => b.issuedOn >= period.since || /[1-9]/.test(b.outstanding)
      || b.voidedOn && b.voidedOn >= period.since)
  }
  if (included.has('receipts')) {
    const receiptIds = [...new Set([...rows.movements, ...rows.payables].flatMap(row =>
      typeof row.receiptId === 'string' ? [row.receiptId] : []))]
    const receipts = await tx.financeCashReceipt.findMany({
      where: { bookId, OR: [{ issuedOn: dates }, { id: { in: receiptIds } }] },
      orderBy: [{ issuedOn: 'asc' }, { id: 'asc' }], take: 10001,
      select: { id: true, issuedOn: true, receiptNumber: true, label: true, supplierId: true,
        supplier: { select: { name: true } },
        currency: true, amount: true, revision: true, voidedAt: true, filename: true, mime: true, storedSha256: true,
        originalSha256: true, lineEvidence: true, lineTotal: true },
    })
    if (receipts.length > 10000) throw new FinanceCashError('invalid')
    rows.receipts = receipts.map(r => {
      const rc = cashCurrency(r.currency)
      const storedHash = receiptFileSha256(r)
      result.originals.push({ source: 'receipts', id: r.id, filename: r.filename, mime: r.mime, hash: storedHash })
      return { id: r.id, date: dayString(r.issuedOn), number: r.receiptNumber || null, label: r.label, currency: rc,
        amount: cashAmount(rc, r.amount), lines: readReceiptLines(rc, r.lineEvidence, r.lineTotal).rows,
        supplierId: r.supplierId, supplierName: r.supplier?.name ?? null, revision: r.revision,
        voidedAt: r.voidedAt?.toISOString() ?? null, filename: r.filename, mime: r.mime,
        storedHash: storedHash || null }
    })
  }
  if (included.has('statements')) {
    const statements = await exportStatements(tx, bookId, period)
    rows.statements = statements
    for (const s of statements) result.originals.push({ source: 'statements', id: s.id, filename: s.filename ?? 'statement.csv',
      mime: 'text/csv', hash: s.contentHash })
  }
  if (!included.has('bankLines')) return
  const lines = await tx.financeCashStatementLine.findMany({ where: { bookId, bookedOn: dates },
    select: { id: true, accountId: true, statementId: true, bookedOn: true, externalId: true, description: true,
      amount: true, account: { select: { currency: true } }, entries: { select: { id: true }, orderBy: { id: 'asc' } } },
    orderBy: [{ bookedOn: 'asc' }, { id: 'asc' }], take: 10001 })
  if (lines.length > 10000) throw new FinanceCashError('invalid')
  rows.bankLines = lines.map(l => {
    const rc = cashCurrency(l.account.currency)
    return { id: l.id, accountId: l.accountId, statementId: l.statementId, date: dayString(l.bookedOn), currency: rc,
      amount: cashAmount(rc, l.amount), description: l.description, externalId: l.externalId,
      matchedEntryIds: l.entries.map(e => e.id) }
  })
}
