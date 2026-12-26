import {
  FinanceLedgerActivitySchema, FinanceLedgerStatementSchema, type FinanceLedgerActivityQuery,
  type FinanceLedgerStatement, type FinanceLedgerStatementQuery,
} from '@nessie/schemas/finance-general-ledger-statements'
import { useApiClient } from '../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from './finance-page-read'
import { readTeamContentContext, runInAdmittedTeamContent } from '../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../lib/uploads'
import { financeBookPath } from './finance-entities/book-scope'

const base = '/api/v1/finance/general-ledger/reports'
const suffix = ({ from, until, bookId, throughSequence }: FinanceLedgerStatementQuery) =>
  new URLSearchParams({ from, until, ...(bookId && throughSequence !== undefined && { bookId, throughSequence }) })

function assertSelection(report: FinanceLedgerStatementQuery & { organizationId: string; teamId: string },
  selection: FinanceLedgerStatementQuery, admission: ReturnType<typeof useFinancePageAdmission>) {
  if (report.organizationId !== admission.organizationId || report.teamId !== admission.teamId
    || report.from !== selection.from || report.until !== selection.until
    || (selection.bookId && report.bookId !== selection.bookId)
    || (selection.throughSequence !== undefined && report.throughSequence !== selection.throughSequence))
    throw new Error('Finance statement scope')
}

export function useLedgerStatement(selection: FinanceLedgerStatementQuery) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = suffix(selection).toString()
  return useFinancePageRead(['general-ledger', 'statement', query], async () => {
    const payload = await api.get<{ statement: unknown }>(base + '?' + query)
    const statement = FinanceLedgerStatementSchema.nullable().parse(payload.statement)
    if (statement) assertSelection(statement, selection, admission)
    return { statement }
  }, true)
}

export function useLedgerActivity(accountId: string, selection: FinanceLedgerActivityQuery) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  const query = suffix(selection)
  query.set('mode', selection.mode)
  query.set('page', String(selection.page))
  const path = base + '/accounts/' + encodeURIComponent(accountId) + '?' + query.toString()
  return useFinancePageRead(['general-ledger', 'activity', path], async () => {
    const activity = FinanceLedgerActivitySchema.parse(await api.get(path))
    assertSelection(activity, selection, admission)
    if (activity.account.id !== accountId || activity.mode !== selection.mode || activity.page !== selection.page)
      throw new Error('Finance statement activity scope')
    return activity
  }, true)
}

export async function downloadLedgerStatement(report: FinanceLedgerStatement, format: 'csv' | 'json',
  token: string | null, canUse: () => boolean, entityId: string | null) {
  const context = readTeamContentContext()
  await runInAdmittedTeamContent(context, async () => {
    if (!canUse()) throw new Error('Finance statement unavailable')
    const bytes = Uint8Array.from(await readExportBytes(
      financeBookPath(base + '/exports/' + format + '?' + suffix(report).toString(), entityId), token, 32 * 1024 * 1024, context))
    if (!canUse()) throw new Error('Finance statement unavailable')
    const name = 'accounting-statements-' + report.from + '--' + report.until
      + '-seq-' + report.throughSequence + '.' + format
    const type = format === 'csv' ? 'text/csv' : 'application/json'
    await saveDownloadBlob(new Blob([bytes], { type }), name, context)
  })
}
