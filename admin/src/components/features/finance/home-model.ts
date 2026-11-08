import type { FinanceSession } from './finance-records'
import { selectFinanceReportSnapshot } from './report-model'
import { selectInvoice, selectSupplier, settlements, type InvoiceId } from './business-model'
import { statementCandidates } from './ledger-reconciliation'
import type { RetailRecords } from './retail-record'
import { initialRetailRecords } from './retail-record'

export const overviewOptions = ['receipts', 'reconciliation', 'invoices', 'income', 'categories',
  'balances', 'difference', 'activity'] as const
export type OverviewOption = typeof overviewOptions[number]
export type OverviewChoices = Record<OverviewOption, boolean>
export const overviewDefaults = (): OverviewChoices => ({ receipts: true, reconciliation: true, invoices: true,
  income: true, categories: true, balances: false, difference: false, activity: false })
export type HomeEditor = { kind: 'receipt'; id: string; screen: string }
  | { kind: 'invoice'; id: 'inv015'; screen: string }
export type HomeRecords = {
  overview: OverviewChoices; overviewDraft?: OverviewChoices
  recovery?: HomeEditor
  retail: RetailRecords
}
export const initialHomeRecords = (): HomeRecords => ({ overview: overviewDefaults(), retail: initialRetailRecords() })
export const updateHome = (session: FinanceSession, patch: Partial<HomeRecords>): FinanceSession => ({
  ...session, records: { ...session.records, home: { ...session.records.home, ...patch } },
})
export const overviewControl = (id: string): OverviewOption | undefined =>
  overviewOptions[Number(id.replace('checkbox_', '')) - 1062]
export const homeFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const key = screen === 'overview_customise' ? overviewControl(id) : undefined
  return key ? updateHome(session, { overviewDraft: {
    ...session.records.home.overviewDraft ?? session.records.home.overview, [key]: value === 'true',
  } }) : undefined
}
export const homeFieldValues = (session: FinanceSession, screen: string): Record<string, string> =>
  screen === 'overview_customise' ? Object.fromEntries(overviewOptions.map((key, index) =>
    [`checkbox_${1062 + index}`, String((session.records.home.overviewDraft ?? session.records.home.overview)[key])])) : {}

/** Home consumes domain records. Obligations remain separate from the cash snapshot. */
export const selectFinanceHome = (session: FinanceSession) => {
  const report = selectFinanceReportSnapshot(session)
  const receipts = Object.values(session.records.receipts.byId)
    .filter(receipt => receipt.status === 'Needs review')
  const statements = Object.values(session.records.ledger.statements).filter(statement => statement.status !== 'complete')
    .map(statement => ({ statement, candidates: statementCandidates(session, statement) }))
  const invoices = (Object.keys(session.records.business.invoices) as InvoiceId[]).map(id => selectInvoice(session, id))
    .filter(invoice => !invoice.deleted && invoice.status === 'issued')
    .map(invoice => ({ invoice, due: settlements(session, invoice.id).due })).filter(item => item.due > 0)
  const due = Object.fromEntries([...new Set(invoices.map(item => item.invoice.currency))].map(currency => [currency,
    invoices.filter(item => item.invoice.currency === currency).reduce((sum, item) => sum + item.due, 0)]))
  const supplier = selectSupplier(session, 'power')
  return { report, receipts, statements, invoices, due,
    // SP-224 is the business domain's GBP obligation; a supplier preference cannot relabel it.
    supplierDue: supplier ? { supplier, currency: 'GBP', due: settlements(session, 'sp224').due } : undefined }
}
