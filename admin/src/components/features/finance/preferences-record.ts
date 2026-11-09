import { financeReportCurrencies, financeYearMonths, validYearStart } from './reporting-configuration'
import { appendFinanceContent, financeField, financeParagraph, mapFinanceScreen,
  type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { nextSettingsId, selectFinancePreferences, selectFinanceTags, validFinanceDate,
  withFinanceSettings, type FinancePreferences, type SettingsEditor } from './settings-model'
import type { MockScreen } from './mock-types'

const fields: Record<string, Record<string, string>> = {
  reporting_preferences: { select_1441: 'currency', select_1442: 'timezone', select_1443: 'yearStart', 'finance-year-start-day': 'yearStartDay' },
  review_defaults: { checkbox_1527: 'requireCategory', checkbox_1528: 'checkTotals', select_1529: 'taxTreatment' },
}
const preferenceEditor = (session: FinanceSession, screen: string): SettingsEditor => {
  const existing = session.records.settings.preferenceEditor
  if (existing?.recordId === screen) return existing
  const values: Record<string, string> = Object.fromEntries(Object.entries(selectFinancePreferences(session))
    .map(([key, value]) => [key, String(value)]))
  for (const [id, key] of Object.entries(fields[screen]
    ?? {})) values[key] = financeField(session, screen, id, values[key])
  return { recordId: screen, values }
}
export const preferenceFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const key = fields[screen]?.[id]
  if (!key) return undefined
  const editor = preferenceEditor(session, screen)
  return withFinanceSettings(session, { preferenceEditor: { ...editor, values: { ...editor.values, [key]: value } } })
}
export const preferenceFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  if (screen === 'reports') return { select_1304: financeField(session, screen, 'select_1304',
    selectFinancePreferences(session).currency) }
  if (!fields[screen]) return {}
  const editor = preferenceEditor(session, screen)
  return Object.fromEntries(Object.entries(fields[screen]!).map(([id, key]) => [id, editor.values[key]!]))
}
export const reducePreferencesRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const settings = session.records.settings
  if (screen === 'connection_reconnect' && nodeId === 'button_1587'
    || screen === 'connection_return' && nodeId === 'button_1592') {
    session = withFinanceSettings(session, { mailboxConnection: 'awaiting-check' })
  }
  if (screen === 'connection_return' && nodeId === 'button_1591') {
    if (settings.mailboxConnection === 'expired') destination = 'connection_reconnect'
    else session = withFinanceSettings(session, { mailboxConnection: 'checked' })
  }
  if (screen === 'preferences' && destination && fields[destination]) {
    session = withFinanceSettings(session, { preferenceEditor: undefined })
  }
  if (fields[screen]) {
    if (nodeId === 'button_1445' || nodeId === 'button_1531') {
      const v = preferenceEditor(session, screen).values
      const preferences: FinancePreferences = { currency: v.currency!, timezone: v.timezone!,
        yearStart: v.yearStart!, yearStartDay: Number(v.yearStartDay),
        requireCategory: v.requireCategory === 'true', checkTotals: v.checkTotals === 'true',
          taxTreatment: v.taxTreatment! }
      if (!validYearStart(preferences.yearStart, preferences.yearStartDay)
        || !financeReportCurrencies.some(currency => currency === preferences.currency)
        || !['Europe/London', 'Europe/Prague', 'UTC'].includes(preferences.timezone)) {
        return { session: withFinanceSettings(session, { preferenceEditor: { ...preferenceEditor(session, screen),
          error: 'settingsYearStart' } }), destination: screen }
      }
      session = withFinanceSettings(session, { preferences, preferenceEditor: undefined,
        // A saved preference supplies the next report's default, without rewriting a committed report snapshot.
      })
      const draftFields = { ...session.fields }; delete draftFields['reports:select_1304']
      session = { ...session, fields: draftFields }
    } else if (destination === 'preferences') session = withFinanceSettings(session, { preferenceEditor: undefined })
  }
  if (screen === 'reports' && destination && (destination.startsWith('report_') || destination === 'agent_export')) {
    const preferences = selectFinancePreferences(session)
    const scope = { from: financeField(session, screen, 'input_1301', '2026-11-01'),
      to: financeField(session, screen, 'input_1302', '2026-11-30'),
      currency: financeField(session, screen, 'select_1304', preferences.currency),
      timezone: preferences.timezone, yearStart: preferences.yearStart, yearStartDay: preferences.yearStartDay }
    if (!validFinanceDate(scope.from) || !validFinanceDate(scope.to) || scope.from > scope.to) {
      session = withFinanceSettings(session, { reportError: 'settingsPeriod' }); destination = screen
    } else session = withFinanceSettings(session, { reportScope: scope, reportError: undefined })
  }
  if (screen === 'tags' && nodeId === 'button_1509') {
    const name = financeField(session, screen, 'input_1508', 'November').trim()
    if (!name) { session = withFinanceSettings(session, { tagError: 'settingsRequired' }); destination = screen }
    else {
      const tag = settings.tags.find(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())
        ?? { id: nextSettingsId('tag', settings.tags.map(item => item.id)), name }
      session = withFinanceSettings(session, { tags: settings.tags.some(item => item.id === tag.id) ? settings.tags
        : [...settings.tags, tag], savedTagId: tag.id, tagError: undefined })
      const draftFields = { ...session.fields }; delete draftFields['tags:input_1508']
      session = { ...session, fields: draftFields }
    }
  }
  return { session, destination }
}

export const projectPreferencesRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const preferences = selectFinancePreferences(session), values = preferenceFieldValues(session, id)
  let result = mapFinanceScreen(screen, node => {
    if (session.records.settings.mailboxConnection === 'checked') {
      if (id === 'connections' && node.id === 'text_1572') return { ...node, props: { ...node.props, text: 'Connected' } }
      if (id === 'connection_reconnect' && node.id === 'alert_1586') return { ...node, props: { ...node.props,
        text: 'The saved connection check is complete. Receipt intake can continue; existing receipts are retained.', variant: 'success' } }
    }
    if (id === 'reporting_preferences' && node.children?.some(child => child.id === 'select_1443')) return { ...node,
      children: node.children.flatMap(child => child.id === 'select_1443' ? [{ ...child, props: { ...child.props,
        value: values.select_1443,
        options: financeYearMonths, optionKeys: Object.fromEntries(financeYearMonths.map(month => [month,
          `configuration.months.${month}`])) } }, { id: 'finance-year-start-day', component: 'input',
        props: { labelKey: 'configuration.yearStartDay', helpKey: 'configuration.yearStartHelp',
          inputType: 'text', value: values['finance-year-start-day'] } }] : [child]) }
    if (['select_1441', 'select_1304'].includes(node.id)) return { ...node, props: { ...node.props,
      value: values[node.id], options: [...financeReportCurrencies] } }
    if (values[node.id] !== undefined) return { ...node, props: { ...node.props, value: values[node.id],
      ...node.component === 'checkbox' ? { checked: values[node.id] === 'true' } : {},
      ...node.component === 'select' ? { options: [...new Set([...node.props?.options as string[],
        values[node.id]!])] } : {} } }
    if (id === 'exchange_rates' && node.id === 'paragraph_1458') return { ...node,
      props: { ...node.props, text: `Reporting currency: ${preferences.currency}. Original amounts are retained.` } }
    if (id === 'tags_saved' && node.id === 'alert_1525') {
      const tag = session.records.settings.tags.find(item => item.id === session.records.settings.savedTagId)
      return { ...node, props: { ...node.props, text: `${tag?.name
        ?? 'November'} is available on receipts and transactions.` } }
    }
    return node
  })
  if (id === 'tags') result = appendFinanceContent(result, session.records.settings.tags
    .filter(item => !['studio', 'november'].includes(item.id))
    .map(item => financeParagraph(`finance-tag-${item.id}`, item.name)))
  if (id === 'preferences') result = appendFinanceContent(result, [financeParagraph('finance-saved-preferences',
    `${preferences.currency} · ${preferences.timezone} · Financial year begins ${preferences.yearStart} ${preferences.yearStartDay}`)])
  if (['transaction_new', 'receipt_review', 'software_missed_entry'].includes(id)) result = mapFinanceScreen(result, node => {
    if (node.component === 'input' && node.props?.label === 'Tags') return { ...node, props: { ...node.props,
      help: selectFinanceTags(session).join(', ') } }
    return node
  })
  return result
}
