import { activeSettingsAccount, financeCategoryId, financeCategoryOptions, incomeCategoryField,
  newFinanceCategory, settingsAccountId, settingsAccountLabel, settingsAccountOptions } from './configuration-references'
import { financeField, financeRecordRow, mapFinanceScreen, type FinanceCommand, type FinanceSession,
  type FinanceTransition } from './finance-records'
import { replaceFinanceRecords } from './finance-collections'
import type { MockScreen } from './mock-types'
import { scheduleFieldChange } from './schedule-record'
import { nextSettingsId, selectFinanceTemplates, validFinanceAmount, withFinanceSettings,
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
export const templateIssues = (values: Record<string, string>, session: FinanceSession): Record<string, string> => {
  const account = activeSettingsAccount(session, values.account ?? '')
  const destination = activeSettingsAccount(session, values.destination ?? '')
  return {
    ...!values.name?.trim() ? { name: 'nameRequired' } : {},
    ...!['Expense', 'Income', 'Transfer'].includes(values.kind ?? '') ? { kind: 'settingsTemplate' } : {},
    ...!account ? { account: 'activeAccount' } : {},
    ...values.amount && !validFinanceAmount(values.amount, account?.currency ?? '')
      ? { amount: 'amountInvalid' } : {},
    ...values.kind === 'Transfer' && (!destination || destination.id === account?.id)
      ? { destination: 'transferAccounts' } : {},
    ...values.kind !== 'Transfer' && !newFinanceCategory(session, values.category ?? '', values.kind ?? '')
      ? { category: 'settingsTemplate' } : {},
  }
}
export const templateEditor = (session: FinanceSession, screen: string): SettingsEditor => {
  const settings = session.records.settings
  const id = settings.selectedTemplateId ?? (screen === 'template_income'
    ? 'consulting' : screen === 'template_transfer' ? 'topup' : 'supplies')
  if (settings.templateEditor?.recordId === id) return settings.templateEditor
  const record = settings.templates[id] ?? settings.templates.supplies!
  const values: Record<string, string> = { ...record, account: record.accountId,
    destination: record.destinationId, category: record.categoryId }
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
  if (key === 'account' || key === 'destination') value = settingsAccountId(session, value)
  if (key === 'category') value = financeCategoryId(session, value)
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
  const account = activeSettingsAccount(session, record.accountId)
  const destination = activeSettingsAccount(session, record.destinationId)
  const category = newFinanceCategory(session, record.categoryId, record.kind)
  if (!account || record.kind === 'Transfer' && (!destination || destination.id === account.id)
    || record.kind !== 'Transfer' && !category) return { session: withFinanceSettings(session, {
      templateEditor: { ...templateEditor(session, templateRoute(record.kind)), error: 'settingsTemplate' } }),
    destination: templateRoute(record.kind) }
  const accountValue = screen === 'software_missed_entry' ? account.id : settingsAccountLabel(session, account.id)
  const values = screen === 'transfer_new' ? { select_677: accountValue,
    select_678: settingsAccountLabel(session, destination!.id) }
    : screen === 'income_new' ? { input_2204: record.payee, input_2205: record.amount,
      [incomeCategoryField]: category!.id, 'finance-income-account': account.id }
      : { select_617: record.kind, input_618: record.payee, select_619: accountValue,
        input_621: record.amount, select_624: category?.id ?? '', input_625: '', input_626: '', input_627: '' }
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
      values: { ...record, account: record.accountId, destination: record.destinationId,
        category: record.categoryId } } })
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
        payee: v.payee ?? '', accountId: v.account!, destinationId: v.destination ?? '', categoryId: v.category
          ?? '', amount: v.amount ?? '' }
      const category = newFinanceCategory(session, record.categoryId, record.kind)
      if (category) record.categoryId = category.id
      const valid = !Object.keys(templateIssues({ ...v, category: record.categoryId }, session)).length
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
        [record.kind, settingsAccountLabel(session, record.accountId), record.kind === 'Transfer'
          ? settingsAccountLabel(session, record.destinationId) : record.payee,
        session.records.categories.find(item => item.id === record.categoryId)?.name].filter(Boolean).join(' · '),
        '', templateRoute(record.kind))
      return { ...row, presentation: { kind: 'record' as const, numericValue: false }, children: row.children?.map(node =>
        node.id === `${row.id}-value` ? { ...node, props: { textKey: 'schedulePresentation.reviewTemplate' } } : node) }
    }))
}

export const projectTemplateFields = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!fields[id]) return screen
  const editor = templateEditor(session, id), issues = editor.error ? templateIssues(editor.values, session) : {}
  return mapFinanceScreen(screen, node => {
    const value = templateFieldValues(session, id)[node.id]
    if (value === undefined) return node
    const key = fields[id]![node.id]!
    const options = node.props?.options as string[] | undefined
    return { ...node, props: { ...node.props, value,
      ...key === 'amount' ? { labelKey: 'schedulePresentation.defaultAmount',
        labelSuffix: ` · ${activeSettingsAccount(session, editor.values.account!)?.currency ?? '—'}` } : {},
      ...issues[key] ? { errorKey: `validation.${issues[key]}` } : {},
      ...options ? { options: key === 'account' || key === 'destination' ? settingsAccountOptions(session)
        : key === 'category' ? financeCategoryOptions(session, editor.values.kind!)
          : [...new Set([...options, value])] } : {} } }
  })
}
