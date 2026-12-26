import { Prisma, type PrismaClient } from '@prisma/client'
import { cashBusinessDate } from '@nessie/schemas/finance-cash'
import {
  FinanceCashExportSnapshotSchema, FinanceCashHomeSchema, FinanceCashOverviewSchema, FinanceCashReportPageSchema,
  type FinanceCashExportSnapshot, type FinanceReportPeriod,
} from '@nessie/schemas/finance-cash-reports'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canUseFinanceCashAction } from '../finance-cash/service.js'
import { cashAmount, FinanceCashError } from '../finance-cash/values.js'
import { financeBookKeyWhere, resolveFinanceBookScope, type FinanceBookKeyScope, type FinanceEntityRef } from '../finance-entities/scope.js'
import { FinanceNativeAccessError, prepareFinanceNativeAccess, type PreparedFinanceNativeAccess } from '../finance-native-access.js'
import { cashBalances, cashPeriodSources, cashReportPeriodKey } from './read.js'
import {
  exportReceivables, exportStatements, prepareReceivableExport, type ReadCashReportPayables,
} from './sections.js'

type Scope = FinanceBookKeyScope
const bookFor = (tx: Prisma.TransactionClient, scope: Scope) => tx.financeCashBook.findUnique({
  where: financeBookKeyWhere(scope), select: { id: true, reportingTimezone: true },
})
const nativeLedgerFor = (tx: Prisma.TransactionClient, scope: Scope) => tx.financeNativeLedger.findUnique({
  where: financeBookKeyWhere(scope), select: { id: true },
})
const reportHeader = (scope: Scope, period: FinanceReportPeriod) => ({
  organizationId: scope.organizationId, teamId: scope.teamId, period,
})
const emptyPeriod = (period: FinanceReportPeriod) => {
  const zero = period.currency ? cashAmount(period.currency, new Prisma.Decimal(0)) : '0'
  return {
    sources: [], total: 0, totals: [], excludedMissingRate: 0, excludedOutOfRange: 0,
    reporting: period.currency ? { currency: period.currency, incoming: zero, outgoing: zero, net: zero } : null,
  }
}
const exportMetadata = (row: { id: string; savedAt: Date }) => ({ id: row.id, savedAt: row.savedAt.toISOString() })
// Native ledger presence and population outcomes also convey data from that ledger.
const cashOnlyExports: Prisma.FinanceCashReportExportWhereInput = {
  receivablesIncluded: false,
  payload: { path: ['excludedSections'], array_contains: [{ section: 'receivables', reason: 'not_admitted' }] },
}
const usesReceivableAuthority = (snapshot: FinanceCashExportSnapshot) => Boolean(snapshot.receivables)
  || snapshot.excludedSections.some(section => section.section === 'receivables' && section.reason !== 'not_admitted')

async function recheckReceivableExport(db: PrismaClient, admissions: PreparedFinanceNativeAccess[]) {
  try {
    for (const access of admissions) await access.recheckDelivery(db)
    return true
  } catch (error) {
    if (error instanceof FinanceNativeAccessError
      && (error.reason === 'policy_denied' || error.reason === 'approval_required')) return false
    throw error
  }
}

async function requireReceivableExportDelivery(db: PrismaClient, admissions: PreparedFinanceNativeAccess[]) {
  if (!await recheckReceivableExport(db, admissions)) throw new FinanceCashError('not_found')
}

export async function readCashHome(db: PrismaClient, scope: Scope) {
  return db.$transaction(async tx => {
    const book = await bookFor(tx, scope)
    const [awaitingEntry, unmatchedLines] = book
      ? await Promise.all([
          tx.financeCashReceipt.count({ where: { bookId: book.id, voidedAt: null, entries: { none: {} } } }),
          tx.financeCashStatementLine.count({ where: { bookId: book.id, entries: { none: {} } } }),
        ])
      : [0, 0]
    return FinanceCashHomeSchema.parse({
      organizationId: scope.organizationId, teamId: scope.teamId,
      started: Boolean(book), awaitingEntry, unmatchedLines,
    })
  }, { isolationLevel: 'RepeatableRead' })
}

export async function readCashOverview(db: PrismaClient, scope: Scope, now = new Date()) {
  return db.$transaction(async tx => {
    const book = await bookFor(tx, scope)
    const through = cashBusinessDate(now, book?.reportingTimezone ?? 'UTC')
    const balances = book ? (await cashBalances(tx, book.id, through)).balances : []
    return FinanceCashOverviewSchema.parse({
      organizationId: scope.organizationId, teamId: scope.teamId, through, balances,
    })
  }, { isolationLevel: 'RepeatableRead' })
}

export async function readCashReport(db: PrismaClient, actor: AuthorizedActionContext, scope: Scope,
  period: FinanceReportPeriod, filter: NonNullable<Parameters<typeof cashPeriodSources>[3]>) {
  const [canCreate, admissions] = await Promise.all([
    canUseFinanceCashAction(db, actor, 'create'),
    prepareReceivableExport(db, actor),
  ])
  const read = (canReadReceivables: boolean) => db.$transaction(async tx => {
    const book = await bookFor(tx, scope)
    const [balancesResult, sources, exports, sourceAvailable] = await Promise.all([
      book ? cashBalances(tx, book.id, period.until) : Promise.resolve({ balances: [] }),
      book ? cashPeriodSources(tx, book.id, period, filter) : Promise.resolve(emptyPeriod(period)),
      book ? tx.financeCashReportExport.findMany({
        where: { bookId: book.id, actorId: actor.actor.actorId, periodKey: cashReportPeriodKey(period),
          ...(canReadReceivables ? {} : cashOnlyExports) },
        orderBy: [{ savedAt: 'desc' }, { id: 'asc' }], take: 10, select: { id: true, savedAt: true },
      }) : Promise.resolve([]),
      book ? Promise.resolve(book) : (canReadReceivables ? nativeLedgerFor(tx, scope) : Promise.resolve(null)),
    ])
    return FinanceCashReportPageSchema.parse({ ...reportHeader(scope, period), ...sources,
      balances: balancesResult.balances, page: filter.page,
      canExport: Boolean(sourceAvailable && canCreate), exports: exports.map(exportMetadata) })
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 })
  if (!admissions) return read(false)
  let result: Awaited<ReturnType<typeof read>>
  try { result = await read(true) }
  catch (error) {
    if (!await recheckReceivableExport(db, admissions)) return read(false)
    throw error
  }
  return await recheckReceivableExport(db, admissions) ? result : read(false)
}

export async function freezeCashReport(db: PrismaClient, actor: AuthorizedActionContext, key: string,
  period: FinanceReportPeriod, readPayables?: ReadCashReportPayables, entityRef?: FinanceEntityRef) {
  const view = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'view' })
  const create = await prepareFinanceNativeAccess(db, actor, { resourceType: 'finance_cash', action: 'create' },
    undefined, { pairedPreparation: true })
  const { organizationId, teamId, sponsorUserId: actorId } = create
  const periodKey = cashReportPeriodKey(period)
  const receivableAccess = await prepareReceivableExport(db, actor)
  let usedReceivableAuthority = false
  try {
    return await db.$transaction(async tx => {
      // Same write lock as cash postings and rate replacements, including first creation of a book.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'finance-cash:' + organizationId + ':' + teamId},0))`
      for (const access of [create, view, ...(receivableAccess ?? [])]) await access.lockForCommit(tx)
      await view.consume(tx)
      await create.consume(tx)
      const { entityId, ...scope } = await resolveFinanceBookScope(tx, { organizationId, teamId, ...entityRef })
      let book = await bookFor(tx, scope)
      if (!book) {
        if (!receivableAccess) throw new FinanceCashError('not_found')
        for (const access of receivableAccess) await access.consume(tx)
        usedReceivableAuthority = true
        if (!await nativeLedgerFor(tx, scope)) throw new FinanceCashError('not_found')
        book = await tx.financeCashBook.create({
          data: { ...scope, entityId }, select: { id: true, reportingTimezone: true },
        })
      }
      const existing = await tx.financeCashReportExport.findUnique({
        where: { bookId_actorId_commandKey: { bookId: book.id, actorId, commandKey: key } },
        select: { id: true, payload: true, periodKey: true },
      })
      if (existing) {
        if (usesReceivableAuthority(FinanceCashExportSnapshotSchema.parse(existing.payload))) {
          if (!receivableAccess) throw new FinanceCashError('not_found')
          for (const access of receivableAccess) await access.consume(tx)
          usedReceivableAuthority = true
        }
        if (existing.periodKey !== periodKey) throw new FinanceCashError('conflict')
        return { key, resultId: existing.id }
      }
      for (const access of receivableAccess ?? []) await access.consume(tx)
      usedReceivableAuthority = Boolean(receivableAccess)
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
    if (usedReceivableAuthority && receivableAccess) await requireReceivableExportDelivery(db, receivableAccess)
  }
}

export async function readFrozenCashReport(db: PrismaClient, scope: Scope, actor: AuthorizedActionContext, id: string,
  beforeRelease?: (check: () => Promise<void>) => void) {
  const actorId = actor.actor.actorId
  const result = await db.financeCashReportExport.findFirst({
    where: { id, actorId, book: scope }, select: { payload: true },
  })
  if (!result) throw new FinanceCashError('not_found')
  return protectFrozenCashReportSources(db, scope, actor, result.payload, beforeRelease)
}

/** A caller must locate the export under its own authority before checking these retained sources. */
export async function protectFrozenCashReportSources(db: PrismaClient, scope: Scope, actor: AuthorizedActionContext,
  payload: Prisma.JsonValue, beforeRelease?: (check: () => Promise<void>) => void) {
  const snapshot = FinanceCashExportSnapshotSchema.parse(payload)
  if (snapshot.organizationId !== scope.organizationId || snapshot.teamId !== scope.teamId)
    throw new FinanceCashError('not_found')
  if (usesReceivableAuthority(snapshot)) {
    const admissions = await prepareReceivableExport(db, actor)
    if (!admissions) throw new FinanceCashError('not_found')
    const recheck = async () => {
      try {
        if (snapshot.receivables) {
          const ledger = await db.financeNativeLedger.findFirst({
            where: { ...scope, id: snapshot.receivables.ledgerId }, select: { id: true },
          })
          if (!ledger) throw new FinanceCashError('not_found')
        }
      } finally { await requireReceivableExportDelivery(db, admissions) }
    }
    await recheck()
    beforeRelease?.(recheck)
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
    originalSource: statement.filename ? '/api/v1/finance/cash/statements/' + statement.id + '/original' : null,
  })), receivables: snapshot.receivables && {
    ...snapshot.receivables, invoices: snapshot.receivables.invoices.map(invoice => ({
      ...invoice, source: '/finance/live/invoices/' + invoice.id,
    })),
  }, payables: snapshot.payables?.map(bill => ({ ...bill,
    source: cashPath + '/suppliers/' + bill.supplierId + '?bill=' + encodeURIComponent(bill.id),
    receiptSource: bill.receiptId ? cashPath + '/receipts/' + bill.receiptId : null,
  })) ?? null }
}
