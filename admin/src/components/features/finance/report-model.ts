import { convertReportMinor, financeReportCurrencies, reportFinancialYear, validYearStart } from './reporting-configuration'
import { selectFinanceRate, validFinanceRate } from './rate-record'
import type { FinanceMovement, FinanceRate, FinanceSession } from './finance-records'
import { accountBalanceMinor, currencyPrecision, financeAccounts, financeMovements, ledgerDate,
  ledgerMinor } from './ledger-model'
import { selectFinanceReportScope, type ReportScope } from './settings-model'

export type ReportQuery = ReportScope & {
  accountIds?: string[]; categories?: string[]; tags?: string[]; currencies?: string[]
  kinds?: NonNullable<FinanceMovement['kind']>[]
  flow?: 'income' | 'spending'
}
export type ReportExclusion = 'missing-rate' | 'invalid-amount' | 'invalid-date' | 'invalid-split'
  | 'transfer' | 'adjustment'
export type ReportSource = {
  movementId: string; revision: number; date: string; accountId: string; account: string
  payee: string; currency: string; originalAmount: string; originalMinor?: number
  kind: NonNullable<FinanceMovement['kind']>; tags: string[]; categoryId?: string
  reference?: string; correctionOf?: string; transferId?: string; receiptIds?: string[]; allocationIds?: string[]
  allocations: { category: string; originalMinor: number; convertedMinor?: number }[]
  conversion?: { from: string; to: string; date: string; rate: string; source: string }
  convertedMinor?: number; exclusion?: ReportExclusion
}
export type FinanceReportSnapshot = {
  version: 1; scope: ReportQuery; basis: 'transaction-date-cash'; sourceMovementIds: string[]
  financialYear: { from: string; to: string } | null
  sources: ReportSource[]; exclusions: { movementId: string; reason: ReportExclusion }[]
  totals: { incomeMinor: number; spendingMinor: number; differenceMinor: number; complete: boolean }
  categories: { category: string; spendingMinor: number; movementIds: string[] }[]
  activity: { date: string; count: number; movementIds: string[] }[]
  balances: { accountId: string; account: string; archived: boolean; currency: string; minor: number
    openingMinor: number; openingDate: string
    movements: { movementId: string; date: string; originalAmount: string; currency: string }[] }[]
}
/** Exact dated pairs only. No nearest-date, inverse, cross-rate or implicit 1:1 conversion. */
export const applicableReportRate = (session: FinanceSession, from: string, to: string,
  date: string): FinanceRate | undefined => {
  const rate = selectFinanceRate(session, from, to, date)
  return rate && validFinanceRate(rate) ? rate : undefined
}
export const reportTags = (value = ''): string[] => value.split(',').map(tag => tag.trim()).filter(Boolean)
export const freezeReport = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeReport)
    Object.freeze(value)
  }
  return value
}
export const validReportQuery = (query: ReportQuery): boolean => ledgerDate(query.from) && ledgerDate(query.to)
  && query.from <= query.to && financeReportCurrencies.some(currency => currency === query.currency)
  && validYearStart(query.yearStart, query.yearStartDay ?? 1)
  && ['Europe/London', 'Europe/Prague', 'UTC'].includes(query.timezone)

const source = (session: FinanceSession, row: FinanceMovement, query: ReportQuery): ReportSource => {
  const originalMinor = ledgerMinor(row.amount, row.currency)
  const result: ReportSource = { movementId: row.id, revision: row.revision ?? 0, date: row.date,
    accountId: row.accountId ?? '', account: row.account, payee: row.payee, currency: row.currency,
    originalAmount: row.amount, originalMinor, kind: row.kind!, ...row.categoryId ? { categoryId: row.categoryId } : {},
    reference: row.reference, ...row.correctionOf ? { correctionOf: row.correctionOf } : {},
    ...row.transferId ? { transferId: row.transferId } : {},
    receiptIds: [...new Set([...(row.evidenceId ? [row.evidenceId] : []),
      ...Object.values(session.records.receipts.byId).filter(receipt => receipt.movementId === row.id)
        .map(receipt => receipt.id)])],
    allocationIds: Object.values(session.records.business.allocations).filter(item => item.movementId === row.id)
      .map(item => item.id), tags: reportTags(row.tags), allocations: [] }
  if (!ledgerDate(row.date)) return { ...result, exclusion: 'invalid-date' }
  if (originalMinor === undefined) return { ...result, exclusion: 'invalid-amount' }
  const allocations = row.splits?.length ? row.splits.map(item => ({ category: item.category,
    originalMinor: ledgerMinor(item.amount, row.currency) })) : [{ category: row.category, originalMinor }]
  // Split editors store positive magnitudes. Refund sign comes from the cash movement, not the allocation.
  if (allocations.some(item => item.originalMinor === undefined || !item.category.trim())
    || row.splits?.length && allocations.reduce((sum, item) => sum + Math.abs(item.originalMinor!), 0)
      !== Math.abs(originalMinor)) return { ...result, exclusion: 'invalid-split' }
  result.allocations = allocations.map(item => ({ category: item.category,
    originalMinor: Math.sign(originalMinor) * Math.abs(item.originalMinor!) }))
  if (row.kind === 'transfer' || row.kind === 'adjustment') return { ...result, exclusion: row.kind }
  const rate = row.currency === query.currency ? undefined : applicableReportRate(session, row.currency,
    query.currency, row.date)
  if (row.currency !== query.currency && !rate) return { ...result, exclusion: 'missing-rate' }
  const convert = (minor: number) => convertReportMinor(minor, currencyPrecision(row.currency),
    currencyPrecision(query.currency), rate?.rate ?? '1')
  const convertedMinor = convert(originalMinor)
  if (!Number.isSafeInteger(convertedMinor)) return { ...result, exclusion: 'invalid-amount' }
  result.convertedMinor = convertedMinor
  if (rate) result.conversion = { ...rate }
  let remainder = convertedMinor
  result.allocations = result.allocations.map((item, index, items) => {
    const minor = index === items.length - 1 ? remainder : convert(item.originalMinor)
    remainder -= minor
    return { ...item, convertedMinor: minor }
  })
  return result
}

/** Public, detached immutable read model for reports and later export/home/agent consumers. */
export const selectFinanceReportSnapshot = (session: FinanceSession,
  query: ReportQuery = selectFinanceReportScope(session)): FinanceReportSnapshot => {
  if (!validReportQuery(query)) throw new Error('Invalid report query')
  const rows = financeMovements(session).filter(row => (!ledgerDate(row.date)
    || row.date >= query.from && row.date <= query.to)
    && (!query.accountIds?.length || query.accountIds.includes(row.accountId ?? ''))
    && (!query.currencies?.length || query.currencies.includes(row.currency))
    && (!query.kinds?.length || query.kinds.includes(row.kind!))
    && (!query.flow || (query.flow === 'income'
      ? row.kind === 'income' || row.kind === 'refund' && Number(row.amount) < 0
      : ['expense', 'fee'].includes(row.kind!) || row.kind === 'refund' && Number(row.amount) >= 0))
    && (!query.tags?.length || query.tags.every(tag => reportTags(row.tags).includes(tag))))
  const sources = rows.map(row => source(session, row, query)).filter(item => !query.categories?.length
    || item.allocations.some(part => query.categories!.includes(part.category)))
  let incomeMinor = 0, spendingMinor = 0
  const categories = new Map<string, { category: string; spendingMinor: number; movementIds: string[] }>()
  for (const item of sources) {
    if (item.exclusion) continue
    for (const allocation of item.allocations) {
      if (query.categories?.length && !query.categories.includes(allocation.category)) continue
      if (item.kind === 'income' || item.kind === 'refund' && item.originalMinor! < 0) incomeMinor += allocation.convertedMinor!
      else {
        spendingMinor -= allocation.convertedMinor!
        const category = categories.get(allocation.category) ?? { category: allocation.category,
          spendingMinor: 0, movementIds: [] }
        category.spendingMinor -= allocation.convertedMinor!
        if (!category.movementIds.includes(item.movementId)) category.movementIds.push(item.movementId)
        categories.set(allocation.category, category)
      }
    }
  }
  if (![incomeMinor, spendingMinor, incomeMinor - spendingMinor].every(Number.isSafeInteger)) {
    throw new Error('Report total exceeds safe precision')
  }
  const dates = [...new Set(sources.filter(item => ledgerDate(item.date)).map(item => item.date))].sort()
  return freezeReport({ version: 1, scope: structuredClone(query), basis: 'transaction-date-cash',
    financialYear: reportFinancialYear(query),
    sourceMovementIds: sources.map(item => item.movementId), sources,
    exclusions: sources.filter(item => item.exclusion).map(item => ({ movementId: item.movementId,
      reason: item.exclusion! })),
    totals: { incomeMinor, spendingMinor, differenceMinor: incomeMinor - spendingMinor,
      complete: !sources.some(item => item.exclusion && !['transfer', 'adjustment'].includes(item.exclusion)) },
    categories: [...categories.values()].sort((a, b) => b.spendingMinor - a.spendingMinor),
    activity: dates.map(date => { const ids = sources.filter(item => item.date === date).map(item => item.movementId)
      return { date, count: ids.length, movementIds: ids } }),
    balances: financeAccounts(session).filter(account => (!query.accountIds?.length
      || query.accountIds.includes(account.id))
      && (!query.currencies?.length || query.currencies.includes(account.currency)))
      .filter(account => account.date <= query.to).map(account => ({ accountId: account.id, account: account.name,
        archived: account.archived, currency: account.currency,
        openingMinor: ledgerMinor(account.opening, account.currency)!, openingDate: account.date,
        movements: financeMovements(session).filter(row => row.accountId === account.id && row.date <= query.to)
          .map(row => ({ movementId: row.id, date: row.date, originalAmount: row.amount, currency: row.currency })),
        minor: accountBalanceMinor(session, account.id, query.to) })),
  })
}
