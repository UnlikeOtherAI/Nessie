import { financeField, financeRecordRow, mapFinanceScreen, type FinanceCommand, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { replaceFinanceRecords } from './finance-collections'
import type { MockScreen } from './mock-types'
import { scheduleFieldChange } from './schedule-record'
import { accountCurrency, nextSettingsId, selectFinanceTemplates, validFinanceAmount, withFinanceSettings,
  type SettingsEditor, type TemplateRecord } from './settings-model'

const fields: Record<string, Record<string, string>> = {
  template_edit: { select_2192: 'kind', input_1195: 'name', input_1196: 'payee', select_1197: 'account',
    select_1198: 'category', input_1199: 'amount' },
  template_income: { input_2196: 'name', input_2197: 'payee', select_2198: 'account',
    select_2199: 'category', input_2200: 'amount' },
  template_transfer: { input_2211: 'name', select_2212: 'account', select_2213: 'destination' },
}
const templateRoute = (kind: string) => kind === 'Income' ? 'template_income' : kind === 'Transfer'
  ? 'template_transfer' : 'template_edit'
/** The save rule and the rejected controls share one validation result. */
export const templateIssues = (values: Record<string, string>): Record<string, string> => ({
  ...!values.name?.trim() ? { name: 'nameRequired' } : {},
  ...!['Expense', 'Income', 'Transfer'].includes(values.kind ?? '') ? { kind: 'settingsTemplate' } : {},
  ...values.amount && !validFinanceAmount(values.amount, accountCurrency(values.account ?? ''))
    ? { amount: 'amountInvalid' } : {},
  ...values.kind === 'Transfer' && (!values.destination || values.destination === values.account)
    ? { destination: 'transferAccounts' } : {},
})
export const templateEditor = (session: FinanceSession, screen: string): SettingsEditor => {
  const settings = session.records.settings
  const id = settings.selectedTemplateId ?? (screen === 'template_income'
    ? 'consulting' : screen === 'template_transfer' ? 'topup' : 'supplies')
  if (settings.templateEditor?.recordId === id) return settings.templateEditor
  const record = settings.templates[id] ?? settings.templates.supplies!
  const values: Record<string, string> = { ...record }
  for (const [field, key] of Object.entries(fields[screen]
    ?? {})) values[key] = financeField(session, screen, field, values[key])
  return { recordId: id, values }
}
export const templateFieldValues = (session: FinanceSession, screen: string): Record<string, string> => {
  if (!fields[screen]) return {}
  const editor = templateEditor(session, screen)
  return Object.fromEntries(Object.entries(fields[screen]!).map(([id, key]) => [id, editor.values[key]!]))
}
export const templateFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  const key = fields[screen]?.[id]
  if (!key) return undefined
  const editor = templateEditor(session, screen)
  return withFinanceSettings(session, { selectedTemplateId: editor.recordId,
    templateEditor: { ...editor, values: { ...editor.values, [key]: value }, error: undefined } })
}
export const templateFieldDestination = (screen: string, id: string, value: string): string | undefined =>
  fields[screen]?.[id] === 'kind' ? templateRoute(value) : undefined

/** Apply defaults to the originating transaction draft, leaving its occurrence identity intact. */
export const applyFinanceTemplate = (session: FinanceSession, record: TemplateRecord,
  origin = session.records.settings.templateOrigin): FinanceTransition => {
  const screen = origin?.screen ?? (record.kind === 'Transfer' ? 'transfer_new'
    : record.kind === 'Income' ? 'income_new' : 'transaction_new')
  const values = screen === 'transfer_new' ? { select_677: record.account, select_678: record.destination }
    : screen === 'income_new' ? { input_2204: record.payee, input_2205: record.amount }
      : { select_617: record.kind, input_618: record.payee, select_619: record.account,
        input_621: record.amount, select_624: record.category, input_625: '', input_626: '', input_627: '' }
  let next = { ...session, fields: { ...session.fields,
    ...Object.fromEntries(Object.entries(values).map(([id, value]) => [`${screen}:${id}`, value])) } }
  if (screen === 'software_missed_entry') {
    next = withFinanceSettings(session, { selectedScheduleId: origin?.scheduleId })
    for (const [id, value] of Object.entries(values)) next = scheduleFieldChange(next, screen, id, value) ?? next
  }
  return { session: withFinanceSettings(next, { selectedScheduleId: origin?.scheduleId
    ?? session.records.settings.selectedScheduleId, templateOrigin: undefined }), destination: screen }
}
export const reduceTemplateRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  const settings = session.records.settings
  if (screen === 'templates' && destination === 'transactions' && settings.templateOrigin) {
    destination = settings.templateOrigin.screen
    session = withFinanceSettings(session, { templateOrigin: undefined })
  }
  if (destination === 'templates' && ['transaction_new', 'software_missed_entry', 'income_new',
    'transfer_new'].includes(screen)) {
    session = withFinanceSettings(session, { templateOrigin: { screen,
      ...screen === 'software_missed_entry' ? { scheduleId: settings.selectedScheduleId ?? 'software' } : {} } })
  }
  if (screen === 'templates' && destination && fields[destination]) {
    const id = nodeId.startsWith('finance-template-edit-') ? nodeId.slice('finance-template-edit-'.length)
      : nextSettingsId('template', Object.keys(settings.templates))
    const record = settings.templates[id] ?? { ...settings.templates.supplies!, id, name: '', amount: '' }
    session = withFinanceSettings(session, { selectedTemplateId: id, templateEditor: { recordId: id,
      values: { ...record } } })
  }
  if (fields[screen]) {
    let editor = templateEditor(session, screen)
    if (['button_2193', 'button_2194'].includes(nodeId)) {
      const kind = nodeId === 'button_2193' ? 'Income' : 'Transfer'
      editor = { ...editor, values: { ...editor.values, kind } }
      session = withFinanceSettings(session, { selectedTemplateId: editor.recordId, templateEditor: editor })
    }
    if (['button_1200', 'button_2201', 'button_2215', 'button_1201', 'button_2202', 'button_2216'].includes(nodeId)) {
      const v = editor.values
      const record: TemplateRecord = { id: editor.recordId, name: v.name!.trim(),
        kind: v.kind as TemplateRecord['kind'],
        payee: v.payee ?? '', account: v.account!, destination: v.destination ?? '', category: v.category
          ?? '', amount: v.amount ?? '' }
      const valid = !Object.keys(templateIssues({ ...record })).length
      if (!valid) { session = withFinanceSettings(session, { templateEditor: { ...editor, error: 'settingsTemplate' } })
        destination = screen }
      else if (['button_1201', 'button_2202', 'button_2216'].includes(nodeId)) return applyFinanceTemplate(session, record)
      else { session = withFinanceSettings(session, { templates: { ...settings.templates, [record.id]: record },
        templateEditor: undefined }); destination = 'templates' }
    } else if (destination === 'templates') session = withFinanceSettings(session, { templateEditor: undefined })
  }
  return { session, destination }
}
export const projectTemplateRecord = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (id !== 'templates') return screen
  const records = selectFinanceTemplates(session)
  return replaceFinanceRecords(screen, records.map(record =>
    {
      const row = financeRecordRow(`finance-template-edit-${record.id}`, record.name,
        [record.kind, record.account, record.kind === 'Transfer' ? record.destination : record.payee,
          record.category].filter(Boolean).join(' · '), '', templateRoute(record.kind))
      return { ...row, presentation: { kind: 'record' as const, numericValue: false }, children: row.children?.map(node =>
        node.id === `${row.id}-value` ? { ...node, props: { textKey: 'schedulePresentation.reviewTemplate' } } : node) }
    }))
}

export const projectTemplateFields = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!fields[id]) return screen
  const editor = templateEditor(session, id), issues = editor.error ? templateIssues(editor.values) : {}
  return mapFinanceScreen(screen, node => {
    const value = templateFieldValues(session, id)[node.id]
    if (value === undefined) return node
    const key = fields[id]![node.id]!
    const options = node.props?.options as string[] | undefined
    return { ...node, props: { ...node.props, value,
      ...key === 'amount' ? { labelKey: 'schedulePresentation.defaultAmount',
        labelSuffix: ` · ${accountCurrency(editor.values.account!)}` } : {},
      ...issues[key] ? { errorKey: `validation.${issues[key]}` } : {},
      ...options ? { options: [...new Set([...options,
      value])] } : {} } }
  })
}
