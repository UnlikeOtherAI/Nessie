import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { analysisDefinition, buildFinanceAnalysis, defaultAnalysis, selectFinanceAnalysis,
  validAnalysis, withReports } from './analysis-model'
import { selectFinanceReportSnapshot } from './report-model'
import { selectFinanceReportScope, withFinanceSettings } from './settings-model'
import { projectReportPages } from './report-presentation'
import { projectRateRecord } from './rate-record'
import { projectCategoryRecord } from './category-record'
import type { MockScreen } from './mock-types'
import { updateCollections } from './collection-model'

export const reduceReportRecord = (command: FinanceCommand, transition: FinanceTransition,
  previous?: FinanceSession): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  if (previous && session.records.reports.current && (session.records.movements !== previous.records.movements
    || session.records.ledger.accounts !== previous.records.ledger.accounts
    || session.records.rates !== previous.records.rates)) session = withReports(session, {
      current: selectFinanceReportSnapshot(session, session.records.reports.current.scope) })
  if (['reports', 'overview'].includes(screen) && destination
    && (destination.startsWith('report_') || destination === 'agent_export')) {
    try { session = withReports(session, { current: selectFinanceReportSnapshot(session), source: undefined }) }
    catch { session = withFinanceSettings(session, { reportError: 'settingsPeriod' }); destination = 'reports' }
  }
  if (screen === 'exchange_rate_edit' && nodeId === 'button_1471' && destination !== screen
    && session.records.reports.current) session = withReports(session, {
      current: selectFinanceReportSnapshot(session, session.records.reports.current.scope) })
  if (nodeId?.startsWith('report-category:')) session = withReports(session, {
    source: { id: `report-source-${session.records.reports.nextSourceId}`,
      category: decodeURIComponent(nodeId.slice('report-category:'.length)), origin: 'report_categories' },
    nextSourceId: session.records.reports.nextSourceId + 1 })
  if (['button_1340', 'button_2867'].includes(nodeId ?? '')) session = withReports(session,
    { source: { id: `report-source-${session.records.reports.nextSourceId}`, origin: screen },
      nextSourceId: session.records.reports.nextSourceId + 1 })
  if (['button_1340', 'button_2867'].includes(nodeId ?? '')) session = updateCollections(session, {
    transactions: { ...session.records.collections.transactions, query: '' } })
  if (nodeId === 'finance-close-report-scope' || destination === session.records.reports.source?.origin) {
    session = withReports(session, { source: undefined })
  }
  if (['accounts', 'overview', 'reports'].includes(screen) && destination === 'transactions'
    || screen === 'accounts' && destination === 'account') session = withReports(session, { source: undefined })
  if (screen === 'analysis' && destination === 'analysis_new') session = withReports(session, {
    analysisDraft: defaultAnalysis(), preview: undefined, analysisError: undefined,
    selectedAnalysisId: `analysis-${session.records.reports.nextId}` })
  if (screen === 'analysis' && destination === 'analysis_chart') session = withReports(session,
    { selectedAnalysisId: nodeId?.startsWith('analysis-open:') ? nodeId.slice('analysis-open:'.length) : 'travel',
      preview: undefined, analysisDraft: undefined })
  if (screen === 'analysis_chart' && destination === 'analysis_new') session = withReports(session,
    { analysisDraft: structuredClone(analysisDefinition(session)), analysisError: undefined })
  if (screen === 'analysis_new' && nodeId === 'button_2119') {
    const definition = analysisDefinition(session)
    if (!validAnalysis(definition)) {
      session = withReports(session, { analysisError: 'analysisInvalid' }); destination = screen
    } else {
      try { session = withReports(session, { preview: buildFinanceAnalysis(session, definition,
        session.records.reports.selectedAnalysisId), analysisError: undefined }) }
      catch { session = withReports(session, { analysisError: 'analysisInvalid' }); destination = screen }
    }
  }
  if (screen === 'analysis_chart' && nodeId === 'button_2124') {
    const reports = session.records.reports
    const result = reports.preview ?? selectFinanceAnalysis(session)
    session = withReports(session, { analyses: { ...reports.analyses,
      [result.id]: result }, preview: undefined, analysisDraft: undefined,
      nextId: reports.analyses[result.id] ? reports.nextId : reports.nextId + 1 })
  }
  if (['analysis_new', 'analysis_chart'].includes(screen) && destination === 'analysis') session = withReports(session,
    { analysisDraft: undefined, preview: undefined, analysisError: undefined })
  if (nodeId === 'finance-send-report') {
    const scope = session.records.reports.current?.scope ?? selectFinanceReportScope(session)
    session = { ...session, state: { ...session.state, finance_actor: 'CFO',
      finance_task: financeField(session, 'agent_report_request', 'input_3145',
        'Explain the difference and include the source transactions.'),
      finance_context: `Income and spending · Studio · ${scope.from}–${scope.to} · ${scope.currency}`
        + ` · transaction-date cash · ${scope.timezone}`,
    } }
    destination = 'agent_received'
  }
  return { session, destination }
}
export const projectReportRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen =>
  projectCategoryRecord(projectRateRecord(projectReportPages(screen, id, session), id, session), id, session)
