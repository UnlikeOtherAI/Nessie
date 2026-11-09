import { financeReportCurrencies } from './reporting-configuration'
import { financeField, mapFinanceScreen, type FinanceCommand, type FinanceRate, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { validFinanceDate, withFinanceSettings, type SettingsEditor } from './settings-model'
import type { MockScreen } from './mock-types'

const fields: Record<string, string> = { select_1464: 'from', select_1465: 'to', input_1467: 'date',
  input_1468: 'rate', input_1469: 'source' }
const initialRate = { from: 'EUR', to: 'GBP', date: '2026-11-02', rate: '0.87',
  source: 'Statement conversion supplied by you' }
export const selectFinanceRate = (session: FinanceSession, from: string, to: string,
  date: string): FinanceRate | undefined =>
  session.records.rates.find(item => item.from === from && item.to === to && item.date === date)
export const validFinanceRate = (rate: FinanceRate): boolean => /^\d+(?:\.\d+)?$/.test(rate.rate)
  && Number.isFinite(Number(rate.rate)) && Number(rate.rate) > 0
  && Number(rate.rate) <= Number.MAX_SAFE_INTEGER / 1000000 && validFinanceDate(rate.date) && rate.from !== rate.to
  && financeReportCurrencies.some(currency => currency === rate.from)
  && financeReportCurrencies.some(currency => currency === rate.to) && Boolean(rate.source.trim())
export const rateEditor = (session: FinanceSession): SettingsEditor => {
  if (session.records.settings.rateEditor) return session.records.settings.rateEditor
  const selected = session.records.settings.selectedRate ?? initialRate
  const values: Record<string, string> = { ...initialRate, ...selected,
    ...selectFinanceRate(session, selected.from, selected.to, selected.date) }
  for (const [id, key] of Object.entries(fields)) values[key] = financeField(session,
    'exchange_rate_edit', id, values[key])
  return { recordId: `${values.from}:${values.to}:${values.date}`, values }
}
export const rateFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (screen !== 'exchange_rate_edit' || !fields[id]) return undefined
  const editor = rateEditor(session)
  return withFinanceSettings(session, { rateEditor: { ...editor, values: { ...editor.values, [fields[id]!]: value } } })
}
export const rateFieldValues = (session: FinanceSession, screen: string): Record<string, string> =>
  screen !== 'exchange_rate_edit'
  ? {} : Object.fromEntries(Object.entries(fields).map(([id, key]) => [id, rateEditor(session).values[key]!]))
export const reduceRateRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  if (destination === 'exchange_rates' && screen !== 'exchange_rate_edit') session = withFinanceSettings(session,
    { rateReturn: screen.startsWith('report_') ? screen : 'exchange_rates' })
  if (screen === 'exchange_rates' && destination === 'exchange_rate_edit') {
    session = withFinanceSettings(session, { rateEditor: undefined })
  }
  if (screen === 'exchange_rate_edit') {
    if (nodeId === 'button_1471') {
      const editor = rateEditor(session), v = editor.values
      const rate = { from: v.from!, to: v.to!, date: v.date!, rate: v.rate!.trim(), source: v.source!.trim() }
      if (!validFinanceRate(rate)) { session = withFinanceSettings(session, { rateEditor: { ...editor,
        error: 'settingsRate' } }); destination = screen }
      else { session = { ...session, records: { ...session.records, rates: [...session.records.rates
        .filter(item => item.from !== rate.from || item.to !== rate.to || item.date !== rate.date), rate] } }
        session = withFinanceSettings(session, { rateEditor: undefined,
          selectedRate: { from: rate.from, to: rate.to, date: rate.date } })
        destination = session.records.settings.rateReturn ?? 'exchange_rates' }
    } else if (destination === 'exchange_rates') session = withFinanceSettings(session, { rateEditor: undefined })
  }
  return { session, destination }
}
export const projectRateRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen =>
  mapFinanceScreen(screen, node => {
    if (id === 'exchange_rate_edit' && fields[node.id]) {
      const editor = rateEditor(session)
      return { ...node, props: { ...node.props, value: editor.values[fields[node.id]!],
        ...['select_1464', 'select_1465'].includes(node.id) ? { options: [...financeReportCurrencies] } : {},
        ...node.id === 'input_1468' ? { helpKey: 'configuration.rateHelp', labelKey: 'configuration.rateDirection',
          labelValues: { from: editor.values.from, to: editor.values.to } } : {} } }
    }
    if (id === 'exchange_rates' && node.id === 'table_1459') {
      const baseline = [{ from: 'EUR', to: 'GBP', date: '2026-11-02', rate: 'Unavailable', source: 'No rate yet' },
        { from: 'EUR', to: 'GBP', date: '2026-11-01', rate: 'Unavailable', source: 'No rate yet' },
        { from: 'EUR', to: 'GBP', date: '2026-10-31', rate: '0.869565', source: 'Imported bank statement' },
        { from: 'KWD', to: 'GBP', date: '2026-11-01', rate: 'Unavailable', source: 'No rate selected' }]
      const rows = [...session.records.rates, ...baseline.filter(item =>
        !selectFinanceRate(session, item.from, item.to, item.date))]
      return { ...node, props: { ...node.props, rows: rows.map(item => ({ c0: `${item.from} → ${item.to}`,
        c1: item.date, c2: item.rate, c3: item.source })) } }
    }
    return node
  })
