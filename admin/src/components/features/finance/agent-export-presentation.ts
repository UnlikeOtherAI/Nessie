import { financeParagraph, type FinanceSession } from './finance-records'
import { agentComposer, defaultExportDraft } from './agent-model'
import { selectedFinanceExport } from './agent-export-model'
import { accountantHandoffRows } from './accountant-handoff'
import { agentBack, agentBody, agentButton, agentFacts, agentTable, agentText } from './agent-presentation-nodes'
import { agentReportSummary } from './agent-report-summary'
import { ledgerAmount } from './ledger-model'
import { receiptMoney } from './receipt-model'
import type { MockNode, MockScreen } from './mock-types'

const scopes = ['Ready receipts matching this filter', 'Only my selected receipts', 'All matching transactions',
  'Current report', 'Accountant handoff']
export const projectAgentExport = (source: MockScreen, screen: string,
  session: FinanceSession): MockScreen | undefined => {
  if (!['agent_export', 'agent_export_running', 'agent_export_done', 'agent_export_failed', 'agent_file',
    'agent_file_downloaded'].includes(screen)) return undefined
  const agents = session.records.agents, file = selectedFinanceExport(session)
  const composer = agentComposer(file?.actor ?? agents.actor)
  if (screen === 'agent_export') {
    const draft = agents.exportDraft ?? defaultExportDraft()
    const field = (id: string, key: string, options: string[], optionKeys: string[]): MockNode => ({ id, component: 'select',
      props: { labelKey: `agentTasks.${key}`, options, optionKeys: Object.fromEntries(options.map((value, index) =>
        [value, `agentTasks.${optionKeys[index]}`])) } })
    return agentBody(agentBack(source, draft.origin), [agentText('agent-export-help', 'fileHelp'),
      field('select_1671', 'records', scopes,
        ['readyReceipts', 'selectedReceipts', 'matchingTransactions', 'currentReport', 'accountantHandoff']),
      ...draft.scope === 'Accountant handoff' ? [agentText('accountant-handoff-help', 'handoffHelp')] : [],
      field('input_1672', 'format', ['CSV', 'JSON', 'XLSX', 'PDF'], ['csv', 'json', 'xlsx', 'pdf']),
      ...draft.scope !== 'Accountant handoff' ? [field('agent-export-columns', 'columns',
        ['All columns', 'Reference only'], ['allColumns', 'referenceOnly'])] : [],
      agentButton('button_1676', 'cancel', draft.origin), agentButton('button_1675', 'createFile', 'agent_export_running', true)])
  }
  if (!file) return agentBody(agentBack(source, composer), [agentText('agent-file-missing', 'noFile'),
    agentButton('agent-file-new', 'requestFile', 'agent_export')])
  const snapshot = file.snapshot, body: MockNode[] = [agentFacts('agent-file-facts', [
    ['actor', file.actor], ['requestId', file.id], ['filename', file.filename], ['format', file.format],
    ['bytes', String(file.blob?.size ?? 0)], ['requestedAction', file.message || '—'],
  ])]
  if (snapshot.kind === 'accountant') {
    body.push(agentText('accountant-handoff-readback', 'handoffHelp'),
      financeParagraph('accountant-handoff-period', `${snapshot.scope.from}–${snapshot.scope.to}`))
    if (screen === 'agent_file') body.push(agentTable('table_2399', ['recordType', 'source', 'reference'],
      accountantHandoffRows(snapshot).map(([kind, id, reference]) => [kind, id, reference])))
  } else if (snapshot.kind === 'report') {
    const report = snapshot.report
    body.push(...agentReportSummary(report))
    if (screen === 'agent_file') body.push(agentTable('table_2399', file.columns === 'Reference only'
      ? ['source'] : ['source', 'date', 'original', 'converted'],
      report.sources.map(row => file.columns === 'Reference only' ? [row.movementId]
        : [row.movementId, row.date, `${row.originalAmount} ${row.currency}`,
        row.convertedMinor === undefined ? '—'
          : `${ledgerAmount(row.convertedMinor, report.scope.currency)} ${report.scope.currency}`]),
      ['original', 'converted']))
  } else {
    body.push(financeParagraph('agent-file-period', `${snapshot.scope.from}–${snapshot.scope.to}`),
      financeParagraph('agent-file-selection', snapshot.receiptIds.join(', ')),
      ...snapshot.exclusions.map(row => financeParagraph(`agent-file-exclusion-${row.id}`, `${row.id} · ${row.reason}`)))
    if (screen === 'agent_file') body.push(agentTable('table_2399', file.columns === 'Reference only'
      ? ['source', 'reference'] : ['supplier', 'date', 'reference', 'recordType', 'documentSign', 'net', 'tax', 'total', 'currency'], snapshot.rows.map(row =>
      file.columns === 'Reference only' ? [row.id, row.values.reference]
        : [row.values.supplier, row.values.date, row.values.reference, row.values.type, String(row.documentSign),
          ...[row.values.net, row.values.tax, row.values.total].map(value => value
            ? `${row.documentSign === -1 && Number(value) !== 0 ? '−' : ''}${value}` : '—'),
          row.values.currency.slice(0, 3)]), ['net', 'tax', 'total']),
      ...snapshot.rows.map(row => financeParagraph(`agent-file-row-${row.id}`,
        `${row.id} · ${row.values.reference} · ${receiptMoney(row.documentSign === -1 && row.values.total
          ? `-${row.values.total}` : row.values.total, row.values.currency)} · revision ${row.revision}`)))
  }
  if (file.status === 'failed') body.push(agentText('agent-export-failed', 'fileFailed'),
    agentButton('button_1705', 'retryRequest', 'agent_export_running', true))
  else if (screen === 'agent_file' || screen === 'agent_file_downloaded') {
    body.push(agentText('agent-download-status', file.download === 'failed' ? 'downloadFailed'
      : file.download === 'requested' ? 'downloadRequested' : 'fileReady'),
    agentButton('agent-export-preview', 'previewBytes', screen),
    agentButton('button_1696', file.download === 'failed' ? 'retryDownload' : 'downloadFile', 'agent_file_downloaded', true),
    agentButton('button_1697', 'returnToResult', 'agent_export_done'))
  } else body.push(agentText('agent-file-ready', 'fileReady'), agentButton('section_1689', 'previewFile', 'agent_file', true),
    agentButton('button_1691', 'reviewSources', 'agent_file'), agentButton('button_1690', 'anotherFile', 'agent_export'))
  body.push(agentButton('button_1701', 'continueConversation', composer))
  return agentBody(agentBack(source, screen === 'agent_file' ? 'agent_export_done' : composer), body)
}
