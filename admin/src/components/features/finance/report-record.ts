import { appendFinanceContent, financeButton, financeField, financeMoney, financeParagraph,
  mapFinanceScreen, type FinanceCommand, type FinanceSession, type FinanceTransition,
} from './finance-records'
import type { MockScreen } from './mock-types'
import { selectFinanceReportScope } from './settings-model'
import { projectRateRecord } from './rate-record'
import { projectCategoryRecord } from './category-record'
import { convertedSeedReportChart } from './report-chart'

export const reduceReportRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId } = command
  if (nodeId === 'finance-send-report') {
    const scope = selectFinanceReportScope(session)
    session = { ...session, state: { ...session.state, finance_actor: 'CFO',
      finance_task: financeField(session, 'agent_report_request', 'input_3145',
        'Explain the difference and include the source transactions.'),
      finance_context: `Income and spending · Studio · ${scope.from}–${scope.to} · ${scope.currency}`
        + ` · transaction date · ${scope.timezone}`,
    } }
    destination = 'agent_received'
  }
  if (nodeId === 'section_2756') session = { ...session, state: { ...session.state, report_category_scope: true } }
  if (nodeId === 'finance-close-report-scope') session = { ...session, state: { ...session.state, report_category_scope: false } }
  return { session, destination }
}

export const projectReportRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const rate = session.records.rates.find(item => item.from === 'EUR' && item.to === 'GBP' && item.date === '2026-11-02')
  const converted = rate ? Math.round(29 * Number(rate.rate) * 100) / 100 : 0
  let result = mapFinanceScreen(screen, node => {
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (rate && id === 'report_income') {
      const values: Record<string, string> = { stat_1334: financeMoney(1008 + converted),
        stat_1335: financeMoney(450 - 1008 - converted),
        paragraph_1338: `Spending is ${financeMoney(558 + converted)} more than income. This is not statutory profit or tax due.`,
        alert_1339: `Euro cloud services · €29.00 · 2 November: ${financeMoney(converted)} included at 1 EUR = `
          + `${rate.rate} GBP. Source: ${rate.source}. Original EUR amount retained.`,
      }
      if (values[node.id]) return { ...node, props: { ...node.props,
        ...node.component === 'stat' ? { value: values[node.id] } : { text: values[node.id] },
        ...node.id === 'alert_1339' ? { variant: 'info' } : {} } }
      if (node.id === 'chart_1337') return { ...node, props: { ...node.props, src: convertedSeedReportChart(converted) } }
      if (node.id === 'button_1341') return { ...node, props: { ...node.props, label: 'Review conversion rate' } }
    }
    if (id === 'account' && session.state.report_category_scope && node.component === 'section') {
      const movementId = node.interaction?.find(action => action.stateKey === 'finance_movement')?.value
      const movement = movementId ? session.records.movements[String(movementId)] : undefined
      if (movement && (movement.category !== 'Office supplies' || movement.currency !== 'GBP'
        || movement.date < '2026-11-01' || movement.date > '2026-11-04')) return null
      if (node.interaction?.length && route && !['transaction', 'refund', 'main_refund'].includes(route)) return null
    }
    return node
  })
  if (id === 'agent_report_request') result = appendFinanceContent(result,
    [financeButton('finance-send-report', 'Send message', 'agent_received')])
  if (id === 'account' && session.state.report_category_scope) result = appendFinanceContent(result, [
    financeParagraph('category-source-scope', 'Office supplies · 1–4 November 2026 · GBP · £83.40 net spending. '
      + '£120.00 purchase less £12.00 and £24.60 refunds.'),
    financeButton('finance-close-report-scope', 'Return to category report', 'report_categories'),
  ])
  return projectCategoryRecord(projectRateRecord(result, id, session), id, session)
}
