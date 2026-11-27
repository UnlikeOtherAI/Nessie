import { Prisma, type PrismaClient } from '@prisma/client'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import {
  FinanceCashExportSnapshotSchema, FinanceCashOverviewSchema, FinanceCashReportPageSchema,
  type FinanceCashExportSnapshot, type FinanceReportPeriod,
} from '@nessie/schemas/finance-cash-reports'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { cashAmount, FinanceCashError } from '../finance-cash/values.js'
import { prepareFinanceNativeAccess } from '../finance-native-access.js'
import { cashBalances, cashPeriodSources, cashReportPeriodKey } from './read.js'
import {
  exportReceivables, exportStatements, prepareReceivableExport, type ReadCashReportPayables,
} from './sections.js'

type Scope = { organizationId: string; teamId: string }
const bookFor = (tx: Prisma.TransactionClient, scope: Scope) => tx.financeCashBook.findUnique({
  where: { organizationId_teamId: scope }, select: { id: true, reportingTimezone: true },
})
const nativeLedgerFor = (tx: Prisma.TransactionClient, scope: Scope) => tx.financeNativeLedger.findUnique({
  where: { organizationId_teamId: scope }, select: { id: true },
})
const reportHeader = (scope: Scope, period: FinanceReportPeriod) => ({ ...scope, period })
const emptyPeriod = (period: FinanceReportPeriod) => {
  const zero = period.currency ? cashAmount(period.currency, new Prisma.Decimal(0)) : '0'
  return {
    sources: [], total: 0, totals: [], excludedMissingRate: 0, excludedOutOfRange: 0,
    reporting: period.currency ? { currency: period.currency, incoming: zero, outgoing: zero, net: zero } : null,
  }
}
const exportMetadata = (row: { id: string; savedAt: Date }) => ({ id: row.id, savedAt: row.savedAt.toISOString() })

export async function readCashOverview(db: PrismaClient, scope: Scope, now = new Date()) {
  return db.$transaction(async tx => {
    const book = await bookFor(tx, scope)
    const through = cashBusinessDate(now, book?.reportingTimezone ?? 'UTC')
    const balances = book ? (await cashBalances(tx, book.id, through)).balances : []
    return FinanceCashOverviewSchema.parse({ ...scope, through, balances })
  }, { isolationLevel: 'RepeatableRead' })
}

export async function readCashReport(db: PrismaClient, actor: AuthorizedActionContext, scope: Scope,
  period: FinanceReportPeriod, filter: NonNullable<Parameters<typeof cashPeriodSources>[3]>) {
  const canCreate = await canUseFinanceCashAction(db, actor, 'create')
  const canReadReceivables = canCreate && Boolean(await prepareReceivableExport(db, actor))
  return db.$transaction(async tx => {
    const book = await bookFor(tx, scope)
    const balances = book ? (await cashBalances(tx, book.id, period.until)).balances : []
    const sources = book ? await cashPeriodSources(tx, book.id, period, filter) : emptyPeriod(period)
    const exports = book && canCreate ? await tx.financeCashReportExport.findMany({
      where: { bookId: book.id, actorId: actor.actor.actorId, periodKey: cashReportPeriodKey(period),
        ...(canReadReceivables ? {} : { receivablesIncluded: false }) },
      orderBy: [{ savedAt: 'desc' }, { id: 'asc' }], take: 10, select: { id: true, savedAt: true },
    }) : []
    const sourceAvailable = book || (canReadReceivables ? await nativeLedgerFor(tx, scope) : null)
    return FinanceCashReportPageSchema.parse({ ...reportHeader(scope, period), ...sources, balances, page: filter.page,
      canExport: Boolean(sourceAvailable && canCreate), exports: exports.map(exportMetadata) })
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 })
}

export async function freezeCashReport(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  period: FinanceReportPeriod, readPayables?: ReadCashReportPayables) {
  const view = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const create = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' })
  const { organizationId, teamId, sponsorUserId: actorId } = create
  const scope = { organizationId, teamId }
  const periodKey = cashReportPeriodKey(period)
  const receivableAccess = await prepareReceivableExport(db, actor)
  try {
    return await db.$transaction(async tx => {
      // Same write lock as cash postings and rate replacements, including first creation of a book.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      for (const access of [create, view, ...(receivableAccess ?? [])]) await access.lockForCommit(tx)
      await view.consume(tx)
      await create.consume(tx)
      let book = await bookFor(tx, scope)
      if (!book) {
        if (!receivableAccess) throw new FinanceCashError('not_found')
        for (const access of receivableAccess) await access.consume(tx)
        if (!await nativeLedgerFor(tx, scope)) throw new FinanceCashError('not_found')
        book = await tx.financeCashBook.create({ data: scope, select: { id: true, reportingTimezone: true } })
      }
      const existing = await tx.financeCashReportExport.findUnique({
        where: { bookId_actorId_commandKey: { bookId: book.id, actorId, commandKey: key } },
        select: { id: true, savedAt: true, periodKey: true },
      })
      if (existing) {
        if (existing.periodKey !== periodKey) throw new FinanceCashError('conflict')
        return { key, resultId: existing.id }
      }
      for (const access of receivableAccess ?? []) await access.consume(tx)
      const savedAt = new Date()
      const { sources, totals, reporting, excludedMissingRate, excludedOutOfRange } =
        await cashPeriodSources(tx, book.id, period)
      const closing = await cashBalances(tx, book.id, period.until)
      const opening = await cashBalances(tx, book.id, period.since, 'before')
      const openingAccounts = new Map(opening.accounts.map(account => [account.id, account.balance]))
      const openingCurrencies = new Map(opening.balances.map(balance => [balance.currency, balance.amount]))
      const zero = new Prisma.Decimal(0)
      const accounts = closing.accounts.map(account => ({
        ...account, periodOpening: openingAccounts.get(account.id) ?? cashAmount(account.currency, zero),
      }))
      const periodOpeningBalances = closing.balances.map(({ currency }) => ({
        currency, amount: openingCurrencies.get(currency) ?? cashAmount(currency, zero),
      }))
      const { receivables, excluded } =
        await exportReceivables(tx, scope, period.until, book.reportingTimezone, savedAt, Boolean(receivableAccess))
      const statements = await exportStatements(tx, book.id, period)
      const payables = readPayables ? await readPayables(tx, book.id, period.until) : null
      const excludedSections = [...(excluded ? [excluded] : []),
        ...(!readPayables ? [{ section: 'supplier_bills', reason: 'reader_unavailable' }] : [])]
      const payload = FinanceCashExportSnapshotSchema.parse({
        ...reportHeader(scope, period), balances: closing.balances, accounts, periodOpeningBalances,
        sources, totals, reporting,
        excludedMissingRate, excludedOutOfRange, receivables, statements, payables, excludedSections,
        version: 2, savedAt: savedAt.toISOString(), reportingTimezone: book.reportingTimezone,
      })
      if (Buffer.byteLength(JSON.stringify(payload)) > 8 * 1024 * 1024) throw new FinanceCashError('invalid')
      for (const access of receivableAccess ?? []) await access.consume(tx)
      await view.consume(tx)
      await create.consume(tx)
      const saved = await tx.financeCashReportExport.create({
        data: { bookId: book.id, actorId, commandKey: key, periodKey, payload,
          receivablesIncluded: Boolean(receivables), savedAt }, select: { id: true },
      })
      return { key, resultId: saved.id }
    }, { timeout: 30000 })
  } finally {
    await view.recheckDelivery(db)
    await create.recheckDelivery(db)
  }
}

export async function readFrozenCashReport(db: PrismaClient, scope: Scope, actor: AuthorizedActionContext, id: string) {
  const actorId = actor.actor.actorId
  const result = await db.financeCashReportExport.findFirst({
    where: { id, actorId, book: scope }, select: { payload: true },
  })
  if (!result) throw new FinanceCashError('not_found')
  const snapshot = FinanceCashExportSnapshotSchema.parse(result.payload)
  if (snapshot.organizationId !== scope.organizationId || snapshot.teamId !== scope.teamId)
    throw new FinanceCashError('not_found')
  if (snapshot.receivables) {
    const admissions = await prepareReceivableExport(db, actor)
    if (!admissions) throw new FinanceCashError('not_found')
    try {
      const ledger = await db.financeNativeLedger.findFirst({
        where: { ...scope, id: snapshot.receivables.ledgerId }, select: { id: true },
      })
      if (!ledger) throw new FinanceCashError('not_found')
    } finally {
      for (const access of admissions) await access.recheckDelivery(db)
    }
  }
  return snapshot
}

const cashPath = '/finance/live/cash'
export function cashExportDocument(snapshot: FinanceCashExportSnapshot) {
  return { ...snapshot, accounts: snapshot.accounts.map(account => ({
    ...account, source: cashPath + '/accounts/' + account.id,
  })), sources: snapshot.sources.map(source => ({
    ...source, source: cashPath + '/transactions/' + source.id,
    accountSource: cashPath + '/accounts/' + source.accountId,
    receiptSource: source.receiptId ? cashPath + '/receipts/' + source.receiptId : null,
    originalSource: source.reversesId ? cashPath + '/transactions/' + source.reversesId : null,
  })), statements: snapshot.statements.map(statement => ({
    ...statement, source: cashPath + '/reconciliation/' + statement.id + '?tab=statements',
    originalSource: statement.filename ? '/api/finance/cash/statements/' + statement.id + '/original' : null,
  })), receivables: snapshot.receivables && {
    ...snapshot.receivables, invoices: snapshot.receivables.invoices.map(invoice => ({
      ...invoice, source: '/finance/live/invoices/' + invoice.id,
    })),
  }, payables: snapshot.payables?.map(bill => ({ ...bill,
    source: cashPath + '/suppliers/' + bill.supplierId + '?bill=' + encodeURIComponent(bill.id),
    receiptSource: bill.receiptId ? cashPath + '/receipts/' + bill.receiptId : null,
  })) ?? null }
}
