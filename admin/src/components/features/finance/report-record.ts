import { appendFinanceContent, financeButton, financeField, financeMoney, financeParagraph, financeRecordRow,
  mapFinanceScreen, prependFinanceRows, type FinanceCommand, type FinanceSession, type FinanceTransition,
} from './finance-records'
import type { MockScreen } from './mock-types'

export const reduceReportRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId, screen } = command
  if (nodeId === 'finance-send-report') {
    session = { ...session, state: { ...session.state, finance_actor: 'CFO',
      finance_task: financeField(session, 'agent_report_request', 'input_3145',
        'Explain the difference and include the source transactions.'),
      finance_context: 'Income and spending · Studio · 1–4 November 2026 · GBP · transaction date · Europe/London',
    } }
    destination = 'agent_received'
  }
  if (nodeId === 'button_1471') {
    const rate = { from: financeField(session, screen, 'select_1464', 'EUR'),
      to: financeField(session, screen, 'select_1465', 'GBP'), date: financeField(session, screen, 'input_1467', '2026-11-02'),
      rate: financeField(session, screen, 'input_1468', '0.87'),
      source: financeField(session, screen, 'input_1469', 'Statement conversion supplied by you') }
    if (Number(rate.rate) > 0 && rate.from !== rate.to) session = { ...session, records: { ...session.records,
      rates: [...session.records.rates
        .filter(item => item.from !== rate.from || item.to !== rate.to || item.date !== rate.date), rate],
    } }
    else destination = screen
  }
  if (nodeId === 'section_2756') session = { ...session, state: { ...session.state, report_category_scope: true } }
  if (nodeId === 'finance-close-report-scope') session = { ...session, state: { ...session.state, report_category_scope: false } }
  if (nodeId === 'button_3503') {
    const category = { id: `category-${session.records.categories.length + 1}`,
      name: financeField(session, screen, 'input_3500', 'Training').trim(),
      kind: financeField(session, screen, 'select_3501', 'Expense'),
      parent: financeField(session, screen, 'select_3502', 'Expenses'), archived: false }
    if (category.name) session = { ...session, records: { ...session.records,
      categories: [...session.records.categories, category] } }
    else destination = screen
  }
  if (nodeId === 'button_1504') {
    const selected = session.state.selected_category
    session = selected ? { ...session, records: { ...session.records, categories: session.records.categories
      .map(category => category.id === selected ? { ...category, archived: true } : category) } }
      : { ...session, state: { ...session.state, office_category_archived: true } }
  }
  if (nodeId === 'button_1498' && session.state.selected_category) session = { ...session, records: {
    ...session.records, categories: session.records.categories.map(category =>
      category.id !== session.state.selected_category
      ? category : { ...category, name: financeField(session, screen, 'input_1495', category.name),
        kind: financeField(session, screen, 'select_1496', category.kind),
        parent: financeField(session, screen, 'select_1497', category.parent) }),
  } }
  return { session, destination }
}

export const projectReportRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const rate = session.records.rates.find(item => item.from === 'EUR' && item.to === 'GBP' && item.date === '2026-11-02')
  const converted = rate ? Math.round(29 * Number(rate.rate) * 100) / 100 : 0
  const category = session.records.categories.find(item => item.id === session.state.selected_category)
  let result = mapFinanceScreen(screen, node => {
    const route = node.interaction?.find(action => action.type === 'navigation')?.targetRoute?.replace(/^m_/, '')
    if (id === 'categories' && node.component === 'section' && route === 'category_edit') {
      if (session.state.office_category_archived) return null
      return { ...node, interaction: [{ type: 'set_state', stateKey: 'selected_category', value: '' },
        ...node.interaction ?? []] }
    }
    if (id === 'category_edit' && category) {
      const values: Record<string, string> = { input_1495: category.name,
        select_1496: category.kind, select_1497: category.parent }
      if (values[node.id]) return { ...node, props: { ...node.props, value: values[node.id] } }
    }
    if (id === 'category_edit' && (category?.archived || !category && session.state.office_category_archived)
      && ['button_1498', 'button_1499'].includes(node.id)) return null
    if (node.component === 'select' && node.props?.label === 'Category') {
      const options = node.props.options as string[]
      return { ...node, props: { ...node.props, options: [...new Set([...options,
        ...session.records.categories.filter(item => !item.archived).map(item => item.name)])] } }
    }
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
      if (node.id === 'button_1341') return { ...node, props: { ...node.props, label: 'Review conversion rate' } }
    }
    if (node.id === 'table_1459' && session.records.rates.length) return { ...node, props: { ...node.props,
      rows: [...session.records.rates.map(item => ({ c0: `${item.from} → ${item.to}`, c1: item.date,
        c2: item.rate, c3: item.source })), ...node.props?.rows as Record<string, string>[]],
    } }
    if (id === 'account' && session.state.report_category_scope && node.component === 'section'
      && node.interaction?.length && route && !['transaction', 'refund', 'main_refund'].includes(route)) return null
    return node
  })
  if (id === 'agent_report_request') result = appendFinanceContent(result,
    [financeButton('finance-send-report', 'Send message', 'agent_received')])
  if (id === 'account' && session.state.report_category_scope) result = appendFinanceContent(result, [
    financeParagraph('category-source-scope', 'Office supplies · 1–4 November 2026 · GBP · £83.40 net spending. '
      + '£120.00 purchase less £12.00 and £24.60 refunds.'),
    financeButton('finance-close-report-scope', 'Return to category report', 'report_categories'),
  ])
  if (id === 'categories') {
    const rows = session.records.categories.filter(item => !item.archived).map(item => {
      const row = financeRecordRow(`local-${item.id}`, `${item.parent} → ${item.name}`, item.kind, 'Edit', 'category_edit')
      return { ...row, interaction: [{ type: 'set_state' as const, stateKey: 'selected_category', value: item.id },
        ...row.interaction ?? []] }
    })
    if (rows.length) result = prependFinanceRows(result, rows)
    if (session.state.office_category_archived) result = appendFinanceContent(result,
      [financeParagraph('category-office-archived', 'Office supplies · Archived. New suggestions use Other expenses; '
        + 'historical classifications are retained.')])
  }
  return result
}
