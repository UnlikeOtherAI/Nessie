import type { FinanceSession } from './finance-records'
import { financeField } from './finance-records'
import type { FinanceActor } from './agent-model'
import { agentConversation, defaultExportDraft, withAgent } from './agent-model'
import { receiptMatchesFilter, selectedReceiptIds } from './receipt-collections'
import { currencyCode } from './receipt-model'
import { exportReceipt, type ExportReceipt } from './receipt-export'
import { accountantHandoffRows, captureAccountantHandoff, type AccountantHandoff } from './accountant-handoff'
import { freezeReport, selectFinanceReportSnapshot, type FinanceReportSnapshot } from './report-model'
import { selectFinanceReportScope } from './settings-model'

export type { ExportReceipt } from './receipt-export'
export type ExportSnapshot = { kind: 'receipts'; scope: { from: string; to: string; filter: unknown }
  receiptIds: string[]; rows: ExportReceipt[]; exclusions: { id: string; reason: string; label?: string }[] }
  | { kind: 'report'; report: FinanceReportSnapshot }
  | AccountantHandoff
export type FinanceExport = {
  id: string; actor: FinanceActor; epoch: number; message: string; origin: string
  format: 'CSV' | 'JSON'; columns: 'All columns' | 'Reference only'; requestedScope: string; snapshot: ExportSnapshot
  status: 'ready' | 'failed'; filename: string; mime: string; blob?: Blob
  download: 'idle' | 'saving' | 'requested' | 'failed'
}
export const selectedFinanceExport = (session: FinanceSession): FinanceExport | undefined => {
  const file = session.records.agents.exports[agentConversation(session).exportId ?? '']
  return file?.actor === session.records.agents.actor ? file : undefined
}
export const updateFinanceExport = (session: FinanceSession, file: FinanceExport): FinanceSession =>
  withAgent(session, { exports: { ...session.records.agents.exports, [file.id]: file },
    conversations: { ...session.records.agents.conversations,
      [file.actor]: { ...agentConversation(session, file.actor), exportId: file.id } },
    selectedExportId: file.actor === session.records.agents.actor ? file.id : session.records.agents.selectedExportId })

/** Quote CSV syntax and neutralize formula-capable text. Typed decimal amounts remain numeric. */
export const financeCsvCell = (value: unknown, numeric = false): string => {
  const text = value == null ? '' : String(value)
  const safe = numeric && /^-?\d+(?:\.\d+)?$/.test(text) ? text
    : /^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
const csv = (rows: unknown[][], numericColumns: number[] = []) => '\uFEFF' + rows.map((row, index) =>
  row.map((value, column) => financeCsvCell(value, index > 0 && numericColumns.includes(column))).join(','))
  .join('\r\n') + '\r\n'
export const financeExportText = (file: Pick<FinanceExport, 'format' | 'snapshot' | 'columns'>): string => {
  const snapshot = file.snapshot
  if (snapshot.kind === 'accountant') {
    const rows = accountantHandoffRows(snapshot)
    if (file.format === 'JSON') return JSON.stringify(file.columns === 'Reference only'
      ? rows.map(([kind, id, reference]) => ({ kind, id, reference })) : snapshot, null, 2) + '\n'
    return file.columns === 'Reference only' ? csv([['recordType', 'id', 'reference'],
      ...rows.map(([kind, id, reference]) => [kind, id, reference])])
      : csv([['recordType', 'id', 'reference', 'details'],
        ...rows.map(([kind, id, reference, details]) => [kind, id, reference, JSON.stringify(details)])])
  }
  if (file.format === 'JSON') return JSON.stringify(file.columns === 'Reference only'
    ? snapshot.kind === 'receipts' ? snapshot.rows.map(row => ({ id: row.id, reference: row.values.reference }))
      : { scope: snapshot.report.scope, movementIds: snapshot.report.sourceMovementIds }
    : snapshot, null, 2) + '\n'
  if (file.columns === 'Reference only') return snapshot.kind === 'receipts'
    ? csv([['id', 'reference'], ...snapshot.rows.map(row => [row.id, row.values.reference])])
    : csv([['sourceId'], ...snapshot.report.sourceMovementIds.map(id => [id])])
  if (snapshot.kind === 'receipts') return csv([
    ['id', 'revision', 'supplier', 'date', 'reference', 'net', 'tax', 'total', 'currency', 'category', 'status', 'sourceId',
      'type', 'documentSign', 'due', 'tags', 'taxTreatment', 'supplierId', 'movementId', 'filename',
      'lines', 'history', 'sources', 'taxDocument', 'details'],
    ...snapshot.rows.map(row => [row.id, row.revision, row.values.supplier, row.values.date, row.values.reference,
      row.values.net, row.values.tax, row.values.total, currencyCode(row.values.currency), row.values.category,
      row.status, row.sourceId, row.values.type, row.documentSign,
      row.values.due, row.values.tags, row.values.taxTreatment, row.values.supplierId, row.movementId, row.filename,
      JSON.stringify(row.lines), JSON.stringify(row.history), JSON.stringify(row.sources),
      JSON.stringify(row.document), JSON.stringify(row)]),
  ], [1, 5, 6, 7, 13])
  const report = snapshot.report
  return csv([
    ['recordType', 'sourceId', 'revision', 'date', 'name', 'accountId', 'account', 'originalAmount', 'originalCurrency',
      'originalMinor', 'reportCurrency', 'convertedMinor', 'exclusion', 'details'],
    ['report', '', '', '', '', '', '', '', '', '', report.scope.currency, '', '', JSON.stringify({ scope: report.scope,
      basis: report.basis, financialYear: report.financialYear, totals: report.totals,
      categories: report.categories })],
    ...report.sources.map(row => ['movement', row.movementId, row.revision, row.date, row.payee, row.accountId, row.account,
      row.originalAmount, row.currency, row.originalMinor, report.scope.currency, row.convertedMinor, row.exclusion,
      JSON.stringify({ kind: row.kind, reference: row.reference, correctionOf: row.correctionOf,
        transferId: row.transferId, receiptIds: row.receiptIds, allocationIds: row.allocationIds,
        allocations: row.allocations, conversion: row.conversion, tags: row.tags })]),
    ...report.balances.map(row => ['balance', row.accountId, '', report.scope.to, row.account, row.accountId, row.account,
      '', row.currency, row.minor, '', '', '', JSON.stringify(row)]),
    ...report.activity.map(row => ['activity', '', '', row.date, '', '', '', '', '', '', '', '', '', JSON.stringify(row)]),
  ], [2, 7, 9, 11])
}
export const buildFinanceExport = (file: FinanceExport): FinanceExport => {
  try { return { ...file, status: 'ready', blob: new Blob([financeExportText(file)], { type: file.mime }) } }
  catch { return { ...file, status: 'failed', blob: undefined } }
}
export const captureFinanceExport = (session: FinanceSession): { session: FinanceSession; ok: boolean } => {
  const agents = session.records.agents, draft = agents.exportDraft ?? defaultExportDraft()
  const fail = (key: string) => ({ ok: false, session: withAgent(session, { error: { screen: 'agent_export', key } }) })
  if (!['CSV', 'JSON'].includes(draft.format)) return fail('unsupportedFormat')
  if (!['All columns', 'Reference only'].includes(draft.columns)) return fail('exportChoice')
  let snapshot: ExportSnapshot
  if (draft.scope === 'Accountant handoff') {
    if (draft.columns !== 'All columns') return fail('exportChoice')
    const current = draft.report?.scope ?? session.records.reports.current?.scope ?? selectFinanceReportScope(session)
    const { from, to, currency, yearStart, yearStartDay, timezone } = current
    snapshot = captureAccountantHandoff(session, { from, to, currency, yearStart, yearStartDay, timezone })
  } else if (draft.scope === 'All matching transactions' || draft.scope === 'Current report') {
    // Both paths consume the report authority. The query is committed when the person opens this task.
    const report = draft.report ?? selectFinanceReportSnapshot(session, session.records.reports.current?.scope)
    snapshot = { kind: 'report', report }
    if (!report.sourceMovementIds.length) return fail('emptySelection')
  } else if (['Ready receipts matching this filter', 'Only my selected receipts'].includes(draft.scope)) {
    const scope = session.records.reports.current?.scope ?? selectFinanceReportScope(session)
    const selected = draft.scope === 'Only my selected receipts'
    const ids = selected ? selectedReceiptIds(session) : Object.values(session.records.receipts.byId)
      .filter(row => row.values.date >= scope.from && row.values.date <= scope.to && receiptMatchesFilter(row, session))
      .map(row => row.id)
    const candidates = ids.flatMap(id => {
      const row = session.records.receipts.byId[id]
      return row ? [row] : []
    })
    const rows = candidates.filter(row => selected ? ['Ready', 'Needs review'].includes(row.status) : row.status === 'Ready')
    if (!rows.length) return fail('emptySelection')
    snapshot = { kind: 'receipts', scope: { from: scope.from, to: scope.to, filter: session.records.receipts.filter ?? null },
      receiptIds: rows.map(row => row.id), rows: rows.map(exportReceipt),
      exclusions: candidates.filter(row => !rows.includes(row)).map(row => ({ id: row.id, reason: row.status,
        label: [row.values.supplier, row.values.reference].filter(Boolean).join(' · ') })) }
  } else return fail('exportChoice')
  const id = `finance-export-${session.epoch}-${agents.nextId}`, format = draft.format as FinanceExport['format']
  const file = buildFinanceExport({ id, actor: agents.actor, epoch: session.epoch,
    message: draft.origin === 'agent_report_request' ? financeField(session, 'agent_report_request', 'input_3145',
      'Explain the difference and include the source transactions.')
      : ['agent_request', 'agent_personal'].includes(draft.origin) ? agentConversation(session).draft : '',
    origin: draft.origin, format, columns: draft.columns as FinanceExport['columns'], requestedScope: draft.scope,
    snapshot: freezeReport(structuredClone(snapshot)), status: 'failed', download: 'idle',
    filename: `${id}.${format === 'CSV' ? 'csv' : 'json'}`,
    mime: format === 'CSV' ? 'text/csv;charset=utf-8' : 'application/json' })
  return { ok: true, session: updateFinanceExport(withAgent(session, { nextId: agents.nextId + 1,
    error: undefined, exportDraft: undefined }), file) }
}
